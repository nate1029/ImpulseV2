// The preload bridge and the main-process handlers must agree: a renderer call
// with no handler fails at runtime ("No handler registered"), and a handler the
// preload doesn't expose is dead surface.
const fs = require('fs');
const path = require('path');

const mainDir = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(p, 'utf8');

function mainSources(dir = mainDir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : mainSources(full);
    return entry.name.endsWith('.js') && entry.name !== 'preload.js' ? [read(full)] : [];
  });
}

const preload = read(path.join(mainDir, 'preload.js'));
const sources = mainSources().join('\n');
const channels = (src, re) => new Set([...src.matchAll(re)].map((m) => m[1]));

const invoked = channels(preload, /ipcRenderer\.(?:invoke|send)\(\s*'([^']+)'/g);
const listened = channels(preload, /ipcRenderer\.on\(\s*'([^']+)'/g);
const handled = channels(sources, /ipcMain\.(?:handle|on|once|handleOnce)\(\s*'([^']+)'/g);

describe('IPC contract', () => {
  it('every channel the renderer calls has a main-process handler', () => {
    expect([...invoked].filter((c) => !handled.has(c))).toEqual([]);
  });

  it('every main-process handler is reachable from the preload', () => {
    expect([...handled].filter((c) => !invoked.has(c))).toEqual([]);
  });

  it('every channel the renderer listens to is sent by the main process', () => {
    const sentAnywhere = (c) => sources.includes(`'${c}'`) || sources.includes(`\`${c}\``)
      || (c.startsWith('updater:') && sources.includes("'updater:"))
      // One loop in main.js forwards the serial monitor's events by name.
      || (c.startsWith('serial:') && sources.includes('`serial:${name}`') && sources.includes(`'${c.slice(7)}'`));
    expect([...listened].filter((c) => !sentAnywhere(c))).toEqual([]);
  });

  it('the generic notification listener only accepts notification channels', () => {
    expect(preload).toMatch(/channel\.startsWith\('notification:'\)/);
  });

  it('every electronAPI call in the window exists in the preload', () => {
    let api;
    jest.isolateModules(() => {
      jest.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (name, value) => { if (name === 'electronAPI') api = value; } }, ipcRenderer: {}, webUtils: {} }), { virtual: true });
      require('../preload');
    });
    const root = path.join(__dirname, '../../renderer');
    const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.includes('__tests__'));
    const missing = files.flatMap((f) => [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/(?:electronAPI|\bapi\(\))\??\.(\w+)(?:\??\.(\w+))?/g)]
      .filter(([, group, method]) => !(group in api) || (method && !(method in api[group])))
      .map(([call]) => `${f}: ${call}`));
    expect(missing).toEqual([]);
  });
});
