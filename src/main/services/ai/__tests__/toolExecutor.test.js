const ToolExecutor = require('../tools/toolExecutor');
const { validateToolCall } = require('../tools/toolSchema');

function makeExecutor({ confirm = true, uploadResult = { success: true, output: 'ok' } } = {}) {
  const arduinoService = {
    upload: jest.fn().mockResolvedValue(uploadResult),
    compile: jest.fn().mockResolvedValue({ success: false, error: { message: 'Arduino CLI is not available' } }),
  };
  const serialMonitor = { isConnected: false, disconnect: jest.fn() };
  const executor = new ToolExecutor(arduinoService, serialMonitor, {}, null);
  const confirmUpload = jest.fn().mockResolvedValue(confirm);
  executor.setUICallbacks({
    getCurrentSketchPath: async () => '/projects/blink/blink.ino',
    getSelectedBoard: async () => 'arduino:avr:uno',
    getSelectedPort: async () => '/dev/cu.usbmodem1',
    saveSketch: jest.fn().mockResolvedValue('/projects/blink/blink.ino'),
    confirmUpload,
  });
  return { executor, arduinoService, confirmUpload };
}

describe('ToolExecutor', () => {
  it('rejects unknown tools and arguments of the wrong type', async () => {
    const { executor } = makeExecutor();
    expect((await executor.execute({ name: 'rm_rf', arguments: {} })).success).toBe(false);
    const bad = await executor.execute({ name: 'serial', arguments: { action: 'set_baud', baudRate: 'fast' } });
    expect(bad.success).toBe(false);
    expect(bad.error).toContain('baudRate');
  });

  it('rejects non-object arguments', async () => {
    const { executor } = makeExecutor();
    const res = await executor.execute({ name: 'list_ports', arguments: 'oops' });
    expect(res.success).toBe(false);
  });

  it('asks the user before an agent upload and stops when declined', async () => {
    const { executor, arduinoService, confirmUpload } = makeExecutor({ confirm: false });
    const res = await executor.execute({ name: 'upload_sketch', arguments: {} });
    expect(confirmUpload).toHaveBeenCalledWith({
      sketchPath: '/projects/blink/blink.ino', boardFQBN: 'arduino:avr:uno', port: '/dev/cu.usbmodem1'
    });
    expect(arduinoService.upload).not.toHaveBeenCalled();
    expect(res.success).toBe(false);
    expect(res.code).toBe('DECLINED');
    expect(res.error).toMatch(/did not allow the upload/);
  });

  it('uploads after the user approves', async () => {
    const { executor, arduinoService } = makeExecutor({ confirm: true });
    const res = await executor.execute({ name: 'upload_sketch', arguments: {} });
    expect(arduinoService.upload).toHaveBeenCalledTimes(1);
    expect(res.success).toBe(true);
  });

  it('compile_sketch and upload_sketch call saveSketch with no arguments', async () => {
    const { executor } = makeExecutor();
    const saveSketch = executor.uiCallbacks.saveSketch;
    await executor.execute({ name: 'compile_sketch', arguments: {} });
    expect(saveSketch).toHaveBeenCalledWith();
    saveSketch.mockClear();
    // upload will be declined but saveSketch is called before the user dialog
    const cb = executor.uiCallbacks;
    cb.confirmUpload = jest.fn().mockResolvedValue(true);
    await executor.execute({ name: 'upload_sketch', arguments: {} });
    expect(saveSketch).toHaveBeenCalledWith();
  });

  it('save_sketch returns the resolved path and ignores a path argument', async () => {
    const { executor } = makeExecutor();
    const res = await executor.execute({ name: 'save_sketch', arguments: { path: '/ignored' } });
    expect(res.success).toBe(true);
    expect(res.path).toBe('/projects/blink/blink.ino');
  });

  it('reports a failed compile as a failure, not a success', async () => {
    const { executor } = makeExecutor();
    const res = await executor.execute({ name: 'compile_sketch', arguments: {} });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Arduino CLI is not available');
  });
});

