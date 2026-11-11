# Engine speed, phase 2: keep arduino-cli running (daemon over gRPC)

This is an implementation plan written to be executed start to finish by one
engineer (or model) without further context. Do the tasks in order. Each task
is committed on its own.

## Why

Phase 1 removed arduino-cli calls that were not needed. The calls that remain
still start a new `arduino-cli` process each, and every process spends about
3 seconds loading the installed cores and libraries before it does any work.

`arduino-cli daemon` loads them once and then answers over gRPC. This is how
Arduino IDE 2 talks to it. Measured on the development machine (Windows 10,
arduino-cli 1.4.1, AVR and ESP32 cores, 42 libraries, 382 boards):

| Action | New process each time (today) | Daemon |
|---|---|---|
| Start-up (once per app run) | none | 2.7 to 3.4 s, in the background |
| Board options (`board details`) | 2.7 to 3.2 s | 11 to 28 ms |
| Installed libraries (`lib list`) | about 3 s | 2 to 12 ms |
| Installed cores (`core list`) | about 3 s | 18 ms |
| All boards (`board listall`) | 2.7 s and 16 MB of JSON | 140 ms |
| Compile Blink for Uno, nothing changed | 5.8 to 7.1 s | 2.9 to 3.4 s |

Also checked against the real daemon: build output and compiler errors arrive
as the same text, a cancelled build stops, the daemon exits when its parent
process dies, and a library added to the libraries folder is found by the
next build without a restart.

## Goal

After this plan the app starts one daemon in the background and uses it for
board options, programmers, the installed library list, the installed core
list, the full board list, and every compile (Verify, Upload's compile step,
Simulate). Everything else keeps starting `arduino-cli` as today.

**The daemon is an accelerator, never a requirement.** Every call falls back
to the existing arduino-cli code when the daemon is not running, is too old,
or did not answer. With the daemon broken, the app must behave exactly as it
does today.

## What already exists (do not rewrite)

Two new files are in the working tree, uncommitted. They were written and run
against the real daemon. Read them first; do not change their behaviour.

- `src/main/services/arduinoDaemon.proto`: the eight calls the app uses and
  their messages, written by hand from arduino-cli's field names and numbers.
  It is deliberately not a copy of arduino-cli's own `.proto` files (those are
  GPL-3.0; this app is MIT and treats arduino-cli as a separate program).
  Do not replace it with the upstream files.
- `src/main/services/arduinoDaemon.js`: class `ArduinoDaemon`.
  - `ready()` resolves `{ client, instance }`; starts the daemon on first use
    (`arduino-cli daemon --port 0 --json`, loopback only); rejects when it
    cannot start, then rejects at once for 60 s so callers do not wait again.
  - `warm()` starts it in the background.
  - `call(method, request)` makes one call, e.g. `call('BoardDetails', { fqbn })`.
    Rejects on any failure.
  - `compileProcess(session, request)` returns an object shaped like a child
    process: `stdout` and `stderr` emit `'data'`, then `'close'` fires with
    `0` (built), `1` (failed) or `null` (cancelled); `kill()` cancels.
    `proc.daemonFailed` is `true` when the daemon, not the build, was the
    problem (anything other than a compiler failure): the caller must then
    build with arduino-cli itself.
  - `restart()`, `stop()`, `setCliPath(path)`.
  - `spawnImpl` and `connectImpl` constructor options exist for tests.

## Rules for whoever executes this

1. Only touch the files each task names. Do not refactor, rename or reformat
   anything else.
2. Keep every existing public method name and return shape.
3. Line numbers are approximate. Find code by method name.
4. After each task run:
   ```bash
   npx jest src/main/services/__tests__/arduinoService src/main/services/__tests__/arduinoDaemon src/main/services/__tests__/platformio src/main/services/__tests__/libraryService src/main/services/__tests__/toolchain
   ```
   Baseline before any change: 6 suites pass, 82 tests pass, 2 skipped. That
   must still hold, plus the tests you add. Existing tests build
   `new ArduinoService({ cliPath })` with no daemon, so they exercise the
   fallback path and must pass **unchanged**. If one of them fails, your
   change broke the fallback; fix the change, not the test. The one allowed
   exception is named in Task 3.
