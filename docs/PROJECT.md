# Impulse: the project record

What exists, who owns it, how it is connected, what was done and what is next.
**Update this file with every change that matters** (rules at the end).

Last updated: 2026-12-30

This repository is public: never write passwords, keys or email addresses here.
"The Impulse Gmail" is the project's own Google address. Real values live in
`cloud/.env` on the owner's computer and in Vercel's settings.

## 1. How it all connects

```
 One site on Vercel ◀───────────HTTPS──────────── Desktop app (Windows, Mac, Linux)
   pages: home, /account, /privacy, /admin          chat, simulator, arduino-cli
   server (Impulse Cloud): /v1  /ai  /admin/api        │              │
        │                │            │                │              ▼
        ▼                ▼            │                │      Arduino board (USB)
   Supabase        OpenAI / Anthropic ◀────────────────┤
   accounts          (Impulse's keys) │        (or the person's own key)
   database                           │                │
        ▲                             ▼                ▼
 Google / GitHub sign-in        GitHub Releases: installers and updates
```

- **Sign-in:** app or website › Google or GitHub › Supabase › back to the app
  (`http://127.0.0.1:<port>`) or to the website's `/account/`. Supabase says who
  the person is. One account for the website, the app and the admin console.
- **A download:** website › sign in › `/account/` shows the installers of the
  newest published release on GitHub.
- **An AI request:** app › the server checks the account and credits › OpenAI
  or Anthropic › the answer streams back › the credits used are taken off.
- **With their own key**, the app talks to OpenAI or Anthropic directly: no
  server of ours and no credits.
- **Feedback:** the sign-up card or `/account/` › table `feedback`, always with
  the account › admin console › **Feedback**.
- **The live screen:** `/live/` on a tablet shows stars and people as they come;
  admins steer it from `/live/remote/`. See [LIVE.md](LIVE.md).
- **More credits:** contact form (app, or `/account/`) › admin console ›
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
| Website and server | Vercel, project `impulseide`, `https://impulseide.vercel.app` | Vercel account of `nate1029` (unconfirmed) | checked 2026-12-25: pages, server and database answer |
| Old server | Render, `https://impulse-ide-cloud.onrender.com` | not the Impulse Gmail | checked 2026-12-24; runs an older version, to be shut down |
| Accounts and database | Supabase project `gcsfkxstrqthcocpfugp`, Mumbai, free plan | the Impulse Gmail (told) | checked 2026-12-24 |
| Google sign-in | Google Cloud › Google Auth Platform | the Impulse Gmail (told) | one real account, checked |
| GitHub sign-in | GitHub › Developer settings › OAuth Apps | unknown | one real account, checked |
| Admin of the console | `ADMIN_EMAILS` on the server | the Impulse Gmail | checked 2026-12-24 |
| OpenAI and Anthropic keys | on the server only | unknown | keys valid; **no request made yet on this server** |
| Partner's two websites | Vercel, `impulse-main-website.vercel.app` (preview of the new one) and `impulse-ide.vercel.app` (old, 3D) | the partner | checked 2026-12-24; to be taken down or sent on to the new address |
| Partner's website repository | `github.com/Meet-1010/impulse-main-website`, private | GitHub `Meet-1010` | replaced by `website/` here |
| Partner's repository | `github.com/Meet-1010/Impulse-IDE-v2` | GitHub `Meet-1010` | separate history, old cloud; never merge whole |
| Old cloud server | Google Cloud Run, `impulse-cloud-1008821972739.us-west1.run.app` | unknown | still answers, nobody can sign in; to be shut down |
| Webhook for the live screen | GitHub › `nate1029/ImpulseV2` › Settings › Webhooks | GitHub `nate1029` | checked 2026-12-26: only the event Stars, GitHub's test call got 200 ([LIVE.md](LIVE.md)) |
| Domain | none yet | | |
| Signing certificates | none: Windows and Mac warn on install | | |

## 3. The code

| Folder | What |
|---|---|
| `src/renderer/vibe/` | the chat: everything people see |
| `src/renderer/simulation/` | the simulator |
| `src/main/services/ai/` | the AI, its tools and its Arduino knowledge |
| `src/main/services/` | arduino-cli, uploads, serial, saved chats, updates |
| `src/main/services/cloud/` | sign-in and credits in the app |
| `website/` | the website: public pages, sign-in, downloads, account, admin console; `api/index.js` runs the server |
| `cloud/` | Impulse Cloud, the server: accounts, credits, AI requests, database migrations |
| `.github/workflows/` | `check.yml` tests every pull request; `release.yml` builds and tries the installers |

