# TRNV

TRNV (it reads "turn") is a four-track field recorder built around a
speed-adjusting wheel: the reel is the control surface, so playback speed,
direction and scratching are the same gesture. Tracks carry modular tape effects (saturation, hiss, flutter per track
or as a master bus), and sessions can be bounced and shared across devices.

The app is Expo / React Native and runs on iOS, Android and the web from one
codebase.

Design decisions, the detent spec, the accessibility contract and the roadmap
live in [`docs/`](docs/) — read `decisions.md` first. The name changed from
TapeFlow; the Worker, D1 database and storage keys deliberately did not, because
they hold live data.

## History: WRON → GitHub → Cloudflare

This project was generated on **WRON** and exported. The export kept the UI but
pointed every backend call at `wron.ai`: accounts (`lib/wron-auth.js`), session
sync (`lib/wron-db.js`) and the AI/notification helpers (`lib/wron-ai.js`), plus
artwork on WRON's Firebase bucket and a preview-error beacon in `ui/theme.js`.

The migration replaced all of that:

| Before (WRON)                              | Now                                                        |
| ------------------------------------------ | ---------------------------------------------------------- |
| `wron.ai/api/agent/…` auth + database      | `worker/index.js` + D1, same origin (`/api/…`)             |
| `lib/wron-auth.js`                         | `lib/auth.js` (email + password, bearer session tokens)    |
| `lib/wron-db.js`                           | `lib/db.js` (same offline queue, D1-backed transport)      |
| `lib/wron-ai.js`                           | `lib/reminders.js` (device-only local notifications)       |
| Artwork on the WRON Firebase bucket        | `assets/artwork/*.webp`, bundled and served from our origin |
| Preview error beacon to `wron.ai`          | removed; the screen boundary logs to the console           |
| Zip-extraction CI workflow                 | `.github/workflows/deploy-cloudflare.yml`                  |

## Layout

```
worker/index.js        Cloudflare Worker: /api/* routes, then the web build
db/schema.sql          D1 schema (users, auth_sessions, records)
lib/api.js             one fetcher, typed errors
lib/auth.js            sign up / in / out / delete, session on the device
lib/db.js              session rows with an offline write queue
lib/reminders.js       local notification scheduling
store/StudioContext.js studio state; AsyncStorage is the source of truth
screens/, components/  the deck, wheel, DJ mode, back panel, sessions
docs/                  decisions, design language, detents, accessibility, roadmap
dist/                  build output (generated; not committed)
```

Data flow: the studio always writes to the device first. `lib/db.js` mirrors a
session row to D1 when someone is signed in; if nobody is, the write is queued on
the device and flushed after sign-in. Recording never needs an account.

## Run it locally

```bash
npm install

# 1. the API, on http://127.0.0.1:8787
npm run db:local          # create the local D1 tables (safe to re-run)
npm run worker:dev

# 2. the app, pointed at that API
EXPO_PUBLIC_API_BASE=http://127.0.0.1:8787 npx expo start --web
```

`EXPO_PUBLIC_API_BASE` is inlined at build time; leave it unset for the deployed
site, where the API is the same origin as the app.

To preview the production build instead, `npm run preview` builds the web bundle
and serves `dist/` through the Worker.

## Deploy to Cloudflare

