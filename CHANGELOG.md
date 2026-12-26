# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **The app has the website's look: dots and pixels.** The question on the start screen is a sign of little discs, on a wall of discs that turn over as light drifts across. Credits, memory, downloads and builds are rows of discs, the name in the corner is in pixel letters, and empty panels have a small dot picture. Buttons are round like the discs, and the app, its dialogs and the simulator share the website's typeface and one set of greys. Light and dark, and still with "reduce motion".

## [2.0.0-beta.4] - 2026-12-26

A new logo, small animations that show what Impulse is doing, a chat that scrolls along with the answer, and a simulator that is easier to read and use.

**Which file**

- **Windows 10 or 11:** `Impulse-IDE-Setup-….exe`. If Windows warns you, choose More info, then Run anyway.
- **Mac, macOS 14 or newer:** `…-arm64.dmg` for Apple silicon (M1 and newer), `…-x64.dmg` for Intel. The first time, allow it in System Settings, Privacy & Security, Open Anyway.
- **Linux:** `….deb` for Ubuntu and Debian, `….AppImage` for the others.

**Already have beta.3?** On Windows, Impulse finds this version by itself. On a Mac, download it here. macOS may then ask for your Mac password to open "Impulse IDE Safe Storage": that is where your sign-in is kept. Choose Always Allow; the password goes to macOS, not to Impulse.

The first start on a new computer downloads the Arduino and ESP32 boards by itself: about 2 GB, and 7 GB on the disk. This is a beta, and the installers are not signed yet, which is why Windows and macOS ask first.

### Added

- **Small animations that say something.** Discs turn while Impulse thinks, a light travels round the message box while it works, answers arrive in blue ink, a build fills two rows of discs, and a green ring says it worked. Ideas roll through the empty box, menus grow from their button, credits roll, and the logo draws itself when Impulse opens. With "reduce motion" on, all of it stays still.
- **Tell us what you think** while signing up on the website or on your account page.

### Fixed

- The chat scrolls along with an answer as it arrives. Scroll yourself and it stays where you are, until you go back to the end or send something.
- Select all takes the conversation, not the names of the buttons round it.
- **The lettering on the Arduino in the simulator** was cut off and out of place in laptop-sized windows.
- **In a narrow simulator every button stays in reach.** The "More" menu used to disappear.
- The circuit fits itself again when the window or the panel changes size, unless you moved or zoomed it yourself.
- Messages no longer cover the circuit or the list of parts.

### Changed

- **One logo.** The app icon, the sidebar, the admin console and the page after signing in now show the same Impulse mark as the website.
- **The simulator is easier to read and use.** Run says "Run", and Stop takes its place while the circuit runs. The panel with the serial output folds away and opens by itself when the sketch prints something or a build fails, so the circuit gets that room. Time and speed sit in that panel, and the buttons for a selected part no longer lie on the circuit.

## [2.0.0-beta.3] - 2026-12-25

The first version of Impulse for everyone. Say what you want to build; Impulse writes the Arduino code, draws the circuit, tries it in the simulator and uploads it to your board.

**Which file**

- **Windows 10 or 11:** `Impulse-IDE-Setup-….exe`. If Windows warns you, choose More info, then Run anyway.
- **Mac, macOS 14 or newer:** `…-arm64.dmg` for Apple silicon (M1 and newer), `…-x64.dmg` for Intel. The first time, allow it in System Settings, Privacy & Security, Open Anyway.
- **Linux:** `….deb` for Ubuntu and Debian, `….AppImage` for the others.

The first start downloads the Arduino and ESP32 boards by itself: about 2 GB, and 7 GB on the disk. Sign in with Google or GitHub to use your free credits, or use your own OpenAI or Anthropic key.

This is a beta. The installers are not signed yet, which is why Windows and macOS ask first. On a Mac, new versions have to be downloaded by hand.

### Added