describe('multi-file sketch tools', () => {
  function makeMultiFileExecutor() {
    const files = { 'tabs.ino': 'void setup(){}\nvoid loop(){}\n', 'helper.h': 'int helper();\n' };
    const executor = new ToolExecutor({}, { isConnected: false }, {}, null);
    executor.setUICallbacks({
      getCurrentSketchPath: async () => '/projects/tabs/tabs.ino',
      getEditorCode: async () => files['helper.h'],
      getEditorRev: async () => 1,
      setEditorCode: jest.fn(async (code) => { files['helper.h'] = code; }),
      readFile: jest.fn(async (file) => {
        if (!(file in files)) throw Object.assign(new Error(`${file} does not exist in the sketch folder. list_files shows what does.`), { code: 'NOT_FOUND' });
        return { file, code: files[file], rev: file === 'helper.h' ? 1 : null, active: file === 'helper.h' };
      }),
      writeFile: jest.fn(async (file, code) => { const created = !(file in files); files[file] = code; return { file, created, active: false }; }),
      listFiles: jest.fn(async () => ({ folder: '/projects/tabs', files: Object.keys(files).map((f) => ({ file: f, bytes: files[f].length, open: f === 'helper.h' })) })),
    });
    return { executor, files };
  }

  it('list_files returns the folder and both files, helper.h marked open', async () => {
    const { executor } = makeMultiFileExecutor();
    const r = await executor.execute({ name: 'list_files', arguments: {} });
    expect(r.success).toBe(true);
    expect(r.folder).toBe('/projects/tabs');
    expect(r.files.map((f) => f.file)).toEqual(expect.arrayContaining(['tabs.ino', 'helper.h']));
    expect(r.files.find((f) => f.file === 'helper.h').open).toBe(true);
  });

  it('get_editor_code with file returns that file; without file returns editor', async () => {
    const { executor } = makeMultiFileExecutor();
    const a = await executor.execute({ name: 'get_editor_code', arguments: { file: 'tabs.ino' } });
    expect(a.code).toContain('void setup');
    expect(a.file).toBe('tabs.ino');
    const b = await executor.execute({ name: 'get_editor_code', arguments: {} });
    expect(b.code).toContain('int helper');
  });

  it('get_editor_code with unknown file fails with NOT_FOUND', async () => {
    const { executor } = makeMultiFileExecutor();
    const r = await executor.execute({ name: 'get_editor_code', arguments: { file: 'nope.h' } });
    expect(r.success).toBe(false);
    expect(r.code).toBe('NOT_FOUND');
  });

  it('set_editor_code with file calls writeFile, reports created, skips setEditorCode', async () => {
    const { executor } = makeMultiFileExecutor();
    const cb = executor.uiCallbacks;
    const r = await executor.execute({ name: 'set_editor_code', arguments: { file: 'sensors.h', code: 'float readTemp();\n' } });
    expect(r.success).toBe(true);
    expect(r.created).toBe(true);
    expect(cb.writeFile).toHaveBeenCalledWith('sensors.h', 'float readTemp();\n', undefined);
    expect(cb.setEditorCode).not.toHaveBeenCalled();
  });

  it('replace_in_code with file changes only that file', async () => {
    const { executor, files } = makeMultiFileExecutor();
    const r = await executor.execute({ name: 'replace_in_code', arguments: { file: 'tabs.ino', searchText: 'void setup(){}', replaceText: 'void setup(){ Serial.begin(9600); }' } });
    expect(r.success).toBe(true);
    expect(r.replacementCount).toBe(1);
    expect(files['tabs.ino']).toContain('Serial.begin');
    expect(files['helper.h']).toBe('int helper();\n');
  });

  it('replace_in_code with absent searchText fails with NOT_FOUND and writes nothing', async () => {
    const { executor, files } = makeMultiFileExecutor();
    const before = { ...files };
    const r = await executor.execute({ name: 'replace_in_code', arguments: { file: 'tabs.ino', searchText: 'MISSING', replaceText: 'x' } });
    expect(r.success).toBe(false);
    expect(r.code).toBe('NOT_FOUND');
    expect(files).toEqual(before);
  });

  it('edit_code with file inserts into that file', async () => {
    const { executor, files } = makeMultiFileExecutor();
    const r = await executor.execute({ name: 'edit_code', arguments: { file: 'tabs.ino', operation: 'insert', startLine: 1, newCode: '// top' } });
    expect(r.success).toBe(true);
    expect(files['tabs.ino'].startsWith('// top')).toBe(true);
  });

  it('search_code with file="*" returns matches from both files, each with file', async () => {
    const { executor } = makeMultiFileExecutor();
    const r = await executor.execute({ name: 'search_code', arguments: { file: '*', searchText: 'void' } });
    expect(r.success).not.toBe(false);
    const fileNames = r.matches.map((m) => m.file);
    expect(fileNames).toContain('tabs.ino');
  });

  it('writeFile rejecting STALE_EDITOR makes replace_in_code return STALE_EDITOR', async () => {
    const { executor } = makeMultiFileExecutor();
    executor.uiCallbacks.writeFile = jest.fn().mockRejectedValue(Object.assign(new Error('stale'), { code: 'STALE_EDITOR' }));
    const r = await executor.execute({ name: 'replace_in_code', arguments: { file: 'tabs.ino', searchText: 'void setup(){}', replaceText: 'x' } });
    expect(r.success).toBe(false);
    expect(r.code).toBe('STALE_EDITOR');
  });

  it('set_editor_code with file: 5 (non-string) is rejected by validateToolCall', () => {
    const v = validateToolCall({ name: 'set_editor_code', arguments: { code: 'x', file: 5 } });
    expect(v.valid).toBe(false);
  });
});

