# Impulse: the project record

What exists, who owns it, how it is connected, what was done and what is next.
**Update this file with every change that matters** (rules at the end).

Last updated: 2026-12-24

This repository is public: never write passwords, keys or email addresses here.
"The Impulse Gmail" is the project's own Google address. Real values live in
`cloud/.env` on the owner's computer and on Render.

## 1. How it all connects

```
 Website (Vercel) ──four /v1 routes▶ Impulse Cloud (Render) ◀─HTTPS─ Desktop app (Windows, Mac, Linux)
   pages, sign-in, downloads,     /account /admin /privacy             chat, simulator, arduino-cli
   credits, contact               /v1 (account)  /ai (AI requests)           │            │
        ▼                              │            │                        │            ▼
 GitHub Releases ◀──updates────────────┼────────────┼────────────────────────┤      Arduino board (USB)
   installers                          ▼            ▼                        │
                                   Supabase     OpenAI / Anthropic ◀─────────┘
                                   accounts     (Impulse's keys)     (or the person's own key)
                                   database
                                       ▲
                                 Google / GitHub sign-in
```

- **Sign-in:** app or website › Google or GitHub › Supabase › back to the app
  (`http://127.0.0.1:<port>`) or to the website's `/account/`. Supabase says who
  the person is. The website's part waits for one setting: section 5a.
- **A download:** website › sign in › `/account/` shows the installers.
- **An AI request:** app › Impulse Cloud checks the account and credits › OpenAI
  or Anthropic › the answer streams back › the credits used are taken off.
- **With their own key**, the app talks to OpenAI or Anthropic directly: no
  Impulse Cloud and no credits.
- **More credits:** contact form (app, or `/account/` on the website or the cloud) › admin console ›
  **Requests** › **Give credits**. Nothing is sold online.
- **Building and uploading a sketch** happens on the person's computer with
  arduino-cli. The simulator runs there too.
- **A release:** push a version tag › GitHub builds the installers › draft
  release › publish › installed apps find the update.

## 2. What we have, and where

State: **checked** = seen working on the date; **told** = the owner says so;
**unknown** = nobody has checked.

| Thing | Where | Account | State |
|---|---|---|---|
| Code | `github.com/nate1029/ImpulseV2`, branch `main`, public | GitHub `nate1029` | checked 2026-12-24 |
| Cloud server | Render, `https://impulse-ide-cloud.onrender.com` | not the Impulse Gmail yet; moving, section 5 | checked 2026-12-24 |
| Accounts and database | Supabase project `gcsfkxstrqthcocpfugp`, Mumbai, free plan | the Impulse Gmail (told) | checked 2026-12-24 |
| Google sign-in | Google Cloud › Google Auth Platform | the Impulse Gmail (told) | one real account, checked |
| GitHub sign-in | GitHub › Developer settings › OAuth Apps | unknown | one real account, checked |
| Admin of the console | `ADMIN_EMAILS` on the server | the Impulse Gmail | checked 2026-12-24 |
| OpenAI and Anthropic keys | on the server only | unknown | keys valid; **no request made yet on this server** |
| Website, new | Vercel, `https://impulse-main-website.vercel.app`; the code is `website/` here | the partner | checked 2026-12-24; sign-in is a labelled preview until section 5a |
| Website, old (3D) | Vercel, `https://impulse-ide.vercel.app`; from the partner's repository | the partner (told) | checked 2026-12-24 |
| Partner's website repository | `github.com/Meet-1010/impulse-main-website`, private; a push to `main` puts the new website online | GitHub `Meet-1010` | checked 2026-12-24 |
| Partner's repository | `github.com/Meet-1010/Impulse-IDE-v2` | GitHub `Meet-1010` | separate history, old cloud; never merge whole |
| Old cloud server | Google Cloud Run, `impulse-cloud-1008821972739.us-west1.run.app` | unknown, see `cloud/DEPLOY.md` | still answers, nobody can sign in; to be shut down |
| Domain | none yet | | |
| Signing certificates | none: Windows and Mac warn on install | | |

## 3. The code

