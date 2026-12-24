import { detectBaud } from '../soft-uart.js';

test('reads the first Serial.begin rate', () => {
  expect(detectBaud('void setup(){ Serial.begin(115200); }')).toBe(115200);
  expect(detectBaud('Serial.begin( 9600 , SERIAL_8N1);')).toBe(9600);
  expect(detectBaud('void setup(){}')).toBe(9600);
});
