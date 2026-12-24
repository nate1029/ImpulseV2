/**
 * compile() and upload() as build jobs: output streamed line by line, the
 * memory summary and failure codes parsed, one job at a time.
 */
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('child_process', () => ({ spawn: jest.fn() }));
jest.mock('../../utils/errorHandler', () => ({
  handle: jest.fn((err) => ({ success: false, error: { message: err.message, code: err.code } })),
  validateInput: jest.fn(() => ({ valid: true, errors: [] })),
  getFriendlyMessage: jest.fn((err) => err.message),
}));

const { spawn } = require('child_process');
const ArduinoService = require('../arduinoService');

/** A child process that prints a script: ['out'|'err', text] chunks, then ['exit', code]. */
function fakeProcess(script) {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.killed = false;
  proc.kill = jest.fn(() => { proc.killed = true; setImmediate(() => proc.emit('close', null)); });
  setImmediate(async () => {
    for (const [kind, value] of script) {
      if (proc.killed) return;
      if (kind === 'exit') { proc.emit('close', value); return; }
      proc[kind === 'out' ? 'stdout' : 'stderr'].emit('data', Buffer.from(value));
      await new Promise((r) => setImmediate(r));
    }
  });
  return proc;
}

const UNO_OK = [
  ['out', 'Detecting libraries used...\n'],
  ['out', '/x/bin/avr-g++ -c -g -Os -w -std=gnu++11 -fpermissive -fno-exceptions -ffunction-sections -fdata-sections -fno-threadsafe-statics -Wno-error=narrowing -MMD -flto -mmcu=atmega328p -DF_CPU=16000000L -DARDUINO=10607 -DARDUINO_AVR_UNO -DARDUINO_ARCH_AVR -I/x/cores/arduino -I/x/variants/standard /tmp/sketch/Blink.ino.cpp -o /dev/null\n'],
  ['out', 'Compiling sketch...\nCompiling libraries...\nCompiling core...\nLinking everything together...\n'],
  ['out', 'Sketch uses 924 bytes (2%) of program storage space. Maximum is 32256 bytes.\nGlobal variables use 9 bytes (0%) of dynamic memory, leaving 2039 bytes for local variables. Maximum is 2048 bytes.\n'],
  ['exit', 0],
];

const UNO_TOO_BIG = [
  ['out', 'Linking everything together...\n'],
  ['out', 'Sketch uses 40102 bytes (124%) of program storage space. Maximum is 32256 bytes.\nGlobal variables use 9 bytes (0%) of dynamic memory, leaving 2039 bytes for local variables. Maximum is 2048 bytes.\n'],
  ['err', 'Sketch too big; see https://support.arduino.cc/hc/en-us/articles/360013825179 for tips on reducing it.\ntext section exceeds available space in board\nError during build: text section exceeds available space in board\n'],
  ['exit', 1],
];

