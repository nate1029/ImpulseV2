// The packaged app on a computer that has nothing installed: its own empty
// folders, a bare PATH, no arduino-cli and no board packages. First-run setup
// has to finish by itself; then an Uno sketch compiles and an ESP32-S3 sketch
// runs in the simulator. Downloads about 2 GB.
//
// Usage: node scripts/fresh-install.mjs <the app's program file> [folder for screenshots]
// Linux without a screen: xvfb-run -a node scripts/fresh-install.mjs …

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(exe)) {
  console.error('Usage: node scripts/fresh-install.mjs <the app\'s program file> [folder for screenshots]');
  process.exit(2);
}
const PORT = 9374;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-fresh-'));
const shots = path.resolve(process.argv[3] || home);
const dir = (name) => { const p = path.join(home, name); fs.mkdirSync(p, { recursive: true }); return p; };
fs.mkdirSync(shots, { recursive: true });

const keep = (...names) => Object.fromEntries(names.filter(n => process.env[n]).map(n => [n, process.env[n]]));
const env = {
  ...(process.platform === 'win32'
    ? {
      ...keep('SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'ProgramFiles', 'ProgramData'),
      PATH: ['System32', '', 'System32\\Wbem', 'System32\\WindowsPowerShell\\v1.0'].map(p => path.join(process.env.SystemRoot, p)).join(';'),
      USERPROFILE: dir('user'), APPDATA: dir('user/AppData/Roaming'), LOCALAPPDATA: dir('user/AppData/Local'), TEMP: dir('tmp'), TMP: dir('tmp'),
    }
    : { ...keep('USER', 'LOGNAME', 'LANG', 'DISPLAY', 'XAUTHORITY', 'TMPDIR'), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: dir('user') }),
  ARDUINO_DIRECTORIES_DATA: dir('data'), ARDUINO_DIRECTORIES_DOWNLOADS: dir('downloads'), ARDUINO_DIRECTORIES_USER: dir('sketchbook'),
  IMPULSE_TOOLCHAIN_ISOLATED: '1', IMPULSE_CLOUD_URL: 'off',
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const started = Date.now();
const say = (...words) => console.log(`${Math.round((Date.now() - started) / 1000)}s`.padEnd(6), ...words);

const app = spawn(exe, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${dir('profile')}`], { cwd: home, env });
let output = '';
app.stdout.on('data', d => { output += d; });
app.stderr.on('data', d => { output += d; });

async function connect() {
  for (let i = 0; i < 120 && app.exitCode === null && app.signalCode === null; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.type === 'page' && !t.url.startsWith('devtools://'));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
        return ws;
      }
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('the app did not open a window');
}

let failed = null;
let shot = async () => {};
let explain = async () => '';
try {
  const ws = await connect();
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result?.result?.value;
  };
  explain = () => evaluate(`Promise.all([window.electronAPI.arduino.listBoards(), window.electronAPI.toolchain.status()]).then(([boards, tools]) => JSON.stringify({
    shown: window.state.boards.length, installed: boards.data?.length, esp32: boards.data?.filter(b => b.fqbn.startsWith('esp32:')).length, tools: tools.data, sim: window.simManager.notice.textContent, serial: document.getElementById('simSerialOut')?.textContent.slice(-1500) }))`);
  shot = async (name) => {
    const { result } = await send('Page.captureScreenshot', { format: 'png' });
    if (result?.data) fs.writeFileSync(path.join(shots, `${process.platform}-${name}.png`), Buffer.from(result.data, 'base64'));
  };
  const until = async (expression, ms, what) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (await evaluate(expression)) return say(what);
    throw new Error(`timed out: ${what}`);
  };

  await until(`!!window.simManager && !!document.querySelector('.v-empty')`, 60_000, 'the window is ready');
  await until(`!!document.querySelector('.setup-dialog')`, 30_000, 'setup started by itself');
  await sleep(1500);
  await shot('1-setup');

  // Setup: say what changes, press the one button when Impulse is usable, wait for the ESP32 boards.
  let last = '';
  let usable = false;
  for (const end = Date.now() + 25 * 60_000; ;) {
    if (Date.now() > end) throw new Error('timed out: setup');
    const now = await evaluate(`(() => {
      const d = document.querySelector('.setup-dialog');
      if (!d) return '';
      const text = (s) => d.querySelector(s).textContent;
      return [...d.querySelectorAll('.setup-step')].map(e => e.textContent.trim().replace(/\\s+/g, ' ').slice(0, 60)).join(' / ')
        + ' | ' + text('.setup-progress-label').replace(/\\s*\\d+%/, '') + ' | ' + text('.impulse-dialog-error')
        + ' | ' + [...d.querySelectorAll('button')].filter(b => !b.hidden).map(b => b.textContent).join();
    })()`);
    if (now !== last) say(now || 'the setup window is closed');
    last = now;
    if (now.includes('Try again')) throw new Error('setup failed');
    if (!usable && now.includes('Start using Impulse')) {
      usable = true;
      await evaluate(`document.querySelector('.setup-dialog [data-act=setup]').click()`);
    }
    if (!now && await evaluate(`window.electronAPI.toolchain.status().then(r => !!r.data?.esp32Core)`)) break;
    await sleep(1000);
  }
  say('setup finished');

  const folder = await evaluate(`window.electronAPI.sketch.createProject({ name: 'fresh' }).then(r => r.folderPath)`);
  await evaluate(`window.impulse.shell.openFolder(${JSON.stringify(folder)})`);
  await until(`window.state.openFiles.length > 0`, 20_000, 'a project is open');
  const write = (code) => evaluate(`window.electronAPI.ai.executeTool('set_editor_code', ${JSON.stringify({ code })})`);

  await until(`window.impulse.board.choose('arduino:avr:uno')`, 90_000, 'Uno chosen');
  await sleep(2000);
  await write('void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); delay(100); }\n');
  const uno = JSON.stringify(await evaluate(`window.electronAPI.ai.executeTool('compile_sketch', {})`));
  if (!uno.includes('Sketch uses')) throw new Error(`the Uno sketch did not compile: ${uno.slice(0, 600)}`);
  say('the Uno sketch compiles');

  await until(`window.impulse.board.choose('esp32:esp32:esp32s3')`, 90_000, 'ESP32-S3 chosen');
  await sleep(2000);
  await write('void setup() { Serial.begin(115200); }\nvoid loop() { Serial.println("fresh esp32"); delay(200); }\n');
  await evaluate(`window.impulse.showSimulator(); document.getElementById('simPlayBtn').click()`);
  await until(`window.simManager.running`, 15 * 60_000, 'the ESP32-S3 sketch runs in the simulator');
  await until(`document.getElementById('simSerialOut').textContent.includes('fresh esp32')`, 60_000, 'it prints to the serial monitor');
  await shot('2-running');
  ws.close();
} catch (err) {
  failed = err;
  say(`FAILED: ${err.message}`);
  await Promise.race([shot('failed').catch(() => {}), sleep(5000)]);
  console.log(await Promise.race([explain().catch(e => e.message), sleep(60_000)]));
  console.log(output.slice(-4000));
}
app.kill();
await sleep(3000);
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
process.exit(failed ? 1 : 0);
