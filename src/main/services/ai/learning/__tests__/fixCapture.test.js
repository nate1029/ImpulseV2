const { FixCapture, signatureOf, redact, librariesOf, diffText, explains } = require('../fixCapture');

const BEFORE = `#include <WiFi.h>
#include <DHT.h>
const char* ssid = "HomeWiFi";
const char* password = "hunter2hunter2";
void setup() {
  ledcSetup(0, 5000, 8);
  ledcAttachPin(2, 0);
}
void loop() {}
`;
const AFTER = BEFORE.replace('  ledcSetup(0, 5000, 8);\n  ledcAttachPin(2, 0);\n', '  ledcAttach(2, 5000, 8);\n');
const ERROR = `/Users/meet/Documents/Arduino/blink/blink.ino:6:3: error: 'ledcSetup' was not declared in this scope\n    6 |   ledcSetup(0, 5000, 8);\nexit status 1\nError during build: exit status 1`;

describe('fix signatures', () => {
  it('hash the same mistake the same on any computer', () => {
    const a = signatureOf(ERROR, 'compile', 'CODE_ERROR');
    const b = signatureOf(ERROR.replace('/Users/meet/Documents/Arduino/blink/blink.ino:6:3', 'C:\\Users\\Asha\\sketch\\x.ino:12:7'), 'compile', 'CODE_ERROR');
    expect(a.signature).toBe("compile:CODE_ERROR:<file>:<line>: error: 'ledcSetup' was not declared in this scope");
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toHaveLength(16);
  });

  it('drop a path with spaces in it, and a bare file name', () => {
    const spaced = signatureOf("/private/var/folders/x/T/sketchbook/Impulse Projects/learntest/learntest.ino:5:3: error: 'digitalWrit' was not declared in this scope", 'compile', 'CODE_ERROR');
    expect(spaced.signature).toBe("compile:CODE_ERROR:<file>:<line>: error: 'digitalWrit' was not declared in this scope");
    const bare = signatureOf("blink.ino:5:3: error: expected ';' before 'delay'", 'compile', 'CODE_ERROR');
    expect(bare.signature).toBe("compile:CODE_ERROR:<file>:<line>: error: expected ';' before 'delay'");
  });

  it('strip ports and hex numbers from upload failures', () => {
    const s = signatureOf("avrdude: ser_open(): can't open device \"/dev/cu.usbserial-0001\": Resource busy", 'upload', 'PORT_BUSY');
    expect(s.signature).toBe("upload:PORT_BUSY:avrdude: ser_open(): can't open device \"<port>\": Resource busy");
  });
});

describe('redaction', () => {
  it('takes out credentials, keys, emails and home folders', () => {
    const out = redact(`${BEFORE}// mail me@example.com\n// key sk-ant-abcdefghijklmnop\n// /Users/meet/x`);
    expect(out).toMatch(/const char\* ssid = "<redacted>";/);
    expect(out).toMatch(/const char\* password = "<redacted>";/);
    expect(out).toMatch(/<email>/);
    expect(out).toMatch(/<key>/);
    expect(out).toMatch(/\/Users\/<user>\/x/);
    expect(out).toMatch(/ledcSetup\(0, 5000, 8\)/);
  });
});

describe('diff and libraries', () => {
  it('lists the libraries a sketch includes', () => {
    expect(librariesOf(BEFORE)).toEqual(['WiFi', 'DHT']);
  });
  it('writes a short diff of what changed, with context', () => {
    const d = diffText(BEFORE, AFTER);
    expect(d).toMatch(/^@@ -4 \+4 @@/);
    expect(d).toMatch(/- {2}ledcSetup\(0, 5000, 8\);\n- {2}ledcAttachPin\(2, 0\);\n\+ {2}ledcAttach\(2, 5000, 8\);/);
    expect(d.split('\n').length).toBeLessThan(12);
    expect(diffText('a\nb', 'a\nb')).toBe('');
  });
});

