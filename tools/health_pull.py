#!/usr/bin/env python3
"""Pull the last N days from the Google Health API and merge them into health.json in the workout gist.

Env: GHEALTH_CLIENT_ID, GHEALTH_CLIENT_SECRET, GHEALTH_REFRESH_TOKEN, GIST_TOKEN, GIST_ID, [DAYS=14]
Stdlib only, so it runs anywhere. Every data type is pulled independently: one failing never blocks the rest.
Field names follow the v4 discovery document (health.googleapis.com/$discovery/rest?version=v4).
"""
import json, os, sys, time, urllib.request, urllib.parse, urllib.error
from datetime import date, datetime, timedelta, timezone

API = 'https://health.googleapis.com/v4/users/me/dataTypes/'
TOKEN_URL = 'https://oauth2.googleapis.com/token'
GIST_FILE = 'health.json'
env = os.environ.get
DAYS = int(env('DAYS', '14'))
today = date.today()
start = today - timedelta(days=DAYS)
errors = []
raw = {}   # DEBUG_RAW=1: raw API replies for the types below go into the (secret) gist, never the public Actions log
DEBUG_TYPES = ('nutrition-log', 'hydration-log')


def http(url, method='GET', body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    for wait in (2, 8, 30, None):   # a long backfill can hit the rate limit: back off and try again
        req = urllib.request.Request(url, data=data, method=method, headers={'Content-Type': 'application/json', **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if wait and e.code in (429, 500, 502, 503, 504): time.sleep(wait); continue
            raise RuntimeError(f'{method} {url.split("?")[0]} -> {e.code}: {e.read().decode()[:300]}') from None


def access_token():
    form = urllib.parse.urlencode({
        'client_id': env('GHEALTH_CLIENT_ID'), 'client_secret': env('GHEALTH_CLIENT_SECRET'),
        'refresh_token': env('GHEALTH_REFRESH_TOKEN'), 'grant_type': 'refresh_token',
    }).encode()
    req = urllib.request.Request(TOKEN_URL, data=form, headers={'Content-Type': 'application/x-www-form-urlencoded'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)['access_token']
    except urllib.error.HTTPError as e:
        sys.exit(f'Token refresh failed ({e.code}): {e.read().decode()[:300]}\n'
                 'If this says invalid_grant the refresh token expired (Testing-mode apps expire after 7 days): run tools/health_auth.py again.')


class Health:
    def __init__(self, tok):
        self.h = {'Authorization': 'Bearer ' + tok}

    def list(self, dtype, flt):
        out, token = [], None
        for _ in range(200):
            q = {'filter': flt, 'pageSize': 1000}
            if token: q['pageToken'] = token
            r = http(API + dtype + '/dataPoints?' + urllib.parse.urlencode(q), headers=self.h)
            if env('DEBUG_RAW') and dtype in DEBUG_TYPES: raw.setdefault(dtype + ' list', []).append(r)
            out += r.get('dataPoints', [])
            token = r.get('nextPageToken')
            if not token: break
        return out

    def daily(self, dtype, d0, d1):
        civil = lambda d: {'date': {'year': d.year, 'month': d.month, 'day': d.day}}
        body = {'range': {'start': civil(d0), 'end': civil(d1)}, 'windowSizeDays': 1, 'pageSize': 1000}
        r = http(API + dtype + '/dataPoints:dailyRollUp', 'POST', body, self.h)
        if env('DEBUG_RAW') and dtype in DEBUG_TYPES: raw[dtype + ' rollup'] = r
        return r.get('rollupDataPoints', [])


    def rollup(self, dtype, t0, t1, seconds):
        body = {'range': {'startTime': t0, 'endTime': t1}, 'windowSize': f'{seconds}s'}
        return http(API + dtype + '/dataPoints:rollUp', 'POST', body, self.h).get('rollupDataPoints', [])


def hr_curve(points, start):
    """Average heart rate for each minute of a workout, and the highest beat in it."""
    per, top = {}, 0
    for p in points:
        v = p.get('heartRate') or {}
        if v.get('beatsPerMinuteAvg') is None: continue
        per[round(ts_minutes(start, p['startTime']))] = round(v['beatsPerMinuteAvg']); top = max(top, v.get('beatsPerMinuteMax') or 0)
    return {'hr': [per.get(i) for i in range(max(per) + 1)], 'maxHr': round(top)} if per else {}


def civil_date(c):
    """CivilDateTime {date:{year,month,day},time:{...}} | {year,month,day} | RFC3339 string -> 'YYYY-MM-DD'."""
    if isinstance(c, dict):
        d = c.get('date', c)
        return f"{d['year']:04d}-{d['month']:02d}-{d['day']:02d}"
    if not c: return None
    try: return datetime.fromisoformat(str(c).replace('Z', '+00:00')).astimezone().date().isoformat()   # UTC -> the user's own day (TZ in health.yml)
    except ValueError: return str(c)[:10]


def num(x):
    if x is None: return None
    try: return int(x)
    except (TypeError, ValueError):
        try: return round(float(x), 1)
        except (TypeError, ValueError): return None


def secs(s):
    try: return float(str(s).rstrip('s'))
    except Exception: return 0.0


def ts_minutes(a, b):
    try: return (datetime.fromisoformat(b.replace('Z', '+00:00')) - datetime.fromisoformat(a.replace('Z', '+00:00'))).total_seconds() / 60
    except Exception: return 0.0


def pull(h):
    days = {}
    day = lambda d: days.setdefault(d, {})
    f = start.isoformat()

    def attempt(label, fn):
        try: fn()
        except Exception as e: errors.append(f'{label}: {e}')

    # ---- daily rollups (exact value fields from the discovery doc)
    def rollup(dtype, key, pick):
        # the API caps each request (14 days for some types), so walk back from today in windows
        span = timedelta(days=14 if dtype in ('heart-rate', 'total-calories', 'active-minutes', 'nutrition-log', 'hydration-log') else 30)
        d1 = today + timedelta(days=1)
        while d1 > start:
            d0 = max(start, d1 - span)
            for p in h.daily(dtype, d0, d1):
                d = civil_date(p.get('civilStartTime'))
                v = pick(p)
                if d and v is not None: day(d)[key] = v
            d1 = d0
    attempt('steps', lambda: rollup('steps', 'steps', lambda p: num((p.get('steps') or {}).get('countSum'))))
    attempt('total-calories', lambda: rollup('total-calories', 'calories', lambda p: num((p.get('totalCalories') or {}).get('kcalSum'))))
    attempt('distance', lambda: rollup('distance', 'distanceKm', lambda p: None if (p.get('distance') or {}).get('millimetersSum') is None else round(int(p['distance']['millimetersSum']) / 1e6, 2)))
    def azm(p):
        z = p.get('activeZoneMinutes')
        if not z: return None
        return sum(int(z.get(k) or 0) for k in ('sumInFatBurnHeartZone', 'sumInCardioHeartZone', 'sumInPeakHeartZone'))
    attempt('active-zone-minutes', lambda: rollup('active-zone-minutes', 'azm', azm))
    def hr(p):
        v = p.get('heartRate')
        if not v: return None
        return {'min': num(v.get('beatsPerMinuteMin')), 'avg': num(v.get('beatsPerMinuteAvg')), 'max': num(v.get('beatsPerMinuteMax'))}
    attempt('heart-rate', lambda: rollup('heart-rate', 'hr', hr))

    # ---- daily summaries: list with the snake_case daily filter; rollup as fallback
    def daily_list(dtype, field, flt_field, key, pick):
        for p in h.list(dtype, f'{flt_field}.date >= "{f}"'):
            v = p.get(field) or {}
            d = civil_date(v.get('date'))
            if d: day(d)[key] = pick(v)
    def resting():
        try:
            daily_list('daily-resting-heart-rate', 'dailyRestingHeartRate', 'daily_resting_heart_rate', 'restingHr', lambda v: num(v.get('beatsPerMinute')))
        except Exception as e:
            errors.append(f'resting-hr list: {e}')
            rollup('daily-resting-heart-rate', 'restingHr', lambda p: num((p.get('restingHeartRatePersonalRange') or {}).get('beatsPerMinuteMin')))
    attempt('resting-hr', resting)
    def hrv():
        try:
            daily_list('daily-heart-rate-variability', 'dailyHeartRateVariability', 'daily_heart_rate_variability', 'hrv',
                       lambda v: {'rmssd': num(v.get('averageHeartRateVariabilityMilliseconds')), 'deepSleepRmssd': num(v.get('deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds')), 'nonRemHr': num(v.get('nonRemHeartRateBeatsPerMinute'))})
        except Exception as e:
            errors.append(f'hrv list: {e}')
            rollup('daily-heart-rate-variability', 'hrv', lambda p: {'rmssd': num((p.get('heartRateVariabilityPersonalRange') or {}).get('averageHeartRateVariabilityMillisecondsMin'))})
    attempt('hrv', hrv)
    def real(x, places):   # Google sends "NaN" as text when it has no baseline yet
        try: x = float(x)
        except (TypeError, ValueError): return None
        return round(x, places) if x == x and abs(x) != float('inf') else None
    # breathing asleep, and how far the night's skin temperature was from the watch's own baseline (its absolute reading means little)
    attempt('breathing', lambda: daily_list('daily-respiratory-rate', 'dailyRespiratoryRate', 'daily_respiratory_rate', 'breath', lambda v: real(v.get('breathsPerMinute'), 1)))
    def skin(v):
        n, b = real(v.get('nightlyTemperatureCelsius'), 3), real(v.get('baselineTemperatureCelsius'), 3)
        return None if n is None or b is None else round(n - b, 2)
    attempt('skin temperature', lambda: daily_list('daily-sleep-temperature-derivations', 'dailySleepTemperatureDerivations', 'daily_sleep_temperature_derivations', 'skinTemp', skin))

    # ---- weight samples
    def weight():
        first = {}   # keep the first weigh-in of each day: the morning one
        for p in h.list('weight', f'weight.sample_time.civil_time >= "{f}"'):
            w = p.get('weight') or {}
            st = w.get('sampleTime') or {}
            d, t = civil_date(st.get('civilTime') or st.get('physicalTime')), str(st.get('physicalTime') or '')
            if d and w.get('weightGrams') is not None and (d not in first or t < first[d]):
                first[d] = t
                day(d)['weightKg'] = round(float(w['weightGrams']) / 1000, 1)
                day(d)['weightSource'] = 'Google Health'
    attempt('weight', weight)

    # ---- food and water logged in the Google Health app (scope googlehealth.nutrition.readonly)
    grams = lambda o: (o or {}).get('gramsSum', (o or {}).get('grams'))
    rnd = lambda x: None if x is None else round(float(x))
    def nutrients(v, g):
        return {(n.get('nutrient') or '').upper(): g(n.get('quantity')) for n in v.get('nutrients') or []}
    def food(p):
        v = p.get('nutritionLog') or {}
        kcal, nut = (v.get('energy') or {}).get('kcalSum'), nutrients(v, grams)
        if not kcal: return None   # days with nothing logged roll up as 0 — leave them empty
        return {'kcal': rnd(kcal), 'protein': rnd(nut.get('PROTEIN')), 'carbs': rnd(grams(v.get('totalCarbohydrate')) or nut.get('CARBOHYDRATES')),
                'fat': rnd(grams(v.get('totalFat'))), 'fiber': rnd(nut.get('DIETARY_FIBER'))}
    attempt('nutrition-log', lambda: rollup('nutrition-log', 'food', food))
    attempt('hydration-log', lambda: rollup('hydration-log', 'waterMl', lambda p: rnd(((p.get('hydrationLog') or {}).get('amountConsumed') or {}).get('millilitersSum')) or None))
    def meals():
        got = {}
        for p in h.list('nutrition-log', f'nutrition_log.interval.civil_start_time >= "{f}"'):
            v = p.get('nutritionLog') or {}
            iv = v.get('interval') or {}
            d = civil_date(iv.get('civilStartTime') or iv.get('startTime'))
            if not d: continue
            got.setdefault(d, []).append({'meal': (v.get('mealType') or '').lower() or None, 'name': v.get('foodDisplayName'),
                                          'kcal': rnd((v.get('energy') or {}).get('kcal')), 'protein': rnd(nutrients(v, grams).get('PROTEIN')),
                                          'at': iv.get('startTime')})
        for d, ms in got.items(): day(d)['meals'] = sorted(ms, key=lambda m: m['at'] or '')
    attempt('nutrition meals', meals)

    # ---- sleep: one record per day, keyed by the morning you woke up
    def sleep():
        got = {}
        for p in h.list('sleep', f'sleep.interval.civil_end_time >= "{f}"'):
            s = p.get('sleep') or {}
            iv = s.get('interval') or {}
            d = civil_date(iv.get('civilEndTime') or iv.get('endTime'))
            if not d: continue
            summ = s.get('summary') or {}
            stages = {}
            for sg in summ.get('stagesSummary') or []:
                stages[(sg.get('type') or '?').lower()] = num(sg.get('minutes'))
            if not stages:
                for sg in s.get('stages') or []:
                    t = (sg.get('type') or '?').lower()
                    stages[t] = round(stages.get(t, 0) + ts_minutes(sg.get('startTime', ''), sg.get('endTime', '')))
            in_bed = num(summ.get('minutesInSleepPeriod')) or round(ts_minutes(iv.get('startTime', ''), iv.get('endTime', '')))
            asleep = num(summ.get('minutesAsleep'))
            if asleep is None: asleep = in_bed - (stages.get('awake') or 0)
            rec = {'start': iv.get('startTime'), 'end': iv.get('endTime'), 'inBedMin': in_bed, 'asleepMin': asleep,
                   'awakeMin': num(summ.get('minutesAwake')), 'toFallAsleepMin': num(summ.get('minutesToFallAsleep')),
                   'stagesMin': stages, 'type': s.get('type')}
            got.setdefault(d, []).append(rec)
        for d, recs in got.items(): day(d)['sleep'] = merge_sleep(recs)
    attempt('sleep', sleep)

    # ---- exercise sessions
    def exercise():
        for p in h.list('exercise', f'exercise.interval.civil_start_time >= "{f}"'):
            e = p.get('exercise') or {}
            iv = e.get('interval') or {}
            d = civil_date(iv.get('civilStartTime') or iv.get('startTime'))
            if not d: continue
            m = e.get('metricsSummary') or {}
            z = m.get('heartRateZoneDurations') or {}
            rec = {'type': e.get('exerciseType'), 'name': e.get('displayName'), 'start': iv.get('startTime'), 'end': iv.get('endTime'),
                   'activeMin': round(secs(e.get('activeDuration')) / 60) if e.get('activeDuration') else None,
                   'avgHr': num(m.get('averageHeartRateBeatsPerMinute')), 'kcal': num(m.get('caloriesKcal')), 'steps': num(m.get('steps')),
                   'azm': num(m.get('activeZoneMinutes')),
                   'distanceKm': None if m.get('distanceMillimeters') is None else round(int(m['distanceMillimeters']) / 1e6, 2),
                   'zonesMin': {k.replace('Time', ''): round(secs(v) / 60) for k, v in z.items()} if z else None,
                   'source': (p.get('dataSource') or {}).get('recordingMethod')}
            if (rec['activeMin'] or 0) >= 10 and rec['type'] not in ('WALKING', 'MOTORCYCLE'):
                attempt('workout heart rate', lambda: rec.update(hr_curve(h.rollup('heart-rate', rec['start'], rec['end'], 60), rec['start'])))
            day(d).setdefault('exercises', []).append(rec)
    attempt('exercise', exercise)

    # ---- where moderate, vigorous and peak start for this person, in beats a minute (Google adjusts them over time)
    def zones():
        for p in h.list('daily-heart-rate-zones', f'daily_heart_rate_zones.date >= "{f}"'):
            v = p.get('dailyHeartRateZones') or {}
            lo = {z.get('heartRateZoneType'): num(z.get('minBeatsPerMinute')) for z in v.get('heartRateZones') or []}
            if lo.get('MODERATE') and civil_date(v.get('date')): day(civil_date(v['date']))['hrZones'] = [lo.get(k) for k in ('MODERATE', 'VIGOROUS', 'PEAK')]
    attempt('heart rate zones', zones)
    # days before the watch come back as zero steps and resting burn: that's no data, not a lazy day
    real = lambda v: v.get('steps') or any(v.get(k) for k in ('sleep', 'hr', 'restingHr', 'weightKg', 'food', 'meals', 'waterMl', 'exercises'))
    return {d: v for d, v in days.items() if real(v)}


def merge_sleep(recs):
    """Woke up and slept again: add the sleeps of one day together. The same sleep from two sources counts once."""
    kept = []
    for r in sorted(recs, key=lambda r: -(r['inBedMin'] or 0)):
        shared = lambda k: ts_minutes(max(r['start'], k['start']), min(r['end'], k['end']))
        if all(shared(k) <= (r['inBedMin'] or 0) / 2 for k in kept): kept.append(r)
    kept.sort(key=lambda r: r['start'])
    if len(kept) == 1: return kept[0]
    total = lambda k: sum(r[k] or 0 for r in kept)
    stages = {}
    for r in kept:
        for k, v in r['stagesMin'].items(): stages[k] = stages.get(k, 0) + (v or 0)
    return {'start': kept[0]['start'], 'end': kept[-1]['end'], 'inBedMin': total('inBedMin'), 'asleepMin': total('asleepMin'),
            'awakeMin': total('awakeMin'), 'toFallAsleepMin': kept[0]['toFallAsleepMin'], 'stagesMin': stages, 'type': kept[0]['type'],
            'parts': [{'start': r['start'], 'end': r['end'], 'asleepMin': r['asleepMin']} for r in kept]}


def gist_get(gid, tok):
    return http(f'https://api.github.com/gists/{gid}', headers={'Authorization': 'Bearer ' + tok, 'Accept': 'application/vnd.github+json'})


def main():
    for k in ('GHEALTH_CLIENT_ID', 'GHEALTH_CLIENT_SECRET', 'GHEALTH_REFRESH_TOKEN', 'GIST_TOKEN', 'GIST_ID'):
        if not env(k): sys.exit(f'missing {k}')
    h = Health(access_token())
    days = pull(h)
    gid, gtok = env('GIST_ID'), env('GIST_TOKEN')
    g = gist_get(gid, gtok)
    existing = {}
    if GIST_FILE in g['files']:
        # never fall back to an empty history here: this file is about to be overwritten
        f = g['files'][GIST_FILE]
        text = f['content']
        if f.get('truncated'):   # GitHub cuts files over 1 MB in this reply
            with urllib.request.urlopen(f['raw_url'], timeout=60) as r: text = r.read().decode()
        existing = json.loads(text or '{}').get('days', {})
    # these are pulled whole, so drop the old copy first: a record that moved to another day must not stay on both
    for k in ('sleep', 'meals', 'exercises'):
        if any(k in v for v in days.values()):
            for d in existing:
                if d >= start.isoformat(): existing[d].pop(k, None)
    for d, v in days.items():
        existing[d] = {**existing.get(d, {}), **v}
    keep = sorted(existing)[-1500:]
    out = {'updated': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'source': 'Google Health API via GitHub Actions',
           'range': [start.isoformat(), today.isoformat()], 'errors': errors, 'days': {d: existing[d] for d in keep}}
    if raw: out['debug'] = raw
    http(f'https://api.github.com/gists/{gid}', 'PATCH', {'files': {GIST_FILE: {'content': json.dumps(out, separators=(',', ':'))}}},
         {'Authorization': 'Bearer ' + gtok, 'Accept': 'application/vnd.github+json'})
    got = sorted(days)
    print(f'pulled {len(days)} day(s): {got[0] if got else "-"} .. {got[-1] if got else "-"}; gist updated')
    for e in errors: print('warning:', e)
    if not days: sys.exit('nothing pulled — check scopes and the Google Health app sync')


if __name__ == '__main__':
    main()
