// An Arduino Uno small enough for a web page: the ATmega328P, its timers, the
// ADC and the serial port, running a sketch arduino-cli compiled (firmware/).
// The app's own simulator is built on the same emulator core, avr8js.
import {
  AVRADC, AVRIOPort, AVRTimer, AVRUSART, CPU, PinState, adcConfig, avrInstruction, portBConfig, timer0Config, timer1Config,
  timer2Config, usart0Config,
} from 'avr8js'

const F_CPU = 16_000_000
/** Most wall time one frame may spend emulating; slow phones then run slower than real time. */
const FRAME_BUDGET_MS = 11

export function parseHex(text: string, bytes = 0x8000): Uint16Array {
  const flash = new Uint8Array(bytes)
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith(':') || line.slice(7, 9) !== '00') continue
    const count = parseInt(line.slice(1, 3), 16)
    const at = parseInt(line.slice(3, 7), 16)
    for (let i = 0; i < count; i++) flash[at + i] = parseInt(line.slice(9 + i * 2, 11 + i * 2), 16)
  }
  return new Uint16Array(flash.buffer)
}

export class Uno {
  onSerial: (char: string) => void = () => {}
  /** Every frame: how long pin 9 was high (0..1), its last pulse in µs, and pin 13. */
  onFrame: (state: { duty9: number; pulse9: number; high13: boolean }) => void = () => {}

  private cpu: CPU
  private adc: AVRADC
  private raf = 0
  private last = 0
  private high9 = false
  private high13 = false
  private rose9 = 0
  private pulse9 = 0
  private highCycles = 0
  private frameStart = 0
  private portB: AVRIOPort

  constructor(hex: string) {
    this.cpu = new CPU(parseHex(hex))
    new AVRTimer(this.cpu, timer0Config)
    new AVRTimer(this.cpu, timer1Config)
    new AVRTimer(this.cpu, timer2Config)
    this.adc = new AVRADC(this.cpu, adcConfig)
    const usart = new AVRUSART(this.cpu, usart0Config, F_CPU)
    usart.onByteTransmit = b => this.onSerial(String.fromCharCode(b))
    this.portB = new AVRIOPort(this.cpu, portBConfig)
    this.portB.addListener(() => this.pins())
  }

  /** The voltage on A0, from 0 to 1023 as the sketch reads it. */
  set a0(value: number) { this.adc.channelValues[0] = value / 1023 * 5 }

  private pins() {
    const now = this.cpu.cycles
    const nine = this.portB.pinState(1) === PinState.High
    if (nine !== this.high9) {
      if (nine) this.rose9 = now
      else {
        this.pulse9 = (now - this.rose9) / (F_CPU / 1e6)
        this.highCycles += now - Math.max(this.rose9, this.frameStart)
      }
      this.high9 = nine
    }
    this.high13 = this.portB.pinState(5) === PinState.High
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame)
    const elapsed = Math.min(now - this.last, 100)
    this.last = now
    this.run(elapsed)
  }

  private run(ms: number) {
    const { cpu } = this
    const target = cpu.cycles + ms * F_CPU / 1000
    const stopAt = performance.now() + FRAME_BUDGET_MS
    this.frameStart = cpu.cycles
    this.highCycles = 0
    while (cpu.cycles < target) {
      for (let i = 0; i < 4000 && cpu.cycles < target; i++) { avrInstruction(cpu); cpu.tick() }
      if (performance.now() > stopAt) break
    }
    if (this.high9) this.highCycles += cpu.cycles - Math.max(this.rose9, this.frameStart)
    const ran = cpu.cycles - this.frameStart
    if (ran > 0) this.onFrame({ duty9: this.highCycles / ran, pulse9: this.pulse9, high13: this.high13 })
  }

  get running() { return this.raf !== 0 }

  start() {
    if (this.raf) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }

  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }
}
