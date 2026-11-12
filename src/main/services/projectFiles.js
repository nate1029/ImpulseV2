/**
 * The project the agent works in: the folder of the open sketch.
 *
 * Disk is the truth for every file except the one open in the editor, which
 * is read from and written through the editor, so typing that has not been
 * saved yet is never lost and the user watches the change arrive. The window
 * tells the main process which file the editor shows (uiState.editorPath);
 * before that existed, "save the editor to the sketch" wrote a header over
 * the .ino whenever the header's tab was in front.
 *
 * Every write is remembered under the current checkpoint (one per user
 * message), so "put the code back" restores every file the agent touched.
 * @module main/services/projectFiles
 */
const path = require('path');
const fsp = require('fs').promises;

/** What the agent may read and write: sketch sources and the files that belong with them (as in fileHandlers). */
const SOURCE = /\.(ino|pde|cpp|c|h|hpp|txt|md|json|csv|properties)$/i;
const SKIP_DIRS = new Set(['build', 'node_modules']);
const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 200;
const MAX_DEPTH = 3;
const MAX_CHECKPOINTS = 20;

const same = (a, b) => {
  if (!a || !b) return false;
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
};

/** An Error with a code the tools turn into a message for the model. */
function refused(message, code = 'REFUSED') {
  const err = new Error(message);
  err.code = code;
  return err;
}

class ProjectFiles {
  /**
   * @param {object} opts
   * @param {object} opts.uiState  shared with the window: editorCode, editorPath, editorRev, currentSketchPath, lastEditBy
   * @param {(p: string, o?: { write?: boolean }) => { valid: boolean, resolved: string, error?: string }} opts.validatePath
   * @param {(p: string) => string|null} [opts.projectRoot]  the PlatformIO project a path belongs to, or null
   * @param {(channel: string, ...args: any[]) => void} [opts.send]  to the window
   * @param {(p: string) => Promise<void>} [opts.trash]  how a file the agent created is removed on revert
   */
  constructor({ uiState, validatePath, projectRoot = () => null, send = () => {}, trash = null }) {
    this.uiState = uiState;
    this.validatePath = validatePath;
    this.projectRoot = projectRoot;
    this.send = send;
    this.trash = trash || ((p) => fsp.rm(p, { force: true }));
    /** id -> Map(path -> { path, prior: string|null }) ; prior null: the file did not exist. */
    this.checkpoints = new Map();
    this.current = null;
    this._reverting = false;
  }

  /** The folder the open sketch lives in (the PlatformIO project for one), or null with nothing open. */
  root() {
    const anchor = this.uiState.currentSketchPath || this.uiState.editorPath;
    if (!anchor) return null;
    return this.projectRoot(anchor) || path.dirname(anchor);
  }

  /** `p` as the model names it: relative to the sketch folder, with forward slashes. */
  relative(p) {
    const root = this.root();
    return root ? path.relative(root, p).split(path.sep).join('/') : path.basename(p);
  }

  /**
   * Where `file` is. No `file` means the file open in the editor. A named file
   * must be a source file inside the sketch folder, in a folder the user opened.
   * @returns {{ path: string, file: string, active: boolean }}
   */
  resolve(file, { write = false } = {}) {
    if (file === undefined || file === null || file === '') {
      const open = this.uiState.editorPath;
      if (!open) throw refused('No file is open in the editor. Ask the user to open or create a sketch.', 'NO_FILE_OPEN');
      return { path: open, file: this.relative(open), active: true };
    }
    if (typeof file !== 'string' || file.includes('\0')) throw refused('file must be a file name such as "sensors.h".', 'BAD_PATH');
    const root = this.root();
    if (!root) throw refused('No sketch is open, so there is no folder to work in. Ask the user to open or create a sketch.', 'NO_FILE_OPEN');
    const target = path.resolve(root, file);
    const rel = path.relative(root, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw refused(`"${file}" is outside the sketch folder. Use a path inside it, such as "sensors.h" or "src/driver.cpp".`, 'OUTSIDE');
    if (rel.split(path.sep).some((part) => part.startsWith('.'))) throw refused(`"${file}" is a hidden file or folder; the agent leaves those alone.`, 'BAD_PATH');
    if (!SOURCE.test(target)) throw refused(`"${file}" is not a sketch file. The agent works with .ino, .cpp, .c, .h, .hpp, .txt, .md, .json, .csv and .properties files.`, 'BAD_TYPE');
    const check = this.validatePath(target, { write });
    if (!check.valid) throw refused(check.error || `"${file}" cannot be ${write ? 'written' : 'read'}.`, 'DENIED');
    return { path: target, file: rel.split(path.sep).join('/'), active: same(target, this.uiState.editorPath) };
  }

  /**
   * The source files of the sketch folder (the sketch first), a few levels deep.
   * @returns {Promise<{ file: string, bytes: number, open: boolean }[]>}
   */
  async list() {
    const root = this.root();
    if (!root) return [];
    const found = [];
    const walk = async (dir, depth) => {
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (found.length >= MAX_FILES) return;
        if (e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (depth < MAX_DEPTH && !SKIP_DIRS.has(e.name)) await walk(full, depth + 1);
        } else if (SOURCE.test(e.name)) {
          const stat = await fsp.stat(full).catch(() => null);
          found.push({ file: path.relative(root, full).split(path.sep).join('/'), bytes: stat?.size ?? 0, open: same(full, this.uiState.editorPath) });
        }
      }
    };
    await walk(root, 0);
    const sketch = this.uiState.currentSketchPath ? this.relative(this.uiState.currentSketchPath) : null;
    return found.sort((a, b) => (b.file === sketch) - (a.file === sketch));
  }

