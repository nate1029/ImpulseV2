// The three ideas: the replayed chat, the real sketch and its compiled
// firmware, and how the parts are laid out and wired. Sizes in the replies are
// what arduino-cli printed; recompile and update them with the sketches.
import blinkHex from './firmware/blink.hex?raw'
import fadeHex from './firmware/fade.hex?raw'
import servoHex from './firmware/servo.hex?raw'
import blinkCode from '../../firmware/blink/blink.ino?raw'
import fadeCode from '../../firmware/fade/fade.ino?raw'
import servoCode from '../../firmware/servo/servo.ino?raw'

export type SceneId = 'fade' | 'servo' | 'blink'

export interface Part { tag: string; x: number; y: number; id: string; attrs?: Record<string, string> }
export interface Wire { color: string; d: string }
export interface Scene {
  ask: string
  steps: string[]
  reply: string
  code: string
  hex: string
  knob: boolean
  alt: string
  size: [number, number]
  parts: Part[]
  wires: Wire[]
}

const RED = '#d8433b'
const BLACK = 'var(--wire-gnd)'
const GREEN = '#3fa565'
const ORANGE = '#e08a2e'

const uno: Part = { tag: 'wokwi-arduino-uno', id: 'uno', x: 30, y: 180 }
const pot: Part = { tag: 'wokwi-potentiometer', id: 'pot', x: 370, y: 226 }
const potWires: Wire[] = [
  { color: BLACK, d: 'M199.5 371V386H399V295' },
  { color: ORANGE, d: 'M238 371V379H409V295' },
  { color: RED, d: 'M190 371V394H419V295' },
]

export const SCENES: Record<SceneId, Scene> = {
  fade: {
    ask: 'Fade an LED on pin 9 with a potentiometer on A0',
    steps: ['Wrote fade.ino', 'Wired an LED, a 220 Ω resistor and a potentiometer', 'Compiled it: 2,520 bytes, 7% of the flash', 'Started it on the simulated Uno'],
    reply: 'It works. Turn the knob: the LED follows it, and each change prints to Serial.',
    code: fadeCode, hex: fadeHex, knob: true,
    alt: 'An Arduino Uno with an LED on pin 9 and a potentiometer on A0',
    size: [470, 404],
    parts: [
      uno, pot,
      { tag: 'wokwi-led', id: 'led', x: 255, y: 34, attrs: { color: 'red' } },
      { tag: 'wokwi-resistor', id: 'res', x: 221, y: 124, attrs: { value: '220' } },
    ],
    wires: [
      { color: GREEN, d: 'M193 189V130H222' },
      { color: GREEN, d: 'M280 130V76' },
      { color: BLACK, d: 'M145.5 189V100H270V76' },
      ...potWires,
    ],
  },
  servo: {
    ask: 'Point a servo on pin 9 with a potentiometer on A0',
    steps: ['Wrote servo.ino with the Servo library', 'Wired a servo and a potentiometer', 'Compiled it: 3,282 bytes, 10% of the flash', 'Started it on the simulated Uno'],
    reply: 'It works. Turn the knob and the arm points where you turn it, from 0 to 180 degrees.',
    code: servoCode, hex: servoHex, knob: true,
    alt: 'An Arduino Uno with a servo on pin 9 and a potentiometer on A0',
    size: [470, 404],
    parts: [uno, pot, { tag: 'wokwi-servo', id: 'servo', x: 262, y: 22, attrs: { horn: 'single' } }],
    wires: [
      { color: BLACK, d: 'M145.5 189V72H264' },
      { color: RED, d: 'M190 371V394H14V81.5H264' },
      { color: ORANGE, d: 'M193 189V91H264' },
      ...potWires,
    ],
  },
  blink: {
    ask: 'Blink the onboard LED every 500 ms and print each toggle to Serial',
    steps: ['Wrote blink.ino', 'No parts to wire: the LED is on the board', 'Compiled it: 1,984 bytes, 6% of the flash', 'Started it on the simulated Uno'],
    reply: 'It works. The small LED marked L is blinking. Open Serial to see each toggle.',
    code: blinkCode, hex: blinkHex, knob: false,
    alt: 'An Arduino Uno with its onboard LED blinking',
    size: [334, 262],
    parts: [{ ...uno, x: 30, y: 30 }],
    wires: [],
  },
}