5. After the last task run `npm run lint` and the full `npm test`.
6. Commit after each task with the message given. Do not push. Do not stage
   `.impeccable/hook.cache.json`.
7. If a task cannot be made to pass its tests, revert that task only, note why
   in the final report, and continue. Tasks 2 and 3 do not depend on each other.
8. Never run an upload to a real board as part of verification.
9. Tests must not start a real daemon or load `@grpc/grpc-js`. Use the fakes below.

---

## Task 0: dependencies, daemon tests, wiring

### 0a. Dependencies

```bash
npm install @grpc/grpc-js @grpc/proto-loader
```

Both are pure JavaScript (no native build). They must land in `dependencies`,
not `devDependencies`.

### 0b. Tests for the daemon wrapper

Create `src/main/services/__tests__/arduinoDaemon.test.js`. Use these fakes:

```js
const { EventEmitter } = require('events');
const { ArduinoDaemon } = require('../arduinoDaemon');

/** A daemon process that prints its port, or exits at once when `fails`. */
function fakeDaemonProcess({ fails = false } = {}) {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = jest.fn(() => setImmediate(() => proc.emit('exit', null)));
  setImmediate(() => {
    if (fails) return proc.emit('exit', 1);
    proc.stdout.emit('data', Buffer.from('{\n  "IP": "127.0.0.1",\n'));
    proc.stdout.emit('data', Buffer.from('  "Port": "50123"\n}\n'));
  });
  return proc;
}

/** A gRPC stream that sends `messages`, then ends with `status`. */
function fakeStream(messages = [], status = { code: 0, details: '' }) {
  const stream = new EventEmitter();
  stream.cancel = jest.fn(() => setImmediate(() => stream.emit('status', { code: 1, details: 'Cancelled on client' })));
  if (status) {
    setImmediate(() => {
      for (const m of messages) stream.emit('data', m);
      if (status.code !== 0) stream.emit('error', Object.assign(new Error(status.details), status));
      stream.emit('status', status);
      stream.emit('end');
    });
  }
  return stream;
}

/** A client whose unary calls answer from `replies` (a value, or an Error to fail with). */
function fakeClient(replies = {}) {
  const unary = (name) => jest.fn((request, options, callback) => {
    const reply = replies[name];
    setImmediate(() => (reply instanceof Error ? callback(reply) : callback(null, reply ?? {})));
  });
  return {
    Version: jest.fn((request, options, callback) => setImmediate(() => callback(null, { version: replies.version || '1.4.1' }))),
    Create: jest.fn((request, options, callback) => setImmediate(() => callback(null, { instance: { id: 1 } }))),
    Init: jest.fn(() => fakeStream()),
    BoardDetails: unary('BoardDetails'),
    Compile: jest.fn(() => fakeStream()),
    close: jest.fn(),
  };
}
```

Build the daemon under test with
`new ArduinoDaemon({ cliPath: '/fake/arduino-cli', spawnImpl, connectImpl })`
where `spawnImpl = jest.fn(() => fakeDaemonProcess())` and
`connectImpl = jest.fn(() => client)`.

Tests to write:

1. `ready()` called twice at once spawns one process, with args
   `['daemon', '--port', '0', '--json']`, connects to port `'50123'`, and both
   calls resolve the same `{ client, instance: { id: 1 } }`.
2. The daemon process exits before printing a port: `ready()` rejects; a second
   `ready()` rejects without spawning again (`spawnImpl` called once).
3. `version: '0.35.3'`: `ready()` rejects with a message containing `too old`,
   and the process was killed.
4. `call('BoardDetails', { fqbn: 'arduino:avr:uno' })` sends
   `{ instance: { id: 1 }, fqbn: 'arduino:avr:uno' }` and resolves the reply.
5. `call` rejects when the client fails; when the error has `code: 14` the
   daemon is stopped (process killed) and the next `ready()` spawns a new one.
6. `compileProcess`: with `client.Compile` returning
   `fakeStream([{ out_stream: Buffer.from('a\n') }, { err_stream: Buffer.from('b\n') }])`,
   stdout gets `a\n`, stderr gets `b\n`, `'close'` fires with `0`,
   `daemonFailed` is `false`.
7. `compileProcess` with status `{ code: 13, details: 'exit status 1' }`:
   stderr ends with `Error during build: exit status 1\n`, close code `1`,
   `daemonFailed` is `false`.
