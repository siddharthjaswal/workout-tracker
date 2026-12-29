# Workout Tracker

PWA for a 4-session Upper/Lower dumbbell program: set-by-set logging, form videos, a rest timer, a day-by-day history and a weekly score. Plain HTML, CSS and JavaScript, no build step. Lives at https://siddharthjaswal.github.io/workout-tracker/ and installs from Chrome on Android.

- `index.html`: page skeleton. `app.css`: all styling and colour tokens. `app.js`: logging, history, charts, score, sync.
- `program.js`: the program. Each exercise has a `steps` ladder; the app moves along it when every set reaches the top of the range.
- `icons.svg`, `bodymap.js`, `fonts/`: open source artwork (licences in `licenses/`). `design/artboard.html` shows the logo, colours, type and components.
- `sw.js`, `manifest.webmanifest`, icons: offline shell, install, Android share target. **Bump `CACHE` in `sw.js` on every deploy**, or installed copies keep the old files.
- Weekly score, out of 100: lifting 40, protein 21, calories 14, steps 14, sleep 7, weigh-ins 4 (`SCORE` and `scoreWeek` in `app.js`).
- The log syncs to a secret GitHub gist (`workout.json`) with a gist-scoped token pasted once under Guide and settings (the gear).
- The recovery line on Today compares last night's resting heart rate, heart rate variability, breathing rate and skin temperature with the 28 days before (`SIGNS` in `app.js`). Two or more signs off means go lighter. Zone minutes count towards 150 a week and are not part of the score.
- During a workout the screen stays on (Screen Wake Lock). If you turn it on, a notification shows the next set with **+1 rep** and **Done** buttons and buzzes when the rest is over. The page sends it, so while hidden it plays an inaudible tone to stop Android pausing it (`keepAlive` in app.js); `sw.js` passes the buttons back to the page.
- `relay/`: a small Cloudflare Worker that starts the Google Health pull. Google calls it when you log food, water or weight (or when sleep or a workout arrives), and the app calls it when you open Today (at most every 2 minutes) or tap **Sync now**. Set it up once with `bash relay/setup.sh`; run that again when its GitHub token expires after a year. The app reads the relay's address and key from `relay.json` in the gist.
- `health.json` in the same gist holds watch data (sleep, steps, resting HR, workouts) plus what you log in the Google Health app (weight, food, water), pulled from the Google Health API by `.github/workflows/health.yml` every half hour in the daytime. Food lands as `days[d].food {kcal, protein, carbs, fat, fiber}`, `waterMl` and `meals[]`; the Progress tab compares it with the goals in `FOOD` (app.js). To backfill older data, run it once with a big number: `gh workflow run health.yml -f days=1100`.
- `reviews.json` in the same gist holds the weekly coach notes (`{reviews:[{week, range, title, written, body[], focus[]}]}`, `**bold**` allowed). The Progress tab shows the latest one next to its own computed "What to work on" list.

## Connecting Google Health (one-time, ~10 minutes)

1. **Google Cloud project** at https://console.cloud.google.com → new project (any name).
2. **Enable the API**: APIs & Services → Library → search *Google Health API* → Enable.
3. **OAuth consent screen** (Google Auth Platform → Branding/Audience): External; app name *Workout tracker*; your email as support and developer contact. Under **Audience → Test users** add the Google account that owns the Google Health / Fitbit data.
4. **Data access → Add scopes** — paste these three:
   ```
   https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly
   https://www.googleapis.com/auth/googlehealth.sleep.readonly
   https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly
   https://www.googleapis.com/auth/googlehealth.nutrition.readonly
   ```
5. **Credentials → Create credentials → OAuth client ID → Desktop app**. Download the JSON.
6. **Publish** (Audience → *Publish app*). Unverified is fine for personal use; it only removes the 7-day refresh-token expiry that Testing mode imposes. If Google refuses, leave it in Testing and re-run step 7 whenever the workflow reports `invalid_grant`.
7. On the Mac, in this repo:
   ```bash
   python3 tools/health_auth.py ~/Downloads/client_secret_*.json
   ```
   It opens the consent page, catches the redirect, and stores `GHEALTH_CLIENT_ID`, `GHEALTH_CLIENT_SECRET`, `GHEALTH_REFRESH_TOKEN` as repository secrets.
8. Store the gist ID and token as secrets — never put the ID in the repo, since anyone holding a secret gist's ID can read it:
   ```bash
   gh secret set GIST_ID
   ```
   Then the gist token (same token the app uses, or a new one with only the `gist` scope):
   ```bash
   gh secret set GIST_TOKEN
   ```
9. Run it once and check: `gh workflow run health.yml`, then `gh run watch`. From then on it is scheduled every half hour from 06:47 to 00:17 IST (GitHub starts only 1 to 3 of those a day, so set up the relay too: `bash relay/setup.sh`); the app shows the data under Today, History and Progress.

Secrets never touch the repo contents; the data lands only in your secret gist. If its ID ever leaks, run `tools/rotate_gist.sh` — it copies everything to a new secret gist, updates the secret, and offers to delete the old one; the app re-links by itself.

## Several devices

Every device with the token merges on each sync: the newest version of each session wins and deletions stick (tombstones), so the phone and a laptop can both log.
