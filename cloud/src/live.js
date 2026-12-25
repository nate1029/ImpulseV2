// The live screen (website/live/): how many stars and people, who came last, and
// how the screen behaves. Reading is open to anyone; the remote is for admins.

import { createHash } from 'node:crypto';
import { createStarReader } from './stars.js';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const RECENT = 8;
/** People who just signed up get this long to say whether their name may be shown; until then they are not announced. */
const NAME_WAIT_SECONDS = 20;
const STARS_TTL_MS = 10_000;
const ANSWER_TTL_MS = 1500;

export const THEMES = ['flip', 'poster', 'loop', 'bench', 'tanks'];
export const LIVE_DEFAULTS = Object.freeze({
  /** Which designs take turns. */
  themes: THEMES,
  /** Seconds until the next design; 0 keeps the one on screen. */
  themeSeconds: 60,
  /** Quiet seconds before a design plays one of its extras; 0 never. */
  idleSeconds: 20,
  /** How long a new name stays large. */
  nameSeconds: 8,
  /** Count the made-up entries too. The screen then says Demo instead of Live. */
  demo: false,
  /** Something to do at once: a design to show, or an extra to play. */
  now: null,
});

const seconds = (min, max) => (v) => Number.isInteger(v) && (v === 0 || v >= min) && v <= max;
const RULES = {
  themes: (v) => Array.isArray(v) && v.length > 0 && v.every((t) => THEMES.includes(t)) && new Set(v).size === v.length,
  themeSeconds: seconds(10, 3600),
  idleSeconds: seconds(5, 600),
  nameSeconds: (v) => Number.isInteger(v) && v >= 3 && v <= 60,
  demo: (v) => typeof v === 'boolean',
  now: (v) => v === null || v === 'extra' || THEMES.includes(v),
};

/** The first word of a name, which is all the screen ever shows. */
export const firstName = (name) => [...String(name || '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\s'’.-]/gu, '').trim().split(/\s+/)[0]].slice(0, 20).join('');

const MADE_UP = ['Aarav', 'Diya', 'Kabir', 'Anaya', 'Rohan', 'Isha', 'Vihaan', 'Meera', 'Arjun', 'Tara', 'Nikhil', 'Zoya', 'Dev', 'Kavya', 'Neel', 'Riya', 'Omkar', 'Sana', 'Yash', 'Pooja', 'Leo', 'Maya', 'Noah', 'Ella', 'Hugo', 'Lina', 'Omar', 'Yuki', 'Ivy', 'Sam'];

