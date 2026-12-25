# Privacy

Impulse IDE runs on your computer. It has no analytics and no telemetry. This page lists everything it stores, what an Impulse account adds, every time the app contacts the internet, and what the website keeps.

## What stays on your computer

- **Your sketches and circuits** stay in the folders you open. Chat mode's projects go into your sketchbook under `Impulse Projects`; circuits are saved as `diagram.json` next to each sketch.
- **Your chats** (what you asked, what the AI answered and the conversation it remembers) are saved in the app's data folder (`Impulse IDE` under your system's application-data location), with your settings, open tabs and approved folders. Deleting a chat deletes it from your computer; chats are never stored on our servers.
- **Your Impulse session** (a sign-in token, no password) is encrypted with your operating system's credential store (Keychain on macOS, DPAPI on Windows, libsecret on Linux). Signing out removes it.
- **Logs and crash records** are written to the app's logs and data folders and never leave the computer on their own.

## Your Impulse account (optional)

You need an account only to use the AI through Impulse Cloud; the simulator and the IDE work without one. The account exists so that nobody has to bring an API key: Impulse pays the model's vendor (OpenAI or Anthropic, depending on the model you pick) for your requests and counts them in credits.

Impulse Cloud stores: your name, email address and the profile picture URL Google or GitHub provides; your sessions (when they were created and last used, the app and the address they came from); your plan and credit ledger; and one record per AI request with its model, token counts, cost, status and time. **It does not store your prompts, your code, your circuits or the AI's answers**: they pass through the gateway to the model's vendor and are not written down. The two exceptions are described below: the few changed lines of a fix, and finished projects if you switch sharing them on.

You sign in with Google or GitHub; Impulse never sees a password. Accounts are kept in Supabase, which hosts Impulse's sign-in and database. Impulse's admins can see the account details above, credits and request counts; they cannot see what you asked.

## The website

The website has no analytics and no advertising cookies. The simulated board on it runs in your browser. While you are signed in, your browser keeps a sign-in token for the website; signing out on your account page removes it. Messages you send from the account page are kept with your account. The list of downloads and the installers come from GitHub, so GitHub sees that your browser asked for them.

The website and Impulse Cloud run on Vercel; accounts and the database are at Supabase.

## Learning from fixes (on by default, one switch to turn off)

When a build or upload fails and the same sketch then succeeds, Impulse treats the pair as a fix and keeps a record of it on your computer (so the same error is recognised next time). If you are signed in and **Sharing fixes** is on (the account menu), the record is also sent to Impulse Cloud, where fixes are counted per error so that the next person with that error gets what worked before the AI guesses.

A fix record holds: the error's signature (its first error line with file paths, line numbers and port names removed), the board and core version, the names of the libraries the sketch includes, the error excerpt, a **diff of only the lines that changed** between the failing and the working sketch, whether the agent or you made the change, the model used and the app version. Before anything is stored or sent, string literals on lines that name an SSID, password, token or key are replaced, as are API keys, email addresses and home-folder paths. It never includes the whole sketch, a prompt, an answer, a circuit or serial data. Shared records belong to your account and are deleted with it.

**Problems that were not solved** are recorded too, so that we can see where Impulse falls short: the error's signature, a redacted excerpt of the error, the board, core and library names, how it ended (for example, the AI gave up) and the app version. When the AI has no guide for a part, the part's name is recorded. No code is included. The same switch controls this.

While the switch is on, to find what fixed an error before, the app sends the redacted error text to Impulse Cloud. If nobody has had that exact error, the text is compared with similar ones, for which it is turned into numbers by OpenAI.

Turn it off in the account menu (**Sharing fixes: off**): fixes and unsolved problems then stay on this computer only. Impulse's admins see the aggregated errors and fixes, with no prompts and no sketches.

## Finished projects (sharing is off unless you switch it on)