- **Install, sign in, use it.** The Windows installer now brings arduino-cli and the ESP32 emulator with it. The first start installs the Arduino and ESP32 boards by itself, with progress and without asking; Impulse can be used as soon as the Arduino boards are in, while the ESP32 boards finish in the background. This needs the internet once (about 2 GB to download and 7 GB on the disk, nearly all of it for the ESP32). Rarer boards (Raspberry Pi Pico, ATtiny85, Nano ESP32) are installed the first time you choose one.
- **One website for everything**, https://impulseide.vercel.app: what Impulse is, sign-in, downloads, credits, contact and, for admins, the admin console. The server runs there too.
- **Lost first prints on native-USB boards are fixed automatically.** On the Pico, the Leonardo, the Nano ESP32 and ESP32-S3/C3 boards with USB CDC, what setup() prints before the serial monitor reconnects is lost. The hardware linter now treats it as an error, follows prints through the sketch's own functions, and fixes it by waiting for the monitor (at most 3 s); the AI's verify step applies the linter's mechanical fixes before asking the model.
- **Boards you name count.** When a message names a board from Impulse's catalog that is not the selected one ("my ESP32-C3 SuperMini" with the generic ESP32C3 Dev Module selected), its facts go with the request, LED pin spelled out: the SuperMini's plain LED on GPIO 8 (active LOW, written as pin 8, not LED_BUILTIN) instead of the Dev Module's RGB LED. EmbedBench found this gap: every model variant blinked the wrong LED.
- **Compile errors explained without the AI.** An error decoder knows 56 common Arduino compile and link errors (core 2 code on ESP32 core 3 and the reverse, AVR limits, missing includes, pasted curly quotes, a missing brace or setup(), linker errors…). The Problems tab and the build card lead with its cause and fix instead of "the sketch has a compile error", and the AI's compile result carries them. Where the fix is mechanical, a rewrite applies it (LEDC and timer calls between core versions, ESP-NOW callbacks, includes, quotes, braces), and the AI's verify step applies it by itself and compiles again before spending a model call on the error; the answer then says what Impulse fixed. `npm run knowledge:errors` proves the rules: each rule's broken example is compiled on the real core, the real output is kept as a test fixture, and the rewritten example must compile; 39 rules are proven that way (proof L3). The real compilers corrected the knowledge on the way: `neopixelWrite` was never removed in ESP32 core 3.3 (the drift note said it was), the Uno's core defines A6 and A7, and AVR builds with `-fpermissive`, so comparing a char with a string is only a warning there.
- **A hardware linter.** 27 rules find what compiles but fails on the board, or will not compile on this core: an ADC2 pin read with Wi-Fi on, delay() or printing inside an interrupt, a shared variable that is not volatile, an ESP32 interrupt handler outside IRAM, the wrong core's LEDC, timer or ESP-NOW API, prints lost before a native-USB board's serial monitor reconnects, `while (!Serial)` that never ends on battery, millis() in an int, AVR limits (pull-downs, printf, fixed I²C pins, PWM pins, A6/A7), emulated EEPROM without begin/commit, a missing Serial.begin. Every build runs it: findings go to Problems (without taking focus from a build that worked) and the build card, the AI's compile result carries them, and the AI's verify step sends its errors back to the model before an answer stands.
- **EmbedBench, a benchmark for embedded AI** (`npm run bench`, `bench/`): 60 tasks on the Uno, ESP32, ESP32-S3, ESP32-C3, Pico and Nano ESP32, each with the request as a student would type it, the circuit, checks the simulator runs, and a reference sketch that passes them. It scores the same model alone, with Impulse's knowledge, and with Impulse's verify loop (linter fixes, compile, decoder rewrites, one repair round), and reports the pass rate and the cost per working sketch. First full run with gpt-5.4-mini: 53/60 alone, 56/60 with Impulse's knowledge, 58/60 with the verify loop, and the verify loop cost the least per working sketch ($0.0013). Teaching what failed brought the latest result of every task to 60/60 for both Impulse variants, against 56/60 for the model alone.
- **Every fact says how it is known.** Impulse's knowledge now carries a proof level, from L0 (not yet checked) through L2 (read from the installed core), L3 (compiled by Impulse) and L5 (ran on a real board) to L6 (fixed real users' builds), in every tool answer and in the facts that ride with each request. The AI is told to prefer proven facts to its memory and to say when something rests on an unchecked note. `npm run knowledge:audit -- --write` and `npm run knowledge:probe -- --write` record what they proved in `knowledge/proofs.json`: 50 catalog boards and 8 chip pin tables checked against the installed cores, and the probe sketches for AVR, ESP32, the Nano ESP32 and the Pico compiled. A proof is bound to the text it proved, so editing a probe or recipe voids it until it passes again. Both scripts also stopped ignoring the first board or probe named on the command line.
- **The knowledge layer's strategy** (`docs/design/knowledge-strategy.md`): proof-carrying knowledge, the engines that check the AI's work, the fix flywheel, a nightly benchmark, and the build plan, for the owner's review.
- **The serial monitor keeps up and comes back by itself.** Lines are assembled in the main process, kept in one history of the last 5,000 and sent to the window in batches, so a sketch printing at 115200 no longer outruns the pane, a line that never ends in a newline still shows, and switching between chat mode and the IDE loses nothing (the pane fills in what it missed). An upload now hands the port over: the monitor closes, the upload runs, and the monitor reopens when the board comes back, from anywhere you upload. The AI reads the same history, so it can see what your board printed even when you opened the monitor yourself.
- **Libraries install themselves.** A build that fails on a missing header looks up which library provides it, installs it and builds again, saying so in the output. Chat mode has its own Libraries dialog (what this sketch needs, search, install, remove), so it no longer sends you to the IDE, and the AI has a `libraries` tool: it searches the index before naming a library and says when nothing matches, instead of recommending something that does not exist.
- **Files you can manage.** New file, rename and delete (to the Trash, so it can be put back) in a Files tab in chat mode's side panel. Deleting a file was not possible at all before.
- **Pins that exist on your board.** Impulse knows which pin numbers each chip really has, which are flash, input-only, strapping or USB, and checks the pins a sketch uses against the board you selected, resolving `#define`s and the core's own names. Every build reports it in the console, the build card and the AI's result: "the ESP32-C3 has no pin 22 (LED = 22). Its pins are 0–21." A sketch like that compiles happily and fails on the bench, which is how a wrong GPIO used to reach you. The installed core outranks the table, so a board that exposes more than its chip's baseline stays correct. `npm run knowledge:audit` checks the whole knowledge layer against the installed cores.
- **The AI reads the board maker's documentation.** A `read_docs` tool lists the official pages for your board and its chip (Arduino, Espressif, Seeed, Adafruit, PJRC, M5Stack and others) and reads one, cached for a week. Only the page's address is requested: never your code, prompt or circuit.
- **Uploads ask in the conversation**, with the sketch, board and port named, instead of a system dialog over the window; and when an upload cannot happen, Impulse says exactly why. Upload and Verify now sit beside the board chip, where the board is chosen.
- A failed simulator check goes back to the AI once by itself, with what the sketch printed, what the pins did and what is wired, and with instructions to say when a check could never pass with that wiring rather than twisting the code around it.
- **Builds and uploads stream live.** Every line the compiler and the upload tools print appears as it comes: in the IDE's console, on the Verify/Upload buttons and a new footer item ("Linking…", "Uploading 45%"), and in chat mode as a build card that becomes a saved record. The result is Arduino IDE's two memory lines (flash and RAM, used and maximum) or a named failure with what to do: "The sketch is too big: 41,552 bytes, and this board's flash holds 32,256", a missing library by header, "the board did not answer the programmer", "the ESP did not enter download mode", a port in use, a Pico not in BOOTSEL mode. One build runs at a time: asking again joins it, a different build is refused while one runs, and an upload is one job with a compiling stage and an uploading stage, so nothing says "compiled" halfway through. Builds stop when they print nothing for a while instead of at a fixed two minutes, which cut off first ESP32 builds. The AI's compile and upload tools get the same facts and a BUSY note that tells the model to wait.
- **Code the AI writes goes into the sketch.** The agent is told to write with its editor tools, never to paste a sketch for you to insert, and when an answer carries a whole sketch anyway it is written into the open sketch and saved; that code block shows "In the sketch" instead of Insert, and Revert on your message still puts the code back.
- **The agent sees the circuit you wired.** The simulator's circuit (saved as `diagram.json` next to the sketch) goes with every request: the parts, the board pin each is wired to, the wiring check's warnings, and whether you or Impulse's circuit builder made it; the agent says when it changed, has a `get_circuit` tool, and suggests drawing the circuit in the simulator when it needs to see the hardware. The file remembers who last changed the circuit, so a later chat still knows it is yours.
- **A knowledge layer for the 100 boards India uses most.** A ranked catalog of boards (Uno and Nano clones, ESP32 dev kits and the ESP32-CAM, NodeMCU and D1 mini, Pico, Blue and Black Pills, Nucleos, Uno R4, XIAO, Teensy, ATtiny…) with notes per family (how it uploads, how it is powered, what clones do, which libraries fit), a record per board (onboard parts and the pins they take, the upload procedure, traps) and API-drift tables per core version (ESP32 core 3.x: LEDC, timers, ESP-NOW callback signatures; ESP8266 3.x; Arduino-Pico 4.x; Uno R4; SAMD; Nano Every; mbed; STM32duino; Teensy). The selected board's notes travel with every request after the core's own pin facts; `get_board_info` returns the full notes; `search_boards` searches the catalog first and names the core a board needs. The board picker lists the popular boards first, grouped by family and badged "simulates" or "core download", and installs a missing core when you pick its board (ESP8266, STM32, Uno R4, SAMD, mbed Nano, Due, Seeed, Adafruit nRF52, Teensy, Digispark, megaTinyCore). Probe sketches compile the notes' advice against the real cores (`npm run knowledge:probe`).
- **Learning from fixes.** When a failed compile or upload is followed by a success, Impulse records the fix: the error's signature, the board and core version, the libraries in play, a diff of only the lines that changed, and whether the agent or you changed them (SSIDs, passwords, keys, emails and home folders redacted). Fixes stay on this computer and, when you are signed in with **Sharing fixes** on (account menu), go to Impulse Cloud, which counts them per error. The next time anyone hits that error, the agent's compile result carries the known fixes before it guesses. The admin console gains a Learning page. PRIVACY.md describes exactly what is kept.
- **A leaner AI harness.** Agent mode starts with 13 tools instead of 28 (one `serial` tool replaces eight; boards, memory, project and playground tools load as packs when a step needs them), Debug mode can read, edit, compile and watch serial, and a verify guard compiles an edited sketch before the model's "done" stands, sending a failure back to the model with the diagnostics. Every model call of a turn carries a task id, so the cloud can add up what one request cost.
- **Impulse accounts and credits.** Sign in with Google or GitHub and the AI runs on Impulse's own key: 200 free credits to start with, and the Free plan refills every 5 hours. Your own OpenAI or Anthropic key works too, without an account.
- AI answers are rendered as Markdown (headings, lists, tables, quotes, links, code blocks with Copy) in chat mode and in the IDE's chat.
- ESP32 simulator: SPI is bridged, so `SPI.transfer()` reaches the circuit's parts; QEMU images are built for dual I/O flash, so boards whose core names quad or octal flash start instead of asserting. `impulse-test` shows the last serial lines when a sketch crashes or hangs, not only when a check fails.
- Every board in the board menu now runs in the simulator (242 boards from the installed cores, 253 with their CPU options; each one is compiled and run in a check).
- ATmega32U4 boards run in the simulator: the Leonardo (new drawing), Micro, Leonardo ETH, Esplora, Yún, Yún Mini, Linino One, Chiwawa, Robot Control, Robot Motor, LilyPad USB and Circuit Playground Classic. Their Serial is the chip's own USB port, so the simulator emulates the 32U4's USB controller and a computer that enumerates it and opens the port (`while (!Serial)` works, and typed text arrives); Serial1 is the UART on pins 0/1. analogWrite works on all seven PWM pins, including 6 and 13 on Timer4.
- Also new: the Arduino NG with an ATmega8 (its own register map), the Gemma (an ATtiny85 on Arduino's core) and the Uno WiFi (its ATmega328P). Boards that run at 8 MHz (LilyPad USB, Circuit Playground Classic, Gemma) are compiled for the simulator's 16 MHz, so their timing is right.
- ESP32 boards run in the simulator: every board of Espressif's ESP32 core built on the ESP32, ESP32-S2, ESP32-S3 or ESP32-C3 (214 boards: DevKits, XIAO, Feather, Heltec, TTGO, LOLIN…) and the Arduino Nano ESP32. The real firmware runs in Espressif's QEMU, compiled for the board you picked with its own pins and options, with Espressif's core 2.x or 3.x. New drawings: ESP32 DevKit V1, ESP32-S3 DevKitC-1 (its RGB LED lights up), ESP32-C3 DevKitM-1 and the Nano ESP32; other boards are drawn on their chip's DevKit and wired by GPIO number, and ESP32-S2 boards (which QEMU doesn't emulate) run on the S3 with their own pin definitions.
  - Pins, buttons and interrupts, analogRead, PWM (analogWrite, LEDC on cores 2.x and 3.x, tone), the RGB LED, pulseIn (ultrasonic sensors) and I²C (Wire) work with the simulator's parts; Serial is the serial pane. A small bridge compiled into the simulated sketch (never into uploads) connects the firmware to the circuit.
  - Wi-Fi: the emulator has no radio, so WiFi.begin() joins a pretend network and gets IP 10.0.2.15, and scans find two networks, so sketches run past their Wi-Fi setup; requests to the internet get no answer.
  - The emulator ships inside the Mac app. On Windows and Linux it downloads from Espressif the first time you simulate an ESP32 (you're asked first; about 4–40 MB), checked against its published checksum; on Linux it uses the system's pixman, libgcrypt, SDL2 and libslirp, and names the packages to install if one is missing.
  - Six ESP32 examples (blink, dimmer, Wi-Fi status light, S3 RGB LED, C3 button interrupt, Nano ESP32 blink), and impulse-test runs ESP32 sketches too (`--fqbn esp32:esp32:…`).

- The AI knows your board instead of guessing. Every request carries the selected board's real facts, read from its installed core the way the compiler sees them: the chip, clock and logic voltage, what LED_BUILTIN really is (a plain LED, an RGB NeoPixel such as the ESP32-S3's on GPIO48, or not defined at all), and the I2C, SPI and Serial pins. Four new agent tools go further:
  - get_board_info: any installed board's pins, analog and touch pins, memory, board options (such as USB CDC On Boot) and traps, from any core.
  - get_mcu_guide: rules for 24 chip families, from the ATmega328P, Mega and Leonardo through megaAVR, ATtiny, SAMD, Renesas (UNO R4), nRF52840, RP2040/RP2350, every ESP32 variant and the ESP8266, to STM32, Teensy and the UNO Q. It covers voltage and current limits, pins to avoid, ADC/PWM/timer behaviour, USB Serial, the ESP32 core 2.x → 3.x API changes, and common mistakes, plus embedded fundamentals.
  - get_component_guide: 65 sensors, displays, drivers and modules with their interface, voltage, I2C addresses, library and wiring pitfalls, found by name or by I2C address.
  - search_boards: any board's FQBN and the core it needs, installed or not.

  When the board changes mid-conversation, the AI is told that earlier answers were for the other board.

### Changed

- **Clicking a part in the simulator shows a small bar**, with its name and buttons to rotate, delete and open its settings, instead of a large box over the circuit. The settings open in a compact panel when you ask for them.
- **New computers get the board packages Impulse was checked with** (ESP32 3.3.12, AVR 1.8.8, Pico 6.3.0, Nano ESP32 2.0.18), not whatever came out since: ESP32 4.0.0 was released in the meantime.
- **ESP32 simulations start much sooner.** The ESP32 code every sketch shares is compiled once, in the background, and reused; before, every project compiled all of it again.
- **One status line while Impulse works.** Its words change ("Checking the libraries", "Compiling the code", "Fixing an error that came up"); the list of steps and the card per compile are gone.
- **Problems Impulse is still fixing stay out of the chat.** A failed simulator check goes back to the agent, and its new answer replaces the first one. If it still fails after that, a card says it isn't right yet.
- **One chat, two modes: Build and Learn.** The IDE view is gone, and with it source control, the step debugger, upload with a programmer, export and archive.
- **The simulator opens as soon as you send**, with the board and the parts you named; wires, the check and the live run follow once the agent is done.
- **Sign-in is Google or GitHub, through Supabase.** No email codes and no passwords.
- **An account page on the web.** It shows credits and recent use at `/account/`.
- **A contact button for more credits**, in the app and on the account page. Messages arrive in the admin console, where the credits are given. The plan cards are gone.
- **Uploads show arduino-cli's own output and percentage live.**
- **Starting Impulse twice brings the open window forward** instead of opening a second copy on the same data.
- **Signed-in sessions last.** The app renews them at Supabase; before, they ended after an hour.
- **The agent remembers what it did with tools across turns.** Each assistant reply in the conversation history now carries a compact record of that turn's tool calls (tool name, key arguments such as file and line range, and outcome), capped at 1 500 characters and kept for the last six turns. On the next message the model can see which files it read or changed, what compiled or failed, and what it searched for — without re-reading those files.
- **The agent can read, edit and create any file of the sketch folder.** Every code tool (`get_editor_code`, `set_editor_code`, `edit_code`, `replace_in_code`, `search_code`) takes an optional `file` argument (e.g. `"sensors.h"`); omitting it keeps today's behaviour. A new `list_files` tool lists the sketch folder's files and marks the one open in the editor. When a compile error names another file, the agent can now fix it there.
- **The pin check, the linter and the automatic fix tools act on the sketch, not the tab in front.** Previously these tools read whichever file the editor was showing; now they always read the `.ino` file, so checking pins and linting work correctly with a header tab in front.
- **Revert covers every file the agent wrote.** The Revert button after an agent message now restores all files the agent changed or created, not just the one that was open in the editor. Files the agent created are moved to the Trash.
- **arduino-cli calls are faster because arduino-cli stays running.** A gRPC daemon (`arduino-cli daemon`) is started when the app opens and kept alive. Board details, the library list, the platform list, the board list, and both compile paths (Verify and the simulator's `compileHex`) now go through the daemon's in-process session instead of spawning a fresh arduino-cli process, saving the ~3 s startup cost per call. Every call still falls back to the classic spawn path when the daemon is absent or fails, so the IDE works identically without it. Added `@grpc/grpc-js` and `@grpc/proto-loader` as runtime dependencies.

- **Port listing is instant.** Ports now come from the OS (Node's `serialport`) instead of a fresh arduino-cli process each time. The window polls every 3 s; with this change each poll costs milliseconds instead of 4–5 seconds, so arduino-cli processes no longer overlap in the background and compete with builds. arduino-cli is still asked to identify any USB device that has not been seen before, and remembers the answer for the session.
- **The board list is instant after the first run and shows every installed board.** The board list is cached in memory and in a JSON file in the app's user-data folder; it loads in under 50 ms on every request after the first. The 150-board cap is gone: all installed boards are returned (382 on the development machine, up from 150 before).
- **No network call in front of a compile.** The package-index refresh (`core update-index`) now runs in the background at most once a day instead of blocking every compile and every board list. A compile only waits if a refresh is already running (to avoid two arduino-cli processes writing the index at once).
- **A sketch that has not changed does not compile again for the simulator.** `compileHex` caches the firmware by a SHA-1 of the sketch sources, board and build properties. Verify (compile) also writes into the same cache via its `--output-dir`, so the typical Verify → Simulate sequence compiles once instead of twice.
- **The fix flywheel gets better at scale.** The learning loop that captures a fixed build (error signature, board, core, redacted diff — never the sketch) now does more than match the identical error. Fixes are embedded (OpenAI `text-embedding-3-small`, 1536 dims) so a *similar* error finds a known fix via pgvector; outcomes ("I applied this fix; it worked") weight ranking by real success instead of recency; a precomputed `fix_playbook` serves ranked fixes without scanning every raw row; and an opt-in, off-by-default recipe store keeps whole *verified working* sketches so first answers are right, not just recoveries. pgvector is used only where the database has it (Neon does); without it, everything falls back to exact-signature matching. No model is trained — only the facts grow. New routes: `POST /v1/learn/outcome`, `POST /v1/learn/recipes`, `GET /v1/learn/recipes`; a daily job keeps the playbooks and served manifest warm.

- **Every part people wire has a recipe, and "known-good" now means compiled.** All 81 parts and ESP32 features in the knowledge layer carry wiring, Library Manager names and a sketch: 32 new ones this round (SH1106, ILI9341/ST7789, e-paper, seven-segment, BMP180, AHT20, SHT31, SCD4x, ADXL345, LIS3DH, QMC5883L, potentiometer, PN532, MLX90614, MAX30102, MAX6675, ACS712, PCF8574, AT24C EEPROM, SIM800L, RS-485 Modbus, CAN with an MCP2515 or the ESP32's own controller, W5500 Ethernet, I2S audio, MOSFET loads, OTA updates, LittleFS, ESP32-CAM, Bluetooth serial, internet time for India, HTTPS and WebSockets). `npm run knowledge:recipes` compiles every recipe for the Uno, ESP32, ESP32-S2, ESP32-S3, ESP32-C3, ESP32-C6, Pico and Nano ESP32 against a scratch sketchbook (only the libraries a recipe names are visible), and writes the result to `recipes.verified.json`: all 595 recipe-and-board pairs build. A sketch is called known-good only for the families in that record; elsewhere it comes with a warning to compile first.
- **Recipe pins are checked against each chip.** A test runs every recipe's pins through the pin-truth tables for seven chip families and fails on a missing, flash, USB, strapping, input-only, serial-console or (on the S3) PSRAM pin, or two parts on one pin. It found more than 70 unsafe pin choices in the first 49 recipes, mostly strapping or USB pins on the C3 and C6, now fixed; one put a servo on the ESP32-C3's USB pin. Wiring text names the chip's real default I²C and SPI pins, read from the installed cores, and Nano-format boards (Nano ESP32, Nano RP2040 Connect) get Arduino pin numbers instead of GPIO numbers.
- **Build cards show memory as two short meters** (Flash 313 KB of 1.25 MB, 23 %) instead of repeating arduino-cli's long sentences; the sentences stay under Output. A chat that starts with a build is named after the project, and ports show by their short name.
- **Known-good recipes for the parts people wire most.** Asking for a DHT22, an OLED, a servo, an RFID reader, a stepper, Wi-Fi, MQTT, ESP-NOW, deep sleep or BLE now comes with the wiring for your board, the libraries by their Library Manager names and a sketch that Impulse compiled for the board's chip (Uno, ESP32, ESP32-S3, ESP32-C3), both in `get_component_guide` and alongside the request itself, so the first answer is right without a lookup. Pins differ per chip (the S3's SPI, the C3's few GPIOs), and a part a chip lacks (touch on the C3) gets no recipe rather than a wrong one.
- **The agent finishes its sentence.** A long job used to end with "Maximum iterations reached. Please refine your query." after it had in fact compiled and uploaded. The step budget is larger, and when it runs out the agent says what it did, what works and what is left.
- **One Impulse AI.** The model menus are gone from chat mode and the IDE, and answers say "Impulse AI". Before every turn the app asks the server which model answers this kind of work; the server picks the cheapest one that does the job from the admin console's new Routing table (agent, plan, debug, ask, summaries) and climbs an escalation ladder when a turn has already failed a compile or a check, so a retry is smarter than the first try. Admins still see and set models; people do not.
- **GPT-5 models through Impulse Cloud.** The gateway gained an OpenAI lane next to the Anthropic one: GPT-5.4 (the default), GPT-5.5, GPT-5.4 mini and GPT-5.4 nano, priced from OpenAI's list and charged in credits like the Claude models, with prompt caching, one answer per request and storage at the vendor turned off. A vendor without a key on the server is simply not offered, so the menu only shows models that work. The desktop app talks to that lane with its own small client for OpenAI's Responses API (streamed, tool calls assembled, the model's reasoning carried across the tool steps of a turn, retries that honour the server).

### Removed

- **What was left of the old IDE view.** Its hidden page still ran behind the chat: file tree, tabs, output panels, source control, playground, the old AI panel, and the pin hints of an editor nobody could see. About 15,000 lines of code and styles are gone, and with them the main-process calls only they used.
- **Neon's packages and 54 Chromium language packs** no longer ship with the app.

### Fixed

- **Building for an ESP32 before its boards have finished installing** waits for them instead of failing.
- **Tools › Serial Plotter opens the plot.** It drew into the hidden page.
- **The progress of a board installed from the board picker shows**, on the button you pressed.
- **The simulator uses the board you chose.** The step that draws the wires described every board except the Nano and Mega to the AI as an Arduino Uno, and the Uno it answered with replaced the ESP32 on the canvas; the check then ran on the Uno and sent good ESP32 code back to be "fixed". Now the AI gets the real board's pins, and wiring can't change the board.
- **Choosing or plugging in a board during a build moves the simulator to it**, with its wires.
- **Play right after choosing a board runs on that board.** Pressed while the simulator was still changing boards, it compiled for the old one.
- **The simulator changes boards while its window is covered or minimised.** It waited for a frame that Windows doesn't draw then.
- **The ESP32 emulator installs on Windows 10.** Its download is a `.tar.xz`, which the `tar` in Windows 10 can't read, so ESP32 boards could never be simulated there. Impulse now unpacks it itself (`xz-decompress`); Linux no longer needs `xz` either.
- **The agent's save no longer overwrites the sketch with a header's text.** When a tab other than the `.ino` was in front, `save_sketch`, `compile_sketch` and `upload_sketch` wrote the front tab's code into the sketch file. Now the editor always sends its file path alongside its text, and every save operation writes to the file the editor is actually showing.
- **Reopening an already-open tab no longer corrupts its content.** Clicking a file in the tree that was already open in a background tab loaded the front tab's text into it; the next save then wrote that text to the wrong file.
- **ESP32 sketches that use ESP-IDF's GPIO driver simulate.** `gpio_set_level`, `gpio_get_level`, `gpio_set_direction`, `gpio_reset_pin`, `gpio_config` and `gpio_set_pull_mode` now reach the simulated circuit like `digitalWrite` does (the real calls still run). Correct timer sketches that toggled their pin this way used to look dead in the simulator.
- **Libraries install themselves for every recipe.** The library index lists which headers a library provides for fewer than half of its releases, and for none of GxEPD2, WebSockets, OneWireNg or the SparkFun MAX3010x library, so the first build of ten recipes stopped at a missing header instead of installing the library. Impulse's own table of header owners now covers every header a recipe includes, HX711.h goes to the HX711 library the recipes and most tutorials use, and a test fails if a recipe ever includes a header the installer cannot trace. A sketch that includes two headers of one library installs it once ("Installed OneWireNg, OneWireNg" is gone). Checked in the app: the ESP32-C6 DS18B20 recipe built from an empty sketchbook, installing OneWireNg by itself.
- **Two recipes did not build on some boards; the compile check caught both.** The DS18B20 on an ESP32-C6 now uses OneWireNg's own driver, because OneWire 2.3.8 does not build for that chip. ESP-NOW picks its receive callback by core version, so the same sketch builds on core 3.x and on the 2.x core Arduino ships for the Nano ESP32. A Nano ESP32 selected through Espressif's core now gets Arduino pin numbers, as it does on Arduino's core, instead of a classic ESP32's GPIO numbers.
- **No more installing a library for a header the core already has.** `#include <esp_sleep.h>` (and `driver/…`, `freertos/…`, `avr/io.h`, `<vector>`…) made the build installer fetch a stray library that ships a copy; such headers are never treated as missing.
- **Native USB boards after a reset or deep sleep.** An upload waits up to 20 seconds for a port that comes and goes (a board in deep sleep shows its port only while awake) instead of failing at once, the serial monitor finds the port again within about half a second (it polled every 3 s), and the AI knows that the first lines printed after a wake are lost unless the sketch waits, that ESP32-S3 touch values rise when touched, and how to read the chip temperature.
- Long sketch names in chat mode's sidebar spilled past the edge and made the list scroll sideways; the "Sharing fixes" line in the account menu was cut mid-sentence; the background character field is quieter, especially in the light theme; the IDE's serial Send button and "Baud rate" label match the rest of the app; the welcome toast has a title.
- **The simulator check installs the libraries a sketch needs.** Chat mode's check after every AI edit compiled without installing libraries, so any sketch with `#include <DHT.h>` or an OLED failed with "No such file or directory" while the Run button installed the library and worked. That gap is what made simulations look broken and sent the AI rewriting correct code. Every compile for the simulator now installs what the sketch's includes need (from the library index), then anything the compiler still misses, in rounds; builds for the board do the same. Eleven of the 49 examples went from failing to passing in chat mode.
- **Headers go to the library that owns them.** The library index does not say who provides `Adafruit_GFX.h`, and a stray library that ships a copy won, or `Servo.h` picked a board vendor's library instead of Servo. A table of the well-known headers now settles those, a library named like the header outranks one that merely provides it, and headers the board's own core provides (`Wire.h`, `WiFi.h`…) are never "installed". Seven more examples pass because of it.
- **The serial monitor finds the board again after an upload on macOS.** arduino-cli names a port `/dev/cu.…` while the serial library lists `/dev/tty.…`; the reconnect compared the two and gave up. Verified on a real ESP32-S3: upload while the monitor is open, and it says "Reconnected" and keeps printing.
- **The ESP32 check is steady on a busy computer.** Under load the firmware's last serial lines arrived after the check stopped reading, and the emulator's first run after launch could drop a few pin edges, so a correct 2 Hz blink failed "serial contains" or "frequency". The check now gives the stream a moment before it reads, and runs a timing check once more before calling it a failure.
- The credits countdown could say "in 4 h 60 min"; it says "in 5 h".
- The AI's simulator feedback named pin activity with the wrong field names, so it always said "No pin changed". Tools › Get Board Info without a port now shows a visible hint.

## [2.0.0-beta.2] - 2026-10-12

### Added

- Stop the AI while it works: a Stop button takes the chat box's place during a turn (Esc does the same). The model call in flight is cancelled with Claude, OpenAI, Gemini and Ollama alike, no further tool runs, and the unfinished turn is left out of the conversation the AI remembers.
- New chat (the pencil in the chat's header) starts a fresh conversation: the AI forgets the old one and the starter suggestions come back. It replaces the button that cleared the screen but kept the context.
- Copy buttons on each answer and on each code block in the chat, and a right-click menu (Cut, Copy, Paste, Select All) wherever text can be edited or is selected.

- Free AI on your own computer with Ollama, no API key: installed models appear in the model menu under "Ollama · free, on this computer", and with no key saved the chat uses one by itself. "Start Ollama…" opens it when it isn't running (or points to the download when it isn't installed), and with no model yet "Download Qwen3…" fetches one sized to the computer, with progress. The agent's tools work with local models that support them, including the ones that write a tool call as JSON text instead of a structured call (Qwen2.5 Coder); thinking models answer directly instead of reasoning at length; a model without tool support answers in text and says so. Ollama is reached at `127.0.0.1:11434`, or at `OLLAMA_HOST`.
- The board you plug in is selected for upload, with its port, and the simulator follows it when it can run it. At launch, a connected board is selected when nothing usable is. A board arduino-cli can't tell apart from others (several ESP32-S3 boards share one USB id) keeps the selected one if it fits, else asks which it is; clones without a USB id change nothing.
- The simulator runs every board built on the chips it emulates: ATmega168 boards (Diecimila, Nano, Pro and Pro Mini 168) on an emulated ATmega168, the Mega 1280 on an ATmega1280, ATtiny25 and ATtiny45 on the ATtiny85 drawing, and the RP2040 boards of the Arduino-Pico core (Seeed XIAO RP2040, Adafruit Feather RP2040, Arduino Nano RP2040 Connect and about 100 more), compiled with their own pin names and drawn as a Pico, wired by GPIO number. Slower variants compile as their 16 MHz twin so timing matches. impulse-test and Compare with Board use the same chips. RP2350 boards and the Pico W are reported as not simulated, and a program built for another chip is refused with a reason instead of misbehaving.

### Fixed

- ⌘C / Ctrl+C copied nothing from the chat: copying only looked at text fields and the code editor, so text selected in an answer was ignored. Selected text anywhere on the page copies now.
- Your messages in the chat had their text against the card's edge; they have room inside the card now.
- The chat box didn't focus when clicked, and the model and mode menus under it were hard to click: the pill's glow, halo and pulse, invisible at rest, reached past it and caught the clicks. Now a click anywhere on the pill types into it, and the menus are full-height targets with a visible arrow.
- Asking the AI to write a sketch with no sketch open reported success while the code went into a hidden editor. The agent is now told there's no editor and shows the code in its answer.
- macOS downloads from GitHub opened as "damaged": the app carried only the Electron binary's signature, which no longer matched the bundle. Builds without a Developer ID are now signed ad hoc, so macOS asks once (System Settings › Privacy & Security › Open Anyway) instead of refusing.

- Saving an API key now makes the AI chat use it straight away (that provider's newest model) instead of waiting for a model to be chosen or a restart. Sending with a key but no model picks one; with no key the chat says where to add one and opens the key settings. The model menu groups models by provider and marks the ones without a key, and the line under the chat names the model in use.
- Gemini: the model list is current (Gemini 3.8 Flash first, 3.1 Pro preview and the other Gemini 3 models; the shut-down 1.5 and 2.0 models are gone). Agent tool calls replay Gemini 3's thought signatures, Gemini 3 keeps its default temperature, and a model a key can't use says to pick another.

## [2.0.0-beta.1] - 2026-10-12

### Added

- The AI chat's composer is a glowing pill. On send it folds into a ball, flies up into the conversation and becomes a dotted orb whose label follows what the agent is doing (reading the sketch, writing code, compiling, uploading…), then turns green, condenses and unfolds into the answer card, which stays in the chat. Errors resolve red with "Couldn't finish". It follows the light and dark themes and, with reduced motion, cross-fades instead of moving. The agent now reports each step to the chat as it happens.
- ATtiny85 in the simulator: ATTinyCore firmware runs on an emulated ATtiny85 at 16 MHz, drawn as a DIP-8 chip that plugs across a breadboard. Digital pins PB0–PB5, PWM on PB0 (Timer0) and PB1/PB4 (Timer/Counter1, modelled from the datasheet's fast PWM), the 4-channel ADC with its 1.1 V and 2.56 V references, INT0 and pin-change interrupts, EEPROM and the watchdog. ATTinyCore's software Serial is decoded from PB0 at whatever baud the sketch uses, and typed text goes in on PB1 through the analog comparator interrupt, half duplex like the real chip. The USI is modelled from the datasheet, so Wire (I²C: LCDs, RTCs, sensors) and SPI work on PB0–PB2, and the editor warns when a sketch uses Serial and I²C, which share PB0. The debugger works on it. The circuit check asks for a 2.7–5.5 V supply and warns about PB5 being the RESET pin. The first ATtiny85 build offers to install ATTinyCore (about 10 MB). Three examples (blink, a dimmer, an I²C LCD), and impulse-test runs ATtiny85 sketches too.
- Source Control panel (View › Source Control, ⌘/Ctrl+Shift+G): start a Git repository with a .gitignore for build output, see changed files and their diffs, commit everything, pull (fast-forward only) and push, and browse recent commits. It asks for a name and email once per repository instead of letting git invent one from the computer's name.
- Raspberry Pi Pico in the simulator: Arduino-Pico firmware runs on an emulated RP2040 (rp2040js) with GPIO, PWM, the ADC, I²C, SPI, Serial over USB and Serial1/2, at 3.3 V logic with pull-ups and pull-downs. Every simulated part works with it; the circuit check flags 5 V signals into its pins. The first Pico build offers to install the Arduino-Pico core (about 450 MB). Switching between an Uno and a Pico keeps wires on the matching pins. Two Pico examples, and impulse-test runs Pico sketches too. The debugger stays AVR-only for now.
- Capacitors charge and discharge in simulated time: RC delays, button debouncing, PWM smoothed into a voltage, and analogRead along the charging curve all behave like the real circuit (within about 1% of the RC formula in the tests). The inspector shows the voltage across each capacitor, and a new example plots the RC curve.
- PlatformIO projects: a folder with platformio.ini is built and uploaded with PlatformIO Core. Choose the environment in the status bar; Arduino-framework environments for the Uno, Nano and Mega 2560 can be simulated, debugged and tested like sketches, with diagram.json at the project root.
- Debugger for the simulated Uno, Nano and Mega: breakpoints in the editor gutter, step over/into/out, run to cursor, the call stack (unwound from the compiler's frame information, with each frame's locals), and the values of locals, globals and registers in a Debug tab, with changed values highlighted. Debug › Start Debugging (F5). Debug builds are compiled with -Og and without link-time optimization so every line can be stopped on.
- `impulse-test`: hardware tests on the command line and in CI. It compiles each sketch, simulates it with its `diagram.json` circuit, checks its `// @expect` lines, fails on short circuits, and writes human, JSON or JUnit reports with exit codes for CI. Releases include it as a single file that needs only Node.js and arduino-cli (docs/TESTING.md).
- First-run setup: when arduino-cli, the AVR core or (on Apple silicon) Rosetta is missing, Impulse explains what's needed and installs it with progress. arduino-cli 1.5.1 is downloaded from its official release and checked against a SHA-256 built into the app. Existing installs, including the one inside Arduino IDE 2, are found and used. Tools › Set Up Arduino Tools reruns it.
- Release pipeline: pushing a version tag builds macOS (Intel and Apple silicon), Windows and Linux installers with auto-update metadata into a draft GitHub Release; signing and notarization run when the certificates are configured.
- PRIVACY.md, SECURITY.md (private vulnerability reporting), CONTRIBUTING.md, THIRD_PARTY_NOTICES.md (`npm run notices`), Dependabot, and issue forms for bugs, features and part requests. Privacy and open-source licenses are readable in Help › About.
- `npm run test:e2e`: opens an example, compiles and runs it, presses its button, and audits accessibility (axe) on the main screens in both themes; runs in CI on all three systems.
- Keyboard and screen-reader access in the simulator: `[` and `]` select parts, the selection is announced, and part settings are labelled controls in the inspector. The part picker follows the combobox pattern.
- Help › Report a Problem: review exactly what will be sent (version, OS, recent errors with your home folder and keys removed), then open a pre-filled GitHub issue. Nothing is sent from the app itself.
- Crash recovery: a crashed window offers to reload, and the next launch offers to report what happened.
- "Request this part" in the part picker when a search finds nothing.
- Board options (Tools › Board Options, or the board menu): USB CDC On Boot, flash size, PSRAM, CPU speed and the rest, saved per board and used for verify, upload, export and the AI tools. An ESP32 on its built-in USB port gets "USB CDC On Boot" turned on automatically so its Serial output shows up.
- The Serial Monitor reopens by itself after an upload, as in Arduino IDE 2.
- Port lists name the USB chip when the board isn't recognised (Espressif native USB, CH340, CP210x, FTDI…) and list USB ports first; Bluetooth and system ports appear under "Show all ports".
- Simulator boards: Arduino Nano and Arduino Mega 2560 (ATmega2560: ports A–L, timers 0–5, Serial1–3, 16 analog inputs) alongside the Uno; switching boards keeps wires on matching pins.
- Circuit engine with real nets and voltages: pull-ups, voltage dividers, breadboards (full, half, mini), short-circuit detection, and parts that react to each other as well as to the Arduino.
- 90 simulated parts (4 of them boards), including LCD 16×2/20×4 (I²C and parallel), SSD1306, ILI9341, NeoPixels, MAX7219, TM1637, HC-SR04, DHT11/22, DS18B20, MPU6050, DS1307, HX711, keypads, KY-040, IR remote, servos, steppers (NEMA 17, 28BYJ-48 + ULN2003, A4988), L293D, L298N, relays, 74HC595, NPN and MOSFET transistors, diodes, capacitors, batteries, logic gates and a D flip-flop.
- Part picker with search, categories, thumbnails and drag-to-place; advice when a part or board isn't simulated.
- Inspector with live controls (distance, temperature, light…), pin documentation, wiring and library install.
- 39 example projects (Sketch + circuit) in a searchable gallery, each compiled and simulated by the test suite.
- Circuit check tab; `diagram.json` saved with each sketch; Wokwi diagram import/export; undo/redo, copy/paste, rotate, multi-select.
- Serial pane with line endings and Serial1–3 on the Mega; buzzers play through the speakers (mutable).
- Hardware tests: `// @expect` and `// @run` comments checked by a headless simulator run (Sketch › Run Hardware Tests).
- AI code edits are verified in the simulator automatically, with a pass/fail card and "Fix with AI".
- Pin-aware editor: wiring on hover, gutter warnings for common pin mistakes and wiring mismatches.
- Logic analyzer tab in the simulator.
- Compare Simulator with Board: serial output diff between the simulator and a real Uno, Nano or Mega.
- Real implementations of Open Recent, Export Compiled Binary, Archive Sketch, Upload Using Programmer, Get Board Info, Add File, Preferences, Find/Replace and Go to Line.
- Arduino syntax mode, status bar, in-app dialogs, design system (dark default), bundled fonts, app icon.
- Smoke test (`npm run test:smoke`), IPC contract test, simulator tests; CI on macOS, Linux and Windows.

### Changed

- Secondary text and status colors meet WCAG AA contrast (4.5:1) in both themes.
- Beta builds update to newer betas; stable builds only to stable releases.
- The app is Impulse IDE 2.0.0-beta.1; updates and problem reports go to github.com/Meet-1010/Impulse-IDE-v2. Data from pre-2.0 development builds (`arduino-ide-cursor`) keeps being used, so nothing resets. AI keys saved by those builds may need to be entered once more.
- `package-lock.json` is committed for reproducible installs; CI compiles and simulates every example on Linux with pinned library versions.
- Installers no longer carry renderer-only packages that are already bundled.
- Claude provider: Opus 5.5 / Sonnet 5.5 / Fable 5.1 / Haiku 4.5, effort per mode, streaming, refusal and truncation handling, server-side fallbacks.
- API keys moved to the OS credential store; keys from the old store are migrated once.
- File access is denied by default; folder approvals persist in the main process.
- Keyboard shortcuts come only from the application menu (⌘ on macOS, no double firing).
- Removed the unused terminal, plugin and collaboration services and their dependencies.
- User data (memory, plugins, error memory, AI DB) now uses Electron `app.getPath('userData')` when available for correct paths on clean/portable installs.
- CI: tests + lint on Ubuntu and Windows; separate job builds Windows installer and uploads artifact.

### Fixed

- Code blocks in chat answers drew a second frame inside their own, and left a blank line after them.
- The end-to-end test audits the first-run welcome toast once it has fully appeared, then skips the tour; on a slow runner a later audit could catch it half faded and report its contrast. The toast's × button is labelled "Dismiss".
- The sidebar Debug panel was a placeholder whose start button only printed a hint about launch.json. It now starts the simulator's debugger and lists the breakpoints.
- Saving (⌘S, autosave, or the save before Verify, Upload and simulating) while a second tab of a sketch was open wrote that tab's text over the sketch's .ino. Each tab is now saved to its own file, and every edited tab is saved before a build, so builds never use stale headers. The AI agent no longer writes the sketch into whichever tab is showing.
- The end-to-end and smoke tests refuse to run when their debugging port is taken, instead of driving whichever app holds it.
- Loading the simulator outside the app pulled in every part element just for the LCD font, and touched `localStorage` (a warning in Node 25+).
- Accessibility: wrong ARIA roles on the activity bar, file list, editor tabs and dialogs; unlabelled AI and editor controls; nested interactive elements in tabs and part thumbnails; logs that couldn't be scrolled from the keyboard.
- The welcome tour waited for nothing and appeared on top of first-run setup.
- ESP32-S3/C3/C6 boards on their built-in USB port printed nothing to the Serial Monitor (USB CDC On Boot couldn't be set).
- The Serial Monitor log grew without limit; it keeps the latest 5,000 lines.
- CI failed before running anything because the lockfile was ignored.
- A critical advisory in a development dependency (`shell-quote`, via `concurrently`).
- Simulator: live speed dropped to about half real time with the logic analyzer recording busy pins; status lines no longer split a half-printed serial line; installed libraries were reported as missing.
- Choosing newer Claude models failed because `temperature` was always sent.
- API keys were wiped whenever the Mac's hostname changed.
- Tooltip and keyboard-navigation crashes; Auto Format adding an indent level on every press; Save reporting success on failure; the simulator running unsaved code; compile failures reported as success.
- Go to Line, Find and Add Tab were broken (`prompt()` is unavailable in Electron).
- Fresh `npm install` failed under npm 11 (native rebuild step); dependency audit findings.
- Production prep: SimpleMemory/recordExecution fix, portable paths, code signing docs, CI build exe, changelog.
- **SimpleMemory.recordExecution** now uses the same signature as AIMemory (`toolCall`, `result`) so default memory behavior is correct when tools run.
- Sidebar collapse now works after resizing (inline width cleared when toggling collapse); drag-to-collapse via resizer.
- CodeMirror load: shared ref and init-order fix so the editor loads reliably in the packaged app.

## [1.0.0] - (prior to changelog)

- Initial Impulse IDE release: compile, upload, serial monitor, AI assistant, error memory, modern UI.

[Unreleased]: https://github.com/nate1029/ImpulseV2/compare/v2.0.0-beta.4...HEAD
[2.0.0-beta.4]: https://github.com/nate1029/ImpulseV2/releases/tag/v2.0.0-beta.4
[2.0.0-beta.3]: https://github.com/nate1029/ImpulseV2/releases/tag/v2.0.0-beta.3
[2.0.0-beta.1]: https://github.com/Meet-1010/Impulse-IDE-v2/releases/tag/v2.0.0-beta.1
[1.0.0]: https://github.com/nate1029/Impulse/releases/tag/v1.0.0
