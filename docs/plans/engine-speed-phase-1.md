# Engine speed, phase 1: stop paying arduino-cli's start-up cost on every action

This is an implementation plan written to be executed start to finish by one
engineer (or model) without further context. Do the tasks in order. Each task
is independent enough to commit on its own.

## Why

Impulse runs `arduino-cli` as a new process for every action. Every such
process spends about 3 seconds loading its indexes before doing any work.
Measured on the development machine (Windows 10, arduino-cli 1.4.1, AVR and
ESP32 cores installed, 382 boards):

| Call | Today |
|---|---|
| `arduinoService.listPorts()` | 4.2 to 4.5 s per call, and the window calls it every 3 s |
| `arduinoService.listBoards()` | 9.8 s, and returns only 150 of 382 boards |
| `arduino-cli core update-index` | 3.8 s, awaited before the first compile and the first board list of each session |
| Compile Blink for Uno, nothing changed | 6.5 s, repeated separately by Verify, Simulate and Upload |

The port poll alone means arduino-cli processes overlap forever in the
background and compete with builds.

## Goal

After this plan:

- Listing ports costs milliseconds unless a new USB device appeared.
- The board list is instant after the first run and contains every board.
- No network call sits in front of a compile.
- A sketch that has not changed is not compiled again for the simulator.

No behaviour the user sees should change other than speed and the full board
list. The arduino-cli daemon (gRPC) is phase 2 and is **not** part of this plan.

## Rules for whoever executes this

1. Only touch the files each task names. Do not refactor, rename or reformat
   anything else. `arduinoService.js` has many other spawn sites; leave them.
2. Keep every existing public method name and return shape. Tests and other
   modules stub `listPorts`, `checkCLI`, `ensureCoreIndexed` and `compileHex`
   by name.
3. Line numbers below are approximate. Find code by method name.
4. After each task run:
   ```bash
   npx jest src/main/services/__tests__/arduinoService src/main/services/__tests__/platformio src/main/services/__tests__/libraryService
   ```
   Baseline before any change: 5 suites pass, 52 tests pass, 1 skipped. That
   must still hold (plus the tests you add).
5. After the last task run `npm run lint` and the full `npm test`.
6. Commit after each task with the message given. Do not push.
7. If a task cannot be made to pass its tests, revert that task only
   (`git checkout -- <files>`), note why at the end, and continue with the next.
8. Never run an upload to a real board as part of verification.

All code changes are in `src/main/services/arduinoService.js` unless a task
says otherwise. It is CommonJS; the file already imports `spawn`, `path` and
`fs` (`require('fs').promises`).

---

## Task 0: constructor options and one invalidation hook

Everything below needs three things on the service.

**0a. Constructor.** Change the signature and add fields:

```js
constructor({ cliPath = null, platformio = new PlatformIO(), cacheDir = null, serialList = null } = {}) {
  // ...existing body unchanged...
  /** Where small caches live on disk (the app's userData); null in tests: memory only. */
  this.cacheDir = cacheDir;
  /** Lists serial ports without arduino-cli. Injected in tests. */
  this._serialList = serialList || (() => require('serialport').SerialPort.list());
  /** USB vid:pid -> { board, boards } as arduino-cli identified it. */
  this._portIdentity = new Map();
  this._identifying = null;
  this._identifyAfter = 0;
  /** The board list, once read. */
  this._boards = null;
  /** Source hash -> firmware for the simulator (see _sourceKey). */
  this._firmware = new Map();
  this._indexing = null;
}
```

Keep the `require('serialport')` inside the arrow function so the module is
only loaded when ports are actually listed.

**0b. `toolchainChanged()`.** Add this public method:

```js
/** A core or library was installed or removed: everything derived from them is stale. */
toolchainChanged() {
  this.coreIndexed = false;
  this._boards = null;
  this._firmware.clear();
  this._portIdentity.clear();
  this._identifyAfter = 0;
  this._optionCache?.clear();
  if (this.cacheDir) fs.rm(path.join(this.cacheDir, 'boards.json'), { force: true }).catch(() => {});
}
```

**0c. Call it** in exactly these places:

- In `runCommand`, inside the `proc.on('close', ...)` handler, before
  `finish(...)`: when `code === 0` and `args[0]` is `'lib'` or `'core'` and
  `args[1]` is `'install'`, `'uninstall'` or `'upgrade'`, call
  `this.toolchainChanged()`. (The library service installs through
  `runCommand`, so this covers it.)