describe('FixCapture', () => {
  it('records a fix when a failed compile is followed by a success with changed code', () => {
    let t = 1_000_000;
    const cap = new FixCapture({ now: () => t });
    const fixes = [];
    cap.on('fix', (f) => fixes.push(f));
    expect(cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', fqbn: 'esp32:esp32:esp32doit-devkit-v1:FlashFreq=80', coreVersion: '3.3.12', output: ERROR, failureCode: 'CODE_ERROR', code: BEFORE })).toBeNull();
    t += 60_000;
    const fix = cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', code: AFTER, editedBy: 'agent', model: 'claude-sonnet-5-5' });
    expect(fix).toMatchObject({ kind: 'compile', failureCode: 'CODE_ERROR', board: 'esp32:esp32:esp32doit-devkit-v1', core: 'esp32:esp32', coreVersion: '3.3.12', libraries: ['WiFi', 'DHT'], fixedBy: 'agent', model: 'claude-sonnet-5-5', shared: false });
    expect(fix.diff).toMatch(/\+ {2}ledcAttach\(2, 5000, 8\);/);
    expect(fix.diff).not.toMatch(/hunter2/);
    expect(fix.errorExcerpt).toMatch(/'ledcSetup' was not declared/);
    expect(fixes).toHaveLength(1);
    const found = cap.lookup(ERROR, 'compile', 'CODE_ERROR');
    expect(found.count).toBe(1);
    expect(found.fixes[0].id).toBe(fix.id);
    expect(cap.unshared()).toHaveLength(1);
    cap.markShared(fix.id);
    expect(cap.unshared()).toHaveLength(0);
  });

  it('keeps the first failure\'s code when the same error repeats, and ignores unchanged compiles', () => {
    const cap = new FixCapture({ now: () => 5 });
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', output: ERROR, code: BEFORE });
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', output: ERROR, code: `${BEFORE}// try 2\n` });
    expect(cap.lookup(ERROR).count).toBe(2);
    expect(cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', code: BEFORE })).toBeNull();
  });

  it('records an upload fix without a diff (a port or wiring fix) and forgets stale failures', () => {
    let t = 0;
    const cap = new FixCapture({ now: () => t });
    cap.observeBuild({ kind: 'upload', ok: false, sketchPath: '/s/a.ino', fqbn: 'arduino:avr:nano', output: 'avrdude: stk500_getsync() attempt 1 of 10: not in sync: resp=0x00', failureCode: 'UPLOAD_SYNC', code: BEFORE });
    t = 10_000;
    const fix = cap.observeBuild({ kind: 'upload', ok: true, sketchPath: '/s/a.ino', code: BEFORE, editedBy: 'user' });
    expect(fix).toMatchObject({ kind: 'upload', failureCode: 'UPLOAD_SYNC', board: 'arduino:avr:nano', diff: '', fixedBy: 'user' });
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/b.ino', output: ERROR, code: BEFORE });
    t = 10_000 + 31 * 60 * 1000;
    expect(cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/b.ino', code: AFTER })).toBeNull();
    expect(cap.stats()).toEqual({ fixes: 1, shared: 0, unsolved: 0, errorsSeen: 2 });
  });
});

describe('only a change that explains the error is a fix', () => {
  // Recorded in real use: a build broken by its surroundings, and an unrelated edit made while it was.
  const TOOLCHAIN = "xtensa-esp-elf-g++.exe: fatal error: cannot specify '-o' with '-c', '-S' or '-E' with multiple files\nError during build: exit status 1";
  it('an unrelated edit while the toolchain was broken teaches nothing', () => {
    const cap = new FixCapture();
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', output: TOOLCHAIN, failureCode: 'COMPILE_FAILED', code: 'void setup() {\n  rgbLedWrite(RGB_BUILTIN, 1, 2, 3);\n}\nvoid loop() {}\n' });
    expect(cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', code: 'void setup() {\n}\nvoid loop() {}\n' })).toBeNull();
    expect(cap.stats()).toMatchObject({ fixes: 0, unsolved: 0 });
  });

  it('a change by name counts anywhere in the file, and a change elsewhere does not', () => {
    const out = "/x/a.ino:40:3: error: 'class Adafruit_MPU6050' has no member named 'setRange'";
    expect(explains(out, [{ file: '', diff: '@@ -3 +3 @@\n-  mpu.setRange(8);\n+  mpu.setAccelerometerRange(MPU6050_RANGE_8_G);' }])).toBe(true);
    expect(explains(out, [{ file: '', diff: '@@ -39 +39 @@\n+  // near the line it names' }])).toBe(true);
    expect(explains(out, [{ file: '', diff: '@@ -3 +3 @@\n-  delay(10);\n+  delay(20);' }])).toBe(false);
  });

  it('the error\'s own file is the one that counts', () => {
    const out = "C:\\Users\\a b\\s\\sensors.h:5:10: error: expected ';' before '}' token";
    expect(explains(out, [{ file: 'sensors.h', diff: '@@ -5 +5 @@\n-int a\n+int a;' }])).toBe(true);
    expect(explains(out, [{ file: 'a.ino', diff: '@@ -5 +5 @@\n-int a\n+int a;' }])).toBe(false);
  });

  it('two errors solved one after the other are two fixes, each with its own change', () => {
    const cap = new FixCapture();
    const one = 'void setup() {\n  ledcSetup(0, 1, 2);\n\n\n\n\n\n\n\n  digitalWrit(2, 1);\n}\n';
    const two = one.replace('ledcSetup(0, 1, 2)', 'ledcAttach(2, 1, 2)');
    const three = two.replace('digitalWrit(', 'digitalWrite(');
    const fixes = [];
    cap.on('fix', (f) => fixes.push(f));
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', output: "/s/a.ino:2:3: error: 'ledcSetup' was not declared in this scope", code: one });
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', output: "/s/a.ino:10:3: error: 'digitalWrit' was not declared in this scope", code: two });
    cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', code: three });
    expect(fixes).toHaveLength(2);
    expect(fixes[0].diff).toMatch(/ledcAttach/);
    expect(fixes[0].diff).not.toMatch(/digitalWrite\(/);
    expect(fixes[1].diff).toMatch(/digitalWrite\(/);
    expect(fixes[1].diff).not.toMatch(/ledcAttach/);
  });

  it('a compile that works does not claim to have fixed the port', () => {
    const cap = new FixCapture();
    cap.observeBuild({ kind: 'upload', ok: false, sketchPath: '/s/a.ino', output: 'not in sync', failureCode: 'UPLOAD_SYNC', code: 'a' });
    expect(cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', code: 'b' })).toBeNull();
    // The edit made meanwhile is not what freed the port, so no diff.
    expect(cap.observeBuild({ kind: 'upload', ok: true, sketchPath: '/s/a.ino', code: 'b' })).toMatchObject({ kind: 'upload', diff: '' });
  });

  it('finds a change far down a long sketch', () => {
    const long = Array.from({ length: 900 }, (_, i) => `// line ${i + 1}`);
    const before = [...long.slice(0, 700), 'old();', ...long.slice(701)].join('\n');
    expect(diffText(before, before.replace('old();', 'fresh();'))).toBe('@@ -699 +699 @@\n // line 699\n // line 700\n-old();\n+fresh();\n // line 702\n // line 703');
  });
});

describe('whether a known fix works', () => {
  const KNOWN = '@@ -6 +6 @@\n-  ledcSetup(0, 5000, 8);\n-  ledcAttachPin(2, 0);\n+  ledcAttach(2, 5000, 8);';
  const start = () => {
    const cap = new FixCapture();
    const outcomes = [];
    cap.on('outcome', (o) => outcomes.push(o));
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', fqbn: 'esp32:esp32:esp32:x=1', output: ERROR, code: BEFORE });
    const { hash } = signatureOf(ERROR);
    cap.offered('/s/a.ino', hash, [{ diffHash: 'abc123', diff: KNOWN }]);
    return { cap, outcomes, hash };
  };
  it('used with other pins and the error went away: it worked', () => {
    const { cap, outcomes, hash } = start();
    cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', code: AFTER.replace('ledcAttach(2, 5000', 'ledcAttach(19, 1000') });
    expect(outcomes).toEqual([{ hash, diffHash: 'abc123', worked: true, board: 'esp32:esp32:esp32' }]);
  });
  it('used and the error is still there: it did not', () => {
    const { cap, outcomes } = start();
    cap.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', output: ERROR, code: `${AFTER}// more\n` });
    expect(outcomes).toEqual([expect.objectContaining({ worked: false })]);
  });
  it('not used: says nothing', () => {
    const { cap, outcomes } = start();
    cap.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', code: BEFORE.replace(/ {2}ledc.*\n/g, '') });
    expect(outcomes).toEqual([]);
  });
});

describe('what was not solved', () => {
  const fail = { kind: 'compile', ok: false, sketchPath: '/s/a.ino', fqbn: 'arduino:avr:uno', output: ERROR, code: BEFORE };
  it('is recorded once the sketch is left alone, without any code', () => {
    let t = 0;
    const cap = new FixCapture({ now: () => t });
    const open = [];
    cap.on('unsolved', (u) => open.push(u));
    cap.observeBuild(fail);
    cap.observeBuild(fail);
    cap.agentStopped('/s/a.ino', 'gave_up');
    t = 31 * 60 * 1000;
    cap.sweep();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ kind: 'compile', ended: 'gave_up', attempts: 2, board: 'arduino:avr:uno', libraries: ['WiFi', 'DHT'], shared: false });
    expect(JSON.stringify(open[0])).not.toMatch(/ledcAttachPin|HomeWiFi|hunter2|"diff"|"output"/);
    cap.sweep();
    expect(open).toHaveLength(1);
  });
  it('is not recorded when it was solved after all', () => {
    let t = 0;
    const cap = new FixCapture({ now: () => t });
    cap.observeBuild(fail);
    cap.agentStopped('/s/a.ino', 'out_of_steps');
    cap.observeBuild({ ...fail, ok: true, code: AFTER });
    t = 31 * 60 * 1000;
    cap.sweep();
    expect(cap.stats().unsolved).toBe(0);
  });
  it('survives the app being closed, and keeps no code on disk', () => {
    const file = require('path').join(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'learn-')), 'learning.json');
    let t = 0;
    new FixCapture({ file, now: () => t }).observeBuild(fail);
    expect(require('fs').readFileSync(file, 'utf8')).not.toMatch(/ledcAttachPin/);
    t = 31 * 60 * 1000;
    const again = new FixCapture({ file, now: () => t });
    again.sweep();
    expect(again.unsharedUnsolved()).toEqual([expect.objectContaining({ ended: 'abandoned' })]);
  });
  it('a simulator check that never passed counts, one that passed later does not', () => {
    let t = 0;
    const cap = new FixCapture({ now: () => t });
    const check = { sketchPath: '/s/a.ino', fqbn: 'arduino:avr:uno', code: BEFORE };
    cap.observeCheck({ ...check, ok: false, problems: ['pin 13 toggles', 'serial contains "Hello Asha"'] });
    cap.observeCheck({ ...check, ok: false, problems: ['pin 13 toggles'] });
    t = 31 * 60 * 1000;
    cap.sweep();
    expect(cap.unsolved).toEqual([expect.objectContaining({ kind: 'simulate', signature: 'simulate:CHECK_FAILED:pin <n> toggles', ended: 'gave_up', attempts: 2 })]);
    expect(JSON.stringify(cap.unsolved)).not.toMatch(/Asha/);
    cap.observeCheck({ ...check, ok: false, problems: ['pin 5 high'] });
    cap.observeCheck({ ...check, ok: true });
    t *= 3;
    cap.sweep();
    expect(cap.unsolved).toHaveLength(1);
  });
  it('a part Impulse knows nothing about is noted once', () => {
    const cap = new FixCapture();
    expect(cap.gap('part', 'AS7341 <me@example.com>')).toMatchObject({ kind: 'knowledge', signature: 'knowledge:part:as7341 email' });
    expect(cap.gap('part', 'as7341 <me@example.com>')).toBeNull();
    expect(cap.unsolved).toHaveLength(1);
  });
});
