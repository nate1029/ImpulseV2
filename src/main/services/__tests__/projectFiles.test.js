/**
 * The agent's project: files of the sketch folder on a real disk, the open
 * file through the editor, and checkpoints that put everything back.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ProjectFiles } = require('../projectFiles');

const INO = '#include "helper.h"\nvoid setup() {}\nvoid loop() {}\n';
const HEADER = 'int helper();\n';

describe('ProjectFiles', () => {
  let dir;
  let outside;
  let uiState;
  let sent;
  let ws;
  const at = (name) => path.join(dir, name);
  const disk = (name) => fs.readFileSync(at(name), 'utf8');

  beforeEach(() => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-pf-')));
    dir = path.join(base, 'tabs');
    outside = path.join(base, 'outside.txt');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'build'));
    fs.mkdirSync(path.join(dir, '.git'));
    fs.writeFileSync(at('tabs.ino'), INO);
    fs.writeFileSync(at('helper.h'), HEADER);
    fs.writeFileSync(path.join(dir, 'src', 'driver.cpp'), '// driver\n');
    fs.writeFileSync(path.join(dir, 'build', 'tabs.ino.cpp'), '// generated\n');
    fs.writeFileSync(path.join(dir, '.git', 'notes.txt'), 'x');
    fs.writeFileSync(at('firmware.bin'), 'x');
    fs.writeFileSync(outside, 'secret');
    // The window shows helper.h; the sketch is tabs.ino.
    uiState = { currentSketchPath: at('tabs.ino'), editorPath: at('helper.h'), editorCode: HEADER, editorRev: 3 };
    sent = [];
    const validatePath = (p, { write = false } = {}) => {
      const inside = !path.relative(dir, p).startsWith('..');
      if (!inside) return { valid: false, resolved: p, error: 'Access denied' };
      if (write && uiState.readOnly) return { valid: false, resolved: p, error: 'This file is read-only' };
      return { valid: true, resolved: p };
    };
    ws = new ProjectFiles({ uiState, validatePath, send: (...args) => sent.push(args) });
  });

  afterEach(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));

  describe('list', () => {
    it('lists source files, the sketch first, without build output, hidden folders or binaries', async () => {
      const files = await ws.list();
      expect(files.map((f) => f.file)).toEqual(['tabs.ino', 'helper.h', 'src/driver.cpp']);
      expect(files.find((f) => f.file === 'helper.h').open).toBe(true);
      expect(files.find((f) => f.file === 'tabs.ino').open).toBe(false);
    });

    it('is empty with nothing open', async () => {
      uiState.currentSketchPath = null;
      uiState.editorPath = null;
      expect(await ws.list()).toEqual([]);
    });

    it('uses the PlatformIO project as the root when there is one', async () => {
      uiState.currentSketchPath = path.join(dir, 'src', 'driver.cpp');
      ws.projectRoot = () => dir;
      expect((await ws.list()).map((f) => f.file)).toContain('src/driver.cpp');
    });
  });

  describe('read', () => {
    it('reads the open file from the editor, not the disk', async () => {
      uiState.editorCode = '// typed, not saved\n';
      expect(await ws.read()).toMatchObject({ file: 'helper.h', code: '// typed, not saved\n', active: true, rev: 3 });
      expect(await ws.read('helper.h')).toMatchObject({ code: '// typed, not saved\n', active: true });
    });

    it('reads any other file from the disk', async () => {
      expect(await ws.read('tabs.ino')).toMatchObject({ file: 'tabs.ino', code: INO, active: false, rev: null });
      expect((await ws.read('src/driver.cpp')).code).toBe('// driver\n');
    });

    it.each([
      ['../outside.txt', 'OUTSIDE'],
      ['firmware.bin', 'BAD_TYPE'],
      ['.git/notes.txt', 'BAD_PATH'],
      ['missing.h', 'NOT_FOUND'],
      ['', 'NO_FILE_OPEN'],
    ])('refuses %s (%s)', async (file, code) => {
      if (file === '') uiState.editorPath = null;
      await expect(ws.read(file)).rejects.toMatchObject({ code });
    });

    it('refuses an absolute path outside the sketch folder', async () => {
      await expect(ws.read(outside)).rejects.toMatchObject({ code: 'OUTSIDE' });
    });
  });

  describe('write', () => {
    it('writes the open file through the editor and leaves the disk to the save', async () => {
      const result = await ws.write(undefined, '// new header\n', { expectedRev: 3 });
      expect(result).toMatchObject({ file: 'helper.h', active: true, created: false });
      expect(uiState).toMatchObject({ editorCode: '// new header\n', editorRev: 4, lastEditBy: 'agent-pending' });
      expect(sent).toEqual([['ui:set-editor-code', '// new header\n', at('helper.h')]]);
      expect(disk('helper.h')).toBe(HEADER);
    });

    it('rejects a write to the open file when the user typed since it was read', async () => {
      await expect(ws.write('helper.h', 'x', { expectedRev: 2 })).rejects.toMatchObject({ code: 'STALE_EDITOR', currentRev: 3 });
      expect(uiState.editorCode).toBe(HEADER);
    });

    it('writes another file to the disk and tells the window, leaving the editor alone', async () => {
      const result = await ws.write('tabs.ino', '// changed\n');
      expect(result).toMatchObject({ file: 'tabs.ino', active: false, created: false });
      expect(disk('tabs.ino')).toBe('// changed\n');
      expect(uiState.editorCode).toBe(HEADER);
      expect(sent).toEqual([['project:file-changed', { path: at('tabs.ino'), content: '// changed\n', created: false }]]);
    });

    it('creates a new file, in a new folder when needed', async () => {
      expect(await ws.write('lib/sensors.h', '#pragma once\n')).toMatchObject({ file: 'lib/sensors.h', created: true });
      expect(disk('lib/sensors.h')).toBe('#pragma once\n');
      expect(sent[0][1].created).toBe(true);
    });

    it('refuses to write outside the folder, a binary, or a read-only folder', async () => {
      await expect(ws.write('../outside.txt', 'x')).rejects.toMatchObject({ code: 'OUTSIDE' });
      await expect(ws.write('firmware.bin', 'x')).rejects.toMatchObject({ code: 'BAD_TYPE' });
      uiState.readOnly = true;
      await expect(ws.write('tabs.ino', 'x')).rejects.toMatchObject({ code: 'DENIED' });
      expect(fs.readFileSync(outside, 'utf8')).toBe('secret');
      expect(disk('tabs.ino')).toBe(INO);
    });
  });

  describe('saveActive', () => {
    it('saves the editor to the file it shows, never to the sketch', async () => {
      uiState.editorCode = '// header, edited\n';
      expect(await ws.saveActive()).toBe(at('helper.h'));
      expect(disk('helper.h')).toBe('// header, edited\n');
      expect(disk('tabs.ino')).toBe(INO);
    });

    it('does not write an empty editor over a file, and fails with nothing open', async () => {
      uiState.editorCode = '';
      await ws.saveActive();
      expect(disk('helper.h')).toBe(HEADER);
      uiState.editorPath = null;
      await expect(ws.saveActive()).rejects.toMatchObject({ code: 'NO_FILE_OPEN' });
    });
  });

  describe('checkpoints', () => {
    it('puts back every file written since the checkpoint and removes the ones created', async () => {
      ws.beginCheckpoint('snap-1');
      await ws.write('tabs.ino', '// v2\n');
      await ws.write('tabs.ino', '// v3\n');
      await ws.write(undefined, '// header v2\n');
      await ws.write('extra.h', '// new\n');
      sent.length = 0;

      const result = await ws.revert('snap-1');
      expect(result.success).toBe(true);
      expect(result.files.sort()).toEqual(['extra.h', 'helper.h', 'tabs.ino']);
      expect(disk('tabs.ino')).toBe(INO);
      expect(disk('helper.h')).toBe(HEADER);
      expect(uiState.editorCode).toBe(HEADER);
      expect(fs.existsSync(at('extra.h'))).toBe(false);
      expect(sent).toEqual(expect.arrayContaining([
        ['project:file-changed', { path: at('tabs.ino'), content: INO, created: false }],
        ['ui:set-editor-code', HEADER, at('helper.h')],
        ['project:file-changed', { path: at('extra.h'), removed: true }],
      ]));
    });

    it('keeps each message its own checkpoint', async () => {
      ws.beginCheckpoint('snap-1');
      await ws.write('tabs.ino', '// v2\n');
      ws.beginCheckpoint('snap-2');
      await ws.write('tabs.ino', '// v3\n');
      await ws.revert('snap-2');
      expect(disk('tabs.ino')).toBe('// v2\n');
      await ws.revert('snap-1');
      expect(disk('tabs.ino')).toBe(INO);
    });

    it('answers UNKNOWN for a checkpoint it does not have, and once reverted it is gone', async () => {
      expect(await ws.revert('snap-nope')).toEqual({ success: false, code: 'UNKNOWN', files: [] });
      ws.beginCheckpoint('snap-1');
      await ws.write('tabs.ino', '// v2\n');
      await ws.revert('snap-1');
      expect((await ws.revert('snap-1')).success).toBe(false);
    });

    it('keeps only the last 20', () => {
      for (let i = 0; i < 25; i++) ws.beginCheckpoint(`snap-${i}`);
      expect(ws.checkpoints.size).toBe(20);
      expect(ws.checkpoints.has('snap-4')).toBe(false);
      expect(ws.checkpoints.has('snap-24')).toBe(true);
    });
  });
});