- In `libInstall`, in the `close` handler's `code === 0` branch.
- In `coreInstall`, in the `close` handler's `code === 0` branch (keep the
  existing `this.coreIndexed = true` line after it).
- In `src/main/ipc/toolchainHandlers.js`, replace both
  `arduinoService.coreIndexed = false;` lines with
  `arduinoService.toolchainChanged();`.

**0d. Pass the cache folder** in `src/main/main.js` where the service is
constructed (search for `new ArduinoService(`):

```js
arduinoService = new ArduinoService({ cliPath: toolchain.findCli()?.path || null, cacheDir: app.getPath('userData') });
```

Commit: `Engine: cache folder, injectable port lister and one toolchain-changed hook`

---

## Task 1: list ports without arduino-cli

**What.** `serialport` is already a dependency and `SerialPort.list()` returns
in milliseconds. Use it for the port list. Ask arduino-cli which board a
device is only when a USB device with an unseen vid:pid shows up, and remember
the answer.

**1a.** Rename the existing `listPorts()` method to `_listPortsCli()`. Do not
change its body.

**1b.** Add the new `listPorts()`:

```js
/**
 * Connected ports, from the operating system (milliseconds). arduino-cli is
 * asked which board a USB device is only the first time its vid:pid is seen.
 * Same shape as before: { port, protocol, board, vid, pid, boards }.
 */
async listPorts() {
  let raw;
  try {
    raw = await this._serialList();
  } catch {
    return this._listPortsCli();
  }
  const hex = (v) => (v ? `0x${String(v).toLowerCase().replace(/^0x/, '')}` : null);
  const keyOf = (vid, pid) => `${String(vid).toLowerCase()}:${String(pid).toLowerCase()}`;
  const ports = raw.map((p) => ({ port: p.path, protocol: 'serial', board: 'Unknown', vid: hex(p.vendorId), pid: hex(p.productId), boards: [] }));
  const unknown = ports.some((p) => p.vid && !this._portIdentity.has(keyOf(p.vid, p.pid)));
  if (unknown && Date.now() >= this._identifyAfter) {
    if (!this._identifying) this._identifying = this._listPortsCli().finally(() => { this._identifying = null; });
    try {
      const known = await this._identifying;
      for (const k of known) if (k.vid) this._portIdentity.set(keyOf(k.vid, k.pid), { board: k.board, boards: k.boards });
      // arduino-cli answered and still does not know these: stop asking.
      for (const p of ports) if (p.vid && !this._portIdentity.has(keyOf(p.vid, p.pid))) this._portIdentity.set(keyOf(p.vid, p.pid), { board: 'Unknown', boards: [] });
    } catch {
      // arduino-cli could not be asked: show the ports anyway, try again in a while.
      this._identifyAfter = Date.now() + 30000;
    }
  }
  for (const p of ports) {
    const id = p.vid ? this._portIdentity.get(keyOf(p.vid, p.pid)) : null;
    if (id) { p.board = id.board; p.boards = id.boards; }
  }
  return ports;
}
```

Notes:

- The renderer compares vid and pid against lowercase `0x`-prefixed strings
  (`src/renderer/board-options.js`), which is why `hex()` normalises.
- `_waitForPort` and `boardInfo` stay as they are. `_waitForPort` calls
  `this.listPorts()` and now gets the fast version for free.
- Known limitation, accepted for this phase: network (OTA) ports that only
  arduino-cli's discovery finds are no longer listed. Do not try to merge them.

**1c. Tests.** Add to `src/main/services/__tests__/arduinoService.test.js` a
`describe('listPorts', ...)` block. Construct the service with an injected
lister, and stub `_listPortsCli` to count calls:

1. Lister returns `[{ path: 'COM7', vendorId: '2341', productId: '0043' }, { path: 'COM3' }]`;
   `_listPortsCli` resolves `[{ port: 'COM7', vid: '0x2341', pid: '0x0043', board: 'Arduino Uno', boards: [{ name: 'Arduino Uno', fqbn: 'arduino:avr:uno' }] }]`.
   Expect the first `listPorts()` to return COM7 with `vid: '0x2341'`,
   `board: 'Arduino Uno'`, the `boards` array, and COM3 with `vid: null`,
   `board: 'Unknown'`. Expect `_listPortsCli` called once.
