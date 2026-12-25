const fs = require('fs');
const os = require('os');
const path = require('path');
const { FixCapture } = require('../fixCapture');
const { createLearning } = require('../learning');

const OUT = "/x/a.ino:4:3: error: 'ledcSetup' was not declared in this scope";
const DIFF = '@@ -4 +4 @@\n-  ledcSetup(0, 5000, 8);\n+  ledcAttach(2, 5000, 8);';
const BOARD = 'esp32:esp32:esp32';

function start({ on = true, known = {}, common = [], commonFile = null } = {}) {
  const calls = [];
  const call = (name, data = {}) => async (...args) => { calls.push([name, ...args]); return { ok: true, data }; };
  const cloud = {
    status: () => ({ signedIn: true }), knownFixes: call('known', known), shareFix: call('fix'), shareUnsolved: call('unsolved'),
    fixOutcome: call('outcome'), commonFixes: call('common', { signatures: common }),
  };
  const capture = new FixCapture();
  const learning = createLearning({ capture, cloud, commonFile, shareOn: () => on });
  const fail = (code = 'ledcSetup(0, 5000, 8);') => capture.observeBuild({ kind: 'compile', ok: false, sketchPath: '/s/a.ino', fqbn: BOARD, output: OUT, code });
  const pass = (code) => capture.observeBuild({ kind: 'compile', ok: true, sketchPath: '/s/a.ino', fqbn: BOARD, code });
  const ask = () => learning.known({ output: OUT, kind: 'compile', failureCode: '', board: BOARD, sketchPath: '/s/a.ino' });
  return { calls, capture, learning, fail, pass, ask };
}

test("another person's single fix is a hint; one that worked for several is proven", async () => {
  const one = start({ known: { known: [{ diff: DIFF, diffHash: 'h1', users: 1, worked: 0, failed: 0 }] } });
  one.fail();
  expect(await one.ask()).toMatchObject({ proven: false, shared: [{ diff: DIFF }] });
  const many = start({ known: { known: [{ diff: DIFF, diffHash: 'h1', users: 3, worked: 0, failed: 0 }] } });
  many.fail();
  expect(await many.ask()).toMatchObject({ proven: true });
});

test('a used fix reports back whether it worked, by the hash the server gave', async () => {
  const t = start({ known: { known: [{ diff: DIFF, diffHash: 'h1', users: 1 }] } });
  t.fail();
  await t.ask();
  t.pass('ledcAttach(19, 1000, 8);');
  expect(t.calls.find(([n]) => n === 'outcome')[1]).toMatchObject({ diffHash: 'h1', worked: true, board: BOARD });
});

test('similar errors are kept apart, and only offered when nothing fits exactly', async () => {
  const similar = [{ diff: DIFF, diffHash: 'h2', hash: 'aaaaaaaaaaaaaaaa', signature: 'like it' }];
  const t = start({ known: { known: [], similar } });
  t.fail();
  expect(await t.ask()).toMatchObject({ proven: false, shared: [], similar: [{ error: 'like it', diff: DIFF }] });
  expect(t.calls[0][3]).toMatch(/ledcSetup/); // the error's text goes along, so the server can compare
  const exact = start({ known: { known: [{ diff: DIFF, diffHash: 'h1' }], similar } });
  exact.fail();
  expect((await exact.ask()).similar).toBeUndefined();
});

test("this computer's own fix comes first, without asking the cloud", async () => {
  const t = start();
  t.fail();
  t.pass('ledcAttach(2, 5000, 8);');
  t.fail();
  t.calls.length = 0;
  expect(await t.ask()).toMatchObject({ proven: true, local: [{ diff: expect.stringContaining('ledcAttach') }] });
  expect(t.calls).toEqual([]);
});

test('the common fixes are kept on disk and answer without the cloud', async () => {
  const commonFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'common-')), 'c.json');
  const first = start({ commonFile, common: [{ hash: new FixCapture().lookup(OUT).hash, diff: DIFF, diffHash: 'h1', users: 5 }] });
  first.learning.drain();
  await new Promise((r) => setTimeout(r, 20));
  const t = start({ commonFile });
  t.fail();
  expect(await t.ask()).toMatchObject({ proven: true, shared: [{ diff: DIFF }] });
  expect(t.calls).toEqual([]);
});

test('with sharing off nothing leaves this computer', async () => {
  const t = start({ on: false, known: { known: [{ diff: DIFF, users: 9 }] } });
  t.fail();
  expect((await t.ask()).shared).toEqual([]);
  t.pass('ledcAttach(2, 5000, 8);');
  t.capture.gap('part', 'AS7341');
  t.learning.drain();
  expect(t.calls).toEqual([]);
  expect(t.capture.stats()).toMatchObject({ fixes: 1, unsolved: 1, shared: 0 });
});
