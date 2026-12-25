const fs = require('fs');
const os = require('os');
const path = require('path');
const { LibrarySearch, methodsOf } = require('../librarySearch');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'libs-'));
const put = (file, text) => { const p = path.join(root, file); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
put('Gyro/Gyro.h', `#include <Drawing.h>
typedef enum { RANGE_2_G, RANGE_8_G } range_t;
/* void removedLongAgo(int x); */
class Gyro {
public:
  Gyro();
  bool begin(uint8_t address = 0x68, TwoWire *wire = &Wire);
  void setAccelerometerRange(range_t range);
  float value() { return _v; }
private:
  void writeRegister(uint8_t r);
  float _v;
};`);
put('Drawing/Drawing.h', 'class Canvas : public Print {\n public:\n  virtual void fillRect(int x, int y, int w, int h);\n};');
put('Screen/Screen.h', '#include <Drawing.h>\nclass Screen : public Canvas {\n public:\n  void show(void);\n};');
put('Camera/Camera.h', 'class Camera {\n public:\n  void setAccelerometerRangeOfCamera(int x);\n};');
put('hw/esp32/cores/esp32/hal.h', 'uint32_t analogReadMilliVolts(uint8_t pin);\n#define RGB_BUILTIN 48\n');
put('hw/esp32/libraries/Wire/src/Wire.h', 'class TwoWire {\n public:\n  bool setClock(uint32_t frequency);\n};');
const lib = (name, dir, location = 'user') => ({ name, version: '1.0.0', dir: path.join(root, dir), provides: [`${name}.h`], location });
const libraries = [lib('Gyro', 'Gyro'), lib('Drawing', 'Drawing'), lib('Screen', 'Screen'), lib('Camera', 'Camera'), lib('Wire', 'hw/esp32/libraries/Wire', 'platform')];
const search = new LibrarySearch({ list: async () => libraries });
const fqbn = 'esp32:esp32:esp32';
const code = '#include <Gyro.h>\n#include <Screen.h>\n';
const error = (e) => search.forErrors({ output: `/x/a.ino:3:5: error: ${e}`, code, fqbn });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

test('only what a sketch may call: no constructor, no private function, no comment', () => {
  expect(methodsOf('\npublic:\n  Gyro();\n  ~Gyro();\n  int a(int b) { if (b) { c(); } return 1; }\n  void d(\n    int e);\nprivate:\n  void f();\n', 'Gyro')).toEqual(['int a(int b)', 'void d( int e)']);
});

test('searches what the sketch includes and what that builds on, never another library', async () => {
  const { searched, functions } = await search.search({ query: 'accelerometer range', code, fqbn });
  expect(searched).toEqual(['Gyro 1.0.0', 'Screen 1.0.0', 'Drawing 1.0.0', 'esp32:esp32 core 1.0.0']);
  expect(functions[0]).toBe('Gyro: void setAccelerometerRange(range_t range); // Gyro.h');
  expect(functions.join()).not.toMatch(/Camera|removedLongAgo|writeRegister/);
  expect((await search.search({ query: 'range', name: 'camera', code, fqbn })).searched).toEqual(['Camera 1.0.0']);
  expect((await search.search({ query: 'range', name: 'NotHere', code, fqbn })).searched).toEqual([]);
});

test('a function that does not exist comes back with the one that does, and its values', async () => {
  const [text] = await error("'class Gyro' has no member named 'setRange'");
  expect(text).toMatch(/Gyro has no setRange; the closest it has:\n {2}void setAccelerometerRange\(range_t range\);/);
  expect(text).toMatch(/range_t is one of: RANGE_2_G, RANGE_8_G/);
});

test('finds inherited functions, wrong arguments, and the core\'s own spelling', async () => {
  expect((await error("'class Screen' has no member named 'fillRectangle'"))[0]).toMatch(/fillRect\(int x/);
  expect((await error("no matching function for call to 'Gyro::begin(const char [3])'"))[0]).toMatch(/declares begin as:\n {2}bool begin\(uint8_t address/);
  expect((await error("'analogReadMillivolts' was not declared in this scope"))[0]).toMatch(/analogReadMilliVolts\(uint8_t pin\)/);
});

test('says nothing when it knows nothing', async () => {
  expect(await error("'class Unknown' has no member named 'x'")).toEqual([]);
  expect(await error("expected ';' before '}' token")).toEqual([]);
});