describe('sketch-code helpers use getSketchCode over getEditorCode', () => {
  it('lintSketch and checkPins call getSketchCode, not getEditorCode', async () => {
    const executor = new ToolExecutor({}, { isConnected: false }, {}, null);
    const getSketchCode = jest.fn(async () => 'void setup(){}\nvoid loop(){}\n');
    const getEditorCode = jest.fn(async () => 'int helper();\n');
    executor.uiCallbacks = { getSketchCode, getEditorCode, getSelectedBoard: async () => '' };
    await executor.lintSketch();
    expect(getSketchCode).toHaveBeenCalled();
    expect(getEditorCode).not.toHaveBeenCalled();
  });

  it('falls back to getEditorCode when getSketchCode is absent', async () => {
    const executor = new ToolExecutor({}, { isConnected: false }, {}, null);
    const getEditorCode = jest.fn(async () => 'void setup(){}\nvoid loop(){}\n');
    executor.uiCallbacks = { getEditorCode, getSelectedBoard: async () => '' };
    await executor.lintSketch();
    expect(getEditorCode).toHaveBeenCalled();
  });
});

describe('fixes the error decoder can make by itself', () => {
  const executorWith = (code, fqbn) => {
    const executor = new ToolExecutor({}, {}, {}, null);
    const written = [];
    executor.uiCallbacks = {
      getSelectedBoard: async () => fqbn,
      getEditorCode: async () => code,
      setEditorCode: async (next) => { written.push(next); },
    };
    return { executor, written };
  };

  test('core 2 LEDC on ESP32 core 3 is rewritten in the editor', async () => {
    const { executor, written } = executorWith('void setup() {\n  ledcSetup(0, 5000, 8);\n  ledcAttachPin(4, 0);\n  ledcWrite(0, 128);\n}\nvoid loop() {}\n', 'esp32:esp32:esp32');
    const check = { success: false, code: 'CODE_ERROR', diagnostics: [{ file: '/s/s.ino', line: 2, col: 3, level: 'error', message: "'ledcSetup' was not declared in this scope" }] };
    expect(await executor.applyKnownRewrite(check)).toEqual({ applied: ['esp32-ledc-core3'] });
    expect(written).toEqual(['void setup() {\n  ledcAttach(4, 5000, 8);\n  ledcWrite(4, 128);\n}\nvoid loop() {}\n']);
  });

  test('nothing to fix, a passing build or no editor: nothing is written', async () => {
    const { executor, written } = executorWith('void setup() {}\nvoid loop() {}\n', 'arduino:avr:uno');
    expect(await executor.applyKnownRewrite({ success: false, diagnostics: [{ file: 's.ino', line: 1, level: 'error', message: "call of overloaded 'f(int)' is ambiguous" }] })).toBeNull();
    expect(await executor.applyKnownRewrite({ success: true })).toBeNull();
    expect(written).toEqual([]);
    expect(await new ToolExecutor({}, {}, {}, null).applyKnownRewrite({ success: false })).toBeNull();
  });
});