8. `compileProcess` with status `{ code: 9, details: "Platform 'x:y' not found: platform not installed" }`:
   close code `1`, `daemonFailed` is `true`.
9. `compileProcess` with `fakeStream([], null)` (never ends) then `proc.kill()`:
   close code `null`, `daemonFailed` is `false`.
10. After the daemon process emits `'exit'` on its own, the next `ready()`
    spawns a new process.
11. `setCliPath('/other/arduino-cli')` kills the running process and the next
    spawn uses the new path; `setCliPath` with the same path does nothing.

### 0c. Wire the daemon into the service and the app

`src/main/services/arduinoService.js`:

- Constructor: add a `daemon = null` option and store it:
  ```js
  constructor({ cliPath = null, platformio = new PlatformIO(), cacheDir = null, serialList = null, daemon = null } = {}) {
  ```
  ```js
      /** arduino-cli kept running (see arduinoDaemon.js); null: every call starts arduino-cli. */
      this.daemon = daemon;
  ```
- Add two private helpers after `toolchainChanged()`:
  ```js
  /** The running daemon, or null: the caller then starts arduino-cli as before. */
  async _session() {
    return this.daemon ? this.daemon.ready().catch(() => null) : null;
  }

  /** The daemon's reply to one call, or null when it is off, down or the call failed. */
  async _rpc(method, request = {}) {
    if (!this.daemon) return null;
    try {
      return await this.daemon.call(method, request);
    } catch {
      return null;
    }
  }
  ```
- In `toolchainChanged()` add as the last line:
  ```js
      // The daemon loaded the old cores and libraries.
      this.daemon?.restart();
  ```

`src/main/main.js`:

- Require it next to the `ArduinoService` require:
  `const { ArduinoDaemon } = require('./services/arduinoDaemon');`
- Where the service is created (search `new ArduinoService(`), replace that line with:
  ```js
  const cliPath = toolchain.findCli()?.path || null;
  arduinoService = new ArduinoService({ cliPath, cacheDir: app.getPath('userData'), daemon: new ArduinoDaemon({ cliPath: cliPath || 'arduino-cli' }) });
  arduinoService.daemon.warm();
  ```
- In the existing `app.on('will-quit', ...)` handler add
  `arduinoService?.daemon?.stop();`

`src/main/ipc/toolchainHandlers.js`, in `toolchain:setup`: the CLI path can
change there. Replace
```js
        if (status.cli) arduinoService.cliPath = status.cli.path;
        arduinoService.toolchainChanged();
```
with
```js
        if (status.cli) arduinoService.cliPath = status.cli.path;
        arduinoService.toolchainChanged();
        if (status.cli) arduinoService.daemon?.setCliPath(status.cli.path);
```

Add to `arduinoService.test.js` (new `describe('daemon')`), with a fake daemon
`{ ready: jest.fn(), call: jest.fn(), restart: jest.fn() }`:

- `toolchainChanged()` calls `daemon.restart()` once.
- `_rpc` resolves `null` when `daemon.call` rejects, and `null` with no daemon.

Commit (include `package.json`, `package-lock.json`, both `arduinoDaemon.*`
files, the new test file):
`Engine: arduino-cli daemon wrapper, started with the app and restarted when the toolchain changes`

---

## Task 1: board options, programmers, libraries, cores and the board list through the daemon

All in `src/main/services/arduinoService.js`. The daemon's replies use the
same field names as `arduino-cli --format json`, so the existing mapping code
stays.

### 1a. Board details

Add one private method and use it from both `boardOptions` and `listProgrammers`:

```js
  /** `board details` for a board: from the daemon, else from arduino-cli. Null when neither answers. */
  async _boardDetails(fqbn) {
    const reply = await this._rpc('BoardDetails', { fqbn });
    if (reply) return reply;
    const result = await this.runCommand(['board', 'details', '-b', fqbn, '--format', 'json']);
    if (!result.success) return null;
    try {
      return JSON.parse(result.stdout);
    } catch {
      return null;
    }
  }
```

- `boardOptions`: replace the `runCommand` call, the `if (!result.success)`
  line and the `try { const data = JSON.parse(...) ... } catch { return []; }`
  wrapper with `const data = await this._boardDetails(base); if (!data) return [];`
  and keep the mapping and the `_optionCache.set` exactly as they are.
