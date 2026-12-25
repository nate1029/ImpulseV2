/**
 * Learning from fixes. When a compile or upload fails and the same sketch
 * then succeeds, the pair is a fix: the error's signature, the board and core,
 * the libraries in play, a redacted diff of what changed and who changed it
 * (the agent or the user). Fixes are kept locally and, for a signed-in user
 * who leaves sharing on, sent to Impulse Cloud, where they are aggregated so
 * the next person with the same error gets the fix before the model guesses.
 * No model is trained: the harness remembers what worked.
 *
 * A success after a failure is not proof that the edit in between was the fix:
 * a full disk or a broken toolchain also goes away by itself. So a change is
 * only kept as a fix when it explains the error (`explains`): it touched the
 * line the compiler named, or the name or header the error is about.
 *
 * What was not solved is recorded too (error signature, board, how it ended;
 * never code), because that is where Impulse is weak.
 *
 * Pure parts (signature, diff, redaction) are exported for tests; the
 * FixCapture class holds the per-sketch state machine and the local store.
 * @module main/services/ai/learning/fixCapture
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const MAX_EXCERPT = 600;
const MAX_DIFF = 6 * 1024;
const MAX_DIFF_LINES = 400;
const FIX_WINDOW_MS = 30 * 60 * 1000;
const MAX_LOCAL = 500;
const MAX_UNSOLVED = 200;
const MAX_OPEN = 5; // failures followed at once per sketch
const NEAR_LINES = 3;

/**
 * The stable part of a failure: the first error line with paths, line
 * numbers, ports and hex numbers taken out, so the same mistake on another
 * computer hashes the same.
 * @param {string} output  the build output (or the error message)
 * @param {'compile'|'upload'} kind
 * @param {string} [code]  the failure code (SKETCH_TOO_BIG, UPLOAD_SYNC…)
 * @returns {{ signature: string, hash: string }}
 */
function signatureOf(output, kind = 'compile', code = '') {
  const lines = String(output || '').split('\n').map((l) => l.trim()).filter(Boolean);
  let line = lines.find((l) => /:\d+:\d+: (?:fatal )?error:/.test(l))
    || lines.find((l) => /error:|Error during build|failed|fatal|not in sync|Failed to connect|No such file|Permission denied|too big|overflowed/i.test(l))
    || lines[lines.length - 1] || '';
  line = normalizeLine(line);
  const signature = `${kind}:${code ? `${code}:` : ''}${line}`.slice(0, 220);
  return { signature, hash: crypto.createHash('sha1').update(signature).digest('hex').slice(0, 16) };
}

