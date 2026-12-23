/**
 * arduino-cli kept running as a daemon and called over gRPC, the way Arduino
 * IDE 2 does it. A fresh `arduino-cli` process spends about three seconds
 * loading every installed core and library before it does anything; the
 * daemon loads them once, so a board's options or the library list answer in
 * milliseconds and a build skips the wait.
 *
 * The daemon is an accelerator, never a requirement: every caller falls back
 * to starting arduino-cli when it is not running or did not answer.
 * @module main/services/arduinoDaemon
 */
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const path = require('path');

const PROTO = path.join(__dirname, 'arduinoDaemon.proto');
const START_TIMEOUT_MS = 20_000;
const INIT_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_MS = 30_000;
// After a failed start, callers use arduino-cli directly for this long before the daemon is tried again.
const RETRY_AFTER_MS = 60_000;
// gRPC status codes (https://grpc.github.io/grpc/core/md_doc_statuscodes.html).
const OK = 0;
const CANCELLED = 1;
const INTERNAL = 13;
const UNAVAILABLE = 14;

/** A gRPC client for the daemon listening on `port` (loopback only). */
function connect(port) {
  const grpc = require('@grpc/grpc-js');
  const loader = require('@grpc/proto-loader');
  const definition = loader.loadSync(PROTO, { keepCase: true, longs: Number, defaults: true, oneofs: true });
  const Service = grpc.loadPackageDefinition(definition).cc.arduino.cli.commands.v1.ArduinoCoreService;
  return new Service(`127.0.0.1:${port}`, grpc.credentials.createInsecure(), { 'grpc.max_receive_message_length': 64 * 1024 * 1024 });
}

const unary = (client, method, request, timeoutMs = CALL_TIMEOUT_MS) => new Promise((resolve, reject) => {
  client[method](request, { deadline: Date.now() + timeoutMs }, (error, reply) => (error ? reject(error) : resolve(reply)));
});

/** Load every installed core and library into the instance (the slow part, done once). */
const init = (client, instance) => new Promise((resolve, reject) => {
  const stream = client.Init({ instance }, { deadline: Date.now() + INIT_TIMEOUT_MS });
  stream.on('data', () => {}); // a broken core or library is reported here; the rest still loads
  stream.on('error', reject);
  stream.on('end', resolve);
});

class ArduinoDaemon {
  /**
   * @param {{ cliPath?: string, spawnImpl?: Function, connectImpl?: Function }} [opts]
   *   spawnImpl and connectImpl are injected in tests
   */
  constructor({ cliPath = 'arduino-cli', spawnImpl = spawn, connectImpl = connect } = {}) {
    this.cliPath = cliPath;
    this._spawn = spawnImpl;
    this._connect = connectImpl;
    this._proc = null;
    this._client = null;
    this._ready = null;
    this._retryAfter = 0;
  }

  /**
   * The running daemon: `{ client, instance }`. Starts it on first use (one
   * start however many callers ask). Rejects when it cannot be started.
   */
  ready() {
    if (this._ready) return this._ready;
    if (Date.now() < this._retryAfter) return Promise.reject(new Error('The arduino-cli daemon is not available.'));
    const starting = this._start();
    this._ready = starting;
    starting.catch(() => {
      if (this._ready !== starting) return;
      this.stop();
      this._retryAfter = Date.now() + RETRY_AFTER_MS;
    });
    return starting;
  }

  /** Start in the background, so the first real call finds it running. */
  warm() {
    this.ready().catch(() => {});
  }

