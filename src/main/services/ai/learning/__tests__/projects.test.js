const { FinishedProjects, isBlankSketch, projectBlock } = require('../projects');

const ESP = 'esp32:esp32:esp32:FlashFreq=80';
const SKETCH = '#include <DHT.h>\nconst char* password = "hunter22";\nvoid setup() {}\nvoid loop() {}\n';
const done = (p, over = {}) => p.finished({ sketchPath: '/s/a.ino', files: { 'a.ino': SKETCH }, fqbn: ESP, coreVersion: '3.3.4', checks: 2, ...over });
const kept = (over) => {
  const p = new FinishedProjects(over);
  p.request('/s/a.ino', 'Show the temperature from a DHT22 on an OLED', { first: true });
  done(p);
  return p;
};

test('the same request on the same kind of board gets the project that worked', async () => {
  const p = kept();
  const found = await p.like('please make a project that shows temperature from DHT22 on OLED', { fqbn: 'esp32:esp32:esp32', coreVersion: '3.3.12' });
  expect(found).toMatchObject({ sketch: SKETCH, from: 'this computer' });
  expect(projectBlock(found, ESP)).toMatch(/use_finished_project[\s\S]*DHT\.h/);
});

test('other parts, another task, another board family or another core do not', async () => {
  const p = kept();
  const like = (task, o = {}) => p.like(task, { fqbn: ESP, coreVersion: '3.3.4', ...o });
  expect(await like('Show the temperature from a DS18B20 on an OLED')).toBeNull();
  expect(await like('Log DHT22 humidity over Wi-Fi to a web page, with an alarm shown on an OLED')).toBeNull();
  expect(await like('Show the temperature from a DHT22 on an OLED', { fqbn: 'arduino:avr:uno' })).toBeNull();
  expect(await like('Show the temperature from a DHT22 on an OLED', { coreVersion: '2.0.17' })).toBeNull();
});

test('kept only when something was really checked, and when its story is known', () => {
  const p = new FinishedProjects();
  expect(done(p)).toBeNull(); // opened by hand: nobody said what it does
  p.request('/s/a.ino', 'blink', { first: true });
  expect(done(p, { checks: 0 })).toBeNull();
  expect(done(p, { files: { 'a.ino': SKETCH, 'b.h': '//' } })).toBeNull();
  p.request('/s/a.ino', 'faster', { first: false });
  expect(done(p).task).toBe('blink. Then: faster');
  done(p);
  expect(p.kept).toHaveLength(1);
});

test('nothing is sent or asked for unless the person switched it on; then without secrets', async () => {
  const calls = [];
  const cloud = { status: () => ({ signedIn: true }), shareProject: async (p) => { calls.push(p); return { ok: true, data: { stored: true } }; }, projectsLike: async () => { calls.push('find'); return { data: { recipes: [{ task: 'read an MPU6050', sketch: 'x', board: 'esp32:esp32:esp32' }] } }; } };
  const off = kept({ cloud });
  await off.like('something else', { fqbn: ESP });
  expect(calls).toEqual([]);
  const on = kept({ cloud, shareOn: () => true });
  await new Promise((r) => { setImmediate(r); });
  expect(calls[0].sketch).not.toMatch(/hunter22/);
  expect(on.kept[0].shared).toBe(true);
  expect(await on.like('read an MPU6050 fast', { fqbn: ESP })).toMatchObject({ sketch: 'x', from: expect.stringMatching(/approved/) });
  expect(await on.like('spin a servo', { fqbn: ESP })).toBeNull(); // the server's answer is about other parts
});

test('only a sketch nobody wrote in counts as new', () => {
  expect(isBlankSketch('')).toBe(true);
  expect(isBlankSketch('// new\nvoid setup() {\n  // put your setup code here\n}\n\nvoid loop() {\n}\n')).toBe(true);
  expect(isBlankSketch('void setup() { pinMode(2, OUTPUT); }\nvoid loop() {}')).toBe(false);
});