describe('help that comes with a result', () => {
  const failing = { success: false, code: 'CODE_ERROR', title: 'Compilation failed', output: "/x/a.ino:4:3: error: 'class Gyro' has no member named 'setRange'" };
  const callbacks = (more = {}) => ({ getCurrentSketchPath: async () => '/p/a.ino', getSelectedBoard: async () => 'esp32:esp32:esp32', getSketchCode: async () => '#include <Gyro.h>', saveSketch: async () => {}, ...more });
  const make = (more) => {
    const executor = new ToolExecutor({ compile: async () => failing }, {}, {}, null);
    executor.setUICallbacks(callbacks(more));
    return executor;
  };

  it('a failed build says what the library really has, even when the fix lookup fails', async () => {
    const executor = make({ knownFixes: async () => { throw new Error('offline'); } });
    executor.librarySearch = { warm: async () => {}, forErrors: async ({ output, code }) => [`${code} ${output.includes('setRange')}`] };
    expect(await executor.execute({ name: 'compile_sketch', arguments: {} })).toMatchObject({ success: false, fromLibraries: ['#include <Gyro.h> true'] });
  });

  it('an unproven fix is a hint; a similar error\'s fix is named as that', async () => {
    const note = async (known) => (await make({ knownFixes: async () => known }).execute({ name: 'compile_sketch', arguments: {} })).note;
    expect(await note({ proven: true, local: [{ diff: 'd' }] })).toMatch(/before trying anything else/);
    expect(await note({ proven: false, local: [], shared: [{ diff: 'd' }] })).toMatch(/not confirmed by others/);
    expect(await note({ proven: false, local: [], shared: [], similar: [{ error: 'e', diff: 'd' }] })).toMatch(/not this exact one/);
  });

  it('looks a function up in the installed libraries, and says when one is not installed', async () => {
    const executor = make();
    executor.arduinoService.libraries = {};
    executor.librarySearch = { search: async ({ name }) => (name === 'Nope' ? { searched: [], functions: [], results: [] } : { searched: ['Gyro 1.0'], functions: ['Gyro: void setAccelerometerRange(range_t);'], results: [{ library: 'Gyro 1.0', file: 'Gyro.h', line: 1, text: 'x'.repeat(5000) }] }) };
    const look = (args) => executor.execute({ name: 'libraries', arguments: { action: 'lookup', ...args } });
    const found = await look({ query: 'range' });
    expect(found.functions[0]).toMatch(/setAccelerometerRange/);
    expect(found.extracts[0]).toMatchObject({ from: 'Gyro 1.0, Gyro.h:1' });
    expect(found.extracts[0].text.length).toBe(1600);
    expect((await look({ query: 'range', name: 'Nope' })).note).toMatch(/not installed/);
    expect((await look({})).success).toBe(false);
  });

  it('parts nobody knows, and parts that clash, are noticed', async () => {
    const knowledgeGap = jest.fn();
    const executor = make({ knowledgeGap });
    await executor.execute({ name: 'get_component_guide', arguments: { query: 'AS7341 spectral sensor' } });
    expect(knowledgeGap).toHaveBeenCalledWith('part', 'AS7341 spectral sensor');
    expect((await executor.execute({ name: 'show_parts', arguments: { parts: ['MPU6050', 'MPU6050'] } })).partsTogether[0]).toMatch(/0x69/);
    expect((await executor.execute({ name: 'show_parts', arguments: { parts: ['red LED'] } })).partsTogether).toBeUndefined();
  });

  it('puts a finished project in the editor only when one was offered', async () => {
    const setEditorCode = jest.fn();
    const executor = make({ setEditorCode });
    expect((await executor.execute({ name: 'use_finished_project', arguments: {} })).success).toBe(false);
    executor.finishedProject = { sketch: 'void setup(){}' };
    expect((await executor.execute({ name: 'use_finished_project', arguments: {} })).success).toBe(true);
    expect(setEditorCode).toHaveBeenCalledWith('void setup(){}');
  });
});
