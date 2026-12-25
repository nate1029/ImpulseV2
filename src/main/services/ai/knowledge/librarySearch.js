/**
 * Search in the libraries and the board core installed on this computer: what
 * a function is really called, what it takes, and the library's own examples,
 * for the exact version the sketch builds with.
 *
 * Every library is its own small index, made the first time it is needed.
 * A search only looks at the ones the sketch includes (or the one named),
 * what those build on, and the board's core, so a gyro question never returns
 * a camera's functions. Plain word search (BM25), over whole functions and over
 * short extracts: no cost, nothing sent anywhere, about 0.1 s. Asked in plain
 * words it answered 29 of 32 test questions (scripts/librarybench.mjs); what it
 * misses are words the library never uses ("a setting that survives restart").
 *
 * Nothing is copied into Impulse: the files are read where they are.
 * @module main/services/ai/knowledge/librarySearch
 */
const fsp = require('fs/promises');
const path = require('path');

const MAX_FILE = 300 * 1024;
const MAX_SOURCE = 4 * 1024 * 1024;
const MAX_FILES = 600;
const MAX_CACHED = 40;
const CHUNK = 36; // lines, with six shared between neighbours
const STEP = 30;
const SKIP_DIR = /^(?:\..*|fonts?|bitmaps?|images?|docs?|extras?|tests?|tools|node_modules|build|variants)$/i;
const SKIP_FILE = /font|bitmap|license|changelog|contributing|code_of_conduct/i;
const HEADER = /\.(?:h|hpp)$/i;
const TEXT = /\.(?:h|hpp|ino|md)$/i;

const lower = (s) => String(s || '').toLowerCase();
/** setAccelerometerRange → set, accelerometer, range. */
const parts = (s) => lower(String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ')).match(/[a-z]+[0-9]*|[0-9]+/g) || [];
/** scrolling, scrolled, scrolls → scroll. */
const stem = (w) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, '') : w);
const words = (s) => [...parts(s).map(stem), ...(lower(s).match(/[a-z_][a-z0-9_]{3,}/g) || [])];

async function filesUnder(root, { headersOnly = false } = {}) {
  const found = [];
  const walk = async (dir, depth) => {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 6 && !SKIP_DIR.test(e.name) && !(headersOnly && /^examples$/i.test(e.name))) await walk(full, depth + 1);
      } else if ((headersOnly ? HEADER : TEXT).test(e.name) && !SKIP_FILE.test(e.name)) found.push(full);
    }
  };
  await walk(root, 0);
  // Headers first: they are the ones that must fit.
  return found.sort((a, b) => HEADER.test(b) - HEADER.test(a)).slice(0, MAX_FILES);
}

/** Comments out, so a commented-out function is not taken for a real one. */
const bare = (code) => code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '');

