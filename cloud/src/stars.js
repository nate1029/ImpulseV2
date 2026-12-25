// The repository's stars and who gave the latest ones, from GitHub's API, one
// request each time. GitHub tells who starred only to requests with a token
// (any token, no permissions needed). Without one the live screen asks for the
// bare number itself, from the browser (website/src/live.ts).

export const REPO = 'nate1029/ImpulseV2';
const PER_PAGE = 100;
const RECENT = 8;

/**
 * @param {{ token: string, fetch?: typeof fetch }} options
 * @returns {() => Promise<{ count: number, recent: { name: string, at: string }[] }>}
 */
export function createStarReader({ token, fetch: fetchImpl = (...a) => globalThis.fetch(...a) }) {
  // GitHub lists the oldest first, so the newest are on the last page. It is remembered between calls.
  let page = 1;
  let before = [];

  async function read(n) {
    const res = await fetchImpl(`https://api.github.com/repos/${REPO}/stargazers?per_page=${PER_PAGE}&page=${n}`, {
      headers: { accept: 'application/vnd.github.star+json', authorization: `Bearer ${token}`, 'user-agent': 'impulse-cloud' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const people = (await res.json()).filter((s) => s?.user?.login).map((s) => ({ name: s.user.login, at: s.starred_at }));
    const last = Number(/[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(res.headers.get('link') || '')?.[1]) || n;
    return { people, last };
  }

  return async function stars() {
    let { people, last } = await read(page);
    // More pages than last time, or fewer: go to the one that is last now.
    for (let hops = 0; hops < 3 && (last > page || (!people.length && page > 1)); hops++) {
      if (last > page) { before = last === page + 1 ? people : []; page = last; } else { before = []; page -= 1; }
      ({ people, last } = await read(page));
    }
    return { count: (page - 1) * PER_PAGE + people.length, recent: [...before, ...people].slice(-RECENT).reverse() };
  };
}
