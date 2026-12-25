/**
 * Whether the parts of a project work together: two chips that answer at the
 * same I2C address, more signals than the board has pins, serial parts on a
 * board with one serial port, motors on USB power. Each part's own guide can
 * be right and the project still fail on the bench.
 *
 * Plain rules over a table, no AI: it is worked out before the model writes
 * a line, and joins the component facts and show_parts' answer.
 * @module main/services/ai/knowledge/partsTogether
 */
const { componentsNamedIn } = require('./components');

const hex = (n) => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * I2C addresses by component id: `as` as sold (first) and the others it can
 * take, `set` how. `names`: an entry that covers different chips says which
 * is which. `also`: a second chip some modules carry.
 * The addresses are those of components.js; a test keeps the two in step.
 */
const I2C = {
  ssd1306: { as: [0x3C, 0x3D], set: 'move the address resistor on its back' },
  sh1106: { as: [0x3C] },
  'lcd-i2c': { as: [0x27], names: { 'PCF8574AT|0x3F': [0x3F] }, set: 'solder its A0–A2 pads' },
  bme280: { as: [0x76, 0x77], set: 'SDO to 3.3 V' },
  bmp180: { as: [0x77] },
  aht20: { as: [0x38] },
  sht3x: { as: [0x44, 0x45], set: 'ADDR to 3.3 V' },
  scd4x: { as: [0x62], names: { SCD30: [0x61] } },
  bh1750: { as: [0x23, 0x5C], set: 'ADDR to 3.3 V' },
  vl53l0x: { as: [0x29], moves: 'wire each XSHUT pin to a GPIO, hold all but one LOW, and call setAddress() on them one by one at start' },
  mpu6050: { as: [0x68, 0x69], set: 'AD0 to 3.3 V' },
  adxl345: { as: [0x53, 0x1D], set: 'SDO to 3.3 V' },
  lis3dh: { as: [0x18, 0x19], set: 'SDO to 3.3 V' },
  compass: { as: [0x1E], names: { QMC5883L: [0x0D] } },
  pca9685: { as: range(0x40, 0x47), set: 'solder its A0–A2 pads' },
  pn532: { as: [0x24] },
  'eeprom-i2c': { as: range(0x50, 0x57), set: 'wire its A0–A2 pins' },
  rtc: { as: [0x68], also: { at: 0x57, what: 'the EEPROM on ZS-042 modules' } },
  ads1115: { as: [0x48, 0x49, 0x4A, 0x4B], set: 'ADDR to VDD, SDA or SCL' },
  ina219: { as: [0x40, 0x41, 0x44, 0x45], set: 'solder its A0/A1 pads' },
  'pulse-oximeter': { as: [0x57] },
  mlx90614: { as: [0x5A] },
  'io-expander': { as: range(0x20, 0x27), names: { PCF8574A: range(0x38, 0x3F) }, set: 'wire its A0–A2 pins' },
};

/** GPIOs a part needs for itself (I2C and the shared SPI lines are counted once, below). */
const PINS = {
  'lcd-parallel': 6, ili9341: 3, epaper: 4, max7219: 1, tm1637: 2, 'seven-segment': 8, dht: 1, ds18b20: 1, 'mq-gas': 1, 'soil-moisture': 1, ldr: 1,
  'hc-sr04': 2, pir: 1, 'rotary-encoder': 3, joystick: 3, keypad: 8, button: 1, potentiometer: 1, servo: 1, 'stepper-28byj48': 4, 'stepper-driver': 2,
  'dc-motor-driver': 6, relay: 1, buzzer: 1, neopixel: 1, 'shift-register': 3, led: 1, nrf24l01: 2, mfrc522: 2, hc05: 2, gps: 2, sim800: 2, 'sd-card': 1,
  'ethernet-w5500': 1, can: 2, rs485: 3, hx711: 2, acs712: 1, thermocouple: 1, 'ir-receiver': 1, mosfet: 1,
};
const SPI = new Set(['ili9341', 'epaper', 'max7219', 'nrf24l01', 'mfrc522', 'sd-card', 'ethernet-w5500', 'can', 'thermocouple']);
const UART = new Set(['hc05', 'gps', 'sim800', 'rs485']);
/** What a part can pull from 5 V at its worst, in mA; only those that matter next to USB's 500. */
const HEAVY = { servo: 700, neopixel: 500, sim800: 2000, 'mq-gas': 150, 'stepper-28byj48': 240, 'dc-motor-driver': 500, relay: 75 };