| Folder | What |
|---|---|
| `src/renderer/vibe/` | the chat: everything people see |
| `src/renderer/simulation/` | the simulator |
| `src/main/services/ai/` | the agent, its tools and its Arduino knowledge |
| `src/main/services/` | arduino-cli, uploads, serial, saved chats, updates |
| `src/main/services/cloud/` | sign-in and credits in the app |
| `cloud/` | Impulse Cloud: server, web pages, database migrations |
| `website/` | the website: public pages, sign-in, downloads, account; the partner works on it |

More: [ARCHITECTURE.md](../ARCHITECTURE.md) (how the code works),
[SUPABASE.md](../cloud/SUPABASE.md) (accounts setup),
[WEBSITE.md](WEBSITE.md) (website and cloud), [RELEASE.md](RELEASE.md),
[BUILD_AND_SIGN.md](BUILD_AND_SIGN.md), [TESTING.md](TESTING.md),
[CHANGELOG.md](../CHANGELOG.md) (what users notice).

## 4. If this changes, change these too

| Change | Also change |
|---|---|
| The cloud's address | `impulse.cloudUrl` in `package.json`; `render.yaml`; `cloud/.env` and `cloud/.env.example`; `cloud/SUPABASE.md`; `WEBSITE.md`; this file. `IMPULSE_CLOUD_URL` on Render. Supabase Site URL and redirect URLs. Google Branding: privacy link and authorized domain. The website's links. `website/vercel.json`. Then a new app release: **the address is built into the app** |
| The website's address | Supabase redirect URLs; `IMPULSE_WEBSITE_URL` on Render; Google Branding: home page and authorized domain; GitHub OAuth app homepage |
| The Supabase project | the four database and `SUPABASE_` values on Render and in `cloud/.env`; the callback address at Google and GitHub |
| A key or password | Render and `cloud/.env`; then revoke the old one |
| Where releases live | `build.publish` in `package.json`; `PRIVACY.md`, then `npm run privacy` in `cloud/`; the website's downloads |
| The board packages new computers get | `version` in `src/main/services/toolchain.js`, then `npm run knowledge:recipes` and an ESP32 run in the simulator |
| Where releases live | `build.publish` in `package.json`; `PRIVACY.md`, then `npm run privacy` in `cloud/`; the website's downloads (`website/src/lib/release.ts`) |
| Database tables | a new file in `cloud/migrations/`, never an edit to an old one, with row level security on |

A push to `main` **also deploys the cloud** on Render. If a deploy fails, the
version before it keeps running.

## 5. In progress: move the cloud to the Impulse Gmail's Render

Render does not give a deleted address out again, so the new service gets a new
address. The old one keeps running until the new one is checked.

- [ ] New Render account, new web service (Docker, root `cloud`, Singapore)
- [ ] Settings copied, `IMPULSE_CLOUD_URL` set to the new address
- [ ] New address in Supabase and Google
- [ ] New server checked: health, sign-in, a change in the admin console
- [ ] New address in the code (section 4), installers rebuilt
- [ ] Old Render service suspended, later deleted

## 5a. In progress: sign-in on the website

Details: [WEBSITE.md](WEBSITE.md), "Switch on real sign-in".

- [ ] Supabase › URL Configuration: `https://impulse-main-website.vercel.app/**`
      under Redirect URLs; Site URL no longer `http://localhost:3000`
- [ ] Preview switched off in `website/vercel.json`, deployed, checked with Google
      and with GitHub
- [ ] One website address chosen for good, and `IMPULSE_WEBSITE_URL` set to it

## 6. Next

1. Finish the move above, **before** releasing: the address is inside the app.
2. Try a build on an ESP32 again in the app with the real AI, then an upload to
   the board. The first real request (an ESP32-S3 with an MPU6050) worked, but
   was simulated on an Uno; fixed since.
3. Release 2.0.0-beta.3: push the tag, let GitHub build, install it on a second
   Windows computer and on a Mac, publish. The GitHub build and the Mac app have
   never run; the Windows app was run on 2026-12-24 with empty folders and no
   Arduino tools, but on the computer that built it.
4. The partner points the website's downloads and links at the new release and
   the new cloud address.