  /**
   * A file's text: the editor's for the open file, the disk's for any other.
   * @returns {Promise<{ file: string, path: string, code: string, active: boolean, rev: number|null }>}
   */
  async read(file) {
    const at = this.resolve(file);
    if (at.active) return { ...at, code: this.uiState.editorCode || '', rev: this.uiState.editorRev || 0 };
    const stat = await fsp.stat(at.path).catch(() => null);
    if (!stat) throw refused(`${at.file} does not exist in the sketch folder. list_files shows what does.`, 'NOT_FOUND');
    if (stat.size > MAX_FILE_BYTES) throw refused(`${at.file} is too large to read here (${Math.round(stat.size / 1024)} KB).`, 'TOO_LARGE');
    return { ...at, code: await fsp.readFile(at.path, 'utf8'), rev: null };
  }

  /**
   * Write a file. The open file goes through the editor (rejected with
   * STALE_EDITOR when `expectedRev` is given and the user typed since it was
   * read); any other file is written to disk and the window is told.
   * @returns {Promise<{ file: string, path: string, active: boolean, created: boolean }>}
   */
  async write(file, code, { expectedRev = null } = {}) {
    if (typeof code !== 'string') throw refused('code must be text.', 'BAD_CODE');
    if (Buffer.byteLength(code, 'utf8') > MAX_FILE_BYTES) throw refused('That is too much for one file.', 'TOO_LARGE');
    const at = this.resolve(file, { write: true });
    if (at.active) {
      if (expectedRev != null && expectedRev !== (this.uiState.editorRev || 0)) {
        const err = refused('Editor changed while the tool was working.', 'STALE_EDITOR');
        err.currentRev = this.uiState.editorRev || 0;
        throw err;
      }
      this._remember(at.path, this.uiState.editorCode || '');
      this._setEditor(at.path, code);
      return { ...at, created: false };
    }
    const prior = await fsp.readFile(at.path, 'utf8').catch(() => null);
    this._remember(at.path, prior);
    await fsp.mkdir(path.dirname(at.path), { recursive: true });
    await fsp.writeFile(at.path, code, 'utf8');
    this.send('project:file-changed', { path: at.path, content: code, created: prior === null });
    return { ...at, created: prior === null };
  }

  /** Put `code` in the editor as the agent's edit (the window echoes it back). */
  _setEditor(filePath, code) {
    this.uiState.editorCode = code;
    this.uiState.editorRev = (this.uiState.editorRev || 0) + 1;
    this.uiState.lastEditBy = 'agent-pending';
    this.send('ui:set-editor-code', code, filePath);
  }

  /**
   * Save the editor to the file it shows (never to another file).
   * @returns {Promise<string>} the path saved
   */
  async saveActive() {
    const open = this.uiState.editorPath;
    if (!open) throw refused('No file is open to save.', 'NO_FILE_OPEN');
    const check = this.validatePath(open, { write: true });
    if (!check.valid) throw refused(check.error, 'DENIED');
    // An empty editor is never written over a file (a window that has not shown its code yet).
    if (this.uiState.editorCode) await fsp.writeFile(check.resolved, this.uiState.editorCode, 'utf8');
    return check.resolved;
  }

  // ==================== Checkpoints ====================

  /** A user message was sent: what the agent writes from now on can be put back under `id`. */
  beginCheckpoint(id) {
    if (typeof id !== 'string' || !id) return;
    this.checkpoints.delete(id);
    this.checkpoints.set(id, new Map());
    this.current = id;
    while (this.checkpoints.size > MAX_CHECKPOINTS) this.checkpoints.delete(this.checkpoints.keys().next().value);
  }

  /** Keep what a file held before the agent's first write to it under this checkpoint. */
  _remember(filePath, prior) {
    if (this._reverting) return;
    const files = this.current ? this.checkpoints.get(this.current) : null;
    const key = process.platform === 'win32' ? filePath.toLowerCase() : filePath;
    if (files && !files.has(key)) files.set(key, { path: filePath, prior });
  }

  /**
   * Put every file the agent wrote under checkpoint `id` back as it was; a
   * file the agent created is removed.
   * @returns {Promise<{ success: boolean, files: string[], code?: string }>}
   */
  async revert(id) {
    const files = this.checkpoints.get(id);
    if (!files) return { success: false, code: 'UNKNOWN', files: [] };
    const restored = [];
    this._reverting = true;
    try {
      for (const { path: filePath, prior } of files.values()) {
        const check = this.validatePath(filePath, { write: true });
        if (!check.valid) continue;
        if (prior === null) {
          // No Trash on this system: the file is still the agent's, so it goes.
          await this.trash(filePath).catch(() => fsp.rm(filePath, { force: true }).catch(() => {}));
          this.send('project:file-changed', { path: filePath, removed: true });
        } else {
          await fsp.writeFile(filePath, prior, 'utf8');
          if (same(filePath, this.uiState.editorPath)) this._setEditor(filePath, prior);
          else this.send('project:file-changed', { path: filePath, content: prior, created: false });
        }
        restored.push(this.relative(filePath));
      }
    } finally {
      this._reverting = false;
    }
    this.checkpoints.delete(id);
    if (this.current === id) this.current = null;
    return { success: true, files: restored };
  }
}

module.exports = { ProjectFiles, SOURCE };