- `listProgrammers`: same, with `boardFQBN`.

### 1b. Installed libraries

In `libList`, try the daemon first:

```js
    const reply = await this._rpc('LibraryList');
    const data = reply || await (async () => {
      const result = await this.runCommand(['lib', 'list', '--format', 'json']);
      if (!result.success) throw new Error(result.stderr || 'Library list failed');
      try {
        return JSON.parse(result.stdout);
      } catch (e) {
        throw new Error(`Failed to parse lib list: ${e.message}`);
      }
    })();
```

then the existing `(data.installed_libraries || []).map(...)` and return, unchanged.

### 1c. Installed cores

`coreList` has a bug with arduino-cli 1.x today: the installed version is in
`installed_version` and the name is inside `releases`, so the panel shows the
id as the name and no version. Fix both paths with one mapper:

```js
  /** One installed platform as the Boards Manager shows it. Accepts the daemon's and the CLI's shape. */
  _installedCore(p) {
    const id = p.metadata?.id || p.id || p.platform?.id || p.name;
    const installed = p.installed_version || p.installed || p.version || '';
    return { id, name: p.releases?.[installed]?.name || p.name || p.platform?.name || id, installed };
  }

  async coreList() {
    const reply = await this._rpc('PlatformSearch', { search_args: '', manually_installed: true });
    if (reply) return (reply.search_output || []).filter((p) => p.installed_version).map((p) => this._installedCore(p));
    const result = await this.runCommand(['core', 'list', '--format', 'json']);
    if (!result.success) return [];
    try {
      const data = JSON.parse(result.stdout);
      const raw = Array.isArray(data) ? data : (data?.installed_platforms || data?.platforms || []);
      return Array.isArray(raw) ? raw.map((p) => this._installedCore(p)) : [];
    } catch (e) {
      console.warn('Parse core list:', e.message);
      return [];
    }
  }
```

### 1d. The board list

In `_refreshBoards`, replace `const boards = await this.listBoardsWithSpawn();` with:

```js
        const reply = await this._rpc('BoardListAll', { search_args: [], include_hidden_boards: false });
        const fromDaemon = (reply?.boards || []).filter((b) => b.fqbn && b.name).map((b) => ({ name: b.name, fqbn: b.fqbn }));
        const boards = fromDaemon.length ? fromDaemon : await this.listBoardsWithSpawn();
```

### Tests (add to the `describe('daemon')` block)

Fake daemon: `{ ready: jest.fn(), restart: jest.fn(), call: jest.fn(async (method) => replies[method] ?? Promise.reject(new Error('down'))) }`.
Stub `svc.runCommand = jest.fn(...)` to detect or serve the fallback.

1. `boardOptions('esp32:esp32:esp32')` with a `BoardDetails` reply holding one
   option with two values (one `selected: true`): returns
   `[{ option, label, values: [{ value, label, isDefault }] }]`, `runCommand` not called.
2. `boardOptions` when `call` rejects: `runCommand` is called with
   `['board', 'details', '-b', 'esp32:esp32:esp32', '--format', 'json']` and its JSON is mapped.
3. `listProgrammers` maps `reply.programmers` to `[{ id, name }]`.
4. `libList` maps a `LibraryList` reply (`installed_libraries: [{ library: { name, version, install_dir } }]`),
   `category` defaults to `'Uncategorized'`.
5. `coreList` from the daemon: of two platforms only the one with
   `installed_version` is returned, as `{ id: 'arduino:avr', name: 'Arduino AVR Boards', installed: '1.8.6' }`.
6. `coreList` fallback with arduino-cli 1.x JSON
   (`{ platforms: [{ id: 'arduino:avr', installed_version: '1.8.6', releases: { '1.8.6': { name: 'Arduino AVR Boards' } } }] }`)
   returns the same object.
7. `listBoards({ refresh: true })` with a `BoardListAll` reply: returns those
   boards and `listBoardsWithSpawn` is not called; with an empty reply
   `listBoardsWithSpawn` is called.

Commit: `Engine: board options, libraries, cores and the board list answered by the daemon`

---

## Task 2: compile for the board (Verify, Upload) through the daemon

All in `src/main/services/arduinoService.js`.

### 2a. Let `_runStreaming` take the process from somewhere else