/** Pins a sketch can use when pins 0 and 1 stay with USB. */
const UNO_LIKE = /^arduino:avr:(?:uno|nano)\b/;
const UNO_PINS = 18;

const NUMBERS = { two: 2, three: 3, four: 4, five: 5, six: 6, both: 2 };

/** The parts a message names with how many of each: "two MPU6050 and an OLED". */
function partsIn(message, { max = 12 } = {}) {
  const text = String(message || '');
  return componentsNamedIn(text, { max }).map((component) => {
    let count = 1;
    let name = component.names[0];
    for (const n of component.names) {
      const re = new RegExp(`(?:\\b(two|three|four|five|six|both|[2-9])\\s*(?:x|×|pcs|pieces of)?\\s+(?:[a-z-]+\\s+){0,1})?(?<![A-Za-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]*')}(?:e?s|(?=[^A-Za-z0-9]|$))`, 'i');
      const m = re.exec(text);
      if (!m) continue;
      name = n;
      if (m[1]) count = Math.max(count, NUMBERS[m[1].toLowerCase()] || Number(m[1]));
    }
    return { component, name, count };
  });
}

const addressesOf = ({ component, name }) => {
  const bus = I2C[component.id];
  const named = Object.entries(bus.names || {}).find(([re]) => new RegExp(re, 'i').test(name));
  return named ? named[1] : bus.as;
};

/** An address for every chip with none used twice, changing as few as possible; null when there is none. */
function settle(chips) {
  let best = null;
  const place = (i, used, taken, moved) => {
    if (best && moved >= best.moved) return;
    if (i === chips.length) { best = { moved, taken: [...taken] }; return; }
    for (const [k, address] of chips[i].addresses.entries()) {
      if (!used.has(address)) place(i + 1, new Set(used).add(address), [...taken, address], moved + (k ? 1 : 0));
    }
  };
  place(0, new Set(), [], 0);
  return best?.taken || null;
}

const label = (part, i = 0) => `${part.name}${part.count > 1 ? ` #${i + 1}` : ''}`;
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);

function i2cFindings(parts, { esp32 }) {
  const chips = parts.filter((p) => I2C[p.component.id]).flatMap((p) => Array.from({ length: Math.min(p.count, 8) }, (_, i) => ({ part: p, label: label(p, i), addresses: addressesOf(p) }))).slice(0, 10);
  const byAddress = new Map();
  for (const c of chips) byAddress.set(c.addresses[0], [...(byAddress.get(c.addresses[0]) || []), c]);
  const clashes = [...byAddress].filter(([, c]) => c.length > 1);
  const out = [];
  const settled = clashes.length ? settle(chips) : null;
  for (const [address, clash] of clashes) {
    const who = list(clash.map((c) => c.label));
    if (settled) {
      const moved = chips.map((c, i) => ({ c, to: settled[i] })).filter(({ c, to }) => to !== c.addresses[0] && clash.includes(c));
      out.push({ level: 'fix', text: `${who} ${clash.length > 2 ? 'all' : 'both'} answer at I2C address ${hex(address)} as sold, so they cannot share the bus like that. Give ${list(moved.map(({ c, to }) => `${c.label} address ${hex(to)} (${I2C[c.part.component.id].set})`))}, pass that address in its begin(), and tell the user about that wire.` });
    } else {
      const moves = clash.map((c) => I2C[c.part.component.id].moves).find(Boolean);
      out.push({ level: 'fix', text: `${who} ${clash.length > 2 ? 'all' : 'both'} answer at I2C address ${hex(address)} and there is no free address left to move ${clash.length > 2 ? 'all of them' : 'one'} to. ${moves ? `Do this: ${moves}.` : esp32 ? 'Put one on the second I2C bus (Wire1.begin(SDA, SCL) on two other pins) and give its library &Wire1.' : 'They need an I2C multiplexer (TCA9548A), or a different part: say so before writing the code.'}` });
    }
  }
  for (const p of parts) {
    const also = I2C[p.component.id]?.also;
    const other = also && chips.find((c) => c.part !== p && c.addresses[0] === also.at);
    if (other) out.push({ level: 'note', text: `${other.label} is at ${hex(also.at)}, and so is ${also.what}: with such a module, ${esp32 ? 'put one of them on the second I2C bus' : 'use a module without it'}.` });
  }
  return out;
}