5. Decide where problem reports go: the app, `PRIVACY.md`, `SECURITY.md` and
   `README.md` still send people to the partner's repository.
6. Shut down the old Cloud Run server and its database.
7. Later: a domain (then Google can show "Impulse IDE" instead of the Supabase
   address), signing certificates, a payment provider.

## 7. Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-11 | Keep arduino-cli, Electron and the plain JavaScript window | replacing them costs a lot and fixes little |
| 2026-11 | People can sign in or use their own AI key | the app is open source |
| 2026-12 | One chat, two modes: Build and Learn. No IDE view | simpler, less to go wrong |
| 2026-12 | The simulator opens at once; wires and the run come last | people see progress straight away |
| 2026-12 | Sign-in only with Google or GitHub, through Supabase | no email service, codes or passwords to run |
| 2026-12 | No online payments; a contact button for credits | no payment provider yet |
| 2026-12 | Website and cloud meet only through links | two people can work without breaking each other |
| 2026-12 | Changed: people sign in, download and see their credits on the website; the admin console stays on the cloud | one site for people instead of two. The cloud is unchanged and still answers no other site: Vercel passes four routes on |
| 2026-12 | The website shows downloads only after signing in | the partner's decision |
| 2026-12 | Releases come from `nate1029/ImpulseV2` | no publishing rights on the partner's repository |
| 2026-12 | While Impulse works, one changing status line; errors it is still fixing are not shown. A final failure, or anything the person must do, always is | less noise, still honest |
| 2026-12 | The Windows installer carries arduino-cli and the ESP32 emulator; board packages (about 2 GB to download, 7 GB on the disk) are installed at the first start, in the versions we checked | nothing to install by hand, without an enormous installer |
| 2026-12 | The simulator always follows the chosen board | checking on another board breaks good code |
| 2026-12 | The cloud moves to the Impulse Gmail | the project's accounts in one place |

## 8. What was done

Newest first. Details: `git log` and [CHANGELOG.md](../CHANGELOG.md).

- **2026-12-24** Plug and play on Windows: tools inside the installer, boards set
  up at the first start. A small bar instead of the large part box in the
  simulator. ESP32 simulations share one compiled core. The hidden IDE page and
  everything only it used removed (about 15,000 lines).
- **2026-12-24** The simulator follows the chosen board (an ESP32 was simulated
  as an Uno); the ESP32 emulator installs on Windows 10; one status line instead of a list of steps; errors that Impulse is
  still fixing are no longer shown.
- **2026-12-24** New website in `website/`: flip-dot design, Google and GitHub
  sign-in, downloads after signing in, credits and contact. Checked with this
  repository's cloud on a test database and a stand-in for Supabase; not yet with
  real Google or GitHub accounts. The 3D website it replaces is in the history.
- **2026-12-24** Version 2.0.0-beta.3 prepared: Windows installer built and the
  packaged app checked; GitHub set up to build all installers; a Windows-only
  package that blocked Mac installs removed. This record started.
- **2026-12-24** The new cloud went live on Render with Supabase. The public
  test login is gone.
- **2026-12-24** Chat-only app, live upload output, lasting sign-in, the account
  page, the contact button and admin requests, the privacy page, encrypted
  database connections.
- **2026-11-30** People can use their own OpenAI or Anthropic key. Steadier
  agent and simulator checks.
- **2026-11-16** Better Auth replaced by Supabase, in the cloud and the app.
- **2026-11-12** The agent works on every file of a sketch. Two bugs that could
  overwrite files fixed; Revert covers every file.
- **2026-11-11** A faster engine: arduino-cli stays running, instant ports and
  boards, no second compile for the simulator.
- **2026-11-06** The AI learns from fixed builds. Email sign-in through Gmail
  (since removed).
- **2026-11-04** Code added to this repository; first cloud server on Render.

## 9. Keeping this file true

With every change that matters: add a line to section 8, correct section 2,
tick or add steps in sections 5 and 6, and put decisions in section 7. Change
the date at the top. Mark as **checked** only what was seen working. Never
delete old lines from sections 7 and 8; correct them with a new line.