Change its signature and the one line that starts the process. Nothing else
in the method changes:

```js
  _runStreaming(job, args, { cwd, idleMs, maxMs, start = null }) {
```
```js
        child = start ? start() : spawn(this.cliPath, args, { cwd });
```

Add to the JSDoc above it: `start` supplies the process instead of spawning
arduino-cli (the daemon's compile).

### 2b. One method that picks the daemon or arduino-cli

Add after `_runStreaming`:

```js
  /**
   * Compile for a job: through the daemon when it is running, otherwise (or
   * when the daemon itself failed) with a fresh arduino-cli. Same result shape
   * as _runStreaming.
   */
  async _runCompile(job, sketchPath, boardFQBN, outputDir = null) {
    const args = ['compile', '--fqbn', boardFQBN, '--verbose', ...(outputDir ? ['--output-dir', outputDir] : []), sketchPath];
    const opts = { cwd: path.dirname(sketchPath), idleMs: this.timeouts.compileIdleMs, maxMs: this.timeouts.compileMaxMs };
    const session = await this._session();
    if (session) {
      let proc = null;
      const result = await this._runStreaming(job, args, {
        ...opts,
        start: () => (proc = this.daemon.compileProcess(session, { fqbn: boardFQBN, sketch_path: sketchPath, verbose: true, export_dir: outputDir || '' })),
      });
      if (result.reason || !proc?.daemonFailed) return result;
      job.line('Building with arduino-cli directly.');
    }
    return this._runStreaming(job, args, opts);
  }
```

### 2c. Use it

In `_compileJob`, the `run` function becomes:

```js
    const run = async () => {
      job.stage('compiling');
      return this._runCompile(job, sketchPath, boardFQBN, outputDir);
    };
```

Do not touch `_uploadJob`, `uploadWithProgrammer`, `exportBinaries` or
`compileDebug`: they keep starting arduino-cli.

### Tests (`arduinoService.build.test.js`, new `describe('through the daemon')`)

That file already has `fakeProcess(script)`, `UNO_OK` and a `beforeEach` that
makes `service`, `sketch` and stubs. `fakeProcess` returns exactly the shape
`compileProcess` returns, so the fake daemon is:

```js
const daemonWith = (script, { daemonFailed = false } = {}) => ({
  ready: jest.fn(async () => ({ client: {}, instance: { id: 1 } })),
  restart: jest.fn(),
  compileProcess: jest.fn(() => Object.assign(fakeProcess(script), { daemonFailed })),
});
```

Set `service.daemon = daemonWith(...)` in each test. "`spawn` called with
`'compile'`" below means a `spawn(cliPath, args)` call whose `args[0]` is
`'compile'` (other arduino-cli calls may still be spawned by the stubs).

1. `compile()` with `daemonWith(UNO_OK)`: succeeds, `memory.flash.used` is 924,
   `compileProcess` was called with a request containing
   `{ fqbn: 'arduino:avr:uno', sketch_path: sketch, verbose: true }`, and
   `spawn` was not called with `'compile'` as the first argument.
2. A failing build through the daemon
   (`[['err', "/x/Blink.ino:3:1: error: expected ';' before '}' token\nError during build: exit status 1\n"], ['exit', 1]]`):
   `compile()` resolves `success: false` with a diagnostic on line 3; `spawn`
   not called with `'compile'`.
3. `daemonWith([['err', 'Error during build: nope\n'], ['exit', 1]], { daemonFailed: true })`
   and `spawn.mockImplementation(() => fakeProcess(UNO_OK))`: `compile()`
   succeeds through the fallback; `spawn` was called once with `'compile'` first.
4. `service.daemon.ready` rejecting: `compile()` succeeds through `spawn`.
5. Cancel: daemon process that never exits (`[['out', 'Compiling sketch...\n']]`),
   call `service.jobs.cancel()` after the job starts: the fake's `kill` was
   called, `compile()` resolves with `code: 'CANCELLED'`, and `spawn` was not
   called with `'compile'`.

Commit: `Engine: Verify and Upload compile through the daemon`

---

## Task 3: compile for the simulator through the daemon

Replace `_compileHexOnce` in `src/main/services/arduinoService.js` with the
version below. The ESP32 branch at the top is unchanged; the rest does what it
did, with the process coming from the daemon first.

```js
  /** One compile for the simulator, no library handling. */
  async _compileHexOnce(sketchPath, boardFQBN, options = {}) {
    const os = require('os');
    const fs = require('fs');
    // ESP32 boards run in Espressif's QEMU: a flash image built with the simulator bridge.
    if (/^(esp32|arduino):esp32:/.test(boardFQBN) && this.esp32sim) {
      return this.esp32sim.build(this.sketchDir(sketchPath), boardFQBN).then((res) => {
        if (res.success || !res.missingCore) return res;
        return { ...res, error: ArduinoService.explainToolchainError(res.error) || res.error, missingCore: extraCoreFor(boardFQBN) || undefined };
      });
    }
    const outputDir = path.join(os.tmpdir(), `impulse-hex-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const buildProperties = Object.entries(options?.properties || {})
      .filter(([k, v]) => k === 'build.f_cpu' && /^\d{6,9}L?$/.test(String(v)))
      .map(([k, v]) => `${k}=${v}`);
    // The first build for a Pico compiles its whole core.
    const timeoutMs = /^rp2040:/.test(boardFQBN) ? 600000 : 120000;

    /** Run one compile to its exit code and what it printed on stderr. */
    const runOnce = (start) => new Promise((resolve) => {
      let proc;
      try {
        proc = start();
      } catch (err) {
        resolve({ code: -1, stderr: err.message });
        return;
      }
      let stderr = '';
      const timer = setTimeout(() => { try { proc.kill(); } catch { /* gone */ } }, timeoutMs);
      proc.stderr.on('data', (d) => { stderr += d.toString(); });
      proc.on('close', (code) => { clearTimeout(timer); resolve({ code, stderr, daemonFailed: !!proc.daemonFailed }); });
      proc.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stderr: err.message }); });
    });

    let built = null;
    const session = await this._session();
    if (session) {
      built = await runOnce(() => this.daemon.compileProcess(session, { fqbn: boardFQBN, sketch_path: sketchPath, export_dir: outputDir, build_properties: buildProperties }));
      if (built.daemonFailed) built = null;
    }
    if (!built) {
      const args = ['compile', '--fqbn', boardFQBN, ...buildProperties.flatMap((p) => ['--build-property', p]), '--output-dir', outputDir, sketchPath];
      built = await runOnce(() => spawn(this.cliPath, args, { cwd: path.dirname(sketchPath) }));
    }

    if (built.code !== 0) {
      fs.rmSync(outputDir, { recursive: true, force: true });
      // A simulated board whose core isn't installed yet: the simulator offers to install it.
      const missingCore = /platform not installed|Platform '.+' not found/i.test(built.stderr) ? extraCoreFor(boardFQBN) || undefined : undefined;
      return { success: false, error: ArduinoService.explainToolchainError(built.stderr) || built.stderr, missingCore };
    }
    const firmware = this._readFirmware(outputDir, boardFQBN);
    fs.rmSync(outputDir, { recursive: true, force: true });
    return firmware || { success: false, error: /^rp2040:/.test(boardFQBN) ? 'No .uf2 output found' : 'No .hex output found' };
  }
