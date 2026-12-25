// The live screen (website/live/): how many stars and people, who came last, and
// how the screen behaves. Reading is open to anyone; the remote is for admins.

import { createHash } from 'node:crypto';
import { createStarReader } from './stars.js';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const RECENT = 8;
/** The website sends the name right after someone signs up; until then, or this long, they are not announced. */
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
  /** Something to do at once: a design to show, or an extra to play. */
  now: null,
});

const seconds = (min, max) => (v) => Number.isInteger(v) && (v === 0 || v >= min) && v <= max;
const RULES = {
  themes: (v) => Array.isArray(v) && v.length > 0 && v.every((t) => THEMES.includes(t)) && new Set(v).size === v.length,
  themeSeconds: seconds(10, 3600),
  idleSeconds: seconds(5, 600),
  nameSeconds: (v) => Number.isInteger(v) && v >= 3 && v <= 60,
  now: (v) => v === null || v === 'extra' || THEMES.includes(v),
};

/** The first word of a name, which is all the screen ever shows. */
export const firstName = (name) => [...String(name || '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\s'’.-]/gu, '').trim().split(/\s+/)[0]].slice(0, 20).join('');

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

  /** People who registered on paper, added from the remote. Only their first name leaves for the screen. */
  async function onPaper() {
    const [{ rows: [{ n }] }, { rows }] = await Promise.all([
      pool.query('select count(*)::int as n from paper_entry'),
      pool.query(`select id, name, created_at from paper_entry order by id desc limit ${RECENT}`),
    ]);
    return { count: n, recent: rows.map((r) => ({ id: `paper-${r.id}`, name: firstName(r.name) || null, at: r.created_at.toISOString() })) };
  }

  const together = (real, extra) => ({ count: real.count + extra.count, recent: [...real.recent, ...extra.recent].sort((a, b) => b.at.localeCompare(a.at)).slice(0, RECENT) });

  return {
    /** What the screen asks for every few seconds. */
    async show() {
      if (!answer || Date.now() - answerAt > ANSWER_TTL_MS) {
        const [s, accounts, paper, given] = await Promise.all([settings(), people(), onPaper(), currentStars()]);
        const stars = given && { count: given.count, recent: given.recent.map((r) => ({ id: `star-${r.name}`, name: `@${r.name}`, at: r.at })) };
        answer = {
          // Stars come from GitHub and nowhere else. `ask` tells the screen to read GitHub itself.
          stars: stars || { count: 0, recent: [], ask: true },
          users: together(accounts, paper),
          settings: { themes: s.themes, themeSeconds: s.themeSeconds, idleSeconds: s.idleSeconds, nameSeconds: s.nameSeconds },
          now: s.now,
        };
        answerAt = Date.now();
      }
      return json(answer);
    },

    /* ── The remote, behind the admin check in admin-api.js ── */

    async remote() {
      const [s, paper, accounts] = await Promise.all([settings(), onPaper(), people()]);
      return { settings: s, paper: paper.count, accounts: accounts.count, starsFromServer: !!readStars };
    },

    /**
     * Everyone who registered, newest first: accounts (website and app) and paper together.
     * @param {{ q?: string, from?: string, left?: boolean, page?: number }} wanted  `left`: only those not ticked off
     */
    async everyone({ q = '', from = '', left = false, page = 0 }) {
      const like = `%${q.trim().slice(0, 100).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const { rows } = await pool.query(
        `with everyone as (
           select 'paper' as source, 'paper-' || id as id, name, contact, message, created_at as at, done_at from paper_entry
           union all
           select 'account', id, name, email, coalesce((select f.message from feedback f where f.user_id = u.id order by f.id desc limit 1), ''), "createdAt", done_at
           from "user" u where not banned)
         select *, count(*) over ()::int as total from everyone
         where (name ilike $1 or contact ilike $1) and ($2 = '' or source = $2) and (not $3 or done_at is null)
         order by at desc, id desc limit 50 offset $4`,
        [like, ['paper', 'account'].includes(from) ? from : '', left, page * 50],
      );
      return {
        total: rows[0]?.total || 0,
        people: rows.map((r) => ({ id: r.id, source: r.source, name: r.name, contact: r.contact, message: r.message, at: r.at.toISOString(), done: !!r.done_at })),
      };
    },

    /** Ticks someone off, or not. */
    async tick(id, done) {
      const paper = /^paper-(\d+)$/.exec(id)?.[1];
      const { rowCount } = await pool.query(`update ${paper ? 'paper_entry' : '"user"'} set done_at = case when $2 then now() end where id = $1`, [paper || String(id), done === true]);
      return rowCount ? {} : { problem: 'That person is not in the list any more.' };
    },

    /** @returns {Promise<{ problem: string } | { settings: object }>} */
    async change(patch, actorId) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { problem: 'Send an object of settings.' };
      for (const [key, v] of Object.entries(patch)) if (!RULES[key]?.(v)) return { problem: `That is not a valid value for "${key}".` };
      const { now, ...rest } = patch;
      return { settings: await save({ ...rest, ...(now && { now: { show: now, id: `${Date.now()}` } }) }, actorId) };
    },

    /** Someone who registered on paper. Without a name the screen says "Someone new". */
    async addPaper(entry, actorId) {
      const text = (key, most) => (typeof entry?.[key] === 'string' ? entry[key].trim().replace(/[^\S\n]+/g, ' ').slice(0, most) : '');
      const name = text('name', 60);
      await pool.query('insert into paper_entry (name, contact, message, added_by) values ($1, $2, $3, $4)', [name, text('contact', 120), text('message', 1000), actorId]);
      answer = null;
      return { name: firstName(name) };
    },

    /** Only paper entries can be removed here; accounts are the admin console's business. */
    async removePaper(id) {
      const paper = /^paper-(\d+)$/.exec(id)?.[1];
      const { rowCount } = paper ? await pool.query('delete from paper_entry where id = $1', [paper]) : { rowCount: 0 };
      answer = null;
      return rowCount ? {} : { problem: 'That entry is not there any more.' };
    },
  };
}