/** The declarations in a class body that a sketch may call: "void setRange(int r)". */
function methodsOf(body, className) {
  const out = [];
  let open = false; // a class starts private
  let depth = 0;
  let text = '';
  const flush = () => {
    const d = text.replace(/\s+/g, ' ').trim();
    text = '';
    if (open && /\w\s*\(/.test(d) && !/^(?:friend|typedef|using|#|return|if|for|while)\b/.test(d) && !d.startsWith('~') && !/^virtual\s+~/.test(d)) out.push(d.replace(/\s*:\s*[^:].*$/, (m) => (m.includes('::') ? m : '')));
  };
  for (const line of body.split('\n')) {
    if (/^\s*#/.test(line)) continue;
    for (const c of line) {
      if (c === '{') { if (depth === 0) flush(); depth++; } else if (c === '}') depth = Math.max(0, depth - 1);
      else if (depth === 0) {
        if (c === ';') flush();
        else {
          text += c;
          const label = /(?:^|\s)(public|private|protected)\s*:$/.exec(text);
          if (label) { open = label[1] === 'public'; text = ''; }
        }
      }
    }
    text += ' ';
  }
  return out.filter((d) => !new RegExp(`^(?:explicit )?${className}\\s*\\(`).test(d));
}

/** Text between a "{" at or after `from` and its closing "}". */
function braces(code, from) {
  const start = code.indexOf('{', from);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return code.slice(start + 1, i);
  }
  return '';
}

/** How alike two names are, 0–1: shared words first, then spelling. */
function alike(a, b) {
  const x = lower(a);
  const y = lower(b);
  if (x === y) return 1;
  const wa = new Set(parts(a));
  const wb = new Set(parts(b));
  const shared = [...wa].filter((w) => wb.has(w)).length;
  const grams = (s) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
  const ga = grams(x);
  const gb = grams(y);
  const common = [...ga].filter((g) => gb.has(g)).length;
  return 0.5 * (shared / Math.max(1, Math.min(wa.size, wb.size))) + 0.5 * ((2 * common) / Math.max(1, ga.size + gb.size));
}

/** Two chunks that share most of their words. */
function sameText(a, b) {
  let shared = 0;
  for (const w of a.keys()) if (b.has(w)) shared++;
  return shared / Math.max(1, Math.min(a.size, b.size)) > 0.75;
}

const nameIn = (declaration) => (/([A-Za-z_]\w*)\s*\(/.exec(declaration) || [])[1] || '';

/** One library (or the core): its chunks for searching, its headers for looking up declarations. */
class Source {
  constructor({ name, version, dir, also = [] }) {
    Object.assign(this, { name, version, dir, also });
  }

  load() {
    this._loading ??= (async () => {
      this.headers = [];
      this.chunks = [];
      this.df = new Map();
      this.total = 0;
      let bytes = 0;
      const files = [...await filesUnder(this.dir)];
      for (const dir of this.also) files.push(...await filesUnder(dir, { headersOnly: true }));
      files.sort((a, b) => HEADER.test(b) - HEADER.test(a));
      for (const file of files) {
        const size = (await fsp.stat(file).catch(() => null))?.size ?? Infinity;
        if (size > MAX_FILE || bytes + size > MAX_SOURCE) continue;
        bytes += size;
        const text = (await fsp.readFile(file, 'utf8').catch(() => '')).replace(/\r\n/g, '\n');
        const rel = path.relative(this.dir, file).split(path.sep).join('/').replace(/^(?:\.\.\/)+/, '');
        if (HEADER.test(file)) this.headers.push({ file: rel, text });
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i += STEP) {
          const body = lines.slice(i, i + CHUNK).join('\n');
          if (body.trim().length > 80 && !/^[\s0-9a-fA-Fx,{};BbL]*$/.test(body)) this._add({ path: file, file: rel, line: i + 1, text: body });
          if (i + CHUNK >= lines.length) break;
        }
      }
      await this._declarations();
      return this;
    })();
    return this._loading;
  }

  _add(chunk) {
    // Where it is says as much as what it says: a file's name counts twice.
    const all = words(`${this.name} ${chunk.file} ${chunk.file} ${chunk.text}`);
    chunk.n = all.length;
    chunk.tf = new Map();
    for (const w of all) chunk.tf.set(w, (chunk.tf.get(w) || 0) + 1);
    for (const w of chunk.tf.keys()) this.df.set(w, (this.df.get(w) || 0) + 1);
    this.total += chunk.n;
    this.chunks.push(chunk);
  }

  /** Every function a sketch may call, one short line each: they are searched on their own. */
  async _declarations() {
    this.functions = [];
    this.fdf = new Map();
    const add = (cls, text, file) => {
      if (text.length > 240 || /\boperator\b/.test(text)) return;
      const has = new Set(words(`${this.name} ${path.basename(file)} ${cls} ${text}`));
      for (const w of has) this.fdf.set(w, (this.fdf.get(w) || 0) + 1);
      this.functions.push({ cls, text, file, has, named: new Set(words(nameIn(text))) });
    };
    for (const [i, h] of this.headers.entries()) {
      // The core has hundreds of headers: the app stays responsive in between.
      if (i % 20 === 19) await new Promise((resolve) => { setImmediate(resolve); });
      let code = bare(h.text);
      for (const m of [...code.matchAll(/\bclass\s+(?:[A-Z_]+\s+)?(\w+)\b[^;{()]*\{/g)]) {
        const body = braces(code, m.index);
        for (const d of new Set(methodsOf(body, m[1]))) add(m[1], d, h.file);
        code = code.replace(body, ' ');
      }
      for (const m of code.matchAll(/^[ \t]*((?!return\b|else\b|typedef\b|static_assert\b)[A-Za-z_][\w :<>*&]*[ *&]\w+\s*\([^;{}()]*\))\s*(?:__attribute__[^;]*)?;/gm)) add('', m[1].replace(/\s+/g, ' '), h.file);
    }
  }

  /** A class this source defines: its methods, its own and the ones it inherits (from any of `sources`). */
  classNamed(name, sources = [this], depth = 0) {
    for (const h of this.headers) {
      const code = bare(h.text);
      const at = new RegExp(`\\bclass\\s+(?:[A-Z_]+\\s+)?${name}\\b(?:\\s+final)?\\s*(:[^{;]*)?\\{`).exec(code);
      if (!at) continue;
      const methods = methodsOf(braces(code, at.index), name);
      if (depth < 3) for (const m of (at[1] || '').matchAll(/public\s+(\w+)/g)) methods.push(...(sources.map((s) => s.classNamed(m[1], sources, depth + 1)).find(Boolean)?.methods || []));
      return { file: h.file, methods };
    }
    return null;
  }

  /** The values of an enum used as a parameter type. */
  enumNamed(name) {
    for (const h of this.headers) {
      const code = bare(h.text);
      const named = new RegExp(`\\benum\\s+(?:class\\s+)?${name}\\b[^{;]*\\{([^}]*)\\}`).exec(code) || new RegExp(`\\benum\\s*\\w*\\s*\\{([^}]*)\\}\\s*${name}\\s*;`).exec(code);
      if (named) return named[1].split(',').map((v) => v.split('=')[0].trim()).filter((v) => /^\w+$/.test(v));
    }
    return null;
  }

  /** Where a plain function or macro is declared, if it is. */
  declares(name) {
    for (const h of this.headers) {
      // Whatever the capitals: analogReadMillivolts is analogReadMilliVolts.
      const m = new RegExp(`^[ \\t]*(?:#\\s*define\\s+${name}\\b.*|(?!return\\b|else\\b)[\\w:<>*& \\t]+[ \\t*&]${name}\\s*\\([^;{]*[;{])`, 'im').exec(bare(h.text));
      if (m) return { file: h.file, line: m[0].replace(/\s+/g, ' ').replace(/\s*\{$/, '').trim().slice(0, 200) };
    }
    return null;
  }
}

class LibrarySearch {
  /**
   * @param {{ list: (fqbn: string) => Promise<Array<{ name: string, version: string, dir: string, provides: string[], location: string }>> }} deps
   *   list: every library a sketch for this board can include, the core's own ones too
   */
  constructor({ list }) {
    this.list = list;
    this.sources = new Map(); // dir + version → Source, most recently used last
  }

  _source(lib) {
    const key = `${lib.dir}|${lib.version}`;
    const source = this.sources.get(key) || new Source(lib);
    this.sources.delete(key);
    this.sources.set(key, source);
    if (this.sources.size > MAX_CACHED) this.sources.delete(this.sources.keys().next().value);
    return source;
  }

  /**
   * What to look in: the library named, or the ones the sketch includes and
   * those the question names, always with the board's core.
   */
  async scope({ fqbn = '', code = '', name = '', query = '' }) {
    const libraries = (await this.list(fqbn)).filter((l) => l.dir);
    const own = libraries.find((l) => l.location === 'platform');
    const wanted = [];
    const squash = (s) => lower(s).replace(/\.h(?:pp)?$/, '').replace(/[^a-z0-9]/g, '');
    if (name) {
      const n = squash(name);
      const hit = libraries.find((l) => squash(l.name) === n || l.provides.some((h) => squash(h) === n)) || libraries.find((l) => n.length > 3 && squash(l.name).includes(n));
      if (hit) return [this._source(hit)];
      if (!/core|esp32|arduino/i.test(name)) return [];
    } else {
      const headers = [...String(code).matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)].map((m) => m[1]);
      const asked = squash(query);
      for (const l of libraries) {
        if (l.provides.some((h) => headers.includes(h)) || (squash(l.name).length > 3 && asked.includes(squash(l.name)))) wanted.push(l);
      }
    }
    const sources = [];
    // With what they build on: the drawing functions of a display are in its graphics library.
    for (let i = 0; i < wanted.length && sources.length < 14; i++) {
      const source = this._source(wanted[i]);
      sources.push(source);
      if (wanted[i].location === 'platform') continue;
      const needs = (await source.load()).headers.flatMap((h) => [...h.text.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)].map((m) => m[1]));
      for (const l of libraries) if (l.location !== 'platform' && !wanted.includes(l) && l.provides.some((h) => needs.includes(h))) wanted.push(l);
    }
    if (own) {
      // <platform>/libraries/Wire: the core is next to it.
      const root = path.dirname(path.dirname(own.dir));
      const main = libraries.find((l) => l.location === 'platform' && /^esp(?:32|8266)$/i.test(l.name));
      const cores = path.join(root, 'cores');
      const dir = (await fsp.readdir(cores).catch(() => []))[0];
      if (dir) {
        sources.push(this._source({
          name: `${fqbn.split(':').slice(0, 2).join(':') || 'board'} core`, version: own.version, dir: path.join(cores, dir),
          also: libraries.filter((l) => l.location === 'platform' && l !== main).map((l) => l.dir),
        }));
        if (main && !wanted.includes(main)) sources.push(this._source(main));
      }
    }
    return sources;
  }

  /** Read what a sketch needs ahead of time, while it builds. */
  async warm(ask) {
    for (const s of await this.scope(ask)) await s.load();
  }

  /**
   * @param {{ query: string, name?: string, code?: string, fqbn?: string, limit?: number }} ask
   * @returns {Promise<{ searched: string[], functions: string[], results: Array<{ library: string, file: string, line: number, text: string }> }>}
   *   functions: the ones that fit the question best, as their headers declare them
   */
  async search({ query, name = '', code = '', fqbn = '', limit = 2 }) {
    const sources = await this.scope({ fqbn, code, name, query });
    for (const s of sources) await s.load();
    const count = sources.reduce((n, s) => n + s.chunks.length, 0);
    const average = sources.reduce((n, s) => n + s.total, 0) / Math.max(1, count);
    const asked = [...new Set(words(query))];
    // Code shortens: "rectangle" is Rect, "temperature" is temp.
    const short = new Set();
    for (const s of sources) for (const w of s.df.keys()) if (w.length >= 4 && asked.some((q) => q.length > w.length + 1 && q.startsWith(w))) short.add(w);
    const weighted = [...asked.map((w) => [w, 1]), ...[...short].filter((w) => !asked.includes(w)).map((w) => [w, 0.6])];
    const terms = weighted.map(([w, weight]) => {
      const df = sources.reduce((n, s) => n + (s.df.get(w) || 0), 0);
      return { w, idf: weight * Math.log(1 + (count - df + 0.5) / (df + 0.5)) };
    });
    const ranked = [];
    for (const s of sources) {
      for (const c of s.chunks) {
        let score = 0;
        for (const { w, idf } of terms) {
          const f = c.tf.get(w);
          if (f) score += (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * c.n) / average));
        }
        if (score > 0) ranked.push({ s, c, score });
      }
    }
    ranked.sort((a, b) => b.score - a.score);
    const results = [];
    for (const { s, c } of ranked) {
      // Neighbours overlap, and a core library can be in two sources: one of them is enough.
      if (results.some((r) => r.path === c.path && Math.abs(r.line - c.line) <= STEP)) continue;
      // The same example for five sizes of one display says nothing five times.
      if (results.some((r) => sameText(r.tf, c.tf))) continue;
      results.push({ tf: c.tf, library: `${s.name} ${s.version}`.trim(), path: c.path, file: c.file, line: c.line, text: c.text });
      if (results.length >= limit) break;
    }
    const all = sources.reduce((n, s) => n + s.functions.length, 0);
    const rare = weighted.map(([w, weight]) => {
      const df = sources.reduce((n, s) => n + (s.fdf.get(w) || 0), 0);
      return [w, weight * Math.log(1 + (all - df + 0.5) / (df + 0.5))];
    });
    const functions = [];
    for (const f of sources.flatMap((s) => s.functions)
      .map((x) => ({ x, score: rare.reduce((n, [w, idf]) => n + (x.has.has(w) ? idf : 0) + (x.named.has(w) ? idf : 0), 0) }))
      .filter((f) => f.score > 0).sort((a, b) => b.score - a.score)) {
      const text = `${f.x.cls ? `${f.x.cls}: ` : ''}${f.x.text}; // ${path.basename(f.x.file)}`;
      if (!functions.includes(text)) functions.push(text);
      if (functions.length >= 10) break;
    }
    return { searched: sources.map((s) => `${s.name} ${s.version}`.trim()), functions, results: results.map(({ library, file, line, text }) => ({ library, file, line, text })) };
  }

  /**
   * What the libraries really have for the names a failed build got wrong, so
   * the next edit uses a function that exists.
   * @param {{ output: string, code?: string, fqbn?: string }} failure
   * @returns {Promise<string[]>} one short block per wrong name, at most three
   */
  async forErrors({ output, code = '', fqbn = '' }) {
    const wrong = [];
    const add = (w) => { if (!wrong.some((x) => x.name === w.name && x.cls === w.cls)) wrong.push(w); };
    for (const line of String(output || '').split('\n')) {
      let m;
      if ((m = /error: '(?:class |struct )?([\w:]+)(?:<[^']*>)?' has no member named '(\w+)'/.exec(line))) add({ cls: m[1].split('::').pop(), name: m[2] });
      else if ((m = /error: no matching function for call to '([\w:]+)::(\w+)\(/.exec(line))) add({ cls: m[1].split('::').pop(), name: m[2], args: true });
      else if ((m = /error: '(\w+)' was not declared in this scope/.exec(line))) add({ cls: null, name: m[1] });
    }
    if (!wrong.length) return [];
    const sources = await this.scope({ fqbn, code });
    for (const s of sources) await s.load();
    const out = [];
    for (const w of wrong) {
      if (out.length >= 3) break;
      if (!w.cls) {
        // Declared in a header the sketch does not include.
        for (const s of sources) {
          const at = s.declares(w.name);
          if (at) { out.push(`${w.name} is declared in ${at.file} (${s.name} ${s.version}): ${at.line}`); break; }
        }
        continue;
      }
      for (const s of sources) {
        const found = s.classNamed(w.cls, sources);
        if (!found) continue;
        const best = [...new Set(found.methods)].map((d) => ({ d, score: alike(w.name, nameIn(d)) })).sort((a, b) => b.score - a.score);
        const same = best.filter((b) => b.score === 1);
        const show = (same.length ? same : best.filter((b) => b.score > 0.2)).slice(0, 6).map((b) => b.d);
        if (!show.length) break;
        const type = same.length || best[0].score > 0.45 ? (/\(\s*(?:const\s+)?(\w+)/.exec(show[0]) || [])[1] : null;
        const values = type ? s.enumNamed(type) : null;
        out.push(`${s.name} ${s.version}, ${found.file}: ${w.cls} ${same.length ? `declares ${w.name} as` : `has no ${w.name}; the closest it has`}:\n${show.map((d) => `  ${d};`).join('\n')}${values?.length ? `\n  ${type} is one of: ${values.slice(0, 16).join(', ')}` : ''}`);
        break;
      }
    }
    return out;
  }
}

module.exports = { LibrarySearch, methodsOf, alike };