```

Two differences from the old code, both intended: the time limit is a timer
that kills the process instead of spawn's `timeout` option, so an existing
test that asserts `spawn` was called with a `timeout` option for this compile
may be updated to drop that option (this is the one allowed test change); and
a missing core reported by the daemon is retried with arduino-cli, whose
message the simulator already understands.

### Tests (`arduinoService.test.js`, in the `describe('daemon')` block)

The fake compile process must leave a hex in `request.export_dir`:

```js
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
```

Use a real temp sketch folder (the `compileHex cache` block shows how) and call
`svc._compileHexOnce(sketch, 'arduino:avr:uno', ...)` directly.

1. Success: resolves `{ success: true, hex: ':00000001FF\n' }`; the request had
   `fqbn`, `sketch_path`, an `export_dir` that no longer exists afterwards,
   and `build_properties: []`.
2. `{ properties: { 'build.f_cpu': '8000000L', 'evil': 'x' } }`: the request's
   `build_properties` is exactly `['build.f_cpu=8000000L']`.
3. Compiler failure (`code: 1`, `stderr: "x.ino:1:1: error: nope\nError during build: exit status 1\n"`):
   resolves `success: false` with that text in `error`; `spawn` not called.
4. `daemonFailed: true` with `code: 1`: falls back to `spawn` (mock
   `child_process.spawn` the way the file already does for other tests, or
   stub it to a process that prints `Platform 'rp2040:rp2040' not found: platform not installed`
   on stderr and closes with 1): the result has `missingCore` set when the
   board is `rp2040:rp2040:rpipico`.

Commit: `Engine: the simulator's compile goes through the daemon`