/** @param {{ pool, config, log: (m: string) => void, fetch?: typeof fetch }} deps */
export function createLiveApi({ pool, config, log, fetch: fetchImpl }) {
  const readStars = config.githubToken ? createStarReader({ token: config.githubToken, fetch: fetchImpl }) : null;
  let stars = null;
  let starsAt = 0;
  let answer = null;
  let answerAt = 0;

  async function currentStars() {
    if (!readStars) return null;
    if (Date.now() - starsAt > STARS_TTL_MS) {
      starsAt = Date.now();
      // GitHub not answering is no reason to blank the screen: the last number stands.
      try { stars = await readStars(); } catch (e) { log(`[live] ${e?.message || e}`); }
    }
    return stars;
  }

  async function settings() {
    const { rows } = await pool.query(`select value from app_setting where key = 'live'`);
    const stored = rows[0]?.value || {};
    const merged = { ...LIVE_DEFAULTS };
    for (const key of Object.keys(RULES)) if (key !== 'now' && key in stored && RULES[key](stored[key])) merged[key] = stored[key];
    if (stored.now?.id && RULES.now(stored.now.show)) merged.now = stored.now;
    return merged;
  }

  async function save(patch, actorId) {
    const next = { ...(await settings()), ...patch };
    await pool.query(
      `insert into app_setting (key, value, updated_at, updated_by) values ('live', $1, now(), $2)
       on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
      [JSON.stringify(next), actorId],
    );
    answer = null;
    return next;
  }

  /** The real numbers. An id is opaque: it only lets the screen tell a new person from one it has shown. */
  async function people() {
    const ready = `(live_name is not null or "createdAt" < now() - make_interval(secs => ${NAME_WAIT_SECONDS}))`;
    const [{ rows: [{ n }] }, { rows }] = await Promise.all([
      pool.query(`select count(*)::int as n from "user" where not banned and ${ready}`),
      pool.query(`select id, live_name, "createdAt" as at from "user" where not banned and ${ready} order by "createdAt" desc limit ${RECENT}`),
    ]);
    return { count: n, recent: rows.map((r) => ({ id: createHash('sha256').update(`live:${r.id}`).digest('hex').slice(0, 16), name: r.live_name || null, at: r.at.toISOString() })) };
  }

  async function demo() {
    const [{ rows: counts }, { rows }] = await Promise.all([
      pool.query(`select kind, count(*)::int as n from live_demo group by kind`),
      pool.query(`(select * from live_demo where kind = 'star' order by id desc limit ${RECENT}) union all (select * from live_demo where kind = 'user' order by id desc limit ${RECENT})`),
    ]);
    const of = (kind) => ({ count: counts.find((c) => c.kind === kind)?.n || 0, recent: rows.filter((r) => r.kind === kind).map((r) => ({ id: `demo-${r.id}`, name: r.name || null, at: r.created_at.toISOString() })) });
    return { stars: of('star'), users: of('user') };
  }

  const together = (real, extra) => ({ count: real.count + extra.count, recent: [...real.recent, ...extra.recent].sort((a, b) => b.at.localeCompare(a.at)).slice(0, RECENT) });

  return {
    /** What the screen asks for every few seconds. */
    async show() {
      if (!answer || Date.now() - answerAt > ANSWER_TTL_MS) {
        const [s, u, given] = await Promise.all([settings(), people(), currentStars()]);
        const none = { count: 0, recent: [] };
        const extra = s.demo ? await demo() : { stars: none, users: none };
        const real = given && { count: given.count, recent: given.recent.map((r) => ({ id: `star-${r.name}`, name: `@${r.name}`, at: r.at })) };
        answer = {
          // `ask` tells the screen to read GitHub itself and add these.
          stars: real ? together(real, extra.stars) : { ...extra.stars, ask: true },
          users: together(u, extra.users),
          demo: s.demo && extra.stars.count + extra.users.count > 0,
          settings: { themes: s.themes, themeSeconds: s.themeSeconds, idleSeconds: s.idleSeconds, nameSeconds: s.nameSeconds },
          now: s.now,
        };
        answerAt = Date.now();
      }
      return json(answer);
    },

    /* ── The remote, behind the admin check in admin-api.js ── */

    async remote() {
      const [s, d, u] = await Promise.all([settings(), demo(), people()]);
      return { settings: s, demo: { stars: d.stars.count, users: d.users.count, latest: [...d.stars.recent, ...d.users.recent].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5).map((r) => r.name) }, users: u.count, starsFromServer: !!readStars };
    },

    /** @returns {Promise<{ problem: string } | { settings: object }>} */
    async change(patch, actorId) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { problem: 'Send an object of settings.' };
      for (const [key, v] of Object.entries(patch)) if (!RULES[key]?.(v)) return { problem: `That is not a valid value for "${key}".` };
      const { now, ...rest } = patch;
      return { settings: await save({ ...rest, ...(now && { now: { show: now, id: `${Date.now()}` } }) }, actorId) };
    },

    /** One made-up star or user. Adding one also switches the demo on, so a single tap is enough. */
    async addDemo(entry, actorId) {
      if (!['star', 'user'].includes(entry?.kind)) return { problem: 'Add a star or a user.' };
      const name = firstName(entry.name) || MADE_UP[Math.floor(Math.random() * MADE_UP.length)];
      await pool.query(`insert into live_demo (kind, name) values ($1, $2)`, [entry.kind, name]);
      if (!(await settings()).demo) await save({ demo: true }, actorId);
      answer = null;
      return { name };
    },

    async clearDemo(actorId) {
      const { rowCount } = await pool.query('delete from live_demo');
      await save({ demo: false }, actorId);
      return { removed: rowCount };
    },
  };
}
