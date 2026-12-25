// How well the search in installed libraries answers plain questions
// (src/main/services/ai/knowledge/librarySearch.js). No AI, no network:
//   node scripts/librarybench.mjs
// Needs the esp32 core and the MPU6050, SSD1306 and DHT libraries installed.
// "found" means the function is among the ten listed or in the two extracts.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { LibrarySearch } = createRequire(import.meta.url)('../src/main/services/ai/knowledge/librarySearch.js');
const FQBN = 'esp32:esp32:esp32';
const CODE = '#include <Wire.h>\n#include <Adafruit_MPU6050.h>\n#include <Adafruit_SSD1306.h>\n#include <DHT.h>\n#include <Servo.h>\n';
const QUESTIONS = [
  ['set accelerometer range to 8 g', /setAccelerometerRange/], ['reduce noise low pass filter bandwidth gyro', /setFilterBandwidth/],
  ['detect motion interrupt threshold', /setMotionDetectionThreshold/], ['read temperature acceleration and gyro together', /getEvent\(/],
  ['begin with i2c address 0x69 and custom Wire', /begin\(uint8_t i2c/], ['put sensor to sleep to save power', /enableSleep/],
  ['start display with address 0x3C', /SSD1306_SWITCHCAPVCC|begin\(uint8_t/], ['scroll text on the screen', /startscroll/],
  ['dim the display brightness', /dim\(bool/], ['pwm attach pin frequency resolution', /ledcAttach\(/],
  ['hardware timer alarm interrupt', /timerAlarm\(/], ['choose sda scl pins for i2c', /begin\(int sda|setPins\(int sda/],
  ['read analog voltage in millivolts', /analogReadMilliVolts/], ['deep sleep wake up timer', /esp_sleep_enable_timer_wakeup/],
  ['store a setting that survives restart', /Preferences|putInt|putUInt/], ['touch pin threshold interrupt', /touchAttachInterrupt/],
  // Written after the search was designed.
  ['draw a filled rectangle', /fillRect/], ['clear the display buffer', /clearDisplay/], ['invert display colours', /invertDisplay/],
  ['heat index from temperature and humidity', /computeHeatIndex/], ['gyro range degrees per second', /setGyroRange/],
  ['connect to wifi network and get ip', /WiFi\.begin|localIP/], ['create an access point', /softAP/], ['mdns hostname', /MDNS/],
  ['servo write microseconds', /writeMicroseconds/], ['http get request', /HTTPClient|http\.GET/],
  ['web server handle root page', /server\.on\(|WebServer/], ['bluetooth low energy server characteristic', /createCharacteristic/],
  ['sd card write file', /FILE_WRITE|SD\.begin|SDFS/], ['generate tone on buzzer', /tone\(/],
  ['attach interrupt on pin falling edge', /attachInterrupt/], ['get chip id mac address', /getEfuseMac/],
];

const listed = JSON.parse(execFileSync('arduino-cli', ['lib', 'list', '--all', '--fqbn', FQBN, '--json'], { maxBuffer: 1e8 }).toString());
const libraries = listed.installed_libraries.map(({ library: l }) => ({ name: l.name, version: l.version, dir: l.install_dir, provides: l.provides_includes || [], location: l.location }));
const search = new LibrarySearch({ list: async () => libraries });
let at = performance.now();
await search.warm({ code: CODE, fqbn: FQBN });
console.log(`Index: ${Math.round(performance.now() - at)} ms`);
let found = 0;
let chars = 0;
at = performance.now();
for (const [query, wanted] of QUESTIONS) {
  const r = await search.search({ query, code: CODE, fqbn: FQBN });
  const text = [...r.functions, ...r.results.map((x) => x.text)].join('\n');
  chars += text.length;
  if (wanted.test(text)) found++;
  else console.log(`missed: ${query}`);
}
console.log(`${found} of ${QUESTIONS.length} found, ${Math.round((performance.now() - at) / QUESTIONS.length)} ms and about ${Math.round(chars / 4 / QUESTIONS.length)} tokens each`);