---

## Final verification

1. `npm run lint` and `npm test`: all green.
2. `npm run notices` to add the two new packages to `THIRD_PARTY_NOTICES.md`.
3. Real timing check, plain Node, real arduino-cli (no Electron, no upload).
   Save as a scratch file outside the repo or run with `node -e`; do not commit it:

   ```js
   const ArduinoService = require('./src/main/services/arduinoService');
   const { ArduinoDaemon } = require('./src/main/services/arduinoDaemon');
   const { Toolchain } = require('./src/main/services/toolchain');
   const os = require('os'); const path = require('path'); const fs = require('fs');
   (async () => {
     const cliPath = new Toolchain({ managedDir: path.join(os.tmpdir(), 'none') }).findCli()?.path || 'arduino-cli';
     const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-p2-'));
     const sketch = path.join(dir, 'Blink', 'Blink.ino');
     fs.mkdirSync(path.dirname(sketch));
     fs.writeFileSync(sketch, 'void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() { digitalWrite(LED_BUILTIN, HIGH); delay(500); digitalWrite(LED_BUILTIN, LOW); delay(500); }\n');
     const time = async (label, fn) => { const s = Date.now(); const r = await fn(); console.log(label, Date.now() - s, 'ms', r); };
     for (const daemon of [null, new ArduinoDaemon({ cliPath })]) {
       const svc = new ArduinoService({ cliPath, daemon });
       console.log(daemon ? '--- daemon' : '--- arduino-cli per call');
       if (daemon) await time('daemon start', async () => { await daemon.ready(); return ''; });
       await time('boardOptions', async () => (await svc.boardOptions('esp32:esp32:esp32')).length + ' options');
       await time('libList', async () => (await svc.libList()).installed_libraries.length + ' libraries');
       await time('coreList', async () => JSON.stringify(await svc.coreList()));
       await time('listBoards', async () => (await svc.listBoards({ refresh: true })).length + ' boards');
       await time('compile', async () => { const r = await svc.compile(sketch, 'arduino:avr:uno'); return r.success ? r.message : r.title; });
       await time('compileHex', async () => { svc._firmware.clear(); const r = await svc.compileHex(sketch, 'arduino:avr:uno'); return r.success ? 'hex ' + r.hex.length : r.error; });
       daemon?.stop();
     }
     fs.rmSync(dir, { recursive: true, force: true });
     process.exit(0);
   })();
   ```

   Expected with the daemon: `boardOptions`, `libList`, `coreList` under
   100 ms each (about 3 s each without); `listBoards` under 500 ms; `compile`
   and `compileHex` roughly half the per-call time. Both runs must return the
   same counts, the same `coreList` content, and a successful compile. If the
   two runs disagree, that is a bug: report it, do not hide it.
   (If `compile` reports pin or lint lines, that is fine; `pinInspector` and
   `sketchLinter` are null here.)
4. Add an entry under `Unreleased` in `CHANGELOG.md`: the engine keeps
   arduino-cli running, what got faster, and that it falls back to the old
   path when the daemon cannot start.
5. Final report: commits made, test counts, the timing table from step 3 for
   both runs, anything reverted and why.

## Not in this plan

- Upload, upload with a programmer, export binaries, the debugger's compile,
  library and core install/uninstall/search, the package index: they keep
  starting arduino-cli. Upload cannot be verified without a board.
- Port discovery (phase 1 already made it fast; OTA ports remain unlisted).
- Compiling the unsaved editor buffer (`source_override` in the daemon's
  compile request): useful for the agent, belongs with the workspace work.
- Compile progress percentages from the daemon.
- Any renderer change.
- Not verified here and to be checked before a release: the `.proto` file is
  read from inside the packaged app (asar). If that fails the daemon simply
  does not start and the app behaves as before.
