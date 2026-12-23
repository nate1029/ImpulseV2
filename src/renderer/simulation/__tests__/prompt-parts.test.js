/** @jest-environment node */
import { boardFqbnNamed, boardInText, partFor, partsInText } from '../prompt-parts.js';

const count = (types) => types.reduce((n, t) => ({ ...n, [t]: (n[t] || 0) + 1 }), {});

describe('parts named in a message', () => {
  test.each([
    ['Blink an LED', { 'wokwi-led': 1 }],
    ['blink the onboard LED', {}],
    ['Blink the built-in LED every second', {}],
    ['traffic light with 3 LEDs and a button', { 'wokwi-led': 3, 'wokwi-pushbutton': 1 }],
    ['three red LEDs on an uno', { 'wokwi-led': 3 }],
    ['Show the temperature from a DHT22 on a 16x2 LCD', { 'wokwi-dht22': 1, 'wokwi-lcd1602': 1 }],
    ['turn the LED on, then turn the led off', { 'wokwi-led': 1 }],
    ['RGB LED mood lamp with a potentiometer', { 'wokwi-rgb-led': 1, 'wokwi-potentiometer': 1 }],
    ['parking sensor with an HC-SR04 and a buzzer', { 'wokwi-hc-sr04': 1, 'wokwi-buzzer': 1 }],
    ['make a web server on my esp32', {}],
    ['why does my code print 220 instead of 330?', {}],
    ['', {}],
  ])('%s', (text, want) => expect(count(partsInText(text))).toEqual(want));
});

test.each([
  ['DHT22', 'wokwi-dht22'], ['red LED', 'wokwi-led'], ['220 ohm resistor', 'wokwi-resistor'], ['LEDs', 'wokwi-led'],
  ['16x2 I2C LCD', 'wokwi-lcd1602'], ['push button', 'wokwi-pushbutton'], ['SG90 servo motor', 'wokwi-servo'], ['10k potentiometer', 'wokwi-potentiometer'],
  ['SSD1306 OLED display', 'wokwi-ssd1306'], ['HC-SR04 ultrasonic sensor', 'wokwi-hc-sr04'], ['PIR motion sensor', 'wokwi-pir-motion-sensor'],
  ['active buzzer', 'wokwi-buzzer'], ['wokwi-led', 'wokwi-led'], ['Arduino Uno', null], ['sensor module', null], ['fingerprint reader R503', null],
])('partFor(%s)', (name, type) => expect(partFor(name)).toBe(type));

test.each([
  ['an ESP32-S3 weather station', 'esp32s3'], ['my esp32', 'esp32'], ['Nano ESP32', 'nanoesp32'], ['on an Arduino Mega', 'mega'],
  ['raspberry pi pico', 'pico'], ['uno', 'uno'], ['uno R4 wifi', null], ['pico 2', null], ['esp32-c6', null], ['a robot', null],
])('boardInText(%s)', (text, id) => expect(boardInText(text)).toBe(id));

test('a board name gives the FQBN that is compiled for', () => {
  expect(boardFqbnNamed('Arduino Uno')).toBe('arduino:avr:uno');
  expect(boardFqbnNamed('esp32:esp32:esp32c6')).toBeNull();
});
