// The repository's stars. GitHub calls POST /v1/live/github the moment someone
// stars it or takes the star back (a webhook, set up once: docs/LIVE.md).
// Asking GitHub who starred would need a key that may also change the
// repository, since GitHub closed that list in 2026; being told needs none.

import { createHmac, timingSafeEqual } from 'node:crypto';

export const REPO = 'nate1029/ImpulseV2';
/** This long after GitHub's last word the screen also reads the public number itself, in case a call was lost. */
const QUIET_MS = 3 * 60_000;
const MAX_BODY = 1_000_000;

/** Made from a secret the server already has, so there is nothing more to store. The remote shows it to admins. */
export const starSecret = (config) => createHmac('sha256', config.supabase.serviceRoleKey).update('impulse:github-stars').digest('hex').slice(0, 40);

const signed = (raw, signature, secret) => {
  const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const got = Buffer.from(String(signature || ''));
  return got.length === want.length && timingSafeEqual(got, want);
};

/** @param {{ pool: import('pg').Pool, config: object }} deps */
export function createStars({ pool, config }) {
  const secret = starSecret(config);

  async function heard() {
    const { rows } = await pool.query(`select value from app_setting where key = 'stars'`);
    return Number.isInteger(rows[0]?.value?.count) ? rows[0].value : null;
  }

  return {
    /** What the remote shows, to connect GitHub once. */
    async connection() {
      return { heard: (await heard())?.at || null, secret };
    },

    /**
     * `known`: GitHub is connected, so new stars come with a name. `ask`: the screen reads the public number itself.
     * @param {number} most how many of the latest names
     */
    async read(most) {
      const [last, { rows }] = await Promise.all([heard(), pool.query('select name, starred_at from star order by starred_at desc limit $1', [most])]);
      if (!last) return { count: 0, recent: [], known: false, ask: true };
      return {
        count: last.count,
        // The time is part of the id: whoever stars again is news again.
        recent: rows.map((r) => ({ id: `star-${r.name}-${r.starred_at.getTime()}`, name: `@${r.name}`, at: r.starred_at.toISOString() })),
        known: true,
        ask: Date.now() - Date.parse(last.at) > QUIET_MS,
      };
    },

    /** A call from GitHub. @returns {Promise<{ status: number, message: string }>} */
    async hear(request) {
      const raw = await request.text();
      if (raw.length > MAX_BODY) return { status: 413, message: 'Too large.' };
      if (!signed(raw, request.headers.get('x-hub-signature-256'), secret)) return { status: 401, message: 'The secret does not match the one on the live remote.' };
      let told;
      // GitHub's form offers two content types; both are fine.
      try { told = JSON.parse(raw.startsWith('payload=') ? new URLSearchParams(raw).get('payload') : raw); } catch { return { status: 400, message: 'Not JSON.' }; }
      const event = request.headers.get('x-github-event');
      const count = told?.repository?.stargazers_count;
      if (String(told?.repository?.full_name).toLowerCase() !== REPO.toLowerCase()) return { status: 400, message: `Only for ${REPO}.` };
      if (!['ping', 'star'].includes(event) || !Number.isInteger(count)) return { status: 202, message: 'Nothing to do.' };
      const name = event === 'star' && told.sender?.login;
      if (name && told.action === 'created') {
        await pool.query('insert into star (name, starred_at) values ($1, coalesce($2::timestamptz, now())) on conflict (name) do update set starred_at = excluded.starred_at', [name, told.starred_at || null]);
      } else if (name && told.action === 'deleted') {
        await pool.query('delete from star where name = $1', [name]);
      }
      await pool.query(
        `insert into app_setting (key, value, updated_at) values ('stars', $1, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [JSON.stringify({ count, at: new Date().toISOString() })],
      );
      return { status: 200, message: 'Thank you.' };
    },
  };
}
