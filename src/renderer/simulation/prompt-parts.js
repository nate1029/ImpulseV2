// Parts and boards named in plain words: in the message that starts a build
// (partsInText, shown at once while the model still reads it) and by the agent
// (partFor, "16x2 I2C LCD" → the catalog part).

import { PARTS } from './parts/catalog.js';
import { BOARDS } from './boards.js';
import { normalize, searchParts } from './search.js';

// Everyday words that name one part. Longer phrases are matched first, so
// "led matrix" is a matrix and not an LED.
const WORDS = {
  'rgb led': 'wokwi-rgb-led', 'led strip': 'wokwi-led-ring', 'led ring': 'wokwi-led-ring', 'led matrix': 'impulse-max7219-matrix', 'dot matrix': 'impulse-max7219-matrix',
  'led bar': 'wokwi-led-bar-graph', led: 'wokwi-led', neopixel: 'wokwi-neopixel',
  'push button': 'wokwi-pushbutton', pushbutton: 'wokwi-pushbutton', button: 'wokwi-pushbutton', potentiometer: 'wokwi-potentiometer',
  buzzer: 'wokwi-buzzer', servo: 'wokwi-servo', 'servo motor': 'wokwi-servo', 'dc motor': 'impulse-dc-motor', 'stepper motor': 'impulse-stepper-28byj48', stepper: 'impulse-stepper-28byj48',
  relay: 'impulse-relay-module', lcd: 'wokwi-lcd1602', oled: 'wokwi-ssd1306', 'seven segment': 'wokwi-7segment', '7 segment': 'wokwi-7segment',
  keypad: 'wokwi-membrane-keypad', joystick: 'wokwi-analog-joystick', 'rotary encoder': 'wokwi-ky-040',
  ultrasonic: 'wokwi-hc-sr04', 'distance sensor': 'wokwi-hc-sr04', pir: 'wokwi-pir-motion-sensor', 'motion sensor': 'wokwi-pir-motion-sensor',
  'soil moisture': 'impulse-soil-moisture', 'light sensor': 'wokwi-photoresistor-sensor', ldr: 'wokwi-photoresistor-sensor', photoresistor: 'wokwi-photoresistor-sensor',
  'gas sensor': 'wokwi-gas-sensor', 'load cell': 'wokwi-hx711', accelerometer: 'wokwi-mpu6050', gyroscope: 'wokwi-mpu6050',
};
// The LED on the board itself is not a part.
const ON_BOARD = /\b(?:on[ -]?board|built[ -]?in|internal)\s+(?:rgb\s+)?leds?\b/g;
const COUNT = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const MAX_GUESS = 12;

let phrases = null;
/** [pattern, part type], longest phrase first: the words above and the catalog's part numbers (dht22, hc-sr04, 1602). */
function phraseList() {
  if (phrases) return phrases;
  const found = new Map(Object.entries(WORDS));
  for (const def of Object.values(PARTS)) {
    if (def.board || def.category === 'Breadboards') continue;
    for (const k of def.keywords || []) {
      const word = normalize(k);
      // A part number: letters and digits together, or a display size.
      if (/^(?=.*\d)(?=.*[a-z])[a-z0-9-]{4,}$/.test(word) && !/^\d+(?:v|uf|nf|k|mm|bit)$/.test(word) && !found.has(word)) found.set(word, def.type);
    }
  }
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[ -]');
  phrases = [...found].sort((a, b) => b[0].length - a[0].length)
    .map(([word, type]) => [new RegExp(`(?<![a-z0-9])(?:(\\d|${Object.keys(COUNT).join('|')})\\s+(?:[a-z]+\\s+)?)?${escape(word)}s?(?![a-z0-9])`, 'g'), type]);
  return phrases;
}

/**
 * The parts a message names, as catalog types (one entry per part): "a DHT22
 * and three LEDs" gives four. Only plain names count; anything vaguer is left
 * to the agent, which corrects this a moment later.
 * @param {string} text
 * @returns {string[]}
 */
export function partsInText(text) {
  let rest = normalize(text).replace(ON_BOARD, ' ');
  const counts = new Map();
  for (const [re, type] of phraseList()) {
    rest = rest.replace(re, (_, n) => {
      // The same part named again ("the LED") is not another one.
      counts.set(type, Math.max(counts.get(type) || 0, COUNT[n] || Number(n) || 1));
      return ' ; ';
    });
  }
  return [...counts].flatMap(([type, n]) => Array(Math.min(n, 8)).fill(type)).slice(0, MAX_GUESS);
}

// Words that say nothing about which part is meant.
const VAGUE = new Set(['sensor', 'module', 'display', 'driver', 'switch', 'motor', 'board', 'with', 'and', 'the', 'for', 'a', 'an', 'of', 'backpack', 'breakout', 'external', 'wire', 'wires', 'jumper', 'standard']);

/**
 * The catalog part a name means, or null when the simulator has none.
 * @param {string} name  a catalog type, a label or how a person would write it ("red LED", "220 ohm resistor")
 */
export function partFor(name) {
  const raw = String(name || '').trim();
  if (PARTS[raw]) return PARTS[raw].board ? null : raw;
  const words = normalize(raw.replace(/\([^)]*\)/g, ' ')).split(' ').filter(Boolean).map((w) => (/[^sui]s$/.test(w) && w.length > 3 ? w.slice(0, -1) : w));
  const parts = Object.values(PARTS).filter((p) => !p.board && p.category !== 'Breadboards');
  for (let size = words.length; size > 0; size--) {
    for (let start = words.length - size; start >= 0; start--) {
      const some = words.slice(start, start + size);
      if (some.every((w) => VAGUE.has(w))) continue;
      const best = searchParts(some.join(' '), parts)[0];
      // Every word matched a label or a keyword, not just a description.
      if (best && best.score >= 8 * size) return best.part.type;
    }
  }
  return null;
}

/** The simulated board a message names ("an ESP32-S3", "my Arduino Mega"), or null. */
export function boardInText(text) {
  const t = normalize(text);
  const NAMES = [
    [/\bnano esp ?32\b/, 'nanoesp32'], [/\besp ?32-?s3\b/, 'esp32s3'], [/\besp ?32-?c3\b/, 'esp32c3'], [/\besp ?32\b(?!-?[a-z]\d)/, 'esp32'],
    [/\b(?:arduino )?mega\b/, 'mega'], [/\barduino nano\b|\bnano v3\b/, 'nano'], [/\bleonardo\b|\bpro micro\b/, 'leonardo'],
    [/\b(?:raspberry pi |rpi )?pico\b(?! ?[2w])/, 'pico'], [/\battiny ?85\b/, 'attiny85'], [/\barduino uno\b|\buno(?: r3)?\b(?! r4)/, 'uno'],
  ];
  return NAMES.find(([re]) => re.test(t))?.[1] || null;
}

/** The FQBN of a simulated board from its id or name ("esp32", "Arduino Uno"), or null. */
export function boardFqbnNamed(name) {
  const id = BOARDS[name] ? name : String(name).includes(':') ? null : boardInText(name);
  return id ? BOARDS[id].fqbn : null;
}
