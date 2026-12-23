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

describe('ArduinoDaemon', () => {
  let spawnImpl;
  let connectImpl;
  let client;

  beforeEach(() => {
    client = fakeClient();
    spawnImpl = jest.fn(() => fakeDaemonProcess());
    connectImpl = jest.fn(() => client);
  });

  function make(overrides = {}) {
    return new ArduinoDaemon({ cliPath: '/fake/arduino-cli', spawnImpl, connectImpl, ...overrides });
  }

  // 1. ready() called twice at once spawns one process
  it('ready() twice at once spawns one process and both resolve the same session', async () => {
    const daemon = make();
    const [a, b] = await Promise.all([daemon.ready(), daemon.ready()]);
    expect(spawnImpl).toHaveBeenCalledTimes(1);
    expect(spawnImpl).toHaveBeenCalledWith('/fake/arduino-cli', ['daemon', '--port', '0', '--json'], expect.anything());
    expect(connectImpl).toHaveBeenCalledWith('50123');
    expect(a).toEqual({ client, instance: { id: 1 } });
    expect(a).toBe(b);
  });

  // 2. daemon process exits before printing a port
  it('ready() rejects when daemon exits early; second ready() rejects without spawning again', async () => {
    spawnImpl = jest.fn(() => fakeDaemonProcess({ fails: true }));
    const daemon = make();
    await expect(daemon.ready()).rejects.toThrow();
    await expect(daemon.ready()).rejects.toThrow();
    expect(spawnImpl).toHaveBeenCalledTimes(1);
  });

  // 3. too-old version
  it('ready() rejects with "too old" and kills the process when version is old', async () => {
    client = fakeClient({ version: '0.35.3' });
    connectImpl = jest.fn(() => client);
    const proc = fakeDaemonProcess();
    spawnImpl = jest.fn(() => proc);
    const daemon = make();
    await expect(daemon.ready()).rejects.toThrow(/too old/i);
    expect(proc.kill).toHaveBeenCalled();
  });

  // 4. call() sends the right request
  it('call() sends request merged with instance and resolves the reply', async () => {
    const reply = { fqbn: 'arduino:avr:uno', name: 'Arduino Uno', config_options: [], programmers: [] };
    client = fakeClient({ BoardDetails: reply });
    connectImpl = jest.fn(() => client);
    const daemon = make();
    const result = await daemon.call('BoardDetails', { fqbn: 'arduino:avr:uno' });
    expect(client.BoardDetails).toHaveBeenCalledWith(
      { instance: { id: 1 }, fqbn: 'arduino:avr:uno' },
      expect.anything(),
      expect.any(Function)
    );
    expect(result).toEqual(reply);
  });

  // 5. call() rejects; code 14 stops the daemon
  it('call() rejects when the client fails; UNAVAILABLE stops the daemon', async () => {
    const unavailableError = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    client = fakeClient({ BoardDetails: unavailableError });
    connectImpl = jest.fn(() => client);
    const proc = fakeDaemonProcess();
    spawnImpl = jest.fn(() => proc);
    const daemon = make();
    await daemon.ready(); // start it
    await expect(daemon.call('BoardDetails', {})).rejects.toThrow();
    expect(proc.kill).toHaveBeenCalled();
    // next ready() spawns a new one
    spawnImpl.mockReturnValueOnce(fakeDaemonProcess());
    connectImpl.mockReturnValueOnce(fakeClient());
    await daemon.ready();
    expect(spawnImpl).toHaveBeenCalledTimes(2);
  });

  // 6. compileProcess: stdout/stderr routed, close 0
  it('compileProcess routes out_stream/err_stream and closes with 0', async () => {
    // Stream created lazily inside the mock so setImmediate fires after listeners are attached
    client = fakeClient();
    client.Compile = jest.fn(() => fakeStream([
      { out_stream: Buffer.from('a\n') },
      { err_stream: Buffer.from('b\n') },
    ]));
    connectImpl = jest.fn(() => client);
    const daemon = make();
    const session = await daemon.ready();
    const proc = daemon.compileProcess(session, { fqbn: 'arduino:avr:uno', sketch_path: '/x/x.ino' });
    const out = [], err = [];
    proc.stdout.on('data', (d) => out.push(d.toString()));
    proc.stderr.on('data', (d) => err.push(d.toString()));
    const code = await new Promise((r) => proc.on('close', r));
    expect(out.join('')).toBe('a\n');
    expect(err.join('')).toBe('b\n');
    expect(code).toBe(0);
    expect(proc.daemonFailed).toBe(false);
  });

  // 7. compileProcess with status code 13 (INTERNAL / build failed)
  it('compileProcess: status code 13 => close 1, daemonFailed false, stderr ends with error message', async () => {
    client = fakeClient();
    client.Compile = jest.fn(() => fakeStream([], { code: 13, details: 'exit status 1' }));
    connectImpl = jest.fn(() => client);
    const daemon = make();
    const session = await daemon.ready();
    const proc = daemon.compileProcess(session, { fqbn: 'arduino:avr:uno', sketch_path: '/x/x.ino' });
    const errChunks = [];
    proc.stderr.on('data', (d) => errChunks.push(d.toString()));
    const code = await new Promise((r) => proc.on('close', r));
    expect(code).toBe(1);
    expect(proc.daemonFailed).toBe(false);
    expect(errChunks.join('')).toContain('Error during build: exit status 1\n');
  });

  // 8. compileProcess with platform not found => daemonFailed true
  it('compileProcess: platform not found => close 1, daemonFailed true', async () => {
    client = fakeClient();
    client.Compile = jest.fn(() => fakeStream([], { code: 9, details: "Platform 'x:y' not found: platform not installed" }));
    connectImpl = jest.fn(() => client);
    const daemon = make();
    const session = await daemon.ready();
    const proc = daemon.compileProcess(session, { fqbn: 'x:y:z', sketch_path: '/x/x.ino' });
    const code = await new Promise((r) => proc.on('close', r));
    expect(code).toBe(1);
    expect(proc.daemonFailed).toBe(true);
  });

  // 9. compileProcess cancel: stream never ends, kill() cancels
  it('compileProcess: kill() cancels; close fires with null', async () => {
    // null status: no setImmediate in fakeStream, so safe to create before ready()
    let capturedStream;
    client = fakeClient();
    client.Compile = jest.fn(() => { capturedStream = fakeStream([], null); return capturedStream; });
    connectImpl = jest.fn(() => client);
    const daemon = make();
    const session = await daemon.ready();
    const proc = daemon.compileProcess(session, { fqbn: 'arduino:avr:uno', sketch_path: '/x/x.ino' });
    const closeP = new Promise((r) => proc.on('close', r));
    proc.kill();
    expect(capturedStream.cancel).toHaveBeenCalled();
    // Simulate the cancelled status arriving
    capturedStream.emit('status', { code: 1, details: 'Cancelled on client' });
    const code = await closeP;
    expect(code).toBe(null);
    expect(proc.daemonFailed).toBe(false);
  });

  // 10. daemon process exits on its own: next ready() spawns a new process
  it('after daemon exits on its own the next ready() spawns a new process', async () => {
    const proc = fakeDaemonProcess();
    spawnImpl = jest.fn(() => proc);
    const daemon = make();
    await daemon.ready();
    // simulate unexpected exit
    proc.emit('exit', 0);
    await new Promise((r) => setImmediate(r)); // let the exit handler run
    spawnImpl.mockReturnValueOnce(fakeDaemonProcess());
    connectImpl.mockReturnValueOnce(fakeClient());
    await daemon.ready();
    expect(spawnImpl).toHaveBeenCalledTimes(2);
  });

  it('uploadProcess streams the tool output and says why an upload failed', async () => {
    const daemon = make();
    const session = await daemon.ready();
    client.Upload = jest.fn(() => fakeStream([{ err_stream: Buffer.from('avrdude: AVR device initialized\n') }], { code: 13, details: 'Failed uploading: uploading error: exit status 1' }));
    const proc = daemon.uploadProcess(session, { fqbn: 'arduino:avr:uno', sketch_path: '/s', port: { address: 'COM3', protocol: 'serial' }, verbose: true });
    let err = '';
    proc.stderr.on('data', (d) => { err += d; });
    const code = await new Promise((r) => proc.on('close', r));
    expect(code).toBe(1);
    expect(proc.daemonFailed).toBe(false);
    expect(err).toBe('avrdude: AVR device initialized\nFailed uploading: uploading error: exit status 1\n');
    expect(client.Upload.mock.calls[0][0]).toMatchObject({ instance: { id: 1 }, port: { address: 'COM3' } });
  });

  // 11. setCliPath: kills running process and new spawn uses new path; same path does nothing
  it('setCliPath kills the process and uses the new path; same path does nothing', async () => {
    const proc1 = fakeDaemonProcess();
    spawnImpl = jest.fn(() => proc1);
    const daemon = make();
    await daemon.ready();
    expect(spawnImpl).toHaveBeenCalledTimes(1);

    // same path: no restart
    daemon.setCliPath('/fake/arduino-cli');
    expect(proc1.kill).not.toHaveBeenCalled();

    // different path: kills and restarts
    const proc2 = fakeDaemonProcess();
    spawnImpl.mockReturnValueOnce(proc2);
    connectImpl.mockReturnValueOnce(fakeClient());
    daemon.setCliPath('/other/arduino-cli');
    expect(proc1.kill).toHaveBeenCalled();
    await daemon.ready();
    expect(spawnImpl.mock.calls[1][0]).toBe('/other/arduino-cli');
  });
});