/**
 * @param {Array<{ component: object, name: string, count: number }>} parts
 * @param {{ fqbn?: string }} [board]
 * @returns {Array<{ level: 'fix'|'note', text: string }>} what to change, then what to mind; [] when nothing is wrong
 */
function checkTogether(parts, { fqbn = '' } = {}) {
  const esp32 = /^esp32:esp32:/.test(fqbn);
  const uno = UNO_LIKE.test(fqbn);
  const ids = new Set(parts.map((p) => p.component.id));
  const out = i2cFindings(parts, { esp32 });
  const named = (set) => parts.filter((p) => (set instanceof Set ? set.has(p.component.id) : p.component.id in set));
  const total = (list, of) => list.reduce((n, p) => n + of(p.component.id) * p.count, 0);

  const spi = named(SPI);
  if (uno) {
    const need = total(parts, (id) => PINS[id] || 0) + (spi.length ? 3 : 0) + (parts.some((p) => I2C[p.component.id]) ? 2 : 0);
    if (need > UNO_PINS) out.push({ level: 'fix', text: `These parts need about ${need} pins and the board has ${UNO_PINS} to give (D2–D13, A0–A5). Use fewer wires (an I2C display, a keypad on a PCF8574, a shift register) or a bigger board, and tell the user which.` });
    const uart = named(UART);
    if (total(uart, () => 1) > 1) out.push({ level: 'fix', text: `${list(uart.map((p) => label(p)))} each need a serial port and this board's only one belongs to USB. SoftwareSerial listens to one at a time: call listen() before reading each, or use a board with more serial ports.` });
    if (ids.has('servo') && (ids.has('dc-motor-driver') || ids.has('mosfet') || ids.has('led'))) out.push({ level: 'note', text: 'The Servo library takes Timer1: analogWrite() stops working on pins 9 and 10. Use 3, 5, 6 or 11 for PWM.' });
    if (ids.has('buzzer') && (ids.has('dc-motor-driver') || ids.has('mosfet'))) out.push({ level: 'note', text: 'tone() takes Timer2: analogWrite() is disturbed on pins 3 and 11 while it plays. Use 5, 6, 9 or 10 for PWM.' });
    if (ids.has('buzzer') && ids.has('ir-receiver')) out.push({ level: 'note', text: 'tone() and IRremote both use Timer2: stop receiving while the buzzer plays, and start again after.' });
  }
  if (total(spi, () => 1) > 1) out.push({ level: 'note', text: `${list(spi.map((p) => label(p)))} share the SPI lines: give each its own CS pin, and set every CS pin HIGH before the first begin().` });
  const heavy = named(HEAVY);
  const current = total(heavy, (id) => HEAVY[id]);
  if (current > 500 && total(heavy, () => 1) > 1) out.push({ level: 'note', text: `${list(heavy.map((p) => (p.count > 1 ? `${p.count} × ${p.name}` : p.name)))} can pull far more than a USB port gives (500 mA): power them from their own 5 V supply and join the grounds, or the board resets when they move.` });
  return out.sort((a, b) => (a.level === 'fix' ? 0 : 1) - (b.level === 'fix' ? 0 : 1)).slice(0, 5);
}

/** The findings for a list of part names as show_parts gets it, one entry per part. */
function checkPartNames(names, board) {
  const parts = new Map();
  for (const n of names || []) {
    const [component] = componentsNamedIn(n, { max: 1 });
    if (!component) continue;
    const seen = parts.get(component.id);
    if (seen) seen.count++;
    else parts.set(component.id, { component, name: component.names.find((x) => new RegExp(`\\b${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(n)) || component.names[0], count: 1 });
  }
  return checkTogether([...parts.values()], board);
}

/** The findings as a block for the model, or null. */
function togetherBlock(message, board) {
  const found = checkTogether(partsIn(message), board);
  return found.length ? `[PARTS TOGETHER] Checked by Impulse for these parts on this board; build it so from the start:\n${found.map((f) => `- ${f.text}`).join('\n')}` : null;
}

module.exports = { checkTogether, checkPartNames, togetherBlock, partsIn, I2C, PINS, SPI, UART, HEAVY };