Both D1 databases already exist and their ids are committed in `wrangler.jsonc`:
`tapeflow` for production (the `DB` binding) and `tapeflow-previews` for previews
(see [Preview deployments](#preview-deployments)). Nothing has to be created to
deploy from a machine with `npx wrangler login`:

```bash
npm run db:remote   # apply db/schema.sql to tapeflow; safe to re-run
npm run deploy
```

Only a fork or a new Cloudflare account has to make them first:
`npx wrangler d1 create tapeflow` and `npx wrangler d1 create tapeflow-previews`,
then replace the two `database_id` values in `wrangler.jsonc` with the ids they
print.

`npm run deploy` builds the Expo web app into `dist/` and uploads the Worker,
the assets and the `DB` binding. The Worker runs first for every request: `/api/*`
is answered by `worker/index.js`, everything else falls through to `ASSETS`, and
`not_found_handling: single-page-application` makes deep links load the app.

### Continuous deployment

Production is deployed by Cloudflare's **Workers Builds** Git integration, which
builds `main` in Cloudflare and uploads the Worker — that is why the deployed
bundle's build stamp is the commit that was pushed. Its preview builds for other
branches are what the [`previews`](wrangler.jsonc) block configures.

`.github/workflows/deploy-cloudflare.yml` runs the build on every push to `main`
and every pull request (a pull request builds and never deploys). It deploys only
when the repository has these two secrets; without them it stays green and
reports that it skipped, since Workers Builds already ships production. Add them
to hand deploys to Actions instead:

| Secret                  | Where to get it                                             |
| ----------------------- | ----------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | My Profile → API Tokens → "Edit Cloudflare Workers" template |
| `CLOUDFLARE_ACCOUNT_ID` | Workers & Pages → Account ID                                 |

Optionally set the `TRNV_URL` repository variable (e.g.
`https://tapeflow.ai-n.workers.dev` — the Worker keeps its old name, since it is
the live origin); the workflow then smoke-tests `/api/health` after deploying.
The older `TAPEFLOW_URL` variable still works as a fallback.

### Preview deployments

A preview is a throwaway deployment of the Worker plus `dist/`, published under
its own hostname. Previews run against **`tapeflow-previews`**, not the
production `tapeflow` database: `wrangler.jsonc` gives the `previews` block its
own `DB` binding (`d80abfe9-4bca-47b6-ae47-97afd8cb4809`), so a preview can
never read or write real sessions. Its schema is already applied; re-run this
whenever `db/schema.sql` changes (it is safe to repeat):

```bash
npx wrangler d1 execute tapeflow-previews --remote --file=db/schema.sql
```

Deploy a preview (the name defaults to the current git branch, so pass one to be
explicit), then delete it when you are done — Worker and deployments go, the
database and its rows stay:

```bash
npm run build:web                     # previews serve dist/ exactly like production
npx wrangler preview --name my-check  # prints the preview URL
curl -s https://<printed-host>/api/health

npx wrangler preview delete --name my-check
```

Use a fresh name per check (e.g. `preview-check-tapeflow`), and delete it
afterwards so the account does not collect stale previews. Workers Builds also
creates a preview per branch that is not `main`; those fail like any other build
if the `previews` block ever loses its bindings.

## API

All JSON, `Authorization: Bearer <token>` where a session is required. Errors are
`{ ok: false, error, details }` with a matching HTTP status.

| Route               | Body                              | Purpose                        |
| ------------------- | --------------------------------- | ------------------------------ |
| `POST /api/auth/signup`  | `{ email, password, name? }` | create an account, returns token |
| `POST /api/auth/signin`  | `{ email, password }`        | returns token                  |
| `POST /api/auth/signout` | —                            | revokes the token              |
| `POST /api/auth/me`      | —                            | the signed-in user             |
| `POST /api/auth/delete`  | —                            | deletes the account and its rows |
| `POST /api/db`           | `{ op, table, … }`           | `insert` / `update` / `delete` / `list` |
| `GET  /api/health`       | —                            | readiness                      |

Passwords are PBKDF2-SHA256 (100k iterations, per-user salt). Session tokens are
stored only as SHA-256 hashes and expire after 90 days. Row ownership comes from
the token, never from the request body.

## Known gaps after the migration

- **Google and Apple sign-in are removed.** They went through WRON's OAuth
  broker. Restoring them means registering an OAuth client and a callback scheme
  — a separate piece of work, not a flag.
- **The AI helpers are gone** (chat, vision, image generation). Transcription is back, but as one job on a take: the audio is posted to the Worker, which forwards it to whichever speech-to-text service the server is configured with (`ASR_URL`, `ASR_MODEL`, `ASR_API_KEY`), so no provider key ever reaches the browser.
  Nothing in the shipped UI imported them; they needed WRON's provider keys.
- **No privacy policy page.** The Back Panel's link pointed at WRON's policy and
  has been removed. Apple requires a reachable policy before submission.
- **Web recording needs a microphone and https.** In a browser the deck records
  with its own `MediaRecorder` path ([lib/audio/recordTake.js](lib/audio/recordTake.js))
  instead of `expo-audio`, because expo-audio answers every web failure with a
  bare "permission not granted" — the same answer for a page loaded over plain
  http (where `navigator.mediaDevices` does not exist at all), a browser that was
  told "block", and a machine with no input device. The deck now names which of
  those it hit. A page on plain http (for example a phone opening the dev server
  at `http://192.168.x.x:8081`) cannot be given a microphone by any browser: use
  the https deployment or open `localhost`. With no input device at all — most
  cloud VMs, CI runners — the **upload key** in the top bar brings an audio file
  in as a take at the tape head instead, which needs no microphone.
- **`Alert` is shimmed on web.** `react-native-web` ships `Alert` as a no-op, so
  confirmations and errors were silent in a browser. `ui/native-shim.js` now maps
  them to the browser's `alert`/`confirm`, which is what makes "Delete session",
  sign-out and record failures visible on the web.
