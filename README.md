# Impulse

**[impulseide.vercel.app](https://impulseide.vercel.app)** · [Releases](https://github.com/nate1029/ImpulseV2/releases) · [Changelog](CHANGELOG.md) · [Project record](docs/PROJECT.md)

**A better way to build with hardware.** Impulse IDE changes the programming language for hardware to English, so anyone can build with it, and AI makes it faster. Say what the board should do: Impulse writes the sketch, wires the circuit, runs it in the simulator, checks it against hardware tests, and uploads it to the board. For Arduino, ESP32, Raspberry Pi Pico and ATtiny. One chat, with the simulator beside it.

## Features

- **Build and Learn**: one conversation with two modes. Build makes the thing: the board and its parts appear in the simulator as soon as you send, then the sketch, the wiring, a check and a live run. Learn explains and changes nothing. A side panel holds the simulator, the serial monitor and the code; chats are saved with the projects they build.
- **Accounts and credits**: sign in with Google or GitHub and the AI runs on Impulse's own keys with free credits (200 to start, then a small allowance every few hours on the Free plan; Pro and Max for more). Or bring your own OpenAI or Anthropic key and skip the account. The server is in [`cloud/`](cloud/README.md).
- **Editor**: Arduino-aware syntax highlighting, find/replace, go to line, auto-indent, multi-tab sketches.
- **Compile and upload**: through `arduino-cli`, with its live output and progress.
- **Simulator**: runs the compiled firmware of **every board in the board menu**: the **Arduino Uno, Nano and Mega 2560** (emulated AVR, and every board built on the ATmega328P, 168, 2560, 1280 or 8: Pro Mini, Fio, LilyPad, Mega ADK, NG…), the **Leonardo** and every ATmega32U4 board (Micro, Esplora, Yún…, with USB Serial emulated), the **Raspberry Pi Pico** (emulated RP2040, Arduino-Pico core, 3.3 V logic, Serial over USB; other RP2040 boards such as the XIAO RP2040 and Feather RP2040 run on it too) and the **ATtiny85** (and ATtiny25/45) (ATTinyCore, a DIP-8 chip on a breadboard with its software Serial, and I²C and SPI through its USI) and **ESP32 boards** (ESP32, ESP32-S2, ESP32-S3, ESP32-C3 and the Nano ESP32: 215 boards, the real firmware in Espressif's QEMU, with pins, PWM, analog inputs, I²C, the RGB LED and a pretend Wi-Fi network), wired to **91 parts** on a canvas — LEDs, buttons, pots, breadboards, LCDs, OLED and TFT displays, NeoPixels, 7-segment and TM1637 displays, LED matrices, HC-SR04, DHT11/22, DS18B20 (1-Wire), PIR, IMU, RTC, load cell, keypads, rotary encoders, IR remote, servos, steppers (NEMA 17, 28BYJ-48 + ULN2003, A4988), DC motors with L293D/L298N, relays, 74HC595, transistors and MOSFETs, diodes, capacitors (they charge and discharge in real time: RC delays, debouncing, PWM smoothing), batteries and logic gates. Real libraries (Servo, LiquidCrystal I2C, Adafruit SSD1306/NeoPixel, DallasTemperature, TM1637, Keypad, IRremote, AccelStepper…) work unchanged.
  - **Part picker** with typo-tolerant search; when something isn't simulated (an ESP8266, Bluetooth, GPS, SD…) it says so and suggests what to use instead.
  - **48 example projects** that open as a sketch plus a wired circuit, from Blink to a robot car, a thermometer, a logic-gate truth table, a capacitor charging curve, two for the Pico, three for the ATtiny85 and six for ESP32 boards.
  - **Circuit check**: missing resistors, unpowered parts, floating logic inputs, I²C address clashes, batteries over 5 V on a pin, short circuits.
  - Circuits save as `diagram.json` next to the sketch; Wokwi `diagram.json` files import and export.
  - **AI circuit builder** wires the parts your sketch uses; Impulse compiles, simulates, checks and fixes.
- **Logic analyzer**: waveforms for every active pin during a simulation, with frequency and duty cycle.
- **Hardware tests**: describe expected behaviour as comments in the sketch and check it in the simulator (Sketch › Run Hardware Tests, ⌘/Ctrl+Shift+T):

  ```cpp
  // @run 3s
  // @expect serial contains "ready"
  // @expect serial matches /temp=\d+/
  // @expect pin 13 toggles
  // @expect pin LED_BUILTIN frequency 1Hz ±10%
  // @expect pin 9 high
  // @expect no serial
  ```

  The same tests run in CI with `impulse-test`, a single-file command-line runner that compiles, simulates with the sketch's circuit and writes JUnit/JSON reports: see [docs/TESTING.md](docs/TESTING.md).

- **PlatformIO projects**: a folder with `platformio.ini` builds with PlatformIO Core (`pio`), its default environment.
- **Impulse AI**: through your account, it reads and edits the sketch, compiles, uses the serial monitor and knows the selected board's real pins and limits. Which model answers is decided on the server per kind of work, cheapest first, climbing when a turn fails. Every AI code change is run in the simulator automatically, and Impulse fixes what fails before it answers. Uploading to a real board always asks for your approval.
- **Board detection**: the board you plug in is selected for upload with its port, and the simulator follows it.


## Requirements

The Windows installer needs nothing else: it brings arduino-cli and the ESP32 emulator, and the first start installs the boards (needs the internet once: about 2 GB to download, at least 7 GB on the disk).

To run from source:

- Node.js 22+
- [`arduino-cli`](https://arduino.github.io/arduino-cli/) with the AVR core: `arduino-cli core install arduino:avr`
- Apple silicon Macs: the AVR toolchain is an Intel binary, so install Rosetta once:

  ```bash
  softwareupdate --install-rosetta --agree-to-license
  ```

## Develop

```bash
npm install
npm run dev
```

`npm run dev` starts Vite and Electron with hot reload. `npm start` builds the renderer and runs Electron without the dev server.

## Test

```bash
npm test             # unit tests (includes a real compile → simulate test when arduino-cli is installed)
npm run lint         # ESLint; CI runs it with --max-warnings=0
npm run test:smoke   # launches the app with a throwaway profile, opens every panel and the simulator, fails on any runtime error
npm run test:e2e     # opens an example, compiles and runs it, presses its button; accessibility audit (axe) of the main screens in both themes
npm run build:cli    # builds dist-cli/impulse-test.mjs, the command-line hardware test runner (docs/TESTING.md)
```

Example and part tests compile real sketches; tests whose libraries aren't installed are skipped. To run them without installing libraries globally, point `IMPULSE_TEST_LIBRARIES` at a folder of libraries (for example one filled with `ARDUINO_DIRECTORIES_USER=/tmp/libs arduino-cli lib install OneWire DallasTemperature TM1637`, then `IMPULSE_TEST_LIBRARIES=/tmp/libs/libraries npm test`).

## Package

```bash
npm run build:mac    # or build:win, build:linux
```

Signing and release steps: [docs/BUILD_AND_SIGN.md](docs/BUILD_AND_SIGN.md), [docs/RELEASE.md](docs/RELEASE.md). Auto-update reads GitHub Releases from `nate1029/ImpulseV2`.

## Security model

- The renderer runs sandboxed with context isolation and no Node access, and its content security policy allows only bundled resources.
- File access is limited to folders you opened through a system dialog. Library examples are read-only. Approvals are remembered by the main process, never by the renderer.
- The Impulse session, or your own API key, is stored with the OS credential store (macOS Keychain, Windows DPAPI, libsecret) through Electron `safeStorage` and never reaches the renderer; the AI key exists only on Impulse Cloud, which checks the account, its plan and credits, the request rate and a daily budget before paying for a request.
- The AI can't run shell commands, and every upload to hardware needs your confirmation.
- Uncaught errors from both processes are written to `impulse.log` in the app's logs folder.

## Layout

```
src/main/        Electron main process: window, menu, IPC handlers, arduino-cli, serial, the AI and its tools, the Impulse account, saved chats
src/renderer/    the engine behind the chat (editor, boards, builds, serial, design system)
src/renderer/vibe/         the chat: everything people see
src/renderer/simulation/   AVR, RP2040 and ESP32 runners, boards, circuit engine, parts and devices, canvas, examples, headless runner (see ARCHITECTURE.md)
src/cli/         impulse-test, the command-line hardware test runner (bin/impulse-test.mjs)
website/         the website: home, sign-in, downloads, account, the admin console; it also runs the server (website/api/)
cloud/           Impulse Cloud, the server: accounts, credits, the AI gateway (Hono + Postgres)
scripts/smoke.mjs, scripts/e2e.mjs   smoke and end-to-end tests of the built app
```