2. Call `listPorts()` again: same result, `_listPortsCli` still called once.
3. Uppercase ids (`vendorId: '1A86'`, `productId: '7523'`) come back as
   `'0x1a86'` / `'0x7523'`.
4. Only non-USB ports (no `vendorId`): `_listPortsCli` never called.
5. Lister throws: result is whatever `_listPortsCli` returns.
6. `_listPortsCli` rejects: ports are still returned with `board: 'Unknown'`,
   and a second immediate call does not call `_listPortsCli` again.
7. After `service.toolchainChanged()`, the next call asks `_listPortsCli` again.

Commit: `Engine: list ports from the OS, ask arduino-cli only for new USB devices`

---

## Task 2: take the index update off the build path

**What.** `ensureCoreIndexed()` runs `core update-index` (a download) and is
awaited before the first compile and the first board list. Make it run at most
once a day, in the background, and awaited only by the Boards Manager search.

**2a.** Add near the other constants at the top of the file:

```js
// The package index is refreshed at most this often.
const INDEX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
```

**2b.** Replace `ensureCoreIndexed` with:

```js
/**
 * Refresh arduino-cli's package index when it is older than a day. Runs in
 * the background; pass { wait: true } where a fresh index is the point
 * (Boards Manager search).
 */
ensureCoreIndexed({ wait = false } = {}) {
  if (this.coreIndexed) return Promise.resolve();
  if (!this._indexing) {
    this._indexing = (async () => {
      const stamp = this.cacheDir ? path.join(this.cacheDir, 'core-index.stamp') : null;
      if (stamp) {
        try {
          const { mtimeMs } = await fs.stat(stamp);
          if (Date.now() - mtimeMs < INDEX_MAX_AGE_MS) { this.coreIndexed = true; return; }
        } catch { /* no stamp yet */ }
      }
      const res = await this.runCommand(['core', 'update-index'], { timeout: 120000 });
      if (res.success) {
        this.coreIndexed = true;
        if (stamp) await fs.writeFile(stamp, '').catch(() => {});
      }
    })().finally(() => { this._indexing = null; });
  }
  return wait ? this._indexing : Promise.resolve();
}
```

**2c. Call sites** (there are exactly three):

- `listBoards`: remove the `await this.ensureCoreIndexed();` line here. Task 3
  re-adds a background call at the right place.
- `_compileJob`: replace `await this.ensureCoreIndexed();` with
  `if (this._indexing) await this._indexing;` so a compile never starts an
  update, and only waits if one is already running (two arduino-cli processes
  writing and reading the index at once can fail).
- `coreSearch`: `await this.ensureCoreIndexed({ wait: true });`

**2d. Tests.** Add a `describe('ensureCoreIndexed', ...)` block:

1. No `cacheDir`: stub `runCommand` to resolve `{ success: true, stdout: '', stderr: '' }`.
   `ensureCoreIndexed()` resolves without waiting; `await ensureCoreIndexed({ wait: true })`
   leaves `coreIndexed === true`; `runCommand` was called once in total.
2. With a temp `cacheDir` containing a fresh `core-index.stamp` file:
   `await ensureCoreIndexed({ wait: true })` never calls `runCommand`.
3. With a temp `cacheDir` and no stamp: after `await ensureCoreIndexed({ wait: true })`
   the stamp file exists.

Commit: `Engine: refresh the package index daily in the background, not before a compile`

---

## Task 3: cache the board list, return all of it

**What.** `listBoards()` takes about 10 s and drops every board after the
first 150. Cache the list in memory and in `<cacheDir>/boards.json`, and
remove the cap. The list only changes when a core is installed or removed,
and Task 0's `toolchainChanged()` already clears the cache then.

**3a.** Replace `listBoards()` with the code below. `listBoardsWithSpawn()`
and `getCommonBoards()` stay exactly as they are.