More: [ARCHITECTURE.md](../ARCHITECTURE.md) (how the code works),
[SUPABASE.md](../cloud/SUPABASE.md) (accounts setup),
[website/README.md](../website/README.md) (putting it online), [RELEASE.md](RELEASE.md),
[BUILD_AND_SIGN.md](BUILD_AND_SIGN.md), [TESTING.md](TESTING.md),
[LIVE.md](LIVE.md) (the live screen), [CHANGELOG.md](../CHANGELOG.md) (what users notice).

## 4. If this changes, change these too

| Change | Also change |
|---|---|
| The site's address | `impulse.cloudUrl` and `homepage` in `package.json`; `website/index.html` (preview image); `README.md`, `PRIVACY.md`, `cloud/SUPABASE.md`, `CHANGELOG.md`, this file. Supabase Site URL and redirect URLs. Google Branding: home page, privacy link, authorized domain. GitHub OAuth app homepage. Then a new app release: **the address is built into the app**, so keep the old one working |
| The site's address or the repository | also the scan codes in `website/src/live/codes.ts` and `REPO` in `cloud/src/stars.js` |
| The Supabase project | `DATABASE_URL` and the three `SUPABASE_` values in Vercel and in `cloud/.env`; the callback address at Google and GitHub |
| A key or password | Vercel and `cloud/.env`, deploy again; then revoke the old one |
| Where releases live | `build.publish` in `package.json`; `website/src/lib/release.ts`; `PRIVACY.md` |
| The installers' file names | `package.json` › `build`; `website/src/lib/release.ts`; `release.yml` |
| The board packages new computers get | `version` in `src/main/services/toolchain.js`, then `npm run knowledge:recipes` and an ESP32 run in the simulator |
| Database tables | a new file in `cloud/migrations/`, never an edit to an old one, with row level security on |

A push to `main` **puts the website and the server online** on Vercel. If the
build fails, the version before it keeps running.

## 5. In progress: the one site

- [x] Vercel project `impulseide`, as in
      [website/README.md](../website/README.md)
- [x] Its address in Supabase (checked) and Google (told) ([SUPABASE.md](../cloud/SUPABASE.md)),
      and as homepage of the GitHub OAuth app
- [ ] Checked with real accounts: Google, GitHub, the admin console, the app
- [ ] Render service suspended, later deleted; the partner's two websites taken
      down or sent on

### The live screen and feedback, once merged

- [x] After the merge (2026-12-25): Vercel's build ran `006_live_feedback.sql` (the tables
      `feedback` and `paper_entry` exist) and `/v1/live` answers
- [x] The partner's account is an admin (they sign in on the website once, then
      admin console › Users › the person › role): the remote needs it
- [x] The webhook for stars, by the owner of the repository, two minutes
      ([LIVE.md](LIVE.md), "Connect GitHub, once"). It replaces `GITHUB_TOKEN`:
      remove that one if it was made
- [ ] After the webhook: star the repository and see the name on `/live/`
- [ ] `/live/` tried on the real tablet and `/live/remote/` on a real phone

## 6. Next

1. Finish section 5. The address is inside the released app: keep it working.
2. Decide the free plan: the live setting is 200 credits every 5 hours
   (admin console › Settings).
3. Install it by hand once on a second Windows computer and on a Mac: sign in,
   build with the AI, upload to a real board. An ESP32 build with the real AI
   has not been repeated since the simulator was fixed.
4. Shut down the old Cloud Run server and its database.
5. Later: a domain (then Google can show "Impulse IDE" instead of the Supabase
   address), signing certificates, a payment provider. Before money comes in,
   check Vercel's terms: the free plan is for non-commercial use.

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
| 2026-12 | Changed: website, server and admin console are one Vercel project on one address. No Render | one host, one address, one sign-in; nothing falls asleep |
| 2026-12 | Changed: problem reports and privacy questions go to `nate1029/ImpulseV2`; deleting an account goes through the contact form | the partner's repository is not where the app lives; an issue is public |
| 2026-12 | The live screen shows the first name of whoever signs up on the website, says so on the sign-up card, and can be switched off on the account page | the partner's decision |
| 2026-12 | People who register on paper are added by hand, in a table of their own (`paper_entry`), and count on the live screen; stars come only from GitHub | they are real people without an account; a star is a star on GitHub |
| 2026-12 | Changed: GitHub tells the server about stars (a signed webhook); the server no longer asks with a token | GitHub now lists who starred only for keys that may change the repository; being told is instant and needs no key |
| 2026-12 | Feedback says whose words it is: their own, suggested by the website, or suggested and changed | a suggested sentence is a weaker answer than an own one |
| 2026-12 | The app's small animations, chosen by the partner; the status is a stack of two lines | still one status, now with what came before |
| 2026-12 | Impulse is presented as "a better way to build with hardware": the programming language for hardware becomes English, so anyone can build, and AI makes it faster. Never "agent" or "AI agent" in anything people or search engines read | too generic; AI assistants repeated the old line |

