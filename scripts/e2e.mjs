// End-to-end test of the main flows in the built app, plus an accessibility
// audit (axe-core) of the main screens in both themes. The agent is a stand-in,
// so no model is called. Runs with a throwaway
// profile and sketchbook. Requires `npm run build:renderer`; the compile and
// run steps need arduino-cli with the AVR core (they are skipped without it).
// Linux CI: run under xvfb (`xvfb-run -a node scripts/e2e.mjs`).

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electron = (await import('electron')).default;
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const PORT = 9398;
const INSPECT_PORT = 9397;
await assertPortFree(PORT);
await assertPortFree(INSPECT_PORT);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-e2e-'));
const profile = path.join(temp, 'profile');
const sketchbook = path.join(temp, 'sketchbook');
fs.mkdirSync(sketchbook, { recursive: true });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const problems = [];
const passed = [];
const skipped = [];

function hasAvrToolchain() {
  try {
    const out = execFileSync('arduino-cli', ['core', 'list'], { stdio: 'pipe' }).toString();
    return out.includes('arduino:avr');
  } catch {
    return false;
  }
}

/** Fail fast when a debugging port is taken: the test would drive whatever app holds it. */
async function assertPortFree(port) {
  const free = await new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
  if (!free) {
    console.error(`Port ${port} is in use (another Impulse or Chrome debugging session?). Close it and run again.`);
    process.exit(2);
  }
}
const args = [root, `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT_PORT}`, `--user-data-dir=${profile}`,
  // The audits wait for animations, which stand still in a window behind others.
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'];
if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu');
// The example is written into a throwaway sketchbook, never the real one.
// Git reads a throwaway config, so commits never use (or change) the user's own identity.
// The tests never talk to the live Impulse Cloud: no cloud unless one is given.
const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '1', IMPULSE_HIDE_DOCK: '1', ARDUINO_DIRECTORIES_USER: sketchbook,
  IMPULSE_CLOUD_URL: process.env.IMPULSE_CLOUD_URL || 'off',
  GIT_CONFIG_GLOBAL: path.join(temp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
const app = spawn(electron, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
let mainOutput = '';
app.stdout.on('data', d => { mainOutput += d; });
app.stderr.on('data', d => { mainOutput += d; });

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find(t => t.type === 'page' && !t.url.startsWith('devtools://'));
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('App did not expose a debuggable window within 30 s');
}

/** Evaluate an expression in the main process. */
async function inMain(expression) {
  const list = await (await fetch(`http://127.0.0.1:${INSPECT_PORT}/json/list`)).json();
  const ws = new WebSocket(list[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const done = new Promise(r => { ws.onmessage = r; });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }));
  await done;
  ws.close();
}

/** Choose an application-menu item, exactly as clicking it does. */
const menu = (action) => inMain(`process.mainModule.require('electron').BrowserWindow.getAllWindows()[0].webContents.send('menu:action', ${JSON.stringify(action)})`);

/** Grant the app access to a folder, as choosing it in the open dialog does. */
const approve = (dir) => inMain(`process.mainModule.require(${JSON.stringify(path.join(root, 'src/main/utils/pathValidator.js'))}).approveDirectory(${JSON.stringify(dir)})`);

let exitCode = 1;
try {
  const ws = new WebSocket(await connect());
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') problems.push(`exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(`console.error: ${m.params.args.map(a => a.value ?? a.description).join(' ')}`);
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluation failed');
    return r.result?.result?.value;
  };
  const waitFor = async (expression, timeoutMs, what) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await evaluate(expression)) return true;
      await sleep(250);
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  const step = async (name, fn) => {
    try {
      await fn();
      passed.push(name);
    } catch (err) {
      problems.push(`${name}: ${err.message}`);
    }
  };
  // Serious and critical axe findings fail the run. CodeMirror 5 scrolls
  // through its hidden input, so its scroller is excluded from that one rule.
  const audit = async (label) => {
    await evaluate(`if (!window.axe) { ${axeSource} }`);
    // A menu or dialog still fading in is translucent, and on a busy machine the
    // audit can land mid-animation and report a contrast failure that is not
    // there. Let finite animations finish first (the LED pulses never do).
    await evaluate(`Promise.all(document.getAnimations().filter(a => a.effect?.getTiming?.().iterations !== Infinity).map(a => a.finished.catch(() => {})))`);
    // The rolling ideas start a new move on their own clock, also during the audit;
    // they have the colour of the hint below the box, which is checked.
    const found = await evaluate(`axe.run({ exclude: [['.CodeMirror-scroll'], ['.v-ideas']] }, { resultTypes: ['violations'] })
      .then(r => r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
      .map(v => v.id + ' (' + v.nodes.length + '): ' + v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(', ')))`);
    if (found.length) throw new Error(`accessibility issues on ${label}: ${found.join('; ')}`);
  };

  await send('Runtime.enable');
  await waitFor(`!!document.querySelector('.v-empty') && !!window.simManager`, 30000, 'the UI');
  // A machine without the Arduino tools sees the setup dialog first.
  if (await evaluate(`!!document.querySelector('.setup-dialog')`)) await evaluate(`document.querySelector('.setup-dialog [data-act=later]').click()`);
  await sleep(1500);

  await waitFor(`!!document.querySelector('.v-empty .v-launch-row')`, 10000, 'the start screen');
  await step('the start screen is accessible (dark)', () => audit('the start screen'));

  await step('the menus open, close and are accessible', async () => {
    const esc = () => evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); !document.querySelector('.v-pop, .v-overlay')`);
    for (const [sel, what] of [['.v-icon-btn[aria-label="Add to your project"]', 'add'], ['.v-board-chip', 'board'], ['.v-folder-chip', 'folder'], ['.v-icon-btn[aria-label=Settings]', 'settings']]) {
      await evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
      await waitFor(`!!document.querySelector('.v-pop [role=menu] .v-item')`, 2000, `the ${what} menu`);
      await audit(`the ${what} menu`);
      if (!await esc()) throw new Error(`Escape didn't close the ${what} menu`);
    }
  });

  await step('the sign-in dialog of a build without a cloud address is accessible', async () => {
    await evaluate(`document.querySelector('.v-me').click()`);
    await waitFor(`!!document.querySelector('.v-pop .v-item')`, 2000, 'the account menu');
    await evaluate(`document.querySelector('.v-pop .v-item').click()`);
    await waitFor(`!!document.querySelector('.v-dialog')`, 2000, 'the sign-in dialog');
    if (!/no Impulse Cloud address/.test(await evaluate(`document.querySelector('.v-dialog').textContent`))) throw new Error('the dialog should offer an own API key: this build has no cloud address');
    await audit('the sign-in dialog');
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await waitFor(`!document.querySelector('.v-overlay')`, 2000, 'the dialog to close');
  });

  await step('the side panel shows the simulator, the serial monitor and the code', async () => {
    await evaluate(`document.querySelector('.v-icon-btn[aria-label=Simulator]').click()`);
    await waitFor(`!document.querySelector('.v-bench').hidden && !!document.querySelector('#vPane-sim #simPanel') && window.simManager.visible`, 3000, 'the simulator in the side panel');
    await audit('the side panel with the simulator');
    await evaluate(`document.getElementById('vTab-serial').click()`);
    await waitFor(`!document.getElementById('vPane-serial').hidden`, 2000, 'the serial pane');
    await audit('the side panel with the serial monitor');
    await evaluate(`document.getElementById('vTab-code').click()`);
    await waitFor(`!document.getElementById('vPane-code').hidden`, 2000, 'the code pane');
    await evaluate(`document.querySelector('.v-bench-head .v-icon-btn[aria-label="Close the panel"]').click()`);
    await waitFor(`document.querySelector('.v-bench').hidden && !!document.querySelector('#simView #simPanel')`, 2000, 'the panel to close');
  });

  await step('Build and Learn are the two modes, and the choice is remembered', async () => {
    const modes = await evaluate(`[...document.querySelectorAll('.v-composer .v-switch button')].map(b => b.textContent.trim() + (b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true' ? '*' : '')).join()`);
    if (modes !== 'Build*,Learn') throw new Error(`the composer shows ${modes}`);
    await evaluate(`[...document.querySelectorAll('.v-composer .v-switch button')][1].click()`);
    if (await evaluate(`window.impulse.ai.info().mode + ' ' + JSON.parse(localStorage.getItem('arduino-ide-ai-prefs')).mode`) !== 'learn learn') throw new Error('Learn was not kept');
    await audit('the composer in Learn');
    await evaluate(`[...document.querySelectorAll('.v-composer .v-switch button')][0].click()`);
  });

  await step('the start screen in the light theme is accessible', async () => {
    await evaluate(`window.impulse.theme.toggle()`);
    await waitFor(`document.documentElement.dataset.theme === 'light'`, 2000, 'the light theme');
    await sleep(300);
    await audit('the start screen (light)');
    await evaluate(`window.impulse.theme.toggle()`);
    await waitFor(`document.documentElement.dataset.theme === 'dark'`, 2000, 'the dark theme');
  });

  await step('examples gallery opens and is accessible', async () => {
    await evaluate(`window.impulse.showSimulator()`);
    await waitFor(`window.simManager.visible`, 5000, 'the simulator');
    await evaluate(`document.getElementById('simExamplesBtn').click()`);
    await waitFor(`document.querySelectorAll('.sim-gallery-card').length >= 30`, 5000, 'the examples');
    await audit('the examples gallery');
  });

  await step('part picker search works and is accessible', async () => {
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await evaluate(`document.getElementById('simAddBtn').click()`);
    await evaluate(`(() => { const s = document.querySelector('.sim-picker-input'); s.value = 'servo'; s.dispatchEvent(new Event('input')); })()`);
    await waitFor(`!!document.querySelector('.sim-picker-input').getAttribute('aria-activedescendant')`, 3000, 'search results');
    await audit('the part picker');
    await evaluate(`document.querySelector('.sim-picker-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  });

  await step('the card of an empty circuit never lies on the board', async () => {
    // As after Stop: the card comes back while the panel below is open.
    const covered = `(() => { const m = window.simManager; m.fit(); m.building = true; m._updateEmpty(); m._foldPane(false); return new Promise((r) => setTimeout(() => {
      m.building = false; m._updateEmpty();
      const card = document.querySelector('.sim-empty-card').getBoundingClientRect(), board = document.querySelector('.sim-part').getBoundingClientRect();
      m._foldPane(true);
      r(!card.height ? 'no card' : card.top < board.bottom - 2 ? 'covered' : 'free');
    }, 300)); })()`;
    const got = await evaluate(covered);
    if (got !== 'free') throw new Error(`the board is ${got}`);
  });

  if (hasAvrToolchain()) {
    await step('an example opens, compiles, runs and reacts to its button', async () => {
      await evaluate(`document.getElementById('simExamplesBtn').click()`);
      await waitFor(`!!document.querySelector('.sim-gallery-card')`, 5000, 'the gallery');
      await evaluate(`(() => { const c = [...document.querySelectorAll('.sim-gallery-card')].find(c => /Button and LED/.test(c.textContent)); c.click(); [...document.querySelectorAll('.sim-overlay button')].find(b => /Open example/.test(b.textContent)).click(); })()`);
      await waitFor(`window.state.openFiles.some(f => /button\\.ino$/.test(f.path))`, 15000, 'the example sketch');
      if (!fs.existsSync(path.join(sketchbook, 'Impulse Examples', 'button', 'diagram.json'))) throw new Error('the example was not written to the sketchbook');
      await evaluate(`window.impulse.showSimulator(); document.getElementById('simPlayBtn').click()`);
      await waitFor(`window.simManager.running`, 120000, 'the simulation to start');
      await sleep(500);
      const shown = (id) => `document.getElementById('${id}').offsetParent !== null`;
      if (!await evaluate(`${shown('simStopBtn')} && !(${shown('simPlayBtn')})`)) throw new Error('Stop did not take the place of Run');
      if (!await evaluate(`document.getElementById('simSerialPane').classList.contains('folded')`)) throw new Error('the panel opened although the sketch has printed nothing');
      await evaluate(`window.simManager.engine.behaviorOf('btn1').set(true)`);
      await waitFor(`/Pressed/.test(window.simManager.serialOut.textContent) && window.simManager.canvas.getPart('led1').el.value === true`, 5000, '"Pressed" and the LED on');
      if (!await evaluate(shown('simSerialOut'))) throw new Error('the panel stayed folded although the sketch printed something');
      await evaluate(`window.simManager.engine.behaviorOf('btn1').set(false)`);
      await waitFor(`/Released/.test(window.simManager.serialOut.textContent) && window.simManager.canvas.getPart('led1').el.value === false`, 5000, '"Released" and the LED off');
      await evaluate(`document.getElementById('simStopBtn').click()`);
      await evaluate(`document.querySelector('.sim-pane-tab[data-pane="checks"]').click()`);
      await waitFor(`/No wiring problems found/.test(document.getElementById('simChecksPane').textContent)`, 3000, 'a clean circuit check');
      await audit('the simulator with an example');
    });

  } else {
    skipped.push('compile and run an example (arduino-cli with the AVR core is not installed)');
  }

  await step('saving a multi-file sketch writes each tab to its own file', async () => {
    const dir = path.join(sketchbook, 'tabs');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'tabs.ino'), '#include "helper.h"\nvoid setup() {}\nvoid loop() {}\n');
    fs.writeFileSync(path.join(dir, 'helper.h'), 'int helper();\n');
    await approve(dir);
    const open = (file) => `window.impulse.openSketch(null, ${JSON.stringify(path.join(dir, file))})`;
    const type = (text) => `window.state.editor.replaceRange(${JSON.stringify(text)}, { line: 0, ch: 0 }, undefined, '+input')`;
    await evaluate(`(async () => { await ${open('tabs.ino')}; ${type('// sketch edit\n')}; await ${open('helper.h')}; ${type('// header edit\n')}; })()`);
    if (!await evaluate(`window.saveActiveFile()`)) throw new Error('saving failed');
    const ino = fs.readFileSync(path.join(dir, 'tabs.ino'), 'utf8');
    const header = fs.readFileSync(path.join(dir, 'helper.h'), 'utf8');
    if (ino !== '// sketch edit\n#include "helper.h"\nvoid setup() {}\nvoid loop() {}\n') throw new Error(`tabs.ino on disk: ${JSON.stringify(ino)}`);
    if (header !== '// header edit\nint helper();\n') throw new Error(`helper.h on disk: ${JSON.stringify(header)}`);
  });

  await step('the agent reads, writes and reverts the files of a sketch, each in its own file', async () => {
    const dir = path.join(sketchbook, 'agentfiles');
    fs.mkdirSync(dir, { recursive: true });
    const INO = '#include "helper.h"\nvoid setup() {}\nvoid loop() {}\n';
    const HEADER = 'int helper();\n';
    fs.writeFileSync(path.join(dir, 'agentfiles.ino'), INO);
    fs.writeFileSync(path.join(dir, 'helper.h'), HEADER);
    await approve(dir);
    const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
    const tool = async (name, args = {}) => {
      const res = await evaluate(`window.electronAPI.ai.executeTool(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
      if (!res?.success) throw new Error(`${name} did not run: ${res?.error}`);
      return res.data;
    };
    await evaluate(`(async () => { await window.impulse.openSketch(${JSON.stringify(dir)}, ${JSON.stringify(path.join(dir, 'agentfiles.ino'))}); await window.impulse.openSketch(null, ${JSON.stringify(path.join(dir, 'helper.h'))}); })()`);
    await sleep(400);

    // Opening a tab that is already open shows its own code, not the front tab's.
    await evaluate(`window.impulse.openSketch(null, ${JSON.stringify(path.join(dir, 'agentfiles.ino'))})`);
    if (await evaluate(`window.state.editor.getValue()`) !== INO) throw new Error('reopening the sketch tab showed another file\'s code');
    await evaluate(`window.impulse.openSketch(null, ${JSON.stringify(path.join(dir, 'helper.h'))})`);
    if (await evaluate(`window.state.editor.getValue()`) !== HEADER) throw new Error('reopening the header tab showed another file\'s code');
    await sleep(400);

    // The header's tab is in front: saving must not touch the sketch.
    await tool('save_sketch');
    if (read('agentfiles.ino') !== INO) throw new Error(`the sketch was overwritten: ${JSON.stringify(read('agentfiles.ino'))}`);

    const listed = await tool('list_files');
    if (listed.files?.map(f => f.file).join() !== 'agentfiles.ino,helper.h') throw new Error(`list_files: ${JSON.stringify(listed)}`);
    if (!listed.files.find(f => f.file === 'helper.h')?.open) throw new Error('helper.h is not marked open');

    const snap = await evaluate(`window.impulse.ai.snapshot('e2e message')`);
    // Another file, on disk and in its tab.
    const replaced = await tool('replace_in_code', { file: 'agentfiles.ino', searchText: 'void loop() {}', replaceText: 'void loop() { helper(); }' });
    if (!replaced.success) throw new Error(`replace_in_code: ${JSON.stringify(replaced)}`);
    if (!read('agentfiles.ino').includes('helper();')) throw new Error('the sketch on disk was not changed');
    await waitFor(`window.state.openFiles.find(f => /agentfiles\\.ino$/.test(f.path))?.content.includes('helper();')`, 5000, 'the sketch tab to show the change');
    // A new file.
    const made = await tool('set_editor_code', { file: 'extra.h', code: '#pragma once\n' });
    if (!made.success || !made.created || read('extra.h') !== '#pragma once\n') throw new Error(`creating extra.h: ${JSON.stringify(made)}`);
    await evaluate(`window.impulse.shell.openBench('files')`);
    await waitFor(`/extra\\.h/.test(document.getElementById('vPane-files').textContent)`, 5000, 'extra.h in the file list');
    // The open file, through the editor.
    await tool('set_editor_code', { code: 'int helper() { return 1; }\n' });
    await waitFor(`window.state.editor.getValue() === 'int helper() { return 1; }\\n'`, 5000, 'the editor to show the new header');
    // Nothing outside the folder.
    const outside = await tool('get_editor_code', { file: '../tabs/tabs.ino' });
    if (outside.success !== false || outside.code !== 'OUTSIDE') throw new Error(`reading outside the folder: ${JSON.stringify(outside)}`);

    // Revert puts all three back.
    await evaluate(`window.impulse.ai.revert(${JSON.stringify(snap)})`);
    await waitFor(`window.state.editor.getValue() === ${JSON.stringify(HEADER)}`, 5000, 'the header to come back in the editor');
    const end = Date.now() + 5000;
    while (Date.now() < end && (read('agentfiles.ino') !== INO || fs.existsSync(path.join(dir, 'extra.h')))) await sleep(200);
    if (read('agentfiles.ino') !== INO) throw new Error('the sketch was not put back');
    if (read('helper.h') !== HEADER) throw new Error('the header was not put back');
    if (fs.existsSync(path.join(dir, 'extra.h'))) throw new Error('the file the agent created was not removed');
  });

  // The first promise of the app: send a request, and the board and its parts
  // are on the simulator at once. Wires and the run come when the code is done.
  await step('a build shows its parts at once, then wires, checks and runs them', async () => {
    await inMain(`(() => {
      const { ipcMain } = process.mainModule.require('electron');
      const answer = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn); };
      answer('ai:ready', async () => ({ success: true }));
      answer('ai:process-query', (e, q, c, mode) => { global.__e2eMode = mode; global.__e2eStep = (s) => e.sender.send('ai:step', s); global.__e2eStep({ type: 'thinking' }); return new Promise((r) => { global.__e2eFinish = r; }); });
      answer('ai:generate-circuit', async () => ({ success: true, circuit: {
        parts: [{ type: 'wokwi-arduino-uno', id: 'uno' }, { type: 'wokwi-led', id: 'led1' }, { type: 'wokwi-resistor', id: 'resistor1', attrs: { value: '220' } }],
        connections: [['uno:13', 'resistor1:1'], ['resistor1:2', 'led1:A'], ['led1:C', 'uno:GND.1']] } }));
    })()`);
    await evaluate(`window.impulse.shell.newChat()`);
    await waitFor(`!document.querySelector('.v-empty').hidden`, 3000, 'a new chat');
    if (hasAvrToolchain()) await evaluate(`window.impulse.board.choose('arduino:avr:uno')`);
    const sent = Date.now();
    await evaluate(`(() => { const f = document.querySelector('.v-composer textarea'); f.value = 'Blink a red LED'; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    await waitFor(`!document.querySelector('.v-bench').hidden && window.simManager.canvas.parts.map(p => p.type).join() === 'wokwi-arduino-uno,wokwi-led'`, 5000, 'the board and the LED');
    if (Date.now() - sent > 3000) throw new Error(`the parts took ${Date.now() - sent} ms`);
    if (await evaluate(`window.simManager.canvas.wires.length`)) throw new Error('wired before the code was written');
    await waitFor(`document.querySelector('.v-send')?.hasAttribute('data-busy') === true`, 3000, 'the working agent');
    await audit('a build in progress');
    // One status line whose words change, never a list of what was done.
    for (const name of ['show_parts', 'libraries', 'compile_sketch']) await inMain(`global.__e2eStep({ type: 'tool', name: '${name}' })`);
    await waitFor(`document.querySelector('.v-now')?.textContent === 'Compiling the code…'`, 2000, 'the status line to change');
    if (await evaluate(`document.querySelectorAll('.v-now').length + document.querySelectorAll('.v-thread li').length`) !== 1) throw new Error('the steps are listed');
    const tool = (name, args) => evaluate(`window.electronAPI.ai.executeTool(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
    const shown = (await tool('show_parts', { parts: ['red LED', '220 ohm resistor', 'fingerprint reader'] })).data;
    if (shown?.onCanvas?.length !== 2 || shown.notSimulated?.join() !== 'fingerprint reader') throw new Error(`show_parts: ${JSON.stringify(shown)}`);
    await tool('set_editor_code', { code: 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); delay(200); digitalWrite(13, LOW); delay(200); }\n// @expect pin 13 toggles\n' });
    await inMain(`global.__e2eFinish({ success: true, data: { response: 'It blinks.', toolResults: [{ success: true, tool: 'set_editor_code' }], usage: {} } })`);
    await waitFor(`window.simManager.canvas.wires.length === 3`, 10000, 'the wires');
    if (hasAvrToolchain()) {
      await waitFor(`/Works in the simulator/.test(document.querySelector('.v-thread').textContent) && window.simManager.running`, 60000, 'the check and the running circuit');
      await evaluate(`window.simManager.stop()`);
    }
    // The next chat starts clean, not with this circuit.
    await evaluate(`window.impulse.shell.newChat()`);
    await waitFor(`window.simManager.canvas.parts.length === 1 && !window.simManager.canvas.wires.length`, 5000, 'an empty canvas for the next chat');
  });

  await step('the chat scrolls along with an answer, until the person scrolls', async () => {
    const s = `document.querySelector('.v-scroll')`;
    const left = `Math.round(${s}.scrollHeight - ${s}.scrollTop - ${s}.clientHeight)`;
    const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} says something about resistors, pins and light.`).join('\\n\\n');
    const ask = async (text) => {
      await evaluate(`(() => { const f = document.querySelector('.v-composer textarea.v-input'); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
      await waitFor(`!!document.querySelector('.v-now')`, 3000, 'the working agent');
      await sleep(300);
      await inMain(`global.__e2eFinish({ success: true, data: { response: "${long}", usage: {} } })`);
      await waitFor(`!!document.querySelector('.v-ink') && ${s}.scrollHeight > ${s}.clientHeight * 2`, 3000, 'the long answer');
    };
    const wheel = async (deltaY) => {
      const at = await evaluate(`(() => { const r = ${s}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at[0], y: at[1], deltaX: 0, deltaY });
    };
    await evaluate(`window.impulse.shell.newChat(); document.querySelector('[data-mode="learn"]').click()`);
    await ask('Tell me a lot');
    await sleep(700);
    if (await evaluate(left) < 200) throw new Error('jumped to the end instead of following the words');
    await waitFor(`${left} < 3 && !document.querySelector('.v-ink')`, 12000, 'the end of the answer in view');
    // A second answer: the person scrolls up in the middle of it.
    await ask('And more');
    await sleep(600);
    await wheel(-400);
    // The wheel scrolls smoothly: wait until it has come to rest.
    let stayed = -1;
    for (let now = await evaluate(`${s}.scrollTop`); now !== stayed; now = await evaluate(`${s}.scrollTop`)) { stayed = now; await sleep(400); }
    await waitFor(`!document.querySelector('.v-ink')`, 12000, 'the whole answer');
    if (Math.abs(await evaluate(`${s}.scrollTop`) - stayed) > 2) throw new Error('moved although the person had scrolled');
    // Back at the end, it follows again; and so it does after sending.
    await wheel(100000);
    await waitFor(`${left} < 3`, 3000, 'the end');
    await wheel(-3000);
    await sleep(300);
    await ask('Once more');
    await waitFor(`${left} < 3 && !document.querySelector('.v-ink')`, 12000, 'the end again after sending');
    await evaluate(`document.querySelector('[data-mode="build"]').click(); window.impulse.shell.newChat()`);
  });

  // Boards are set directly: their cores need not be installed here.
  await step('the simulator follows the chosen board, whatever board the wiring comes back with', async () => {
    const board = (fqbn) => evaluate(`window.state.selectedBoard = ${JSON.stringify(fqbn)}; window.dispatchEvent(new CustomEvent('impulse:board-changed', { detail: { fqbn: ${JSON.stringify(fqbn)} } }))`);
    const drawn = `window.simManager.board.id + ' ' + window.simManager.canvas.parts.length + ' ' + window.simManager.canvas.wires.length`;
    const ask = (text) => evaluate(`(() => { const f = document.querySelector('.v-composer textarea.v-input'); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    const finish = (response) => inMain(`global.__e2eFinish({ success: true, data: { response: ${JSON.stringify(response)}, toolResults: [{ success: true, tool: 'set_editor_code' }], usage: {} } })`);
    await board('arduino:avr:uno');
    await evaluate(`window.__verify = window.impulse.ai.verify; window.__checks = [{ ok: false, stage: 'compile', board: 'ESP32-S3', error: 'RAW COMPILER ERROR' }, { ok: true, stage: 'done', results: [], simSeconds: 3, board: 'ESP32-S3' }]; window.impulse.ai.verify = async () => window.__checks.shift()`);
    await ask('Blink a red LED');
    await waitFor(`${drawn} === 'uno 2 0'`, 5000, 'the parts on the Uno');
    await board('esp32:esp32:esp32s3');
    await waitFor(`${drawn} === 'esp32s3 2 0'`, 3000, 'the ESP32-S3 in the simulator');
    await evaluate(`window.electronAPI.ai.executeTool('set_editor_code', { code: 'void setup() {}\\nvoid loop() {}\\n' })`);
    // The stand-in wiring is drawn for an Uno; the simulator stays on the chosen board.
    await finish('First answer.');
    await waitFor(`/Fixing an error/.test(document.querySelector('.v-now')?.textContent || '')`, 15000, 'the repair to start');
    if (!/^esp32s3 /.test(await evaluate(drawn))) throw new Error(`the wiring changed the board: ${await evaluate(drawn)}`);
    const during = await evaluate(`document.querySelector('.v-thread').textContent`);
    if (/RAW COMPILER ERROR|SIMULATOR|found a problem/.test(during)) throw new Error(`the person sees the error: ${during}`);
    await sleep(800); // the second request reaches the stand-in agent
    await finish('Second answer.');
    await waitFor(`/Works in the simulator/.test(document.querySelector('.v-thread').textContent)`, 15000, 'the check to pass');
    const after = await evaluate(`document.querySelector('.v-thread').textContent`);
    if (/First answer|RAW COMPILER ERROR/.test(after) || !/Second answer/.test(after)) throw new Error(`the repaired answer did not replace the first: ${after}`);
    // Play while the board is still being swapped runs on the new board, also in a
    // covered window, which draws no frames.
    await evaluate(`window.simManager.stop(); window.__ran = []; window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; window.simManager._opening = new Promise((r) => setTimeout(r, 700)); window.simManager._compile = async (sketch, b) => { window.__ran.push(b.id); return { success: false, error: 'stopped by the test' }; }`);
    await board('arduino:avr:mega');
    await evaluate(`Promise.race([window.simManager.run(), new Promise((r) => setTimeout(r, 8000))])`);
    const ran = await evaluate(`window.requestAnimationFrame = window.__raf; delete window.simManager._compile; window.__ran.join() + ' ' + window.simManager.state`);
    if (ran !== 'mega idle') throw new Error(`Play compiled for: ${ran}`);
    await evaluate(`window.impulse.ai.verify = window.__verify; window.impulse.shell.newChat()`);
  });

  await step('dialogs are accessible', async () => {
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    for (const [action, selector, close] of [
      ['help-report-problem', '.impulse-dialog', '[data-act=cancel]'],
      ['help-about', '.impulse-dialog', '[data-act=done]'],
    ]) {
      await menu(action);
      await waitFor(`!!document.querySelector('${selector}')`, 3000, `the ${action} dialog`);
      await audit(`the ${action} dialog`);
      await evaluate(`document.querySelector('${selector} ${close}').click()`);
    }
  });

  ws.close();
  if (/Uncaught|TypeError|ReferenceError/.test(mainOutput)) problems.push(`main process: ${mainOutput.split('\n').find(l => /Uncaught|TypeError|ReferenceError/.test(l))}`);
  exitCode = problems.length ? 1 : 0;
} catch (err) {
  problems.push(err.message);
} finally {
  app.kill();
  if (app.exitCode === null && app.signalCode === null) await Promise.race([new Promise(r => app.once('exit', r)), sleep(5000)]);
  // Windows keeps the profile locked for a moment after the app exits.
  try {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (err) {
    console.warn(`Could not remove ${temp}: ${err.message}`);
  }
}

for (const p of passed) console.log(`✓ ${p}`);
for (const s of skipped) console.log(`- skipped: ${s}`);
if (problems.length) console.error(`E2E failed:\n- ${problems.join('\n- ')}`);
else console.log('E2E passed.');
process.exit(exitCode);
