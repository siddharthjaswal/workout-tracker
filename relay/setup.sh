#!/usr/bin/env bash
# Sets up the sync relay, once, on the Mac:   bash relay/setup.sh
# Safe to run again: it makes new keys and replaces the old ones everywhere (do that when the GitHub token expires).
# Needs node, python3 and gh (signed in), and a free Cloudflare account, which you can create when the browser opens.
set -euo pipefail
cd "$(dirname "$0")"
export WRANGLER_SEND_METRICS=false
wr() { npx --yes wrangler@4 "$@"; }
for t in node npx python3 gh curl openssl; do command -v "$t" >/dev/null || { echo "Missing: $t"; exit 1; }; done
GIST=$(gh gist list -L 50 | grep "Workout tracker data" | awk '{print $1}' | head -1 || true)
[ -n "$GIST" ] || { echo "Can't find the \"Workout tracker data\" gist. Sign in with: gh auth login"; exit 1; }

echo; echo "1 of 4  Cloudflare. Sign in or create a free account in the browser, then allow access."
case "$(wr whoami 2>&1 || true)" in *"logged in"*) echo "Already signed in." ;; *) wr login ;; esac
out=$(mktemp); trap 'rm -f "$out"' EXIT
WRANGLER_OUTPUT_FILE_PATH="$out" wr deploy
URL=$(grep -o 'https://[A-Za-z0-9.-]*\.workers\.dev' "$out" | head -1 || true)
[ -n "$URL" ] || read -rp "Paste the workers.dev address shown above: " URL
URL=${URL%/}
up() { curl -s -o /dev/null --max-time 10 "$URL/"; }
if ! up; then
  echo "Waiting for $URL. A new address can take up to 15 minutes, once."
  n=0; until up; do n=$((n + 1)); [ $n -lt 90 ] || { echo "Still not ready. Run this again in a while."; exit 1; }; sleep 10; done
fi
echo "The relay is online."

HEALTH_KEY=$(openssl rand -hex 24); APP_KEY=$(openssl rand -hex 24)
echo; echo "2 of 4  GitHub token. In the page that opens:"
echo "        - Repository access: Only select repositories, then workout-tracker"
echo "        - Permissions: Actions, Read and write (filled in already)"
echo "        - Generate token, and copy it"
PAGE='https://github.com/settings/personal-access-tokens/new?name=Workout+relay&description=Lets+the+sync+relay+start+the+Google+Health+pull&expires_in=366&actions=write'
open "$PAGE" 2>/dev/null || echo "        $PAGE"
saved=no; case "$(wr secret list 2>/dev/null || true)" in *GITHUB_TOKEN*) saved=yes; echo "        You already saved one. To keep it, just press Enter below." ;; esac
while :; do
  read -rsp "Paste the token here (it stays hidden) and press Enter: " TOKEN; echo
  [ -n "$TOKEN" ] || [ $saved = yes ] || continue
  T="$TOKEN" H="$HEALTH_KEY" A="$APP_KEY" python3 -c 'import json,os; e=os.environ; t=e["T"].strip(); print(json.dumps({**({"GITHUB_TOKEN":t} if t else {}),"HEALTH_KEY":e["H"],"APP_KEY":e["A"]}))' | wr secret bulk
  echo "Starting a test sync..."
  code=000
  for _ in $(seq 1 15); do   # new keys take a few seconds to reach Cloudflare
    code=$(printf 'Authorization: Bearer %s' "$APP_KEY" | curl -s -o "$out" -w '%{http_code}' -X POST -H @- "$URL/sync" || true)
    [ "$code" = 200 ] || [ "$code" = 502 ] && break
    sleep 3
  done
  [ "$code" = 200 ] && break
  if [ "$code" = 502 ]; then echo "GitHub didn't accept that token: $(cat "$out"). Check the two settings above and make a new one."; saved=no
  else echo "The relay isn't answering yet (code $code). Wait a minute and run this again."; exit 1; fi
done
unset TOKEN
echo "It works: GitHub is syncing."

echo; echo "3 of 4  Google. Choose the account that owns the Google Cloud project."
echo "        Google warns that it hasn't verified the app. It's your own app: choose Advanced, then Go to Workout tracker."
HEALTH_KEY="$HEALTH_KEY" python3 google.py "$URL/google"

echo; echo "4 of 4  Telling the app where the relay is (saved in your secret gist)."
U="$URL" A="$APP_KEY" python3 -c 'import json,os; e=os.environ; print(json.dumps({"files":{"relay.json":{"content":json.dumps({"url":e["U"],"key":e["A"]})}}}))' | gh api -X PATCH "gists/$GIST" --input - >/dev/null
echo; echo "Done. Open the app and tap the cloud at the top once. From then on, meals show up by themselves."