## 8. What was done

Newest first. Details: `git log` and [CHANGELOG.md](../CHANGELOG.md).

- **2026-12-30** The old line about an agent for Arduino replaced on the website,
  in the README, the About window, the installers' description and the public
  documents. The app's own texts reach people with the next release. Names in the
  code and the internal plans in `docs/` keep the word.
- **2026-12-26** The home page's sign grew taller for ever on Android phones whose
  width is not a whole number (411.43 px): its block had only a minimum height, so
  each drawing made it a little taller. It now has a fixed height, one screen. The
  earlier phone check had used whole widths only; use 411.43 px too.
- **2026-12-26** The website fits phones.
  It scrolled sideways on the privacy page, the live screen and, on phones 320 px
  wide, the home page. The sign now moves above the phone's keyboard while someone
  types, buttons are large enough for a thumb, and the shelf of parts runs at 58
  pictures a second instead of 31 on a slowed-down phone. The admin console fits
  phones too. Checked in Chrome's phone mode at 320, 360, 390 and 750 px, a tablet
  and a desktop size; not in Safari, and not on a real phone.
- **2026-12-26** Version 2.0.0-beta.4 rebuilt with the new simulator, before anyone
  had it: its tag moved to the new commit, still a draft.
- **2026-12-26** GitHub's webhook for stars made on `nate1029/ImpulseV2`: the live
  screen hears about stars from GitHub itself. A real star with its name has not
  been seen yet.
- **2026-12-25** The simulator's buttons and layout reworked: Run and Stop in one
  place, a panel that folds, nothing on top of the circuit, every button in reach
  down to 360 px, the board's lettering fixed. Reasons in
  [chat-mode.md](design/chat-mode.md), "Simulator".
- **2026-12-25** The faster live screen merged (pull request 4) and seen online:
  the pages answer, and a call to `/v1/live/github` without GitHub's signature is
  refused.
- **2026-12-25** The live screen shows people in about a second, not four to
  twenty, and hears about stars from GitHub itself with their names. The remote
  shows whether GitHub is connected and how to do it. Database file `007`.
  Checked with a test database (93 server tests) and in a browser, with calls
  signed and shaped like GitHub's; not yet with GitHub's own.
- **2026-12-25** Version 2.0.0-beta.4 prepared: the partner's logo, animations and
  scrolling chat. Same server as before. Version 2 of the agent is not in it: it
  waits on branch `v2-learning`.
- **2026-12-25** The live screen, its remote and sign-up feedback merged (pull
  request 3) and online. The owner's and the partner's accounts made admins.
- **2026-12-25** A live screen at `/live/` with five designs, its remote at
  `/live/remote/`, feedback while signing up with a page for it in the admin
  console, and new small animations in the app. Database file `006`. Checked with
  a test database and a stand-in for Supabase (96 server tests), in Chrome at
  tablet and phone sizes; not on a real tablet, and not with a GitHub token on the server.
- **2026-12-25** One logo everywhere: the loop with the dot (`website/brand/`) is
  now also the app's icon, the mark in the app's sidebar, the admin console's
  and the one on the page after signing in. The old zigzag is gone. Installed
  copies get the new icon with the next release.
- **2026-12-25** The one site went live at `https://impulseide.vercel.app`. Version
  2.0.0-beta.3, the first public one, released for Windows, Mac and Linux. Not
  yet tried by hand: sign-in and a real AI answer from the installed app.
- **2026-12-24** One site: the partner's website (pull request 1) reviewed and
  merged, and the server moved into its Vercel project, with the admin console.
  Render, Docker and Cloud Run files removed, and with them the preview sign-in,
  the second account page and the second privacy page. Checked with Vercel's own
  build, a test database and stand-ins for Supabase and Anthropic; the server's
  85 tests pass.
- **2026-12-24** Installers for Windows, Mac and Linux are built by GitHub, and
  each is installed there on a clean machine and tried. That found, and fixed:
  the board list could stay old after the ESP32 boards were installed; the Linux
  package lacked libraries of the ESP32 emulator. Also fixed: a download of the
  boards was cut off after 15 minutes, however well it was going.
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