describe('ArduinoService build jobs', () => {
  let service;
  let dir;
  let sketch;

  beforeEach(() => {
    spawn.mockReset();
    service = new ArduinoService({ cliPath: '/fake/arduino-cli' });
    service.checkCLI = async () => true;
    service.ensureCoreIndexed = async () => {};
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-build-'));
    sketch = path.join(dir, 'Blink.ino');
    fs.writeFileSync(sketch, 'void setup(){} void loop(){}');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('streams a compile and returns Arduino IDE\'s memory summary', async () => {
    const events = [];
    service.jobs.on('event', (e) => events.push(e));
    spawn.mockImplementationOnce(() => fakeProcess(UNO_OK));
    const result = await service.compile(sketch, 'arduino:avr:uno');
    expect(spawn).toHaveBeenCalledWith(
      '/fake/arduino-cli',
      expect.arrayContaining(['compile', '--fqbn', 'arduino:avr:uno', '--verbose', '--output-dir', sketch]),
      expect.objectContaining({ cwd: dir })
    );
    const spawnArgs = spawn.mock.calls[0][1];
    expect(spawnArgs.slice(0, 4)).toEqual(['compile', '--fqbn', 'arduino:avr:uno', '--verbose']);
    expect(spawnArgs[spawnArgs.length - 1]).toBe(sketch);
    expect(spawnArgs).toContain('--output-dir');
    expect(result.success).toBe(true);
    expect(result.memory.flash).toEqual({ used: 924, percent: 2, max: 32256 });
    expect(result.summary).toEqual([
      'Sketch uses 924 bytes (2%) of program storage space. Maximum is 32,256 bytes.',
      'Global variables use 9 bytes (0%) of dynamic memory, leaving 2,039 bytes for local variables. Maximum is 2,048 bytes.',
    ]);
    expect(result.programSize).toBe(924);
    expect(result.usagePercent).toBe(2);
    expect(result.message).toMatch(/^Sketch uses 924 bytes/);
    const stages = events.filter((e) => e.phase === 'stage').map((e) => e.stage);
    expect(stages).toEqual(['compiling', 'detecting', 'compiling-sketch', 'compiling-libraries', 'compiling-core', 'linking', 'sizing']);
    const shown = events.filter((e) => e.phase === 'output').flatMap((e) => e.lines);
    expect(shown).toContain('Compiling sketch...');
    expect(shown.some((l) => l.includes('avr-g++ -c -g -Os'))).toBe(false); // compiler command lines stay out of the live view
    expect(result.output).toContain('avr-g++ -c -g -Os'); // but the full log keeps them
    expect(events[events.length - 1]).toMatchObject({ phase: 'done', ok: true, kind: 'compile' });
  });

  it('waits for the ESP32 boards when they are still being installed, then builds', async () => {
    let installed = false;
    service.installEsp32 = jest.fn(async () => { installed = true; });
    spawn.mockImplementation((cmd, args) => fakeProcess(args[0] !== 'compile' ? [['exit', 0]] : installed ? UNO_OK
      : [['err', "Error during build: Platform 'esp32:esp32' not found: platform not installed\n"], ['exit', 1]]));
    const result = await service.compile(sketch, 'esp32:esp32:esp32s3');
    expect(result.success).toBe(true);
    expect(service.installEsp32).toHaveBeenCalledTimes(1);
  });

  it('names a sketch that is too big, with the numbers, instead of a bare exit code', async () => {
    spawn.mockImplementationOnce(() => fakeProcess(UNO_TOO_BIG));
    const result = await service.compile(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(false);
    expect(result.code).toBe('SKETCH_TOO_BIG');
    expect(result.title).toBe("The sketch is too big: 40,102 bytes, and this board's flash holds 32,256");
    expect(result.hint).toMatch(/PROGMEM/);
    expect(result.summary[0]).toBe('Sketch uses 40,102 bytes (124%) of program storage space. Maximum is 32,256 bytes.');
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.output).toContain('text section exceeds available space');
  });

  it('runs an upload as one job with a compiling and an uploading stage', async () => {
    const events = [];
    service.jobs.on('event', (e) => events.push(e));
    service.listPorts = async () => [{ port: '/dev/cu.usbmodem1101' }];
    spawn
      .mockImplementationOnce(() => fakeProcess(UNO_OK))
      .mockImplementationOnce(() => fakeProcess([
        ['err', 'avrdude: AVR device initialized and ready to accept instructions\navrdude: Device signature = 0x1e950f (probably m328p)\n'],
        ['err', 'avrdude: writing flash (924 bytes):\nWriting | ##########                                         | 20% 0.02s\nWriting | ################################################## | 100% 0.15s\n'],
        ['err', 'avrdude: reading on-chip flash data:\nReading | ################################################## | 100% 0.12s\navrdude: 924 bytes of flash verified\n\navrdude done.  Thank you.\n'],
        ['exit', 0],
      ]));
    const result = await service.upload(sketch, 'arduino:avr:uno', '/dev/cu.usbmodem1101');
    expect(result.success).toBe(true);
    expect(result.port).toBe('/dev/cu.usbmodem1101');
    expect(result.memory.flash.used).toBe(924);
    expect(events.filter((e) => e.phase === 'start')).toHaveLength(1);
    const stages = events.filter((e) => e.phase === 'stage').map((e) => e.stage);
    expect(stages.slice(0, 1)).toEqual(['compiling']);
    expect(stages).toEqual(expect.arrayContaining(['uploading', 'connecting', 'writing', 'verifying']));
    expect(stages.indexOf('uploading')).toBeGreaterThan(stages.indexOf('sizing'));
    // Writing 20%, 100%, then the verification read's own 100%.
    expect(events.filter((e) => e.phase === 'progress').map((e) => e.percent)).toEqual([20, 100, 100]);
    expect(events[events.length - 1]).toMatchObject({ phase: 'done', ok: true, kind: 'upload', port: '/dev/cu.usbmodem1101' });
  });

  it('shows an upload bar while it is drawn, and does not compile an unchanged sketch again', async () => {
    const events = [];
    service.jobs.on('event', (e) => events.push(e));
    service.listPorts = async () => [{ port: 'COM3' }];
    const upload = () => fakeProcess([
      ['err', 'avrdude: AVR device initialized and ready to accept instructions\n\nReading | '],
      ['err', '################################################## | 100% 0.00s\n'],
      ['err', 'avrdude: writing flash (924 bytes):\n\nWriting | ##########'],
      ['err', '##########'],
      ['err', '############################## | 100% 0.15s\n'],
      ['out', '\rWriting at 0x00010000 [==>   ]  33.3% 65536/196608 bytes...'],
      ['out', '\rWriting at 0x00020000 [====> ]  66.7% 131072/196608 bytes...'],
      ['exit', 0],
    ]);
    spawn.mockImplementationOnce(() => fakeProcess(UNO_OK)).mockImplementationOnce(upload).mockImplementationOnce(upload);
    expect((await service.compile(sketch, 'arduino:avr:uno')).success).toBe(true);
    expect((await service.upload(sketch, 'arduino:avr:uno', 'COM3')).success).toBe(true);
    expect(events.filter((e) => e.phase === 'progress').map((e) => e.percent)).toEqual([20, 40, 100, 33, 66]);
    const second = await service.upload(sketch, 'arduino:avr:uno', 'COM3');
    expect(second.memory.flash.used).toBe(924); // the memory summary of the build it sent
    expect(spawn.mock.calls.map((c) => c[1][0])).toEqual(['compile', 'upload', 'upload']);
    // Edited: compiled again.
    fs.writeFileSync(sketch, 'void setup(){} void loop(){ delay(1); }');
    spawn.mockImplementationOnce(() => fakeProcess(UNO_OK)).mockImplementationOnce(upload);
    await service.upload(sketch, 'arduino:avr:uno', 'COM3');
    expect(spawn.mock.calls.map((c) => c[1][0]).slice(3)).toEqual(['compile', 'upload']);
  });

  it('explains an upload that cannot sync with the board', async () => {
    service.listPorts = async () => [{ port: '/dev/cu.usbserial-1' }];
    spawn
      .mockImplementationOnce(() => fakeProcess(UNO_OK))
      .mockImplementationOnce(() => fakeProcess([
        ['err', 'avrdude: stk500_recv(): programmer is not responding\navrdude: stk500_getsync() attempt 1 of 10: not in sync: resp=0x00\n'],
        ['err', 'Failed uploading: uploading error: exit status 1\n'],
        ['exit', 1],
      ]));
    const result = await service.upload(sketch, 'arduino:avr:nano', '/dev/cu.usbserial-1');
    expect(result.success).toBe(false);
    expect(result.code).toBe('UPLOAD_SYNC');
    expect(result.title).toBe('The board did not answer the programmer');
    expect(result.hint).toMatch(/pins 0 and 1/);
  });

  it('refuses a different job while one runs and joins the same one', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    spawn.mockImplementationOnce(() => {
      const proc = fakeProcess([]);
      gate.then(() => { for (const [k, v] of UNO_OK) { if (k === 'exit') proc.emit('close', v); else proc[k === 'out' ? 'stdout' : 'stderr'].emit('data', Buffer.from(v)); } });
      return proc;
    });
    const first = service.compile(sketch, 'arduino:avr:uno');
    await new Promise((r) => setImmediate(r));
    const second = service.compile(sketch, 'arduino:avr:uno');
    service.listPorts = async () => [{ port: '/dev/x' }];
    const busy = await service.upload(sketch, 'arduino:avr:uno', '/dev/x');
    expect(busy.success).toBe(false);
    expect(busy.code).toBe('BUSY');
    expect(busy.title).toMatch(/A compile is already running/);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('stops a build that prints nothing for too long and says so', async () => {
    service.timeouts.compileIdleMs = 80;
    spawn.mockImplementationOnce(() => fakeProcess([['out', 'Compiling sketch...\n']]));
    const result = await service.compile(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(false);
    expect(result.code).toBe('TIMEOUT');
    expect(result.title).toBe('The build stopped responding');
    expect(result.hint).toMatch(/Nothing was printed/);
  });

  it('a successful compile writes firmware into the cache via the output-dir', async () => {
    // The fake compile succeeds and writes Blink.ino.hex into --output-dir before exiting.
    spawn.mockImplementationOnce((cli, args) => {
      const outDirIdx = args.indexOf('--output-dir');
      const outDir = outDirIdx >= 0 ? args[outDirIdx + 1] : null;
      const proc = fakeProcess([]);
      setImmediate(async () => {
        if (outDir) {
          try { fs.mkdirSync(outDir, { recursive: true }); } catch (_e) { /* already exists */ }
          fs.writeFileSync(path.join(outDir, 'Blink.ino.hex'), ':00000001FF');
        }
        for (const [kind, value] of UNO_OK) {
          if (kind === 'exit') { proc.emit('close', value); return; }
          proc[kind === 'out' ? 'stdout' : 'stderr'].emit('data', Buffer.from(value));
          await new Promise((r) => setImmediate(r));
        }
      });
      return proc;
    });
    // compile() triggers _compileJob
    await service.compile(sketch, 'arduino:avr:uno');
    expect(spawn).toHaveBeenCalledTimes(1);
    // Now compileHex should hit the firmware cache (no second spawn)
    service.autoInstallLibraries = false;
    const hexResult = await service.compileHex(sketch, 'arduino:avr:uno');
    expect(hexResult.success).toBe(true);
    expect(hexResult.hex).toBe(':00000001FF');
    expect(spawn).toHaveBeenCalledTimes(1); // still just the one
  });

  it('after a successful compile the --output-dir folder no longer exists', async () => {
    let capturedOutputDir = null;
    spawn.mockImplementationOnce((cli, args) => {
      const outDirIdx = args.indexOf('--output-dir');
      capturedOutputDir = outDirIdx >= 0 ? args[outDirIdx + 1] : null;
      const proc = fakeProcess([]);
      setImmediate(async () => {
        if (capturedOutputDir) {
          try { fs.mkdirSync(capturedOutputDir, { recursive: true }); } catch (_e) { /* already exists */ }
          fs.writeFileSync(path.join(capturedOutputDir, 'Blink.ino.hex'), ':00000001FF');
        }
        for (const [kind, value] of UNO_OK) {
          if (kind === 'exit') { proc.emit('close', value); return; }
          proc[kind === 'out' ? 'stdout' : 'stderr'].emit('data', Buffer.from(value));
          await new Promise((r) => setImmediate(r));
        }
      });
      return proc;
    });
    await service.compile(sketch, 'arduino:avr:uno');
    if (capturedOutputDir) {
      expect(fs.existsSync(capturedOutputDir)).toBe(false);
    }
  });
});

// ===== Task 2: compile through the daemon =====
describe('ArduinoService compile through the daemon', () => {
  let service;
  let dir;
  let sketch;

  beforeEach(() => {
    spawn.mockReset();
    service = new ArduinoService({ cliPath: '/fake/arduino-cli' });
    service.checkCLI = async () => true;
    service.ensureCoreIndexed = async () => {};
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-daemon-'));
    sketch = path.join(dir, 'Blink.ino');
    fs.writeFileSync(sketch, 'void setup(){} void loop(){}');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const daemonWith = (script, { daemonFailed = false } = {}) => ({
    ready: jest.fn(async () => ({ client: {}, instance: { id: 1 } })),
    restart: jest.fn(),
    compileProcess: jest.fn(() => Object.assign(fakeProcess(script), { daemonFailed })),
  });

  // 1. compile through the daemon succeeds
  it('compile() with daemon succeeds; compileProcess called; spawn not called with compile', async () => {
    service.daemon = daemonWith(UNO_OK);
    const result = await service.compile(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(true);
    expect(result.memory.flash.used).toBe(924);
    expect(service.daemon.compileProcess).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fqbn: 'arduino:avr:uno', sketch_path: sketch, verbose: true })
    );
    // spawn not called with 'compile' as first arg
    const compileCalls = spawn.mock.calls.filter((c) => c[1]?.[0] === 'compile');
    expect(compileCalls).toHaveLength(0);
  });

  // 2. failing build through daemon
  it('failing build through daemon: resolves success:false with diagnostic', async () => {
    service.daemon = daemonWith([
      ['err', "/x/Blink.ino:3:1: error: expected ';' before '}' token\nError during build: exit status 1\n"],
      ['exit', 1],
    ]);
    const result = await service.compile(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(false);
    const compileCalls = spawn.mock.calls.filter((c) => c[1]?.[0] === 'compile');
    expect(compileCalls).toHaveLength(0);
  });

  // 3. daemonFailed: falls back to spawn
  it('daemonFailed: compile() falls back to spawn and succeeds', async () => {
    service.daemon = daemonWith(
      [['err', 'Error during build: nope\n'], ['exit', 1]],
      { daemonFailed: true }
    );
    spawn.mockImplementation(() => fakeProcess(UNO_OK));
    const result = await service.compile(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(true);
    const compileCalls = spawn.mock.calls.filter((c) => c[1]?.[0] === 'compile');
    expect(compileCalls).toHaveLength(1);
  });

  // 4. daemon.ready rejects: compile succeeds through spawn
  it('daemon.ready rejects: compile() succeeds through spawn', async () => {
    service.daemon = { ready: jest.fn().mockRejectedValue(new Error('down')), restart: jest.fn() };
    spawn.mockImplementation(() => fakeProcess(UNO_OK));
    const result = await service.compile(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(true);
    const compileCalls = spawn.mock.calls.filter((c) => c[1]?.[0] === 'compile');
    expect(compileCalls).toHaveLength(1);
  });

  // 5. Cancel: daemon process never exits on its own, cancel stops it
  it('cancel: daemon process killed on cancel; resolves CANCELLED; spawn not called with compile', async () => {
    // fakeProcess without ['exit'] never closes on its own; kill() emits close(null)
    const neverEndingProc = Object.assign(fakeProcess([['out', 'Compiling sketch...\n']]), { daemonFailed: false });
    let procStarted = false;
    service.daemon = {
      ready: jest.fn(async () => ({ client: {}, instance: { id: 1 } })),
      restart: jest.fn(),
      compileProcess: jest.fn(() => { procStarted = true; return neverEndingProc; }),
    };
    const compileP = service.compile(sketch, 'arduino:avr:uno');
    // Wait until _runStreaming has called start() (and thus registered the signal listener)
    while (!procStarted) await new Promise((r) => setImmediate(r));
    service.jobs.cancel();
    const result = await compileP;
    expect(neverEndingProc.kill).toHaveBeenCalled();
    expect(result.code).toBe('CANCELLED');
    const compileCalls = spawn.mock.calls.filter((c) => c[1]?.[0] === 'compile');
    expect(compileCalls).toHaveLength(0);
  }, 10000);
});

// ===== Task 3: _compileHexOnce through the daemon =====
describe('ArduinoService compileHex through the daemon', () => {
  let service;
  let dir;
  let sketch;

  beforeEach(() => {
    spawn.mockReset();
    service = new ArduinoService({ cliPath: '/fake/arduino-cli' });
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-hex-daemon-'));
    sketch = path.join(dir, 'Blink.ino');
    fs.writeFileSync(sketch, 'void setup(){} void loop(){}');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const hexDaemon = ({ code = 0, stderr = '', daemonFailed = false } = {}) => ({
    ready: jest.fn(async () => ({ client: {}, instance: { id: 1 } })),
    restart: jest.fn(),
    compileProcess: jest.fn((session, request) => {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = jest.fn();
      proc.daemonFailed = daemonFailed;
      setImmediate(() => {
        if (stderr) proc.stderr.emit('data', Buffer.from(stderr));
        if (code === 0) fs.writeFileSync(path.join(request.export_dir, 'Blink.ino.hex'), ':00000001FF\n');
        proc.emit('close', code);
      });
      return proc;
    }),
  });

  // 1. success
  it('_compileHexOnce: daemon success resolves {success:true, hex}; request has correct fields', async () => {
    const daemon = hexDaemon();
    service.daemon = daemon;
    const result = await service._compileHexOnce(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(true);
    expect(result.hex).toBe(':00000001FF\n');
    const [, request] = daemon.compileProcess.mock.calls[0];
    expect(request.fqbn).toBe('arduino:avr:uno');
    expect(request.sketch_path).toBe(sketch);
    expect(typeof request.export_dir).toBe('string');
    expect(fs.existsSync(request.export_dir)).toBe(false);
    expect(request.build_properties).toEqual([]);
  });

  // 2. build_properties filter
  it('_compileHexOnce: only valid build.f_cpu passes; evil key excluded', async () => {
    const daemon = hexDaemon();
    service.daemon = daemon;
    await service._compileHexOnce(sketch, 'arduino:avr:uno', { properties: { 'build.f_cpu': '8000000L', evil: 'x' } });
    const [, request] = daemon.compileProcess.mock.calls[0];
    expect(request.build_properties).toEqual(['build.f_cpu=8000000L']);
  });

  // 3. compiler failure — spawn not called
  it('_compileHexOnce: compiler failure resolves success:false; spawn not called', async () => {
    service.daemon = hexDaemon({ code: 1, stderr: "x.ino:1:1: error: nope\nError during build: exit status 1\n" });
    const result = await service._compileHexOnce(sketch, 'arduino:avr:uno');
    expect(result.success).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });

  // 4. daemonFailed fallback with missingCore
  it('_compileHexOnce: daemonFailed falls back to spawn; missingCore set for rp2040', async () => {
    service.daemon = hexDaemon({ code: 1, daemonFailed: true });
    spawn.mockImplementationOnce(() => fakeProcess([
      ['err', "Platform 'rp2040:rp2040' not found: platform not installed\nError during build: exit status 1\n"],
      ['exit', 1],
    ]));
    const result = await service._compileHexOnce(sketch, 'rp2040:rp2040:rpipico');
    expect(result.success).toBe(false);
    expect(result.missingCore).toBeTruthy();
    expect(spawn).toHaveBeenCalled();
  });
});