When a sketch the AI wrote passes its checks in the simulator, Impulse keeps the sketch and what you asked for in the app's data folder on your computer, at most 100 of them. When you ask for the same thing again, the AI can start from the one that worked.

If you switch on **Sharing finished projects** in the account menu, such a project (your request, the whole sketch, the board and the library names) is also sent to Impulse Cloud. Keys, passwords, email addresses and home-folder paths are replaced first, by rules that can miss something, so leave it off if a sketch or a request is private. Impulse's admins read each one, and nobody else is offered it before they approve it. With the switch on, your request is also sent to look for approved projects. Shared projects belong to your account and are deleted with it.

## When Impulse uses the internet

| What | Sent to | When |
|---|---|---|
| Your prompt, the open sketch and the context you include (board facts, wiring, compiler or serial output, and a finished project of yours that did the same thing) | Impulse Cloud, which forwards it to the vendor of the model you picked (OpenAI or Anthropic) under Impulse's own key, with an opaque per-account id (never your email) and with storage at the vendor turned off | Only when you use the AI with an Impulse account. That vendor's commercial terms apply to the data. |
| Sign-in and account requests (a one-time code, the session token) | Supabase and Impulse Cloud over HTTPS; Google or GitHub sign-in happens in your browser on their pages | When you sign in, and when the app refreshes your credits |
| Update check (app version) | GitHub Releases (`nate1029/ImpulseV2`) | At launch and every few hours, in installed builds |
| Download of arduino-cli, the ESP32 emulator | GitHub (`arduino/arduino-cli` releases), Espressif's releases, checked against checksums built into the app | The first time they are needed and aren't installed; the Windows installer already contains both |
| Board, core and library indexes and downloads | Arduino's servers and any board URLs you added, through arduino-cli | At the first start (the Arduino and ESP32 boards), when you install boards or libraries, or compile with a library that isn't installed yet |
| A documentation page's address (nothing else: no code, no prompt) | The board maker's own site, from a fixed list (Arduino, Espressif, Seeed, Adafruit, PJRC, Raspberry Pi, M5Stack, Waveshare, DFRobot, Heltec, GitHub) | When the AI needs a hardware fact it is not sure of; pages are cached on your computer for a week |
| Problem reports and part requests | Your browser opens a GitHub issue form | Only when you choose to; you review the text and submit it yourself on GitHub |
| A fix record (error signature, board, core, library names, a redacted diff of the lines that changed, who fixed it) | Impulse Cloud | After a failed build or upload is followed by a success, only when signed in with Sharing fixes on |
| An unsolved problem (error signature and redacted excerpt, board, core, library names, how it ended), or the name of a part Impulse has no guide for | Impulse Cloud | When a problem stays unsolved, only when signed in with Sharing fixes on |
| The redacted text of an error, to find what fixed it before | Impulse Cloud, which may pass it to OpenAI to compare it with similar errors | After a failed build or upload with no fix known on your computer, only when signed in with Sharing fixes on |
| A finished project (your request and the whole sketch, redacted), and your request when looking for one | Impulse Cloud, which passes the request to OpenAI to compare it with others | Only when signed in with Sharing finished projects on |

When the AI reads a documentation page, only the address of that page is requested. Impulse will not fetch anything outside that list of documentation sites, and never sends your code, prompt or circuit with the request.

Apart from what is listed here, Impulse never sends your sketches, circuits, serial data or files anywhere.

## Your control

- Use no AI at all to keep everything on your computer: the simulator and the IDE never need the internet.
- Turn **Sharing fixes** off in the account menu to keep fix records on this computer only. **Sharing finished projects** stays off until you switch it on.
- Sign out at any time (the account menu); the session token is removed from your computer.
- To delete your account and its records, send a message from your account page (https://impulseide.vercel.app/account/); it reaches the Impulse team with your email address, so nothing about you becomes public.
- Delete the app's data folder to remove every chat, setting and log.

Questions: open an issue at https://github.com/nate1029/ImpulseV2/issues.
