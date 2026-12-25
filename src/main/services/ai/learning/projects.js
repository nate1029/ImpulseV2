/**
 * Finished projects: a sketch the agent wrote whose checks passed in the
 * simulator, with what was asked for. The same request on the same kind of
 * board starts from it instead of from nothing.
 *
 * Kept on this computer. Only with the person's yes (a switch, off by default)
 * are they sent to Impulse Cloud, and nobody else is offered one before an
 * admin has read and approved it.
 * @module main/services/ai/learning/projects
 */
const fs = require('fs');
const path = require('path');
const { componentsNamedIn, familyKey } = require('../knowledge/components');
const { redact, librariesOf } = require('./fixCapture');

const MAX_KEPT = 100;
const MAX_SKETCH = 12 * 1024;
const MAX_TASK = 400;
const CLOUD_MS = 1500;
const COMMON = new Set('a an the and or to of on in it is my me i with for from that this then when make build create write please want would like need using use can you show code sketch project arduino board'.split(' '));

const wordsOf = (text) => new Set((String(text).toLowerCase().match(/[a-z0-9]+/g) || []).map((w) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, '') : w)).filter((w) => !COMMON.has(w)));
const partsOf = (text) => componentsNamedIn(text, { max: 12 }).map((c) => c.id).sort().join();
const major = (v) => String(v || '').split('.')[0];

/** How much two requests ask for the same thing, 0–1; 0 when they name different parts. */
function sameTask(a, b) {
  if (partsOf(a) !== partsOf(b)) return 0;
  const x = wordsOf(a);
  const y = wordsOf(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(1, new Set([...x, ...y]).size);
}
// ponytail: word overlap, not meaning. A miss costs nothing (the agent writes the sketch as before); a wrong match would.
const SAME = 0.6;

class FinishedProjects {
  /** @param {{ file?: string|null, cloud?: object|null, shareOn?: () => boolean, now?: () => number }} [opts] */
  constructor({ file = null, cloud = null, shareOn = () => false, now = Date.now } = {}) {
    Object.assign(this, { file, cloud, shareOn, now });
    this.asked = new Map(); // sketchPath → what was asked for, from its first message on
    this.kept = [];
    try { this.kept = JSON.parse(fs.readFileSync(file, 'utf8')).projects || []; } catch { /* first run */ }
  }

  _save() {
    if (!this.file) return;
    try { fs.writeFileSync(this.file, JSON.stringify({ projects: this.kept }), 'utf8'); } catch { /* kept for this run */ }
  }

  _online() { return this.shareOn() && !!this.cloud?.status().signedIn; }

  /** A request for the open sketch. Only a sketch followed from its first message can say what it does. */
  request(sketchPath, text, { first }) {
    if (!sketchPath) return;
    if (first) this.asked.set(sketchPath, [text]);
    else this.asked.get(sketchPath)?.push(text);
  }

  /** The simulator's checks passed: keep the sketch, the newest version of each. */
  finished({ sketchPath, files, fqbn, coreVersion, checks }) {
    const asked = this.asked.get(sketchPath);
    const names = Object.keys(files || {});
    // One file, and something was really checked: a sketch with no checks passes them all.
    if (!asked || !(checks > 0) || names.length !== 1) return null;
    const sketch = files[names[0]];
    if (!sketch.trim() || sketch.length > MAX_SKETCH) return null;
    const project = {
      id: `p_${this.now().toString(36)}`, sketchPath, task: asked.join('. Then: ').slice(0, MAX_TASK), sketch,
      board: String(fqbn || '').split(':').slice(0, 3).join(':'), coreVersion: coreVersion || '', at: new Date(this.now()).toISOString(), shared: false,
    };
    this.kept = [...this.kept.filter((p) => p.sketchPath !== sketchPath), project].slice(-MAX_KEPT);
    this._save();
    this._share(project);
    return project;
  }

  async _share(p) {
    if (!this._online()) return;
    const res = await this.cloud.shareProject({
      task: redact(p.task), sketch: redact(p.sketch), board: p.board, core: p.board.split(':').slice(0, 2).join(':'), coreVersion: p.coreVersion, libraries: librariesOf(p.sketch), proof: 'simulated',
    }).catch(() => null);
    if (res?.ok && res.data?.stored) { p.shared = true; this._save(); }
  }

  /**
   * A finished project that does what `task` asks for on this kind of board, or null.
   * This computer's first; other people's (approved ones) only when sharing is on.
   */
  async like(task, { fqbn = '', coreVersion = '' } = {}) {
    if (!String(task || '').trim() || !fqbn) return null;
    const board = fqbn.split(':').slice(0, 3).join(':');
    const fits = (p) => familyKey(p.board) === familyKey(board) && (!coreVersion || !p.coreVersion || major(coreVersion) === major(p.coreVersion));
    const best = this.kept.filter(fits)
      .map((p) => ({ p, score: sameTask(task, p.task) + (p.board === board ? 0.01 : 0) }))
      .sort((a, b) => b.score - a.score || b.p.at.localeCompare(a.p.at))[0];
    if (best && best.score >= SAME) return { ...best.p, from: 'this computer' };
    if (!this._online()) return null;
    const res = await Promise.race([
      this.cloud.projectsLike(redact(task).slice(0, MAX_TASK), board).catch(() => null),
      new Promise((resolve) => { setTimeout(() => resolve(null), CLOUD_MS).unref?.(); }),
    ]);
    const shared = (res?.data?.recipes || []).find((p) => p.sketch && p.sketch.length <= MAX_SKETCH && fits({ ...p, board: p.board || '' }) && partsOf(p.task) === partsOf(task));
    return shared ? { ...shared, from: 'another Impulse user, read and approved by Impulse' } : null;
  }
}

/** A new sketch nobody wrote in yet: empty setup() and loop(), or nothing at all. */
function isBlankSketch(code) {
  return /^(?:voidsetup\(\)\{\}voidloop\(\)\{\})?$/.test(String(code).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').replace(/\(\s*void\s*\)/g, '()').replace(/\s+/g, ''));
}

/** What the model is told about it. */
function projectBlock(p, fqbn) {
  const same = String(fqbn).startsWith(p.board);
  return `[A PROJECT THAT WORKED] "${p.task}" was built before (${p.from}) and passed its checks in Impulse's simulator on ${p.board}${p.coreVersion ? `, core ${p.coreVersion}` : ''}. If it does what is asked now, call use_finished_project to put it in the editor, then change only what differs with edit_code${same ? '' : ' (another board: check the pins)'}. If it does not fit, ignore it and write the sketch as usual.\n\`\`\`cpp\n${p.sketch}\n\`\`\``;
}

module.exports = { FinishedProjects, isBlankSketch, projectBlock };