```js
/**
 * Every installed board, the common ones first. Answered from memory, then
 * from <cacheDir>/boards.json, then from arduino-cli (slow: seconds).
 * @param {{ refresh?: boolean }} [opts] refresh reads arduino-cli again
 */
async listBoards({ refresh = false } = {}) {
  if (!refresh) {
    if (this._boards) return this._boards;
    const cached = await this._readBoardCache();
    if (cached) {
      this._boards = cached;
      // Bring the cache up to date for next time (a core installed outside Impulse).
      this._refreshBoards().catch(() => {});
      return cached;
    }
  }
  const boards = await this._refreshBoards().catch(() => []);
  return boards.length ? boards : this.getCommonBoards();
}

/** Read arduino-cli's board list, order it, remember it. Resolves [] when it cannot be read. */
async _refreshBoards() {
  if (!this._boardsLoading) {
    this._boardsLoading = (async () => {
      const boards = await this.listBoardsWithSpawn();
      if (!boards.length) return [];
      const common = [
        'arduino:avr:uno', 'arduino:avr:nano', 'arduino:avr:nano:cpu=atmega328old', 'arduino:avr:mega',
        'arduino:avr:leonardo', 'esp32:esp32:esp32', 'esp32:esp32:esp32s3',
        'esp8266:esp8266:nodemcuv2', 'esp8266:esp8266:generic',
      ];
      const seen = new Set();
      const sorted = [];
      const add = (b) => { if (b && !seen.has(b.fqbn)) { seen.add(b.fqbn); sorted.push(b); } };
      for (const fqbn of common) add(boards.find((b) => b.fqbn === fqbn));
      for (const b of boards) add(b);
      this._boards = sorted;
      if (this.cacheDir) {
        await fs.writeFile(path.join(this.cacheDir, 'boards.json'), JSON.stringify({ at: Date.now(), boards: sorted })).catch(() => {});
      }
      // The index is refreshed after the list is read, never at the same time.
      this.ensureCoreIndexed();
      return sorted;
    })().finally(() => { this._boardsLoading = null; });
  }
  return this._boardsLoading;
}

/** The cached board list, or null. */
async _readBoardCache() {
  if (!this.cacheDir) return null;
  try {
    const data = JSON.parse(await fs.readFile(path.join(this.cacheDir, 'boards.json'), 'utf8'));
    return Array.isArray(data.boards) && data.boards.length ? data.boards : null;
  } catch {
    return null;
  }
}
```

The old body's `slice(0, 150)` and its two ordering loops are gone; the `Set`
version above does the same ordering in linear time.

**3b. Keep the agent's tool result the size it was.** The agent's
`list_boards` tool passes this list to the model, and the full list would
more than double what that call costs. In
`src/main/services/ai/tools/toolExecutor.js`, change `executeListBoards` to:

```js
async executeListBoards() {
  const boards = await this.arduinoService.listBoards();
  if (boards.length <= 150) return { boards };
  return { boards: boards.slice(0, 150), total: boards.length, note: 'The first 150 are shown. Use search_boards to find any other board by name.' };
}
```

**3c. Tests.** Add a `describe('listBoards', ...)` block. Stub
`listBoardsWithSpawn` and `ensureCoreIndexed` (`async () => {}`):

1. 300 generated boards plus `arduino:avr:uno` somewhere in the middle: the
   result has all 301, and `arduino:avr:uno` is first.
2. Second call does not call `listBoardsWithSpawn` again.
3. With a temp `cacheDir`: after the first call `boards.json` exists. A new
   service instance on the same `cacheDir` returns the list on its first call
   (await a tick, then check it also started one background
   `listBoardsWithSpawn`).
4. `listBoardsWithSpawn` resolves `[]`: the result equals `getCommonBoards()`
   and nothing is cached (a second call asks again).
5. After `toolchainChanged()`: the next call asks `listBoardsWithSpawn` again
   and `boards.json` is gone.

Commit: `Engine: cache the board list and return every board, not the first 150`

---

## Task 4: do not compile an unchanged sketch again for the simulator

