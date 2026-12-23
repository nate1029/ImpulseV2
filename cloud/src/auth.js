import { createHash } from 'node:crypto';
import { getAccount } from './credits.js';

/** How long Supabase's answer for a token stands. An agent turn is many requests; asking each time doubles their wait. */
const TOKEN_TTL_MS = 60_000;
const MAX_TOKENS = 5000;
/**
 * The only ways in, whatever the Supabase dashboard has switched on. An address
 * decides who is an admin and gets welcome credits, so it has to come from
 * someone who checked it: with email sign-up left on, anyone could claim one.
 */
const PROVIDERS = ['google', 'github'];

export function createAuth({ config, pool, settings, background = (p) => { p.catch(() => {}); } }) {
  const { url: supabaseUrl, serviceRoleKey } = config.supabase;
  const isAdmin = (email) => Boolean(email) && config.adminEmails.includes(String(email).toLowerCase());

  // Token hash → { id, until }. Only the identity is kept: role and suspension are read from the database every time.
  const known = new Map();

  async function getUser(accessToken) {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { authorization: `Bearer ${accessToken}`, apikey: serviceRoleKey },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const providers = data?.app_metadata?.providers || [];
    return data?.id && providers.length && providers.every((p) => PROVIDERS.includes(p)) ? data : null;
  }

  async function upsertUser(supaUser) {
    const id = supaUser.id;
    const email = supaUser.email || '';
    const name = supaUser.user_metadata?.full_name
      || supaUser.user_metadata?.name
      || email.split('@')[0];
    const image = supaUser.user_metadata?.avatar_url || null;
    const emailVerified = !!supaUser.email_confirmed_at;
    const createdAt = supaUser.created_at ? new Date(supaUser.created_at) : new Date();
    const role = emailVerified && isAdmin(email) ? 'admin' : 'user';

    const { rows } = await pool.query(
      `insert into "user" (id, name, email, image, "emailVerified", role, "createdAt", "updatedAt")
       values ($1, $2, $3, $4, $5, $6, $7, now())
       on conflict (id) do update set
         name = coalesce(nullif(excluded.name, ''), "user".name),
         email = excluded.email,
         image = coalesce(excluded.image, "user".image),
         "emailVerified" = excluded."emailVerified" or "user"."emailVerified",
         role = case when excluded.role = 'admin' then 'admin' else "user".role end,
         "updatedAt" = now()
       returning *, (xmax = 0) as _inserted`,
      [id, name, email, image, emailVerified, role, createdAt],
    );
    const user = rows[0];
    if (user._inserted && user.emailVerified) {
      background((async () => getAccount(pool, id, await settings.get()))());
    }
    if (user.emailVerified && isAdmin(email) && user.role !== 'admin') {
      await pool.query(`update "user" set role = 'admin' where id = $1`, [id]);
      user.role = 'admin';
    }
    delete user._inserted;
    return user;
  }

  return {
    api: {
      async getSession({ headers }) {
        const authHeader = headers instanceof Headers
          ? headers.get('authorization')
          : headers?.authorization || headers?.Authorization;
        if (!authHeader) return null;
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
        if (!token) return null;
        const key = createHash('sha256').update(token).digest('base64');
        const seen = known.get(key);
        if (seen && seen.until > Date.now()) {
          const { rows } = await pool.query('select * from "user" where id = $1', [seen.id]);
          if (rows[0]) return { user: rows[0], session: null };
        }
        const supaUser = await getUser(token);
        if (!supaUser) { known.delete(key); return null; }
        const user = await upsertUser(supaUser);
        // ponytail: drops everything when full; an LRU if 5000 people are ever online in one minute.
        if (known.size >= MAX_TOKENS) known.clear();
        known.set(key, { id: user.id, until: Date.now() + TOKEN_TTL_MS });
        return { user, session: null };
      },
    },
    admin: {
      async identities(userId) {
        const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
          headers: { authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
        });
        if (!res.ok) return [];
        const data = await res.json();
        return (data.identities || []).map((i) => i.provider);
      },
      async signOutUser(userId) {
        for (const [key, seen] of known) if (seen.id === String(userId)) known.delete(key);
        const { rowCount } = await pool.query(`delete from auth.sessions where user_id = $1::uuid`, [userId]);
        return rowCount;
      },
    },
  };
}