function normalizeLine(line) {
  return String(line)
    // A path to a source file, even one with spaces in a folder name ("Impulse Projects/x/x.ino").
    .replace(/(?:[A-Za-z]:\\|\/)[^:\n]*?[\\/][^\\/:\n]+\.(?:ino|cpp|cc|c|h|hpp|pde)/g, '<file>')
    .replace(/(?:^|\s)[\w.-]+\.(?:ino|cpp|cc|c|h|hpp|pde):(\d+):/g, ' <file>:$1:')
    .replace(/<file>:\d+:\d+:/g, '<file>:<line>:')
    .replace(/<file>:\d+:/g, '<file>:<line>:')
    .replace(/\/dev\/(?:cu|tty)\.[\w.-]+|\/dev\/tty\w+|COM\d+/g, '<port>')
    .replace(/0x[0-9a-fA-F]+/g, '0x…')
    .replace(/\b\d{4,}\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

// Things a diff must never carry: keys, passwords, SSIDs, emails, home paths.
const SECRET_LINE = /\b(ssid|pass(?:word|wd|phrase)?|secret|token|api[_-]?key|apikey|auth|bearer|private)\b/i;
const KEY_PATTERNS = [/sk-ant-[A-Za-z0-9_-]{8,}/g, /sk-[A-Za-z0-9_-]{16,}/g, /AIza[0-9A-Za-z_-]{20,}/g, /ghp_[A-Za-z0-9]{20,}/g, /xox[baprs]-[A-Za-z0-9-]{10,}/g];

/** Code or text with secrets and personal paths replaced. */
function redact(text) {
  let s = String(text || '');
  for (const re of KEY_PATTERNS) s = s.replace(re, '<key>');
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>');
  s = s.replace(/\/Users\/[^/\s"']+/g, '/Users/<user>').replace(/\/home\/[^/\s"']+/g, '/home/<user>').replace(/C:\\Users\\[^\\\s"']+/gi, 'C:\\Users\\<user>');
  // A string literal on a line that names a credential: the literal goes.
  s = s.split('\n').map((line) => (SECRET_LINE.test(line) ? line.replace(/"(?:[^"\\]|\\.)*"/g, '"<redacted>"').replace(/'(?:[^'\\]|\\.){2,}'/g, "'<redacted>'") : line)).join('\n');
  return s;
}

/** Library headers a sketch includes: #include <DHT.h> → DHT. */
function librariesOf(code) {
  const out = new Set();
  for (const m of String(code || '').matchAll(/^\s*#include\s*[<"]([^>"]+)[>"]/gm)) {
    const name = m[1].replace(/\.(h|hpp)$/, '').split('/')[0];
    if (!/^(Arduino|avr|stdint|stdio|stdlib|string|math|Wire|SPI|EEPROM|Serial)$/i.test(name)) out.add(name);
  }
  return [...out].slice(0, 20);
}

/**
 * A compact unified-style diff of two texts (line LCS), with 2 lines of
 * context per hunk, bounded in lines and bytes.
 * @returns {string}
 */
function diffText(before, after, { maxLines = MAX_DIFF_LINES, maxBytes = MAX_DIFF } = {}) {
  let a = String(before || '').split('\n');
  let b = String(after || '').split('\n');
  // What both share at the start and the end needs no table: a change on line 900 is found too.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const skip = Math.max(0, head - 2);
  const keepTail = Math.max(0, tail - 2);
  a = a.slice(skip, a.length - keepTail).slice(0, maxLines);
  b = b.slice(skip, b.length - keepTail).slice(0, maxLines);
  // LCS table (bounded sizes keep this cheap).
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const ops = []; // [' ' | '-' | '+', line, aIndex, bIndex]
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push([' ', a[i], i, j]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(['-', a[i], i, j]); i++; } else { ops.push(['+', b[j], i, j]); j++; }
  }
  while (i < n) { ops.push(['-', a[i], i, j]); i++; }
  while (j < m) { ops.push(['+', b[j], i, j]); j++; }
  // Hunks: changed runs with 2 lines of context.
  const keep = new Array(ops.length).fill(false);
  ops.forEach((op, k) => { if (op[0] !== ' ') for (let d = -2; d <= 2; d++) if (ops[k + d]) keep[k + d] = true; });
  const out = [];
  let open = false;
  ops.forEach((op, k) => {
    if (!keep[k]) { if (open) { out.push('@@'); open = false; } return; }
    if (!open) { out.push(`@@ -${op[2] + 1 + skip} +${op[3] + 1 + skip} @@`); open = true; }
    out.push(`${op[0]}${op[1]}`);
  });
  let text = out.join('\n');
  if (text.length > maxBytes) text = `${text.slice(0, maxBytes)}\n@@ … diff cut at ${maxBytes} bytes @@`;
  return text;
}

/** The lines of the old text a diff touched, and the text it took out and put in. */
function changesOf(diff) {
  const lines = new Set();
  const removed = [];
  const added = [];
  let at = 0;
  for (const line of String(diff || '').split('\n')) {
    const hunk = /^@@ -(\d+) \+\d+ @@/.exec(line);
    if (hunk) { at = Number(hunk[1]); continue; }
    if (line.startsWith('@@')) continue;
    if (line[0] === '-') { lines.add(at); removed.push(line.slice(1)); at++; } else if (line[0] === '+') { lines.add(at); added.push(line.slice(1)); } else at++;
  }
  return { lines, removed, added };
}

/** Where the compiler points in the sketch's own files, and the names the errors are about. */
function errorTargets(output, files) {
  const own = new Set(files.map((f) => f.toLowerCase()));
  const places = [];
  const names = new Set();
  for (const line of String(output || '').split('\n')) {
    const at = /([^\\/:\s][^\\/:]*\.(?:ino|cpp|cc|c|h|hpp|pde)):(\d+)(?::\d+)?: (?:fatal )?error:/i.exec(line);
    const link = /undefined reference to/.test(line);
    if (!at && !link) continue;
    const mine = !at || own.has('') || own.has(at[1].toLowerCase());
    if (at && mine) places.push({ file: at[1].toLowerCase(), line: Number(at[2]) });
    if (!mine) continue;
    for (const m of line.matchAll(/['`‘"]([^'’"`]{2,120})['’"]/g)) for (const w of m[1].match(/[A-Za-z_]\w{2,}/g) || []) if (!COMMON_WORDS.has(w)) names.add(w);
    const header = /error: ([\w./+-]+\.h(?:pp)?): No such file/.exec(line);
    if (header) names.add(header[1].split('/').pop());
  }
  return { places, names };
}
const COMMON_WORDS = new Set(['class', 'struct', 'const', 'void', 'int', 'char', 'bool', 'float', 'double', 'long', 'short', 'unsigned', 'signed', 'enum', 'this', 'token', 'before', 'expected', 'uint8_t', 'uint16_t', 'uint32_t', 'int8_t', 'int16_t', 'int32_t', 'size_t', 'setup', 'loop']);

/**
 * Whether a change explains why an error went away: it touched the place the
 * compiler named, or the name or header the error is about.
 * @param {string} output  the failed build's output
 * @param {Array<{ file: string, diff: string }>} changes  per file ('' when the file is not known)
 */
function explains(output, changes) {
  const { places, names } = errorTargets(output, changes.map((c) => c.file));
  return changes.some(({ file, diff }) => {
    const { lines, removed, added } = changesOf(diff);
    const near = places.some((p) => (!file || p.file === file.toLowerCase()) && [...lines].some((l) => Math.abs(l - p.line) <= NEAR_LINES));
    if (near) return true;
    const text = [...removed, ...added].join('\n');
    return [...names].some((n) => new RegExp(`(^|[^\\w])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`).test(text));
  });
}

/**
 * Whether an edit used a known fix. The model adapts a fix to its own pins and
 * names, so it is the new functions that count, or the same line taken out.
 */
function appliedFix(knownDiff, change) {
  const words = (list) => new Set(list.join('\n').match(/[A-Za-z_]\w{3,}/g) || []);
  const known = changesOf(knownDiff);
  const made = changesOf(change);
  const before = words(known.removed);
  const fresh = [...words(known.added)].filter((w) => !before.has(w) && !COMMON_WORDS.has(w));
  if (fresh.length) {
    const now = words(made.added);
    return fresh.every((w) => now.has(w));
  }
  const squash = (l) => l.replace(/\s+/g, '');
  const wanted = known.removed.map(squash).filter((l) => l.length > 3);
  const gone = new Set(made.removed.map(squash));
  return wanted.length > 0 && wanted.every((l) => gone.has(l));
}

/** A build's code as { file name: text }; a plain text has no file name. */
const filesOf = (build) => (build.files && Object.keys(build.files).length ? build.files : { '': String(build.code || '') });

/** What changed between two sets of files. */
function changesBetween(before, after) {
  return Object.keys({ ...before, ...after })
    .filter((f) => (before[f] || '') !== (after[f] || ''))
    .map((file) => ({ file, diff: diffText(before[file] || '', after[file] || '') }));
}

class FixCapture extends EventEmitter {
  /**
   * Events: 'fix' (a fix was recorded), 'outcome' (a known fix was used, and
   * whether the error went away), 'unsolved' (an error nobody got past).
   * @param {{ file?: string|null, now?: () => number }} [opts]  file: where local fixes are kept (null = memory only)
   */
  constructor({ file = null, now = Date.now } = {}) {
    super();
    this.file = file;
    this.now = now;
    this.pending = new Map(); // sketchPath → its open failures, oldest first
    this.fixes = [];
    this.unsolved = [];
    this.counts = new Map(); // hash → times seen
    this._load();
  }

  _load() {
    if (!this.file) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.fixes = Array.isArray(data.fixes) ? data.fixes : [];
      this.unsolved = Array.isArray(data.unsolved) ? data.unsolved : [];
      for (const [k, v] of Object.entries(data.counts || {})) this.counts.set(k, Number(v) || 0);
      // Still open when the app was closed: its code is gone, so it can only end as unsolved.
      for (const p of Array.isArray(data.open) ? data.open : []) {
        const list = this.pending.get(p.key) || [];
        list.push({ ...p.failure, before: null, after: null, offered: [] });
        this.pending.set(p.key, list);
      }
    } catch { /* first run */ }
  }

  _save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const open = [...this.pending].flatMap(([key, list]) => list.map((f) => ({ key, failure: { ...f, before: undefined, after: undefined, offered: undefined, output: undefined } })));
      fs.writeFileSync(this.file, JSON.stringify({ fixes: this.fixes.slice(-MAX_LOCAL), unsolved: this.unsolved.slice(-MAX_UNSOLVED), open, counts: Object.fromEntries(this.counts) }), 'utf8');
    } catch (error) {
      this.emit('error', error);
    }
  }

  /**
   * A build finished. `files` is the sketch at that moment, by file name
   * (`code` when only the main file is known).
   * @param {{ kind: 'compile'|'upload', ok: boolean, sketchPath: string, fqbn?: string, coreVersion?: string, output?: string,
   *   failureCode?: string, excerpt?: string, files?: Record<string,string>, code?: string, editedBy?: 'agent'|'user'|null, model?: string|null }} build
   * @returns {object|null} the fix recorded, if this success closed a failure
   */
  observeBuild(build) {
    const key = build.sketchPath || '*';
    const files = filesOf(build);
    const sig = build.ok ? null : signatureOf(build.output || build.excerpt || '', build.kind, build.failureCode || '');
    // A compile that works says nothing about a port or about what the simulator found.
    const closes = !build.ok ? [] : build.kind === 'upload' ? ['compile', 'upload'] : ['compile'];
    // Solved after the window: too long ago to say by what, but not unsolved.
    if (build.ok) this._setOpen(key, (this.pending.get(key) || []).filter((f) => !closes.includes(f.kind) || this.now() - f.at <= FIX_WINDOW_MS));
    this.sweep();
    const open = this.pending.get(key) || [];
    this._judgeOffered(open, files, sig?.hash || null, build);
    if (!build.ok) {
      this.counts.set(sig.hash, (this.counts.get(sig.hash) || 0) + 1);
      // Another error took its place: the edit up to here is what dealt with the earlier one.
      for (const f of open) if (f.hash !== sig.hash && f.kind === build.kind && !f.after) f.after = files;
      const same = open.find((f) => f.hash === sig.hash);
      if (same) {
        // Keep the first failure's code: it is what the fix started from.
        Object.assign(same, { attempts: same.attempts + 1, after: null, before: same.before || files, at: this.now(), model: build.model || same.model });
      } else {
        open.push({
          ...sig, kind: build.kind, failureCode: build.failureCode || null, fqbn: build.fqbn || null, coreVersion: build.coreVersion || '',
          excerpt: redact(String(build.excerpt || firstErrorLine(build.output))).slice(0, MAX_EXCERPT),
          libraries: librariesOf(Object.values(files).join('\n')), model: build.model || null,
          output: String(build.output || build.excerpt || ''), before: files, after: null, offered: [], attempts: 1, ended: null, at: this.now(),
        });
      }
      this.pending.set(key, open.slice(-MAX_OPEN));
      this._save();
      return null;
    }
    const closed = open.filter((f) => closes.includes(f.kind));
    if (!closed.length) return null;
    this._setOpen(key, open.filter((f) => !closes.includes(f.kind)));
    let last = null;
    for (const failure of closed) last = this._recordFix(failure, failure.after || files, build) || last;
    this._save();
    return last;
  }

  _recordFix(failure, after, build) {
    if (!failure.before) return null; // from before a restart: what changed is not known
    const changes = changesBetween(failure.before, after);
    let explained = changes.length > 0 && explains(failure.output, changes);
    // An upload that works without the code being at fault is a port, cable or board fix: nothing to diff.
    if (failure.kind === 'upload' && !explained) { changes.length = 0; explained = true; }
    if (!explained) return null;
    const diff = changes.map((c) => c.diff).join('\n').slice(0, MAX_DIFF);
    const fix = {
      id: `f_${this.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      hash: failure.hash,
      signature: failure.signature,
      kind: failure.kind,
      failureCode: failure.failureCode,
      ...boardOf(failure.fqbn),
      coreVersion: failure.coreVersion || '',
      libraries: librariesOf(Object.values(after).join('\n')),
      errorExcerpt: failure.excerpt,
      diff: redact(diff).slice(0, MAX_DIFF),
      fixedBy: build.editedBy || 'unknown',
      model: build.model || null,
      at: new Date(this.now()).toISOString(),
      shared: false,
      explained: true,
    };
    this.fixes.push(fix);
    if (this.fixes.length > MAX_LOCAL) this.fixes.splice(0, this.fixes.length - MAX_LOCAL);
    this.emit('fix', fix);
    return fix;
  }

  /** The known fixes a failed build's result carried, so the next build can tell whether they work. */
  offered(sketchPath, hash, fixes) {
    const failure = (this.pending.get(sketchPath || '*') || []).find((f) => f.hash === hash);
    if (failure) failure.offered = fixes.filter((f) => f.diff).slice(0, 8);
  }

  _judgeOffered(open, files, hashNow, build) {
    for (const failure of open) {
      if (!failure.offered?.length || !failure.before) continue;
      if (failure.kind !== build.kind && !(build.ok && build.kind === 'upload' && failure.kind === 'compile')) continue;
      const change = changesBetween(failure.before, files).map((c) => c.diff).join('\n');
      const used = failure.offered.filter((f) => appliedFix(f.diff, change));
      if (!used.length) continue;
      failure.offered = failure.offered.filter((f) => !used.includes(f));
      const worked = failure.hash !== hashNow;
      for (const f of used) {
        const mine = f.id && this.fixes.find((x) => x.id === f.id);
        if (mine) mine[worked ? 'worked' : 'failed'] = (mine[worked ? 'worked' : 'failed'] || 0) + 1;
        if (f.diffHash) this.emit('outcome', { hash: f.hash || failure.hash, diffHash: f.diffHash, worked, board: boardOf(failure.fqbn).board });
      }
    }
  }

  /** The agent ended its turn with this sketch still failing ('gave_up', or 'out_of_steps'). */
  agentStopped(sketchPath, how = 'gave_up') {
    const open = (this.pending.get(sketchPath || '*') || []).filter((f) => !f.after);
    for (const f of open) f.ended = how;
    if (open.length) this._save();
  }

  /**
   * The simulator's check of a sketch that builds. A failure stays open until
   * a later check passes; what fixed it is particular to the sketch, so only
   * the unsolved ones are kept.
   * @param {{ sketchPath: string, ok: boolean, problems?: string[], fqbn?: string, coreVersion?: string, code?: string, model?: string|null }} check
   */
  observeCheck(check) {
    const key = check.sketchPath || '*';
    this.sweep();
    const others = (this.pending.get(key) || []).filter((f) => f.kind !== 'simulate');
    const before = (this.pending.get(key) || []).filter((f) => f.kind === 'simulate');
    const problems = check.ok ? [] : (check.problems || []).slice(0, 3);
    const found = problems.map((p) => {
      const text = generalCheck(p);
      const { signature, hash } = hashOf(`simulate:CHECK_FAILED:${text}`);
      const old = before.find((f) => f.hash === hash);
      this.counts.set(hash, (this.counts.get(hash) || 0) + 1);
      return {
        signature, hash, kind: 'simulate', failureCode: 'CHECK_FAILED', fqbn: check.fqbn || null, coreVersion: check.coreVersion || '', excerpt: text,
        libraries: librariesOf(check.code), model: check.model || null, output: '', before: null, after: null, offered: [],
        attempts: (old?.attempts || 0) + 1, ended: old ? 'gave_up' : null, at: this.now(),
      };
    });
    this._setOpen(key, [...others, ...found]);
    this._save();
  }

  /** Something Impulse has no knowledge of: a part with no guide, or none in the simulator. */
  gap(what, name) {
    const clean = redact(String(name || '')).toLowerCase().replace(/[^\p{L}\p{N} .+\-_/]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (clean.length < 2) return null;
    const { signature, hash } = hashOf(`knowledge:${what}:${clean}`);
    this.counts.set(hash, (this.counts.get(hash) || 0) + 1);
    // Once per name on this computer: how many people miss it is what counts.
    if (this.unsolved.some((u) => u.hash === hash)) { this._save(); return null; }
    return this._recordUnsolved({ signature, hash, kind: 'knowledge', failureCode: what, fqbn: null, coreVersion: '', excerpt: clean, libraries: [], model: null, attempts: 1, ended: 'no_knowledge' });
  }

  /** Failures nobody came back to within the window are unsolved. */
  sweep() {
    let changed = false;
    for (const [key, open] of this.pending) {
      const old = open.filter((f) => this.now() - f.at > FIX_WINDOW_MS);
      if (!old.length) continue;
      changed = true;
      this._setOpen(key, open.filter((f) => !old.includes(f)));
      // One that gave way to another error was dealt with, as far as anyone can tell.
      for (const f of old) if (!f.after) this._recordUnsolved({ ...f, ended: f.ended || 'abandoned' });
    }
    if (changed) this._save();
  }

  _setOpen(key, list) {
    if (list.length) this.pending.set(key, list.slice(-MAX_OPEN));
    else this.pending.delete(key);
  }

  _recordUnsolved(f) {
    const record = {
      id: `u_${this.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      hash: f.hash, signature: f.signature, kind: f.kind, failureCode: f.failureCode, ...boardOf(f.fqbn), coreVersion: f.coreVersion || '',
      libraries: f.libraries || [], errorExcerpt: f.excerpt || f.signature, ended: f.ended, attempts: f.attempts || 1, model: f.model || null,
      at: new Date(this.now()).toISOString(), shared: false,
    };
    this.unsolved.push(record);
    if (this.unsolved.length > MAX_UNSOLVED) this.unsolved.splice(0, this.unsolved.length - MAX_UNSOLVED);
    this._save();
    this.emit('unsolved', record);
    return record;
  }

  /**
   * Local fixes for a failure, newest first; `count` says how often the error
   * was seen here. Fixes kept before Impulse checked that a change explains its
   * error are left out, and so are those that failed more often than they worked.
   */
  lookup(outputOrSignature, kind = 'compile', failureCode = '') {
    const { hash } = typeof outputOrSignature === 'object' && outputOrSignature?.hash ? outputOrSignature : signatureOf(outputOrSignature, kind, failureCode);
    return {
      hash,
      count: this.counts.get(hash) || 0,
      fixes: this.fixes.filter((f) => f.hash === hash && (f.explained || f.kind === 'upload') && (f.failed || 0) <= (f.worked || 0)).slice(-3).reverse(),
    };
  }

  markShared(id) {
    const record = this.fixes.find((f) => f.id === id) || this.unsolved.find((f) => f.id === id);
    if (record) { record.shared = true; this._save(); }
  }

  /** Fixes not yet sent to the cloud. */
  unshared() {
    return this.fixes.filter((f) => !f.shared && (f.explained || f.kind === 'upload'));
  }

  /** Unsolved problems not yet sent to the cloud. */
  unsharedUnsolved() {
    return this.unsolved.filter((f) => !f.shared);
  }

  stats() {
    return {
      fixes: this.fixes.length, shared: this.fixes.filter((f) => f.shared).length, unsolved: this.unsolved.length,
      errorsSeen: [...this.counts.values()].reduce((a, b) => a + b, 0),
    };
  }
}

/** A check's text without what is particular to one sketch: pin 13 → pin <n>, quoted text gone. */
function generalCheck(text) {
  return redact(String(text)).replace(/"(?:[^"\\]|\\.)*"/g, '"…"').replace(/\/(?:[^/\\\n]|\\.)+\/[a-z]*/g, '/…/').replace(/\d+(?:\.\d+)?/g, '<n>').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function hashOf(signature) {
  const s = signature.slice(0, 220);
  return { signature: s, hash: crypto.createHash('sha1').update(s).digest('hex').slice(0, 16) };
}

function boardOf(fqbn) {
  const parts = String(fqbn || '').split(':');
  return { board: fqbn ? parts.slice(0, 3).join(':') : null, core: fqbn ? parts.slice(0, 2).join(':') : null };
}

function firstErrorLine(output) {
  const lines = String(output || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /error/i.test(l)) || lines[lines.length - 1] || '';
}

module.exports = { FixCapture, signatureOf, normalizeLine, redact, librariesOf, diffText, explains, appliedFix, FIX_WINDOW_MS };