**What.** `compileHex()` (the simulator's build) compiles every time, even
when nothing changed since the last run. Remember the firmware by a hash of
the sketch's sources, the board and the build properties.

Scope: the plain arduino-cli path only. **Do not** cache PlatformIO builds or
ESP32 builds (`this.esp32sim`); their results point at files that have their
own lifetime.

**4a.** Add at the top of the file with the other requires:

```js
const crypto = require('crypto');
```

(`compileDebug` has a local `const crypto = require('crypto')`; delete that
local line, since it would now only shadow the top-level one. `compileDebug`
is otherwise unaffected.)

**4b.** Add these methods:

```js
/**
 * A key for "these exact sources, this board, these build properties", or
 * null when the sketch cannot be read (then nothing is cached).
 */
async _sourceKey(sketchPath, boardFQBN, properties = {}) {
  const SOURCE = /\.(ino|pde|h|hpp|hh|c|cpp|cc|s)$/i;
  const root = this.sketchDir(sketchPath);
  const hash = crypto.createHash('sha1');
  hash.update(`${boardFQBN}\n${JSON.stringify(Object.entries(properties || {}).sort())}\n`);
  let count = 0;
  const walk = async (dir, depth) => {
    const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 4 && !e.name.startsWith('.') && e.name !== 'build') await walk(full, depth + 1);
      } else if (SOURCE.test(e.name)) {
        if (++count > 300) throw new Error('too many files');
        hash.update(`${path.relative(root, full)}\n`);
        hash.update(await fs.readFile(full));
        hash.update('\n');
      }
    }
  };
  try {
    await walk(root, 0);
    return count ? hash.digest('hex') : null;
  } catch {
    return null;
  }
}

/** Keep the firmware built from these sources (the last few sketches). */
_rememberFirmware(key, result) {
  if (!key || !result?.success) return;
  const kept = result.uf2 ? { success: true, uf2: result.uf2 } : result.hex ? { success: true, hex: result.hex } : null;
  if (!kept) return;
  this._firmware.delete(key);
  this._firmware.set(key, kept);
  while (this._firmware.size > 8) this._firmware.delete(this._firmware.keys().next().value);
}
```

**4c.** In `compileHex`, replace only the final `return this._withLibraries(...)`
line (the PlatformIO branch and the FQBN check above it stay) with:

```js
const simulatedEsp32 = /^(esp32|arduino):esp32:/.test(boardFQBN) && this.esp32sim;
// Hashed before the build starts: that is what the compiler is about to read.
const key = simulatedEsp32 ? null : await this._sourceKey(sketchPath, boardFQBN, options?.properties);
const hit = key ? this._firmware.get(key) : null;
if (hit) return { ...hit };
const result = await this._withLibraries(() => this._compileHexOnce(sketchPath, boardFQBN, options), { fqbn: boardFQBN, sketchPath });
this._rememberFirmware(key, result);
return result;
```

Installing a library during the build calls `toolchainChanged()` (Task 0),
which empties the cache before the new result is stored. That is the intended
order.

**4d. Tests.** Add a `describe('compileHex cache', ...)` block. Use a temp
folder with `Blink/Blink.ino`; stub `_compileHexOnce` to resolve
`{ success: true, hex: ':00000001FF' }` and count calls; set
`service.autoInstallLibraries = false`:

1. Two `compileHex` calls with the same sketch and board: `_compileHexOnce`
   called once, both results equal.
2. Change the `.ino` content between calls: called twice.
3. Add a `helper.h` next to the sketch between calls: called twice.
4. Different board on the second call: called twice.
5. Different `options.properties` (`{ 'build.f_cpu': '8000000L' }`): called twice.
6. `_compileHexOnce` resolves `{ success: false, error: 'x' }`: not cached
   (second call compiles again).
7. `service.toolchainChanged()` between two identical calls: called twice.
8. Board `esp32:esp32:esp32` with `service.esp32sim = { build: jest.fn(async () => ({ success: true, esp32: { image: 'a' } })) }`:
   `esp32sim.build` called on every call (never cached).

Commit: `Engine: reuse the simulator's firmware when the sketch has not changed`

---

## Task 5: let Verify feed the same cache

**What.** The usual sequence is Verify (or the agent's `compile_sketch`) and
then Simulate. Verify builds the same firmware and throws it away. Make the
Verify build write its output to a temporary folder and put the firmware in
Task 4's cache, so the simulator starts without a second compile.

This task changes the arguments of the main compile. If its tests cannot be
made green, revert this task alone; Tasks 0 to 4 stand without it.

**5a.** Extract the firmware-reading part of `_compileHexOnce` into a helper.
It uses the synchronous `fs` that `_compileHexOnce` already requires locally;
do the same here:

```js
/**
 * The firmware a build left in outputDir: { success, uf2 } for RP2040 boards,
 * { success, hex } otherwise (the application image, not the copy merged with
 * the bootloader), or null when there is none.
 */
_readFirmware(outputDir, boardFQBN) {
  const fsSync = require('fs');
  let files;
  try { files = fsSync.readdirSync(outputDir); } catch { return null; }
  if (/^rp2040:/.test(boardFQBN)) {
    const uf2File = files.find((f) => f.endsWith('.uf2'));
    return uf2File ? { success: true, uf2: new Uint8Array(fsSync.readFileSync(path.join(outputDir, uf2File))) } : null;
  }
  const hexFile = files.find((f) => f.endsWith('.hex') && !f.endsWith('.with_bootloader.hex'));
  return hexFile ? { success: true, hex: fsSync.readFileSync(path.join(outputDir, hexFile), 'utf8') } : null;
}
```

Then make `_compileHexOnce`'s success branch use it, keeping its exact error
messages:

```js
const firmware = this._readFirmware(outputDir, boardFQBN);
fs.rmSync(outputDir, { recursive: true, force: true });
resolve(firmware || { success: false, error: /^rp2040:/.test(boardFQBN) ? 'No .uf2 output found' : 'No .hex output found' });
```

**5b.** In `_compileJob`, in the arduino-cli path (after the PlatformIO branch
and the validation), build with an output folder and remember the result:

- Before `const run = async () => {`, add:
  ```js
  const os = require('os');
  const cacheable = !/^(esp32|arduino):esp32:/.test(boardFQBN);
  const key = cacheable ? await this._sourceKey(sketchPath, boardFQBN) : null;
  const outputDir = key ? await fs.mkdtemp(path.join(os.tmpdir(), 'impulse-out-')).catch(() => null) : null;
  ```
- Change the compile arguments to
  `['compile', '--fqbn', boardFQBN, '--verbose', ...(outputDir ? ['--output-dir', outputDir] : []), sketchPath]`.
- Wrap from `const built = await this._withLibraries(...)` to the end of the
  method in `try { ... } finally { if (outputDir) await fs.rm(outputDir, { recursive: true, force: true }).catch(() => {}); }`.
- Inside the `if (code === 0) {` branch, as its first line:
  `if (outputDir) this._rememberFirmware(key, this._readFirmware(outputDir, boardFQBN));`

Do not change how upload works. `upload()` still compiles every time; skipping
that compile risks flashing a build made with the simulator's settings, and
waits for the daemon work in phase 2.

**5c. Tests.**

- In `src/main/services/__tests__/arduinoService.build.test.js`, the test
  "streams a compile and returns Arduino IDE's memory summary" asserts the
  exact argument array. Change that one assertion to check that `spawn` was
  called with `'/fake/arduino-cli'`, an array whose first four items are
  `'compile', '--fqbn', 'arduino:avr:uno', '--verbose'`, whose last item is
  `sketch`, and which contains `'--output-dir'`; keep the `cwd` check.
- Add one test in the same file: the fake compile succeeds and, before it
  exits, a file `Blink.ino.hex` is written into the folder that follows
  `--output-dir` in the spawn arguments. Afterwards
  `service.compileHex(sketch, 'arduino:avr:uno')` resolves with that hex and
  `spawn` has still been called only once.
- Add one test: after a successful compile the `--output-dir` folder no
  longer exists.

Commit: `Engine: a verified sketch starts in the simulator without a second compile`

---

## Final verification

1. Tests and lint:
   ```bash
   npm run lint
   ```
   ```bash
   npm test
   ```
2. Timing, against the real arduino-cli (adjust the path on other machines).
   This runs the service in plain Node, no Electron:
   ```bash
   node -e "const A=require('./src/main/services/arduinoService');const os=require('os');const s=new A({cliPath:'C:/Program Files/Arduino CLI/arduino-cli',cacheDir:os.tmpdir()});(async()=>{for(let i=0;i<3;i++){let t=Date.now();const p=await s.listPorts();console.log('listPorts',Date.now()-t,'ms',p.length)}for(let i=0;i<2;i++){let t=Date.now();const b=await s.listBoards();console.log('listBoards',Date.now()-t,'ms',b.length)}})()"
   ```
   Expected: the second and third `listPorts` are under 100 ms (before: about
   4300 ms each). The second `listBoards` is under 50 ms and both report every
   board (382 on the development machine; before: 9800 ms and 150). Running
   the command a second time makes the first `listBoards` fast too, from
   `boards.json` in the temp folder. Delete that `boards.json` afterwards.
3. Add an entry under "Unreleased" in `CHANGELOG.md` describing the four
   user-visible effects in the Goal section, in the file's existing style.
4. Report: which tasks landed, the test counts, the timing output, and
   anything reverted and why.

## Not in this plan

- The arduino-cli daemon over gRPC (phase 2).
- Skipping the compile inside Upload.
- Streaming the agent's answer to the window (needs a design decision about
  the answer animation first).
- Network (OTA) port discovery.
- Any change to the renderer. The 3-second port poll in `renderer.js` stays;
  it is cheap once `listPorts` is.