  async _start() {
    const proc = this._spawn(this.cliPath, ['daemon', '--port', '0', '--json'], { windowsHide: true });
    this._proc = proc;
    proc.stderr?.on('data', () => {});
    // The daemon prints {"IP": "127.0.0.1", "Port": "52696"} once it listens.
    const port = await new Promise((resolve, reject) => {
      let text = '';
      const timer = setTimeout(() => reject(new Error('The arduino-cli daemon did not start.')), START_TIMEOUT_MS);
      proc.stdout.on('data', (chunk) => {
        if (text === null) return;
        text += chunk;
        try {
          const found = JSON.parse(text).Port;
          if (found) { text = null; clearTimeout(timer); resolve(found); }
        } catch { /* the rest of the line is still to come */ }
      });
      proc.once('error', (error) => { clearTimeout(timer); reject(error); });
      proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`The arduino-cli daemon exited (${code}).`)); });
    });
    // It went away (crashed, or was killed): the next call starts a new one.
    proc.once('exit', () => { if (this._proc === proc) this._forget(); });
    const client = this._connect(port);
    // Stopped while it was starting: this one is not wanted any more.
    if (this._proc !== proc) { client.close(); throw new Error('The arduino-cli daemon was stopped.'); }
    this._client = client;
    const { version } = await unary(client, 'Version', {});
    if (!(parseInt(version, 10) >= 1)) throw new Error(`arduino-cli ${version} is too old for the daemon (1.0 or newer is needed).`);
    const { instance } = await unary(client, 'Create', {});
    await init(client, instance);
    return { client, instance };
  }

  /**
   * One call that answers with one reply, e.g. call('BoardDetails', { fqbn }).
   * Rejects when the daemon is down or the call fails.
   */
  async call(method, request = {}) {
    const { client, instance } = await this.ready();
    try {
      return await unary(client, method, { instance, ...request });
    } catch (error) {
      if (error?.code === UNAVAILABLE) this.stop();
      throw error;
    }
  }

  /**
   * A compile that looks like a child process: 'data' on stdout and stderr,
   * then 'close' with 0 (built), 1 (the build failed) or null (cancelled);
   * kill() cancels it. `daemonFailed` is set when the daemon, not the build,
   * was the problem: the caller then builds with arduino-cli itself.
   * @param {{ client: object, instance: object }} session from ready()
   * @param {{ fqbn: string, sketch_path: string, verbose?: boolean, export_dir?: string, build_properties?: string[] }} request
   */
  compileProcess(session, request) {
    return this._process(session.client.Compile({ instance: session.instance, ...request }), 'Error during build: ');
  }

  /**
   * An upload that looks like a child process, like compileProcess. The daemon
   * has the cores loaded, so the upload tool starts at once instead of after
   * the several silent seconds a fresh arduino-cli spends loading them.
   * @param {{ client: object, instance: object }} session from ready()
   * @param {{ fqbn: string, sketch_path: string, port: { address: string, protocol: string }, verbose?: boolean, dry_run?: boolean }} request
   */
  uploadProcess(session, request) {
    return this._process(session.client.Upload({ instance: session.instance, ...request }));
  }

  /** A streaming call as a child process; `prefix` opens the last line of a failure. */
  _process(call, prefix = '') {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.daemonFailed = false;
    proc.kill = () => call.cancel();
    call.on('data', (message) => {
      if (message.out_stream?.length) proc.stdout.emit('data', message.out_stream);
      if (message.err_stream?.length) proc.stderr.emit('data', message.err_stream);
    });
    call.on('error', () => {}); // the status below says the same
    call.on('status', (status) => {
      // After the last 'data' has been delivered.
      setImmediate(() => {
        if (status.code === OK) return proc.emit('close', 0);
        if (status.code === CANCELLED) return proc.emit('close', null);
        // What arduino-cli prints last when a build or an upload fails.
        proc.stderr.emit('data', Buffer.from(`${prefix}${status.details || 'failed'}\n`));
        if (status.code !== INTERNAL) proc.daemonFailed = true;
        if (status.code === UNAVAILABLE) this.stop();
        return proc.emit('close', 1);
      });
    });
    return proc;
  }

  /** Cores, libraries or settings changed: start again so the daemon loads them. */
  restart() {
    this.stop();
    this.warm();
  }

  /** A different arduino-cli (the toolchain was installed or repaired). */
  setCliPath(cliPath) {
    if (!cliPath || cliPath === this.cliPath) return;
    this.cliPath = cliPath;
    this.restart();
  }

  stop() {
    const proc = this._proc;
    this._forget();
    this._retryAfter = 0;
    try { proc?.kill(); } catch { /* already gone */ }
  }

  _forget() {
    try { this._client?.close(); } catch { /* already closed */ }
    this._proc = null;
    this._client = null;
    this._ready = null;
  }
}

module.exports = { ArduinoDaemon };
