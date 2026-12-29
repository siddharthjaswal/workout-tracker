#!/usr/bin/env python3
"""Ask Google Health to tell the relay when food, water, weight, sleep or workouts change. Run by setup.sh:

    HEALTH_KEY=... python3 google.py https://workout-relay.NAME.workers.dev/google

Opens Google's consent page (the account that owns the Cloud project). The access is used once here and not saved.
"""
import glob, http.server, json, os, secrets, sys, urllib.error, urllib.parse, urllib.request, webbrowser

if len(sys.argv) != 2 or not os.environ.get('HEALTH_KEY'): sys.exit(__doc__)
ENDPOINT, KEY = sys.argv[1], os.environ['HEALTH_KEY']
TYPES = ['nutrition-log', 'hydration-log', 'weight', 'sleep', 'exercise']
PORT = 8765
REDIRECT = f'http://127.0.0.1:{PORT}/'
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
files = [json.load(open(f)) for f in glob.glob(os.path.join(root, 'client_secret*.json'))]
cfg = next((f['installed'] for f in files if 'installed' in f), None)
if not cfg: sys.exit('No Desktop client_secret_….json in the project folder. Download it from the Google Cloud console, under Credentials.')
project = cfg['client_id'].split('-')[0]                       # Google wants the project number, which starts the client id


def call(url, data=None, token=None, method=None):
    h = {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'} if token else {}
    body = None if data is None else (json.dumps(data) if token else urllib.parse.urlencode(data)).encode()
    return json.load(urllib.request.urlopen(urllib.request.Request(url, data=body, headers=h, method=method), timeout=60))


state, got = secrets.token_urlsafe(16), {}
url = 'https://accounts.google.com/o/oauth2/v2/auth?' + urllib.parse.urlencode({
    'client_id': cfg['client_id'], 'redirect_uri': REDIRECT, 'response_type': 'code', 'state': state, 'access_type': 'online',
    'scope': 'https://www.googleapis.com/auth/cloud-platform', 'prompt': 'consent'})


class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        if q.get('state', [''])[0] == state: got.update({k: q[k][0] for k in ('code', 'error') if k in q})
        self.send_response(200); self.send_header('Content-Type', 'text/html'); self.end_headers()
        self.wfile.write(b'<h2>Done, go back to the terminal.</h2>' if 'code' in got else b'<h2>Google did not give access. Go back to the terminal.</h2>')
    def log_message(self, *a): pass


srv = http.server.HTTPServer(('127.0.0.1', PORT), H)
print('Opening Google. If nothing opens, paste this address in your browser:\n\n' + url + '\n')
webbrowser.open(url)
while not got: srv.handle_request()
srv.server_close()
if 'code' not in got: sys.exit(f'Google did not give access ({got["error"]}). Run setup.sh again to retry.')

try:
    token = call('https://oauth2.googleapis.com/token', {'code': got['code'], 'client_id': cfg['client_id'], 'client_secret': cfg['client_secret'],
                                                       'redirect_uri': REDIRECT, 'grant_type': 'authorization_code'})['access_token']
    base = f'https://health.googleapis.com/v4/projects/{project}/subscribers'
    sub = {'endpointUri': ENDPOINT, 'endpointAuthorization': {'secret': 'Bearer ' + KEY},
           'subscriberConfigs': [{'dataTypes': TYPES, 'subscriptionCreatePolicy': 'AUTOMATIC'}]}
    old = [s for s in call(base, token=token).get('subscribers', []) if s['name'].endswith('/workout-relay')]
    if old: call(f'{base}/workout-relay?updateMask=endpointUri,endpointAuthorization,subscriberConfigs', sub, token, 'PATCH')
    else: call(f'{base}?subscriberId=workout-relay', sub, token)
    now = next((s for s in call(base, token=token).get('subscribers', []) if s['name'].endswith('/workout-relay')), {})
    print(f'Google will send changes in: {", ".join(t for c in now.get("subscriberConfigs", []) for t in c["dataTypes"])} (state: {now.get("state", "unknown")})')
except urllib.error.HTTPError as e:
    text = e.read().decode(errors='replace')
    try: text = json.loads(text)['error']['message']
    except Exception: pass
    hint = '\nGive your Google account the role "Google Health API Admin" under IAM in the Cloud console, then run setup.sh again.' if e.code == 403 else ''
    sys.exit(f'Google refused ({e.code}): {text}{hint}')
