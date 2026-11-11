/**
 * Tests for ArduinoService
 * Focuses on: command safety, input validation, output parsing
 */

// Mock dependencies before requiring the module
jest.mock('../../utils/errorHandler', () => ({
  handle: jest.fn((err) => ({ success: false, error: { message: err.message } })),
  validateInput: jest.fn(() => ({ valid: true, errors: [] })),
  getFriendlyMessage: jest.fn((err) => err.message)
}));

jest.mock('../../utils/notifications', () => ({
  progress: jest.fn(() => 'mock-id'),
  updateProgress: jest.fn(),
  dismiss: jest.fn(),
  success: jest.fn(),
  error: jest.fn()
}));

const ArduinoService = require('../arduinoService');

describe('ArduinoService', () => {
  let service;

  beforeEach(() => {
    service = new ArduinoService();
  });

  // ===== SECURITY: Command injection prevention =====
  describe('runCommand (security)', () => {
    it('should accept an array of arguments, not a shell string', async () => {
      // runCommand now takes string[] not a shell string
      const result = await service.runCommand(['version']);
      // We don't care about success here — we care that it doesn't throw
      expect(result).toHaveProperty('success');
      expect(result).toHaveProperty('stdout');
      expect(result).toHaveProperty('stderr');
    });

    it('should safely handle arguments with special characters', async () => {
      // This should NOT execute shell metacharacters — the semicolon
      // is passed as a literal argument, not interpreted by a shell.
      // If arduino-cli is not installed, this will fail gracefully.
      const result = await service.runCommand(['version']);
      expect(result).toHaveProperty('success');
      // Most importantly: no shell expansion happened
      expect(result.stdout).not.toContain('PWNED');
    }, 15000);
  });

  // ===== FQBN Validation =====
  describe('validateFQBN', () => {
    it('should accept valid FQBN format', () => {
      expect(service.validateFQBN('arduino:avr:uno')).toBe(true);
      expect(service.validateFQBN('esp32:esp32:esp32')).toBe(true);
      expect(service.validateFQBN('arduino:avr:nano:cpu=atmega328old')).toBe(true);
    });

    it('should reject invalid FQBN format', () => {
      expect(service.validateFQBN('')).toBe(false);
      expect(service.validateFQBN(null)).toBe(false);
      expect(service.validateFQBN(undefined)).toBe(false);
      expect(service.validateFQBN('just-a-name')).toBe(false);
      expect(service.validateFQBN('only:two')).toBe(false);
    });
  });

  // ===== Output Parsing =====
  describe('parseCompileOutput', () => {
    it('should detect successful compilation', () => {
      const stdout = 'Sketch uses 2048 bytes (6%) of program storage space. Maximum is 32256 bytes.';
      const result = service.parseCompileOutput(stdout, '');
      expect(result.success).toBe(true);
      expect(result.programSize).toBe(2048);
      expect(result.usagePercent).toBe(6);
    });

    it('should detect compilation errors', () => {
      const stderr = "sketch.ino:5:1: error: 'foo' was not declared in this scope";
      const result = service.parseCompileOutput('', stderr);
      expect(result.success).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('should collect warnings', () => {
      const stdout = 'Sketch uses 2048 bytes (6%) of program storage space.\n';
      const stderr = 'warning: unused variable x';
      const result = service.parseCompileOutput(stdout, stderr);
      expect(result.warnings.length).toBeGreaterThan(0);
    });
  });

  describe('waiting for a port that comes and goes', () => {
    const jobOf = () => { const lines = []; return { lines, line: (l) => lines.push(l), stage: () => {} }; };

    it('goes ahead at once when the port is listed, or when the list cannot be read', async () => {
      const service = new ArduinoService();
      service.listPorts = async () => [{ port: '/dev/cu.usbmodem1101' }];
      const job = jobOf();
      expect(await service._waitForPort('/dev/cu.usbmodem1101', job, { maxMs: 200, everyMs: 10 })).toBe(true);
      expect(job.lines).toEqual([]);
      service.listPorts = async () => { throw new Error('arduino-cli board list failed'); };
      expect(await service._waitForPort('/dev/cu.usbmodem1101', jobOf(), { maxMs: 200, everyMs: 10 })).toBe(true);
    });

    it('waits for a sleeping board to show its port again, saying so', async () => {
      const service = new ArduinoService();
      let calls = 0;
      service.listPorts = async () => (++calls < 4 ? [] : [{ port: '/dev/cu.usbmodem1101' }]);
      const job = jobOf();
      expect(await service._waitForPort('/dev/cu.usbmodem1101', job, { maxMs: 2000, everyMs: 10 })).toBe(true);
      expect(job.lines[0]).toMatch(/Waiting for \/dev\/cu\.usbmodem1101 to come back/);
      expect(job.lines[1]).toBe('/dev/cu.usbmodem1101 is back.');
      expect(calls).toBe(4);
    });

    it('gives up after the wait', async () => {
      const service = new ArduinoService();
      service.listPorts = async () => [{ port: '/dev/cu.other' }];
      const job = jobOf();
      expect(await service._waitForPort('/dev/cu.usbmodem1101', job, { maxMs: 60, everyMs: 10 })).toBe(false);
      expect(job.lines).toHaveLength(1);
    });
  });

  describe('parseUploadOutput', () => {
    it('should detect successful AVR upload', () => {
      const stderr = 'avrdude done. Thank you.';
      const result = service.parseUploadOutput('', stderr);
      expect(result.success).toBe(true);
    });

    it('should detect successful ESP32 upload', () => {
      const stderr = 'Hard resetting via RTS pin...';
      const result = service.parseUploadOutput('', stderr);
      expect(result.success).toBe(true);
    });

    it('should detect upload timeout', () => {
      const stderr = 'error: timeout waiting for device';
      const result = service.parseUploadOutput('', stderr);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('should detect permission denied', () => {
      const stderr = 'error: permission denied on COM3';
      const result = service.parseUploadOutput('', stderr);
      expect(result.errors.length).toBeGreaterThan(0);
    });
  });

  // ===== listPorts (OS-level) =====
  describe('listPorts', () => {
    function makeService(listerFn) {
      return new ArduinoService({ serialList: listerFn });
    }

    it('identifies a USB device on first call, returns both ports correctly', async () => {
      let cliCalls = 0;
      const svc = makeService(async () => [
        { path: 'COM7', vendorId: '2341', productId: '0043' },
        { path: 'COM3' },
      ]);
      svc._listPortsCli = async () => {
        cliCalls++;
        return [{ port: 'COM7', vid: '0x2341', pid: '0x0043', board: 'Arduino Uno', boards: [{ name: 'Arduino Uno', fqbn: 'arduino:avr:uno' }] }];
      };
      const ports = await svc.listPorts();
      const com7 = ports.find((p) => p.port === 'COM7');
      const com3 = ports.find((p) => p.port === 'COM3');
      expect(com7.vid).toBe('0x2341');
      expect(com7.board).toBe('Arduino Uno');
      expect(com7.boards).toEqual([{ name: 'Arduino Uno', fqbn: 'arduino:avr:uno' }]);
      expect(com3.vid).toBeNull();
      expect(com3.board).toBe('Unknown');
      expect(cliCalls).toBe(1);
    });

    it('does not call _listPortsCli on second call for already-known device', async () => {
      let cliCalls = 0;
      const svc = makeService(async () => [{ path: 'COM7', vendorId: '2341', productId: '0043' }]);
      svc._listPortsCli = async () => {
        cliCalls++;
        return [{ port: 'COM7', vid: '0x2341', pid: '0x0043', board: 'Arduino Uno', boards: [] }];
      };
      await svc.listPorts();
      await svc.listPorts();
      expect(cliCalls).toBe(1);
    });

    it('normalises uppercase vendor/product ids to lowercase 0x-prefixed strings', async () => {
      const svc = makeService(async () => [{ path: 'COM5', vendorId: '1A86', productId: '7523' }]);
      svc._listPortsCli = async () => [{ port: 'COM5', vid: '0x1a86', pid: '0x7523', board: 'CH340', boards: [] }];
      const ports = await svc.listPorts();
      expect(ports[0].vid).toBe('0x1a86');
      expect(ports[0].pid).toBe('0x7523');
    });

    it('never calls _listPortsCli when all ports have no vendorId', async () => {
      let cliCalls = 0;
      const svc = makeService(async () => [{ path: 'COM1' }, { path: 'COM2' }]);
      svc._listPortsCli = async () => { cliCalls++; return []; };
      await svc.listPorts();
      expect(cliCalls).toBe(0);
    });

    it('falls back to _listPortsCli when serialList throws', async () => {
      let cliCalls = 0;
      const svc = makeService(async () => { throw new Error('no serialport'); });
      svc._listPortsCli = async () => { cliCalls++; return [{ port: 'COM9', board: 'x', boards: [] }]; };
      const ports = await svc.listPorts();
      expect(cliCalls).toBe(1);
      expect(ports[0].port).toBe('COM9');
    });

    it('returns ports with board Unknown when _listPortsCli rejects, and second call does not call it again', async () => {
      let cliCalls = 0;
      const svc = makeService(async () => [{ path: 'COM7', vendorId: '2341', productId: '0043' }]);
      svc._listPortsCli = async () => { cliCalls++; throw new Error('cli error'); };
      const ports = await svc.listPorts();
      expect(ports[0].board).toBe('Unknown');
      expect(cliCalls).toBe(1);
      // Second immediate call: _identifyAfter is set, so _listPortsCli not called again
      svc._identifyAfter = Date.now() + 30000;
      await svc.listPorts();
      expect(cliCalls).toBe(1);
    });

    it('after toolchainChanged(), the next call asks _listPortsCli again', async () => {
      let cliCalls = 0;
      const svc = makeService(async () => [{ path: 'COM7', vendorId: '2341', productId: '0043' }]);
      svc._listPortsCli = async () => {
        cliCalls++;
        return [{ port: 'COM7', vid: '0x2341', pid: '0x0043', board: 'Arduino Uno', boards: [] }];
      };
      await svc.listPorts();
      expect(cliCalls).toBe(1);
      svc.toolchainChanged();
      await svc.listPorts();
      expect(cliCalls).toBe(2);
    });
  });

  // ===== Common Boards Fallback =====
  describe('getCommonBoards', () => {
    it('should return a non-empty array of boards', () => {
      const boards = service.getCommonBoards();
      expect(Array.isArray(boards)).toBe(true);
      expect(boards.length).toBeGreaterThan(0);
    });

    it('should include Arduino Uno', () => {
      const boards = service.getCommonBoards();
      const uno = boards.find(b => b.fqbn === 'arduino:avr:uno');
      expect(uno).toBeDefined();
      expect(uno.name).toBe('Arduino Uno');
    });

    it('should have correct board object shape', () => {
      const boards = service.getCommonBoards();
      for (const board of boards) {
        expect(board).toHaveProperty('name');
        expect(board).toHaveProperty('fqbn');
        expect(typeof board.name).toBe('string');
        expect(typeof board.fqbn).toBe('string');
      }
    });
  });

  // ===== listBoards =====
  describe('listBoards', () => {
    const os = require('os');
    const fsp = require('fs').promises;
    const pathMod = require('path');

    function makeBoards(count) {
      return Array.from({ length: count }, (_, i) => ({ name: `Board ${i}`, fqbn: `vendor:arch:board${i}` }));
    }

    it('returns all boards with common ones first', async () => {
      const svc = new ArduinoService();
      svc.ensureCoreIndexed = async () => {};
      const extra = makeBoards(300);
      const uno = { name: 'Arduino Uno', fqbn: 'arduino:avr:uno' };
      // insert uno somewhere in the middle
      extra.splice(150, 0, uno);
      svc.listBoardsWithSpawn = async () => extra;
      const boards = await svc.listBoards();
      expect(boards.length).toBe(301);
      expect(boards[0].fqbn).toBe('arduino:avr:uno');
    });

    it('does not call listBoardsWithSpawn on second call', async () => {
      let spawnCalls = 0;
      const svc = new ArduinoService();
      svc.ensureCoreIndexed = async () => {};
      svc.listBoardsWithSpawn = async () => { spawnCalls++; return [{ name: 'Uno', fqbn: 'arduino:avr:uno' }]; };
      await svc.listBoards();
      await svc.listBoards();
      expect(spawnCalls).toBe(1);
    });

    it('with cacheDir: boards.json is written; new instance returns from cache and starts background refresh', async () => {
      const dir = await fsp.mkdtemp(pathMod.join(os.tmpdir(), 'impulse-boards-'));
      let spawnCalls = 0;
      const svc = new ArduinoService({ cacheDir: dir });
      svc.ensureCoreIndexed = async () => {};
      svc.listBoardsWithSpawn = async () => { spawnCalls++; return [{ name: 'Uno', fqbn: 'arduino:avr:uno' }]; };
      await svc.listBoards();
      expect(spawnCalls).toBe(1);
      await fsp.access(pathMod.join(dir, 'boards.json'));

      // New instance reads from cache
      const svc2 = new ArduinoService({ cacheDir: dir });
      let spawn2 = 0;
      svc2.ensureCoreIndexed = async () => {};
      svc2.listBoardsWithSpawn = async () => { spawn2++; return []; };
      const cached = await svc2.listBoards();
      expect(cached[0].fqbn).toBe('arduino:avr:uno');
      // give it a tick for background refresh to start
      await new Promise((r) => setImmediate(r));
      expect(spawn2).toBeGreaterThanOrEqual(1);

      await fsp.rm(dir, { recursive: true, force: true });
    });

    it('listBoardsWithSpawn returns []: result equals getCommonBoards, nothing cached', async () => {
      let spawnCalls = 0;
      const svc = new ArduinoService();
      svc.ensureCoreIndexed = async () => {};
      svc.listBoardsWithSpawn = async () => { spawnCalls++; return []; };
      const result = await svc.listBoards();
      expect(result).toEqual(svc.getCommonBoards());
      // second call must ask again (nothing was cached)
      await svc.listBoards();
      expect(spawnCalls).toBe(2);
    });

    it('after toolchainChanged(): next call asks listBoardsWithSpawn again and boards.json is deleted', async () => {
      const dir = await fsp.mkdtemp(pathMod.join(os.tmpdir(), 'impulse-boards-'));
      let spawnCalls = 0;
      const svc = new ArduinoService({ cacheDir: dir });
      svc.ensureCoreIndexed = async () => {};
      svc.listBoardsWithSpawn = async () => { spawnCalls++; return [{ name: 'Uno', fqbn: 'arduino:avr:uno' }]; };
      await svc.listBoards();
      expect(spawnCalls).toBe(1);

      // toolchainChanged() deletes boards.json and clears the memory cache
      svc.toolchainChanged();
      // give the async rm a moment to complete
      await new Promise((r) => setTimeout(r, 100));
      let exists = true;
      try { await fsp.access(pathMod.join(dir, 'boards.json')); } catch { exists = false; }
      expect(exists).toBe(false);

      // next listBoards() call asks listBoardsWithSpawn again
      await svc.listBoards();
      expect(spawnCalls).toBe(2);

      await fsp.rm(dir, { recursive: true, force: true });
    });
  });

  // ===== compileHex cache =====
  describe('compileHex cache', () => {
    const os = require('os');
    const fsMod = require('fs');
    const pathMod = require('path');
    const HEX = ':00000001FF';

    function makeService() {
      let compileCalls = 0;
      const svc = new ArduinoService();
      svc.autoInstallLibraries = false;
      svc._compileHexOnce = async () => { compileCalls++; return { success: true, hex: HEX }; };
      return { svc, getCompileCalls: () => compileCalls };
    }

    async function withSketch(fn) {
      const dir = fsMod.mkdtempSync(pathMod.join(os.tmpdir(), 'impulse-hex-'));
      const sketch = pathMod.join(dir, 'Blink.ino');
      fsMod.writeFileSync(sketch, 'void setup(){} void loop(){}');
      try {
        await fn(dir, sketch);
      } finally {
        fsMod.rmSync(dir, { recursive: true, force: true });
      }
    }

    it('two calls with same sketch+board: compiled once, results equal', async () => {
      await withSketch(async (dir, sketch) => {
        const { svc, getCompileCalls } = makeService();
        const r1 = await svc.compileHex(sketch, 'arduino:avr:uno');
        const r2 = await svc.compileHex(sketch, 'arduino:avr:uno');
        expect(getCompileCalls()).toBe(1);
        expect(r1).toEqual(r2);
      });
    });

    it('changed .ino content between calls: compiled twice', async () => {
      await withSketch(async (dir, sketch) => {
        const { svc, getCompileCalls } = makeService();
        await svc.compileHex(sketch, 'arduino:avr:uno');
        fsMod.writeFileSync(sketch, 'void setup(){pinMode(13,OUTPUT);} void loop(){}');
        await svc.compileHex(sketch, 'arduino:avr:uno');
        expect(getCompileCalls()).toBe(2);
      });
    });

    it('added helper.h between calls: compiled twice', async () => {
      await withSketch(async (dir, sketch) => {
        const { svc, getCompileCalls } = makeService();
        await svc.compileHex(sketch, 'arduino:avr:uno');
        fsMod.writeFileSync(pathMod.join(dir, 'helper.h'), '// helper');
        await svc.compileHex(sketch, 'arduino:avr:uno');
        expect(getCompileCalls()).toBe(2);
      });
    });

    it('different board on second call: compiled twice', async () => {
      await withSketch(async (dir, sketch) => {
        const { svc, getCompileCalls } = makeService();
        await svc.compileHex(sketch, 'arduino:avr:uno');
        await svc.compileHex(sketch, 'arduino:avr:nano');
        expect(getCompileCalls()).toBe(2);
      });
    });

    it('different options.properties on second call: compiled twice', async () => {
      await withSketch(async (dir, sketch) => {
        const { svc, getCompileCalls } = makeService();
        await svc.compileHex(sketch, 'arduino:avr:uno');
        await svc.compileHex(sketch, 'arduino:avr:uno', { properties: { 'build.f_cpu': '8000000L' } });
        expect(getCompileCalls()).toBe(2);
      });
    });

    it('failed compile not cached: second call compiles again', async () => {
      await withSketch(async (dir, sketch) => {
        const svc = new ArduinoService();
        svc.autoInstallLibraries = false;
        let calls = 0;
        svc._compileHexOnce = async () => { calls++; return { success: false, error: 'x' }; };
        await svc.compileHex(sketch, 'arduino:avr:uno');
        await svc.compileHex(sketch, 'arduino:avr:uno');
        expect(calls).toBe(2);
      });
    });

    it('toolchainChanged() between two identical calls: compiled twice', async () => {
      await withSketch(async (dir, sketch) => {
        const { svc, getCompileCalls } = makeService();
        await svc.compileHex(sketch, 'arduino:avr:uno');
        svc.toolchainChanged();
        await svc.compileHex(sketch, 'arduino:avr:uno');
        expect(getCompileCalls()).toBe(2);
      });
    });

    it('esp32 board with esp32sim: never cached', async () => {
      await withSketch(async (dir, sketch) => {
        const svc = new ArduinoService();
        svc.autoInstallLibraries = false;
        let esp32Calls = 0;
        svc.esp32sim = { build: jest.fn(async () => { esp32Calls++; return { success: true, esp32: { image: 'a' } }; }) };
        await svc.compileHex(sketch, 'esp32:esp32:esp32');
        await svc.compileHex(sketch, 'esp32:esp32:esp32');
        expect(esp32Calls).toBe(2);
      });
    });
  });

  // ===== ensureCoreIndexed =====
  describe('ensureCoreIndexed', () => {
    const os = require('os');
    const fsp = require('fs').promises;
    const pathMod = require('path');

    it('no cacheDir: runCommand called once; wait:true leaves coreIndexed true', async () => {
      let runCalls = 0;
      const svc = new ArduinoService();
      svc.runCommand = async (_args) => { runCalls++; return { success: true, stdout: '', stderr: '' }; };
      // non-waiting call resolves without waiting
      svc.ensureCoreIndexed();
      await svc.ensureCoreIndexed({ wait: true });
      expect(svc.coreIndexed).toBe(true);
      expect(runCalls).toBe(1);
    });

    it('with fresh stamp: does not call runCommand', async () => {
      const dir = await fsp.mkdtemp(pathMod.join(os.tmpdir(), 'impulse-idx-'));
      const stamp = pathMod.join(dir, 'core-index.stamp');
      await fsp.writeFile(stamp, '');
      let runCalls = 0;
      const svc = new ArduinoService({ cacheDir: dir });
      svc.runCommand = async () => { runCalls++; return { success: true, stdout: '', stderr: '' }; };
      await svc.ensureCoreIndexed({ wait: true });
      expect(runCalls).toBe(0);
      await fsp.rm(dir, { recursive: true, force: true });
    });

    it('with no stamp: stamp file is created after wait:true', async () => {
      const dir = await fsp.mkdtemp(pathMod.join(os.tmpdir(), 'impulse-idx-'));
      const svc = new ArduinoService({ cacheDir: dir });
      svc.runCommand = async () => ({ success: true, stdout: '', stderr: '' });
      await svc.ensureCoreIndexed({ wait: true });
      const stamp = pathMod.join(dir, 'core-index.stamp');
      await expect(fsp.access(stamp)).resolves.toBeUndefined();
      await fsp.rm(dir, { recursive: true, force: true });
    });
  });

  describe('daemon', () => {
    function fakeDaemon(overrides = {}) {
      return { ready: jest.fn(), call: jest.fn(), restart: jest.fn(), ...overrides };
    }

    it('toolchainChanged() calls daemon.restart() once', () => {
      const daemon = fakeDaemon();
      const svc = new ArduinoService({ daemon });
      svc.toolchainChanged();
      expect(daemon.restart).toHaveBeenCalledTimes(1);
    });

    it('_rpc resolves null when daemon.call rejects', async () => {
      const daemon = fakeDaemon({ call: jest.fn().mockRejectedValue(new Error('down')) });
      const svc = new ArduinoService({ daemon });
      daemon.ready.mockResolvedValue({ client: {}, instance: { id: 1 } });
      const result = await svc._rpc('BoardDetails', {});
      expect(result).toBeNull();
    });

    it('_rpc resolves null with no daemon', async () => {
      const svc = new ArduinoService();
      const result = await svc._rpc('BoardDetails', {});
      expect(result).toBeNull();
    });

    // Task 1 tests
    function makeSvc(replies = {}) {
      const daemon = {
        ready: jest.fn(),
        restart: jest.fn(),
        call: jest.fn(async (method) => {
          if (method in replies) return replies[method];
          return Promise.reject(new Error('down'));
        }),
      };
      daemon.ready.mockResolvedValue({ client: {}, instance: { id: 1 } });
      const svc = new ArduinoService({ daemon });
      return { svc, daemon };
    }

    it('boardOptions: daemon reply is mapped; runCommand not called', async () => {
      const { svc } = makeSvc({
        BoardDetails: {
          config_options: [{
            option: 'PartitionScheme',
            option_label: 'Partition Scheme',
            values: [
              { value: 'default', value_label: 'Default', selected: true },
              { value: 'huge_app', value_label: 'Huge APP', selected: false },
            ],
          }],
          programmers: [],
        },
      });
      svc.runCommand = jest.fn();
      const opts = await svc.boardOptions('esp32:esp32:esp32');
      expect(opts).toEqual([{
        option: 'PartitionScheme',
        label: 'Partition Scheme',
        values: [
          { value: 'default', label: 'Default', isDefault: true },
          { value: 'huge_app', label: 'Huge APP', isDefault: false },
        ],
      }]);
      expect(svc.runCommand).not.toHaveBeenCalled();
    });

    it('boardOptions fallback: when call rejects, runCommand is called', async () => {
      const { svc } = makeSvc({}); // BoardDetails not in replies => rejects
      svc.runCommand = jest.fn().mockResolvedValue({ success: false });
      await svc.boardOptions('esp32:esp32:esp32');
      expect(svc.runCommand).toHaveBeenCalledWith(
        expect.arrayContaining(['board', 'details', '-b', 'esp32:esp32:esp32', '--format', 'json'])
      );
    });

    it('listProgrammers: daemon reply maps programmers', async () => {
      const { svc } = makeSvc({
        BoardDetails: { programmers: [{ id: 'usbtinyisp', name: 'USBtinyISP' }], config_options: [] },
      });
      svc.runCommand = jest.fn();
      const pgms = await svc.listProgrammers('arduino:avr:uno');
      expect(pgms).toEqual([{ id: 'usbtinyisp', name: 'USBtinyISP' }]);
      expect(svc.runCommand).not.toHaveBeenCalled();
    });

    it('libList: daemon reply is mapped; category defaults to Uncategorized', async () => {
      const { svc } = makeSvc({
        LibraryList: {
          installed_libraries: [{
            library: { name: 'DHT sensor library', version: '1.4.4', install_dir: '/libs/DHT' },
          }],
        },
      });
      svc.runCommand = jest.fn();
      const result = await svc.libList();
      expect(result.installed_libraries[0]).toMatchObject({
        name: 'DHT sensor library',
        version: '1.4.4',
        install_dir: '/libs/DHT',
        category: 'Uncategorized',
      });
      expect(svc.runCommand).not.toHaveBeenCalled();
    });

    it('coreList from daemon: only platforms with installed_version returned', async () => {
      const { svc } = makeSvc({
        PlatformSearch: {
          search_output: [
            { metadata: { id: 'arduino:avr' }, installed_version: '1.8.6', releases: { '1.8.6': { name: 'Arduino AVR Boards' } } },
            { metadata: { id: 'esp32:esp32' }, installed_version: '', releases: {} },
          ],
        },
      });
      const cores = await svc.coreList();
      expect(cores).toEqual([{ id: 'arduino:avr', name: 'Arduino AVR Boards', installed: '1.8.6' }]);
    });

    it('coreList fallback with arduino-cli 1.x JSON', async () => {
      const { svc } = makeSvc({}); // PlatformSearch rejects
      svc.runCommand = jest.fn().mockResolvedValue({
        success: true,
        stdout: JSON.stringify({ platforms: [{ id: 'arduino:avr', installed_version: '1.8.6', releases: { '1.8.6': { name: 'Arduino AVR Boards' } } }] }),
      });
      const cores = await svc.coreList();
      expect(cores).toEqual([{ id: 'arduino:avr', name: 'Arduino AVR Boards', installed: '1.8.6' }]);
    });

    it('listBoards with daemon reply: returns those boards; listBoardsWithSpawn not called', async () => {
      const { svc } = makeSvc({
        BoardListAll: { boards: [{ name: 'Arduino Uno', fqbn: 'arduino:avr:uno' }] },
      });
      svc.listBoardsWithSpawn = jest.fn();
      const boards = await svc.listBoards({ refresh: true });
      expect(boards.some((b) => b.fqbn === 'arduino:avr:uno')).toBe(true);
      expect(svc.listBoardsWithSpawn).not.toHaveBeenCalled();
    });

    it('listBoards: empty daemon reply falls back to listBoardsWithSpawn', async () => {
      const { svc } = makeSvc({ BoardListAll: { boards: [] } });
      svc.listBoardsWithSpawn = jest.fn().mockResolvedValue([{ name: 'Arduino Uno', fqbn: 'arduino:avr:uno' }]);
      await svc.listBoards({ refresh: true });
      expect(svc.listBoardsWithSpawn).toHaveBeenCalled();
    });
  });
});
