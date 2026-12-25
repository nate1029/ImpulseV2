const { COMPONENTS } = require('../components');
const { checkTogether, checkPartNames, togetherBlock, partsIn, I2C, PINS, SPI, UART, HEAVY } = require('../partsTogether');

const UNO = { fqbn: 'arduino:avr:uno' };
const ESP = { fqbn: 'esp32:esp32:esp32' };
const said = (message, board) => togetherBlock(message, board) || '';

test('the table is about parts that exist, at addresses their guides give', () => {
  const byId = new Map(COMPONENTS.map((c) => [c.id, c]));
  for (const id of [...Object.keys(I2C), ...Object.keys(PINS), ...SPI, ...UART, ...Object.keys(HEAVY)]) expect([id, byId.has(id)]).toEqual([id, true]);
  for (const [id, bus] of Object.entries(I2C)) {
    const text = byId.get(id).i2c.join(' ');
    const allowed = new Set([...text.matchAll(/0x([0-9A-F]{2})(?:–0x([0-9A-F]{2}))?/gi)].flatMap(([, a, b]) => {
      const from = parseInt(a, 16);
      return Array.from({ length: (b ? parseInt(b, 16) : from) - from + 1 }, (_, i) => from + i);
    }));
    // The PCA9685 guide says its pins add up to 0x7F; the table only uses the first eight.
    if (id === 'pca9685') for (let a = 0x41; a <= 0x47; a++) allowed.add(a);
    for (const a of [...bus.as, ...Object.values(bus.names || {}).flat(), ...(bus.also ? [bus.also.at] : [])]) expect([id, a.toString(16), allowed.has(a)]).toEqual([id, a.toString(16), true]);
    // What can move says how.
    if (bus.as.length > 1) expect([id, typeof bus.set]).toEqual([id, 'string']);
  }
});

test('counts what a message asks for', () => {
  const counts = (m) => Object.fromEntries(partsIn(m).map((p) => [p.component.id, p.count]));
  expect(counts('two MPU6050 and an OLED')).toEqual({ mpu6050: 2, ssd1306: 1 });
  expect(counts('3x servos with a keypad')).toEqual({ servo: 3, keypad: 1 });
  expect(counts('an MPU6050 on pin 2 and a DHT22')).toEqual({ mpu6050: 1, dht: 1 });
});

test('two chips at one address: moves the one that can move', () => {
  expect(said('MPU6050 with a DS3231 clock', UNO)).toMatch(/both answer at I2C address 0x68.*Give MPU-?6050 address 0x69 \(AD0 to 3\.3 V\)/);
  expect(said('BMP180 and BME280', ESP)).toBe(''); // 0x77 and 0x76
  expect(said('PCA9685 with INA219', ESP)).toMatch(/INA219 address 0x41/);
});

test('no free address: says what does work on this board', () => {
  expect(said('three VL53L0X', ESP)).toMatch(/XSHUT/);
  expect(said('two SH1106 displays', ESP)).toMatch(/second I2C bus/);
  expect(said('two SH1106 displays', UNO)).toMatch(/TCA9548A/);
});

test('pins, serial ports and power', () => {
  expect(said('keypad, two 7 segment displays and a servo with an RC522', UNO) + said('keypad, stepper motor 28BYJ-48, L298N, joystick and HC-SR04', UNO)).toMatch(/need about \d+ pins/);
  expect(said('GPS and SIM800 tracker', UNO)).toMatch(/one at a time/);
  expect(said('GPS and SIM800 tracker', ESP)).not.toMatch(/serial port/);
  expect(said('two servos and a NeoPixel strip', ESP)).toMatch(/own 5 V supply/);
});

test('ordinary projects hear nothing', () => {
  for (const m of ['blink an LED', 'DHT22 on an OLED', 'button and buzzer', 'one servo with a potentiometer', 'MPU6050 and OLED', '', null]) expect(said(m, UNO)).toBe('');
  const flagged = Object.fromEntries(require('../../../../../../bench/tasks.json').tasks.map((t) => [t.id, togetherBlock(t.ask, { fqbn: t.board === 'uno' ? UNO : ESP })]).filter(([, block]) => block));
  // The one benchmark task with a real clash (both parts at 0x68).
  expect(flagged).toEqual({ 'uno-imu-clock': expect.stringMatching(/0x69/) });
});

test('a list of parts, one entry each, as show_parts gets it', () => {
  expect(checkPartNames(['MPU6050', 'MPU6050', 'red LED', 'unknown thing'], ESP).map((f) => f.level)).toEqual(['fix']);
  expect(checkTogether([], ESP)).toEqual([]);
});
