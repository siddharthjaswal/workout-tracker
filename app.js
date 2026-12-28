/* Workout: one person's upper/lower program, log and progress. No build step, no dependencies. */

/* ---------- Helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const icon = n => `<svg class="i" aria-hidden="true"><use href="icons.svg#${n}"/></svg>`;
const ls = {
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del: k => { try { localStorage.removeItem(k); } catch (e) {} },
};
const loadJSON = (k, fb) => { try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch (e) { return fb; } };
const pad = n => String(n).padStart(2, '0');
const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // local date, not UTC
const noon = d => new Date(d + 'T12:00');
const addDays = (d, n) => { const t = noon(d); t.setDate(t.getDate() + n); return isoDate(t); };
const dayDiff = (a, b) => Math.round((noon(a) - noon(b)) / 864e5);
const hhmm = iso => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = (d, o) => noon(d).toLocaleDateString('en-GB', o);
const niceDate = d => fmtDate(d, { weekday:'short', day:'numeric', month:'short' }).replace(',', '');
const longDate = d => fmtDate(d, { weekday:'long', day:'numeric', month:'long' }).replace(',', '');
const dShort = d => fmtDate(d, { day:'numeric', month:'short' });
const satOf = d => addDays(d, -((noon(d).getDay() + 1) % 7));                 // the training week runs Sat → Fri
const weekRange = () => { const a = satOf(isoDate()); return [a, addDays(a, 6)]; };
const avg = a => { const v = a.filter(x => x != null && !isNaN(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const sum = a => a.reduce((s, x) => s + (x || 0), 0);
const lastN = (n, back = 0) => Array.from({ length:n }, (_, i) => addDays(isoDate(), -i - back));
const fmtMin = m => m == null ? '' : `${Math.floor(m / 60)}h ${pad(Math.round(m % 60))}m`;
const fmtK = n => n == null ? '' : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
const kc = n => Math.round(n).toLocaleString('en-GB');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const mdBold = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const exName = n => n.replace(' — finisher', ' (finisher)');
const wNum = w => w === 'BW' || w === 'BAND' ? 0 : parseFloat(w.slice(2));
const wTxt = w => w === 'BW' ? 'Bodyweight' : w === 'BAND' ? 'Band' : `${w.slice(2)} kg`;
const wPair = w => w === 'BW' ? 'bodyweight' : w === 'BAND' ? 'band' : w.startsWith('2×') ? `${w.slice(2)} kg pair` : `one ${w.slice(2)} kg`;
/* '4 × 8-15 / leg' → {sets:4, lo:8, hi:15}; '3 × max minus 2' → {sets:3} */
const parseSR = sr => { const m = sr.match(/^(\d+)\s*×\s*(\d+)(?:-(\d+))?/); return m ? { sets:+m[1], lo:+m[2], hi:m[3] ? +m[3] : +m[2] } : { sets:+sr[0] || 3 }; };
let toastTimer;
function toast(msg, act) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg;
  if (act) { const b = document.createElement('button'); b.textContent = act[0]; b.onclick = () => { t.hidden = true; act[1](); }; t.appendChild(b); }
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, act ? 12000 : 4000);
}

/* ---------- Data: sessions, extras, weigh-ins, ladder positions ----------
   A session: { date, day, ex:{ name: { s, w, sets, reps, log:[{w, r}], step, note, at, end, part } }, feel, energy, note, upd }
   s = done | mod | fail | skip. `log` has one entry per set; w / sets / reps summarise it (heaviest weight, count, lowest reps)
   so older entries without `log` read the same way. */
const SKEY = 'wt-sessions-v2', XKEY = 'wt-extras-v2', WKEY = 'wt-weights', DKEY = 'wt-deleted', PKEY = 'wt-steps';
let sessions = null, extras = null, weights = null, tombs = null, steps = null;
const S = () => sessions ?? (sessions = loadJSON(SKEY, {}));
const X = () => extras ?? (extras = loadJSON(XKEY, []));
const Wt = () => weights ?? (weights = loadJSON(WKEY, {}));                      // { date: { kg, at } }
const T = () => tombs ?? (tombs = loadJSON(DKEY, {}));                           // deletions leave a dated tombstone so a merge can't resurrect them
const P = () => steps ?? (steps = loadJSON(PKEY, {}));                           // ladder position: { key: { i, at } }
const saveAll = () => [[SKEY, S()], [XKEY, X()], [WKEY, Wt()], [DKEY, T()], [PKEY, P()]].map(([k, v]) => ls.set(k, JSON.stringify(v))).every(Boolean);
const persist = () => { if (!saveAll()) $('#warn').hidden = false; scheduleSync(); };
const skey = (dayId, date) => `${date}|${dayId}`;
const touch = s => { s.upd = new Date().toISOString(); return s; };
const ver = s => s.upd || Object.values(s.ex || {}).map(r => r.at).sort().pop() || '';
const bury = keys => { const t = new Date().toISOString(); keys.forEach(k => T()[k] = t); };
const getSession = (dayId, date, create) => {
  const k = skey(dayId, date);
  if (!S()[k] && create) S()[k] = { date, day:dayId, ex:{}, feel:null, note:'' };
  return S()[k];
};
const good = r => r.s === 'done' || r.s === 'mod';
const lifted = s => Object.values(s.ex).some(good);
const allSessions = () => Object.values(S()).filter(s => DAY_BY_ID[s.day]);
const thisWeekSession = dayId => { const [a, b] = weekRange(); return allSessions().filter(s => s.day === dayId && s.date >= a && s.date <= b && lifted(s)).sort((x, y) => x.date.localeCompare(y.date))[0]; };
/* Exercises can be renamed or swapped between plans, so totals come from what was logged, never less than today's plan. */
function sessionStats(day, s) {
  const st = { done:0, mod:0, fail:0, skip:0 }, rs = Object.values(s.ex), times = [];
  rs.forEach(r => { st[r.s]++; [r.at, r.end].forEach(t => { if (t && isoDate(new Date(t)) === s.date) times.push(t); }); });   // logged later → no clock times
  times.sort();
  return { ...st, good:st.done + st.mod, logged:rs.length, total:Math.max(rs.length, day.ex.length), start:times[0], end:times[times.length - 1],
    complete:rs.length >= day.ex.length && !rs.some(r => r.part) };
}
const spanTxt = st => !st.start ? '' : hhmm(st.start) === hhmm(st.end) ? hhmm(st.start) : `${hhmm(st.start)} to ${hhmm(st.end)}`;
function resultText(r) {
  if (!good(r)) return '';
  if (r.log && r.log.length) {
    const runs = [];
    r.log.forEach(x => { const l = runs[runs.length - 1]; l && l.w === x.w ? l.r.push(x.r) : runs.push({ w:x.w, r:[x.r] }); });
    return runs.map(g => g.r.every(v => v == null) ? `${wTxt(g.w)}, ${plural(g.r.length, 'set')}` : g.r.length > 1 && g.r.every(v => v === g.r[0]) ? `${wTxt(g.w)}, ${g.r.length} × ${g.r[0]}` : `${wTxt(g.w)} × ${g.r.map(v => v ?? '?').join(', ')}`).join('; ');
  }
  return r.reps != null ? `${wTxt(r.w)}, ${r.sets} × ${r.reps}` : `${wTxt(r.w)}, ${plural(r.sets, 'set')}`;
}

/* ---------- Ladders: which step an exercise is on, and when it has earned the next one ---------- */
const lkey = (d, e) => e.ladder || `${d.id}|${e.n}`;
/* The exercise as it stands today: the base plan with the current step's overrides, and one {w, lo, hi} per planned set. */
function cur(d, e) {
  const pos = P()[lkey(d, e)], i = Math.max(0, Math.min(pos ? pos.i : 0, e.steps.length - 1)), st = e.steps[i];
  const sr = st.sr || e.sr, w = st.w || e.w, p = parseSR(sr), lo = p.lo ?? e.lo ?? null, hi = p.hi ?? e.hi ?? null;
  const sets = st.set ? st.set.map(([w, lo, hi]) => ({ w, lo, hi })) : Array.from({ length:p.sets }, () => ({ w, lo, hi }));
  const ws = [...new Set(sets.map(s => s.w))];
  return { d, e, i, st, sr, w, sets, mixed:ws.length > 1, heavy:Math.max(...sets.map(s => wNum(s.w))), hold:st.hold || e.hold, rest:st.rest || e.rest,
    next:e.steps[i + 1] || null, secs:/\ds(\s|$)/.test(sr), pos,
    plan:ws.length > 1 ? `${sets.length} sets, ${ws.map(w => w.slice(2)).join(' then ')} kg` : `${sr.replace('max minus 2', 'max, minus 2')}, ${wPair(w)}` };
}
const counts = (c, r) => {
  const since = c.pos && (c.pos.since ?? c.pos.at);                               // `since` is set by Undo: results from before the mistaken move count again
  return r.date >= PLAN_FROM && (!c.st.from || r.date >= c.st.from) && (!since || (r.at > since && r.date >= isoDate(new Date(since))));
};
/* Every set at the top of its range. On mixed-weight steps only the heavy sets decide. */
function topped(c, r) {
  if (!good(r)) return false;
  if (r.log && r.log.length) return r.log.length >= c.sets.length && c.sets.every((q, j) => (c.mixed && wNum(q.w) < c.heavy) || (q.hi && r.log[j].r != null && r.log[j].r >= q.hi && wNum(r.log[j].w) >= wNum(q.w)));
  const q = c.sets[0];
  return !c.mixed && !!q.hi && r.reps != null && r.reps >= q.hi && r.sets >= c.sets.length && wNum(r.w) >= wNum(q.w);
}
const below = (c, r) => r.s === 'fail' || (good(r) && ((r.sets || 0) < c.sets.length || (r.log ? r.log.some((x, j) => c.sets[j] && ((x.r != null && c.sets[j].lo && x.r < c.sets[j].lo) || wNum(x.w) < wNum(c.sets[j].w))) : (!c.mixed && ((r.reps != null && c.sets[0].lo && r.reps < c.sets[0].lo) || wNum(r.w) < wNum(c.w))))));
/* Newest first: every time this exercise was logged in this session type. */
const entriesOf = (dayId, name, before) => allSessions().filter(s => s.day === dayId && s.ex[name] && (!before || s.date < before)).sort((a, b) => b.date.localeCompare(a.date)).map(s => ({ ...s.ex[name], date:s.date }));
function advice(d, e, entries = entriesOf(d.id, e.n)) {
  const c = cur(d, e), es = entries.filter(r => counts(c, r)), last = es[0];
  if (!last) return { c, kind:'new', txt:c.st.now };
  if (last.s === 'skip') return { c, last, kind:'', txt:'Skipped last time. Do it this time.' };
  if (last.s === 'fail') return { c, last, kind:'warn', txt:'Couldn’t last time. Same weight, fewer reps is fine.' };
  if (topped(c, last)) return c.next ? { c, last, kind:'up', txt:c.next.now } : { c, last, kind:'', txt:'Top of the ladder. Hold it here until there’s a new step.' };
  if (es.slice(0, 3).filter(r => below(c, r)).length >= 2) return { c, last, kind:'warn', txt:'Below the range twice. Step back or drop a dumbbell size.' };
  if ((last.sets || 0) < c.sets.length) return { c, last, kind:'', txt:`Get all ${c.sets.length} sets in.` };
  if (last.reps == null) return { c, last, kind:'', txt:'Log the reps so the app can tell when to move up.' };
  const top = c.sets.find(s => wNum(s.w) === c.heavy) || c.sets[0];
  return { c, last, kind:'', txt:`Aim for ${top.hi || 'max'}${c.secs ? 's' : ''} on every ${c.mixed ? c.heavy + ' kg ' : ''}set.` };
}
const adviceAll = () => DAYS.flatMap(d => d.ex.map(e => advice(d, e)));
function readyList() { const seen = new Set(); return adviceAll().filter(a => a.kind === 'up').filter(a => { const k = lkey(a.c.d, a.c.e); return seen.has(k) ? false : seen.add(k); }); }
function moveStep(d, e, by) {
  const c = cur(d, e), i = Math.max(0, Math.min(e.steps.length - 1, c.i + by));
  P()[lkey(d, e)] = { i, at:new Date().toISOString() };
  return e.steps[i];
}
/* Move steps, then offer to take it back. */
function moveSteps(list, by, say) {
  const before = list.map(([d, e]) => [lkey(d, e), P()[lkey(d, e)]]), st = list.map(([d, e]) => moveStep(d, e, by));
  saved(); renderPage();
  toast(say(st), ['Undo', () => { before.forEach(([k, p]) => P()[k] = { i:p ? p.i : 0, at:new Date().toISOString(), since:p ? p.since ?? p.at : '' }); saved(); renderPage(); }]);
}

/* ---------- Which session is next: the other half of the body from last time, then whichever waited longest ---------- */
const half = id => id.slice(0, 5);
function nextPlan() {
  const [ws, we] = weekRange(), today = isoDate(), order = DAYS.map(d => d.id);
  const done = allSessions().filter(lifted).sort((a, b) => (a.date + ver(a)).localeCompare(b.date + ver(b))), last = done[done.length - 1];
  const when = id => done.filter(s => s.day === id).map(s => s.date).pop() || '';
  const weekDone = [...new Set(done.filter(s => s.date >= ws && s.date <= we).map(s => s.day))], open = order.filter(id => !weekDone.includes(id));
  const best = (ids, after) => ids.slice().sort((a, b) => (after && half(a) === half(after)) - (after && half(b) === half(after)) || when(a).localeCompare(when(b)) || order.indexOf(a) - order.indexOf(b))[0];
  const pick = best(open.length ? open : order, last && last.day);
  return { last, weekDone, pick, then:best(open.filter(id => id !== pick), pick), prev:when(pick), complete:!open.length, daysLeft:dayDiff(we, today) + 1,
    todaySess:allSessions().find(s => s.date === today && Object.keys(s.ex).length) };
}

/* ---------- Watch data (health.json in the gist, pulled by the GitHub Action) ---------- */
const HKEY = 'wt-health';
let healthMem;
const health = () => healthMem === undefined ? (healthMem = loadJSON(HKEY, null)) : healthMem;
const HD = () => (health() || {}).days || {};
const foodOn = d => { const f = HD()[d] && HD()[d].food; return f && f.kcal ? f : null; };
const weightOn = d => { const a = Wt()[d]; if (a && a.kg != null) return +a.kg; const h = HD()[d]; return h && h.weightKg != null ? +h.weightKg : null; };
const weightDays = () => [...new Set([...Object.keys(Wt()), ...Object.keys(HD())])].filter(d => weightOn(d) != null).sort();
/* Trailing 7-day mean of the weigh-ins that exist (daily noise is ±1 kg of water; the average is the real number). */
const weightAvg = (d, min = 1) => { const v = Array.from({ length:7 }, (_, i) => weightOn(addDays(d, -i))).filter(x => x != null); return v.length >= min ? avg(v) : null; };
/* kg per week from a least-squares fit over the last 14 days, once there's enough to mean something */
function weightRate() {
  const today = isoDate(), pts = weightDays().filter(d => d > addDays(today, -15)).map(d => [dayDiff(d, today), weightOn(d)]);
  if (pts.length < 5 || pts[pts.length - 1][0] - pts[0][0] < 9) return null;
  const mx = avg(pts.map(p => p[0])), my = avg(pts.map(p => p[1]));
  return pts.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / pts.reduce((s, [x]) => s + (x - mx) ** 2, 0) * 7;
}
/* Workouts from the watch. Years of them predate this app, so an unlogged strength workout still counts as a lifting day. */
const workoutsOn = d => ((HD()[d] || {}).exercises || []).filter(e => e.activeMin && e.type !== 'MOTORCYCLE');
const watchLift = d => workoutsOn(d).find(e => /STRENGTH|WEIGHTLIFT|CIRCUIT/.test(e.type) && e.activeMin >= 15 && (e.avgHr || 99) >= 70);
const otherWorkout = d => workoutsOn(d).filter(e => !/WALK/.test(e.type) && e.activeMin >= 20).sort((a, b) => b.activeMin - a.activeMin)[0];
const liftWatch = d => ((HD()[d] || {}).exercises || []).filter(e => /strength|weight/i.test(`${e.type} ${e.name}`)).sort((a, b) => (b.activeMin || 0) - (a.activeMin || 0))[0];   // the workout itself, not a stray restart
/* Effort: the watch sorts every minute of a workout into four heart-rate zones. */
const ZONES = [['light', 'Light', 'var(--load-1)'], ['moderate', 'Moderate', 'var(--load-2)'], ['vigorous', 'Vigorous', 'var(--load-3)'], ['peak', 'Peak', 'var(--load)']];
const hardMin = e => e && e.zonesMin ? (e.zonesMin.moderate || 0) + (e.zonesMin.vigorous || 0) + (e.zonesMin.peak || 0) : null;
function usualHard(day, before) { const v = allSessions().filter(s => s.day === day && s.date < before && lifted(s)).map(s => hardMin(liftWatch(s.date))).filter(x => x != null); return v.length > 1 ? Math.round(avg(v)) : null; }
function effortHTML(d, e, day) {
  const h = hardMin(e); if (h == null) return '';
  const z = ZONES.map(([k, n, c]) => ({ n, c, v:e.zonesMin[k] || 0 })), tot = sum(z.map(x => x.v)); if (!tot) return '';
  const u = day && usualHard(day, d), i = HD()[d].exercises.indexOf(e);
  return `<div class="effort"><p><b>${h} min</b> at moderate effort or harder.${u != null ? ` ${DAY_BY_ID[day].tag} usually gets ${u}.` : ''}</p>` +
    `<div class="zbar" aria-hidden="true">${z.filter(x => x.v).map(x => `<i style="flex:${x.v};background:${x.c}"></i>`).join('')}</div>` +
    `<div class="legend">${z.map(x => `<span><i style="background:${x.c}"></i>${x.n} <b>${x.v} min</b></span>`).join('')}</div>` +
    (e.hr && e.hr.length > 4 ? `<div class="chart" data-hr="${d}|${i}"></div>` : '') +
    `<p class="hint">${[e.hr && e.hr.length > 4 && HD()[d].hrZones ? `Dashed lines: moderate starts at ${HD()[d].hrZones[0]} beats a minute, vigorous at ${HD()[d].hrZones[1]}` : '', e.avgHr ? `Average heart rate ${e.avgHr}${e.maxHr ? `, highest ${e.maxHr}` : ''}` : '', e.kcal ? `${kc(e.kcal)} kcal` : '', e.azm ? plural(e.azm, 'zone minute') : ''].filter(Boolean).join('. ')}.</p></div>`;
}
/* Fill the heart-rate charts once their boxes are on the page and have a width. */
function drawHr(root) {
  root.querySelectorAll('[data-hr]').forEach(box => {
    const [d, i] = box.dataset.hr.split('|'), v = HD()[d], e = v.exercises[+i], t0 = new Date(e.start).getTime(), [mod, vig, peak] = v.hrZones || [];
    const zone = b => mod == null ? '' : b >= peak ? 'peak' : b >= vig ? 'vigorous' : b >= mod ? 'moderate' : 'light';
    lineChart(box, { label:'Heart rate through the workout', h:170, color:'var(--load)', end:false, lines:[mod, vig], yFmt:x => String(Math.round(x)),
      rows:e.hr.map((b, m) => { const t = hhmm(new Date(t0 + m * 60000).toISOString()); return { key:t, lab:t, title:t, v:b }; }), tip:r => [[r.v != null ? r.v + ' bpm' : 'No reading', zone(r.v)]] });
  });
}

/* ---------- Targets and the weekly score ---------- */
const STEP_DAY = 10000, STEP_WEEK = 55000, SLEEP_MIN = 420, ZERO_STEPS = 5000, WALK = 8000;
const FOOD = { kcal:1750, protein:120, waterMl:2500 };                            // recalibrated in the weekly review from the weight trend
const SINCE = { food:'2026-11-16', weight:'2026-11-03' };                          // daily logging began here; older entries are one-offs
const SCORE = [
  { id:'lift', name:'Lifting', pts:40, how:'10 for each of the four sessions, by the share of exercises you did' },
  { id:'protein', name:'Protein', pts:21, how:`3 a day at ${FOOD.protein} g, less if you’re short` },
  { id:'kcal', name:'Calories', pts:14, how:`2 for each day fully logged at ${kc(FOOD.kcal + 100)} kcal or less` },
  { id:'steps', name:'Steps', pts:14, how:`All 14 at ${kc(STEP_WEEK)} steps in the week` },
  { id:'sleep', name:'Sleep', pts:7, how:'1 a night at 7 hours asleep, less below that' },
  { id:'weigh', name:'Weigh-ins', pts:4, how:'1 for each morning weigh-in, up to 4' },
];
let scoreMem = {};
function scoreWeek(ws, upto = addDays(ws, 6)) {
  const key = ws + upto; if (scoreMem[key]) return scoreMem[key];
  const H = HD(), all = Array.from({ length:7 }, (_, i) => addDays(ws, i)), days = all.filter(d => d <= upto), we = all[6];
  const firstH = Object.keys(H).sort()[0];
  const best = {};
  allSessions().forEach(s => { if (days.includes(s.date)) best[s.day] = Math.max(best[s.day] || 0, Math.min(1, Object.values(s.ex).filter(good).length / DAY_BY_ID[s.day].ex.length)); });
  const foodDays = Object.keys(H).some(foodOn) ? all.filter(d => d >= SINCE.food).length : 0, hOK = firstH && firstH <= we;
  const raw = {
    lift:[10 * sum(Object.values(best)), 40],
    protein:[sum(days.map(d => foodOn(d) ? 3 * Math.min(1, (foodOn(d).protein || 0) / FOOD.protein) : 0)), 3 * foodDays],
    kcal:[days.filter(d => foodOn(d) && foodOn(d).kcal >= 1300 && foodOn(d).kcal <= FOOD.kcal + 100).length * 2, 2 * foodDays],
    steps:[14 * Math.min(1, sum(days.map(d => H[d] && H[d].steps)) / STEP_WEEK), hOK ? 14 : 0],
    sleep:[sum(days.map(d => { const a = H[d] && H[d].sleep && H[d].sleep.asleepMin; return a ? Math.max(0, Math.min(1, (a - 300) / (SLEEP_MIN - 300))) : 0; })), hOK ? 7 : 0],
    weigh:[Math.min(4, days.filter(d => weightOn(d) != null).length), weightDays().length && SINCE.weight <= we ? 4 : 0],
  };
  const parts = SCORE.map(p => ({ ...p, got:Math.round(raw[p.id][0]), of:raw[p.id][1] })), got = sum(parts.map(p => p.got)), of = sum(parts.map(p => p.of));
  return scoreMem[key] = { ws, parts, got, of, score:of ? Math.round(got / of * 100) : 0, partial:of < 100 };
}
function trainWeeks() {
  const first = allSessions().map(s => s.date).sort()[0], out = [];
  for (let w = satOf(first || isoDate()); w <= weekRange()[0]; w = addDays(w, 7)) out.push(w);
  return out;
}
const stripsHTML = sc => `<div class="strips">${sc.parts.map(p => `<div class="strip"><span>${p.name}</span>` + (p.of
  ? `<span class="track" style="width:${(p.of / 40 * 100).toFixed(1)}%${p.id === 'lift' ? ';--v:var(--load)' : ''}"><i style="width:${p.got / p.of * 100}%"></i></span><span class="pt"><b>${p.got}</b> of ${p.of}</span>`
  : `<span class="hint">not tracked yet</span><span></span>`) + `</div>`).join('')}</div>`;

/* ---------- Drawings: the split dumbbell, dumbbell glyphs, body map ----------
   Each head is a hex cut across the middle: left head = A sessions, right head = B; top half = upper body, bottom half = lower body. */
function headPath(cx, cy, a, b, h, g, top) {
  const y0 = top ? cy - h : cy + h, y1 = top ? cy - g : cy + g;
  return `M${cx - b},${y0}L${cx + b},${y0}L${cx + a},${y1}L${cx - a},${y1}Z`;
}
const weekState = () => {
  const n = nextPlan();
  return DAYS.map(d => { const s = thisWeekSession(d.id), st = s && sessionStats(d, s); return { d, share:st ? Math.min(1, st.good / d.ex.length) : 0, date:s && s.date, next:!s && n.pick === d.id }; });
};
const SLOT = { 'upper-a':[0, true], 'lower-a':[0, false], 'upper-b':[1, true], 'lower-b':[1, false] };
function markSVG(state) {
  return `<svg viewBox="0 0 104 56" aria-hidden="true">` + state.map(x => { const [r, top] = SLOT[x.d.id];
    return `<path d="${headPath(r ? 80 : 24, 28, 20, 11, 24, 4, top)}" fill="${x.share ? 'var(--load)' : 'var(--raised)'}" stroke="${x.share ? 'var(--load)' : 'var(--raised)'}" stroke-width="4" stroke-linejoin="round"/>`; }).join('') + `<rect x="33" y="22" width="38" height="12" rx="4" fill="var(--ink-2)" stroke="var(--bg)" stroke-width="4"/></svg>`;
}
function dumbbellSVG(state) {
  const cx = [78, 266], halves = state.map(x => {
    const [r, top] = SLOT[x.d.id], c = cx[r], p = headPath(c, 92, 69, 43, 80, 7, top), y = top ? 50 : 126, id = 'clip-' + x.d.id, w = 156 * x.share;
    const text = `<text class="n" x="${c}" y="${y}">${esc(x.d.tag)}</text><text class="d" x="${c}" y="${y + 19}">${x.date ? esc(niceDate(x.date)) : x.next ? 'next' : 'to do'}</text>`;
    return `<a href="#${x.d.id}" aria-label="${esc(x.d.tag)}, ${x.date ? 'done ' + longDate(x.date) : x.next ? 'next' : 'not done yet'}"><path class="half" d="${p}"/>` + text +
      (x.share ? `<clipPath id="${id}"><rect class="lit-clip" x="${c - 78}" y="0" width="${w}" height="184"/></clipPath><g class="on" clip-path="url(#${id})"><path class="lit" d="${p}"/>${text}</g>` : '') +
      (x.next ? `<path class="next" d="${headPath(c, 92, 74.5, 46.5, 85, 2.8, top)}"/>` : '') + `</a>`;
  }).join('');
  return `<svg class="dumbbell" viewBox="0 0 344 184" role="group" aria-label="This week’s sessions">${halves}<rect class="bar-h" x="128" y="79" width="88" height="26" rx="7"/></svg>`;
}
/* The weight as a picture: bigger heads for heavier dumbbells, one or two of them. */
function weightGlyph(w) {
  if (w === 'BW') return icon('person-simple');
  if (w === 'BAND') return `<svg class="db" viewBox="0 0 40 26" aria-hidden="true"><rect x="3" y="7" width="34" height="12" rx="6" fill="none" stroke="currentColor" stroke-width="4"/></svg>`;
  const h = { 5:7, 7.5:9.5, 10:12 }[wNum(w)] || 9, one = x => `<g transform="translate(${x} 13)"><rect x="-8" y="-2" width="16" height="4"/>${[-11, 11].map(c => `<path d="M${c - h * .28},${-h}h${h * .56}l${h * .24},${h}l${-h * .24},${h}h${-h * .56}l${-h * .24},${-h}z"/>`).join('')}</g>`;
  return `<svg class="db" viewBox="0 0 ${w[0] === '2' ? 72 : 34} 26" fill="currentColor" aria-hidden="true">${w[0] === '2' ? one(17) + one(55) : one(17)}</svg>`;
}
/* shade: { muscleGroup: css class } */
function bodySVG(shade, label) {
  const cls = {}; Object.entries(shade).forEach(([g, c]) => MUSCLES[g][1].forEach(m => cls[m] = c));
  const side = (rows, dx) => `<g transform="translate(${dx} 0)">${rows.map(([m, ps]) => ps.map(p => `<polygon${cls[m] ? ` class="${cls[m]}"` : ''} points="${p}"/>`).join('')).join('')}</g>`;
  return `<svg class="bodymap" viewBox="0 0 204 200" role="img" aria-label="${esc(label)}">${side(BODY.front, 0)}${side(BODY.back, 104)}</svg>`;
}
const shadeOf = share => share >= .95 ? 'l4' : share >= .6 ? 'l3' : share >= .3 ? 'l2' : share > 0 ? 'l1' : '';
/* Sets per muscle group: a primary muscle counts 1 per set, a helper ½. */
function muscleSets(rows) { const m = {}; rows.forEach(([e, n]) => Object.entries(e.mus).forEach(([g, k]) => m[g] = (m[g] || 0) + n * k)); return m; }
const plannedSets = days => muscleSets(days.flatMap(d => d.ex.map(e => [e, cur(d, e).sets.length])));
const doneSets = ss => muscleSets(ss.flatMap(s => DAY_BY_ID[s.day].ex.filter(e => s.ex[e.n] && good(s.ex[e.n])).map(e => [e, s.ex[e.n].sets || 0])));

/* ---------- Today ---------- */
const stepNote = a => `<b>${esc(exName(a.c.e.n))}</b><span>Next: ${esc(a.c.next.k)}</span>`;
let readyOpen = false;
const mu = a => `data-do="move" data-day="${a.c.d.id}" data-i="${a.c.d.ex.indexOf(a.c.e)}"`;
/* ---------- Recovery: last night against the 28 days before it ----------
   A sign is off when it is worse than usual by 1.5 standard deviations and by at least `floor`, so a very steady stretch doesn't make small changes count. */
const SIGNS = [
  { name:'Resting heart rate', get:v => v.restingHr, bad:1, floor:3, fmt:x => String(Math.round(x)) },
  { name:'Heart rate variability', get:v => v.hrv && v.hrv.rmssd, bad:-1, floor:8, fmt:x => `${Math.round(x)} ms` },
  { name:'Breathing rate', get:v => v.breath, bad:1, floor:1, fmt:x => x.toFixed(1) },
  { name:'Skin temperature', get:v => v.skinTemp, bad:1, floor:.5, rel:true },
];
const signed = (x, n = 1) => { const s = Math.abs(x).toFixed(n); return +s === 0 ? s : (x > 0 ? '+' : '−') + s; };
function recovery(d) {
  const H = HD(), past = Array.from({ length:28 }, (_, i) => H[addDays(d, -i - 1)] || {});
  return SIGNS.map(s => {
    const x = s.get(H[d] || {}), base = past.map(s.get).filter(v => v != null); if (base.length < 10) return null;
    const mean = avg(base), sd = Math.sqrt(sum(base.map(v => (v - mean) ** 2)) / (base.length - 1));
    return { ...s, x:x ?? null, mean, off:x != null && (x - mean) * s.bad >= Math.max(1.5 * sd, s.floor) };
  }).filter(Boolean);
}
let recOpen = false;
function renderRecovery(done) {
  const r = recovery(isoDate()), got = r.filter(s => s.x != null), off = got.filter(s => s.off), box = $('#t-rec');
  if (!r.length) { box.innerHTML = ''; return; }
  if (!got.length) { box.innerHTML = `<p class="hint" style="margin-top:18px">No recovery data for last night yet. It comes in after the watch syncs.</p>`; return; }
  const list = off.map(s => `${s.name.toLowerCase()} is ${s.bad > 0 ? 'higher' : 'lower'}`), what = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0] || '';
  const say = !off.length ? `<b>Recovery looks normal.</b>${done ? '' : ' Train as planned.'}`
    : off.length === 1 ? `<b>Recovery is mostly normal.</b> Your ${what} than usual.${done ? '' : ' Train as planned, and stop early if you feel flat.'}`
    : `<b>Recovery is low today.</b> Your ${what} than usual. ${done ? 'Get to bed early tonight.' : 'Do one set fewer of each exercise, or walk today and lift tomorrow.'}`;
  box.innerHTML = `<details class="rec${off.length ? ' off' : ''}"${recOpen ? ' open' : ''}><summary>${icon(off.length ? 'warning' : 'heartbeat')}<span>${say}</span>${icon('caret-down')}</summary>` +
    `<table><tr><th>Sign</th><th>Last night</th><th>Usual</th></tr>${r.map(s => `<tr><td>${s.name}</td><td>${s.x == null ? 'no data' : `<b${s.off ? ' class="bad"' : ''}>${s.rel ? signed(s.x - s.mean) + '°' : s.fmt(s.x)}</b>`}</td><td>${s.rel ? '0.0°' : s.fmt(s.mean)}</td></tr>`).join('')}</table>` +
    `<p class="hint">Usual is your average over the last 28 days. One sign off is common. Two or more means go lighter.</p></details>`;
  $('details', box).ontoggle = e => { recOpen = e.target.open; };
}
/* Zone minutes: a moderate minute counts once, a vigorous or peak one twice. Worked out by the watch for the whole day, walks included. */
const ZONE_WEEK = 150, zoneMins = days => sum(days.map(d => (HD()[d] || {}).azm)), weekDays = w => Array.from({ length:7 }, (_, i) => addDays(w, i));
function renderToday() {
  const n = nextPlan(), pick = DAY_BY_ID[n.pick], today = isoDate(), running = n.todaySess && !sessionStats(DAY_BY_ID[n.todaySess.day], n.todaySess).complete && n.todaySess;
  const liftedToday = n.todaySess && lifted(n.todaySess);
  let h, sub, btn = `<a class="btn main wide" href="#${pick.id}">Start ${esc(pick.tag)}</a>`;
  const left = `${n.weekDone.length} of 4 done this week, ${plural(n.daysLeft, 'day')} left.`;
  if (running) {
    const d = DAY_BY_ID[running.day], st = sessionStats(d, running);
    h = `${d.tag} in progress`; sub = `${st.logged} of ${st.total} exercises logged${st.start ? ` since ${hhmm(st.start)}` : ''}.`; btn = `<a class="btn main wide" href="#${d.id}">Continue ${esc(d.tag)}</a>`;
  } else if (liftedToday) {
    h = `${DAY_BY_ID[n.todaySess.day].tag} is done`; sub = n.complete ? 'All four sessions done. The week resets on Saturday.' : `Next is ${pick.tag}, tomorrow or the day after. ${left}`; btn = `<a class="btn wide" href="#${pick.id}">Look at ${esc(pick.tag)}</a>`;
  } else if (n.complete) { h = 'All four done'; sub = `The week resets on Saturday with ${pick.tag}. Walk until then.`; btn = `<a class="btn wide" href="#${pick.id}">Look at ${esc(pick.tag)}</a>`; }
  else {
    const gap = n.prev ? dayDiff(today, n.prev) : null;
    h = `${pick.tag} is next`;
    sub = `${pick.title}. ${pick.ex.length} exercises, about ${pick.time}. ${gap == null ? 'First time.' : gap > 9 ? `You last did it ${gap} days ago.` : `Last done ${niceDate(n.prev)}.`} ` + (n.weekDone.length + n.daysLeft < 4 ? 'All four won’t fit before Saturday, so get this one in if you can.' : left);
  }
  $('#t-hero').innerHTML = `<p class="when">${longDate(today)}</p><h1>${esc(h)}</h1><p class="sub">${esc(sub)}</p>${dumbbellSVG(weekState())}${btn}`;

  renderRecovery(!!liftedToday);
  const ready = readyList();
  $('#t-ready').innerHTML = !ready.length ? '' : `<section class="ready"><div class="top"><h2>${ready.length === 1 ? 'One exercise is' : `${ready.length} exercises are`} ready to move up</h2><button class="btn sm main" type="button" data-do="moveall">${ready.length > 1 ? 'Move all' : 'Move up'}</button></div>` +
    `<details${readyOpen ? ' open' : ''}><summary>See which, and move them one by one</summary><ul class="list">${ready.map(a => `<li><div class="grow">${stepNote(a)}</div><button class="btn sm" type="button" ${mu(a)}>Move up</button></li>`).join('')}</ul></details></section>`;
  renderScoreTile(); renderDayMeters(); renderWeightTile();
}
function zoneMeter(ws) {
  if (!Object.values(HD()).some(v => v.azm)) return '';
  const z = zoneMins(weekDays(ws));
  return `<div class="meters zonewk"><div class="meter">${icon('heartbeat')}<span>Zone minutes this week</span><span class="v"><b>${z}</b> of ${ZONE_WEEK}</span><span class="track"><i style="width:${Math.min(100, z / ZONE_WEEK * 100)}%"></i></span></div></div>` +
    `<p class="hint" style="margin-top:8px">${z >= ZONE_WEEK ? 'Goal reached.' : `${ZONE_WEEK - z} to go.`} Minutes with your heart rate up, walks included. Not part of the score.</p>`;
}
function renderScoreTile() {
  const ws = weekRange()[0], sc = scoreWeek(ws), weeks = trainWeeks(), prev = addDays(ws, -7), wd = dayDiff(isoDate(), ws), hasPrev = weeks.includes(prev);
  const same = hasPrev ? scoreWeek(prev, addDays(prev, wd)) : null, diff = same ? sc.got - same.got : 0;
  $('#t-score').innerHTML = `<h2>This week’s score</h2><div class="score-top"><div><div class="score-n">${sc.score}<small>of 100</small></div></div>` +
    `<div class="weeks" aria-label="Score, last ${plural(Math.min(9, weeks.length), 'week')}">${weeks.slice(-9).map(w => { const s = scoreWeek(w); return `<button type="button" class="${w === ws ? 'now' : ''}" data-do="gowk" data-w="${w}" aria-label="Week of ${dShort(w)}: ${s.score}" title="Week of ${dShort(w)}: ${s.score}"><i style="height:${s.score}%"></i></button>`; }).join('')}</div></div>` +
    (same ? `<p class="score-say">${diff === 0 ? 'Level with' : `<b>${Math.abs(diff)} ${diff > 0 ? 'ahead of' : 'behind'}</b>`} last week at this point. Last week ended on ${scoreWeek(prev).score}.</p>` : '') + stripsHTML(sc) + zoneMeter(ws);
}
const updTxt = () => { const u = (health() || {}).updated; return u ? `Updated ${new Date(u).toLocaleString('en-GB', { weekday:'short', hour:'2-digit', minute:'2-digit' }).replace(',', '')}` : ''; };
function renderDayMeters() {
  const t = isoDate(), v = HD()[t] || {}, f = foodOn(t) || {}, box = $('#t-day');
  box.hidden = !Object.keys(HD()).length; if (box.hidden) return;
  const m = (ic, name, val, goal, txt, cap) => `<div class="meter">${icon(ic)}<span>${name}</span><span class="v">${txt}</span><span class="track"><i class="${cap && val > goal ? 'over' : ''}" style="width:${Math.min(100, (val || 0) / goal * 100)}%"></i></span></div>`;
  const left = f.kcal != null ? FOOD.kcal - f.kcal : null, gap = Math.max(0, FOOD.protein - (f.protein || 0)), sl = v.sleep && v.sleep.asleepMin;
  let say;
  if (f.kcal == null) say = 'No food logged yet today. Log meals in Google Health as you eat them.';
  else if (left <= 0) say = `You’re at today’s calorie goal. Still hungry? Buttermilk, cucumber or a clear soup.${gap > 0 ? ` Protein was ${gap} g short, so start tomorrow with it.` : ''}`;
  else if (gap > 20 && left < gap * 8) say = `${gap} g of protein to go with ${kc(left)} kcal left. Whey (120 kcal, 24 g), soya chunks (30 g dry: 105 kcal, 16 g) or Greek yogurt (150 g: 100 kcal, 15 g) fit.`;
  else if (gap > 0) say = `${kc(left)} kcal and ${gap} g of protein left. Build the next meal around protein.`;
  else say = `${kc(left)} kcal left and protein is covered.`;
  box.innerHTML = `<div class="headrow"><div><h2>Today so far</h2><p class="hint" id="t-upd">${esc(pulling ? 'Takes about 30 seconds' : updTxt() + (ls.get(RKEY) ? '' : '. New meals can take hours to show until you set up sync.'))}</p></div><button class="btn sm${pulling ? ' busy' : ''}" type="button" data-do="pull"${pulling ? ' disabled' : ''}>${icon('arrows-clockwise')}${pulling ? 'Syncing' : ls.get(RKEY) ? 'Sync now' : 'Set up sync'}</button></div><div class="meters">` +
    m('fork-knife', 'Calories', f.kcal, FOOD.kcal, `<b>${f.kcal != null ? kc(f.kcal) : 0}</b> of ${kc(FOOD.kcal)}`, true) +
    m('bowl-food', 'Protein', f.protein, FOOD.protein, `<b>${f.protein ?? 0} g</b> of ${FOOD.protein} g`) +
    m('drop', 'Water', v.waterMl, FOOD.waterMl, v.waterMl ? `<b>${(v.waterMl / 1000).toFixed(1)} L</b> of ${FOOD.waterMl / 1000} L` : 'not logged') +
    m('footprints', 'Steps', v.steps, STEP_DAY, v.steps != null ? `<b>${kc(v.steps)}</b> of ${kc(STEP_DAY)}` : 'no data yet') +
    m('moon', v.sleep && v.sleep.parts ? `Sleep, in ${v.sleep.parts.length} parts` : 'Sleep last night', sl, SLEEP_MIN, sl ? `<b>${fmtMin(sl)}</b> of 7h` : 'no data yet') + `</div><p class="nudge">${esc(say)}</p>`;
}
const weighForm = id => { const t = weightOn(isoDate()), ds = weightDays(); return `<form class="weigh" data-weigh><input type="text" inputmode="decimal" id="${id}" aria-label="Today’s weight in kg" value="${t ?? ''}" placeholder="${ds.length ? weightOn(ds[ds.length - 1]).toFixed(1) : '70.0'}"><button class="btn sm" type="submit">${t != null ? 'Update' : 'Save'} today</button></form>`; };
function renderWeightTile() {
  const t = isoDate(), a = weightAvg(t), p = weightAvg(addDays(t, -7)), pts = lastN(42).reverse().map(d => weightAvg(d, 2)), v = pts.filter(x => x != null);
  let spark = '';
  if (v.length > 1) {
    const lo = Math.min(...v) - .15, hi = Math.max(...v) + .15, x = i => 4 + i * 232 / (pts.length - 1), y = k => 48 - (k - lo) / (hi - lo) * 44;
    let d = '', pen = false; pts.forEach((k, i) => { if (k == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(k).toFixed(1)}`; pen = true; });
    const li = pts.reduce((l, k, i) => k != null ? i : l, 0);
    spark = `<svg viewBox="0 0 240 52" preserveAspectRatio="none" role="img" aria-label="7-day average weight over the last six weeks"><path d="${d}" fill="none" stroke="var(--v-aqua)" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
  }
  const diff = a != null && p != null ? a - p : null;
  $('#t-weight').innerHTML = `<div class="headrow"><h2>Weight</h2><a class="hint" href="#progress">See the graph</a></div><div class="wnow"><div><div class="big">${a != null ? a.toFixed(1) : 'No data'}${a != null ? '<small>kg</small>' : ''}</div>` +
    `<p class="hint">${a == null ? 'Weigh in each morning.' : diff == null ? '7-day average' : Math.abs(diff) < .05 ? '7-day average, no change' : `7-day average, ${diff > 0 ? 'up' : 'down'} ${Math.abs(diff).toFixed(1)}`}</p></div>${spark}</div>${weighForm('w-today')}`;
}

/* ---------- Train ---------- */
let trainDay = DAYS[0].id, logDate = isoDate(), openEx = null, drafts = {};
const tday = () => DAY_BY_ID[trainDay], tsess = create => getSession(trainDay, logDate, create);
/* Rows for the set editor: what's logged, then planned sets filled in from last time. */
function draftFor(i) {
  const e = tday().ex[i], c = cur(tday(), e), s = tsess(), r = s && s.ex[e.n], src = JSON.stringify([r || null, c.i]), key = `${logDate}|${trainDay}|${i}`;
  if (drafts[key] && drafts[key].src === src) return drafts[key];
  let rows = [];
  if (r && good(r)) rows = r.log ? r.log.map(x => ({ w:x.w, r:x.r, on:true })) : Array.from({ length:r.sets || 0 }, () => ({ w:r.w, r:r.reps, on:true }));
  if (!r || r.part || !good(r)) {
    const last = entriesOf(trainDay, e.n, logDate).find(x => counts(c, x) && good(x));
    for (let j = rows.length; j < c.sets.length; j++) {
      const q = c.sets[j], l = last && (last.log ? last.log[j] : { w:last.w, r:last.reps });
      rows.push({ w:q.w, r:l && l.r != null && l.w === q.w ? l.r : q.lo, on:false });
    }
  }
  return drafts[key] = { src, rows, note:r ? r.note || '' : '' };
}
const holdTxt = c => c.w === 'BW' ? '' : c.w === 'BAND' ? `Band ${c.hold || ''}` : `${c.hold ? c.hold[0].toUpperCase() + c.hold.slice(1) : c.w[0] === '2' ? 'One in each hand' : 'One dumbbell'}`;
function exHead(i) {
  const e = tday().ex[i], a = advice(tday(), e, entriesOf(trainDay, e.n, logDate)), c = a.c, s = tsess(), r = s && s.ex[e.n];
  const mark = !r ? i + 1 : r.part ? '' : good(r) ? icon('check') : r.s === 'fail' ? icon('hand-palm') : icon('skip-forward');
  const sub = !r ? c.plan : r.part ? `${r.sets} of ${c.sets.length} sets logged` : good(r) ? resultText(r) : r.s === 'fail' ? 'Couldn’t do it' : 'Skipped';
  return { cls:'ex' + (r ? ' ' + (r.part ? 'part' : r.s) : ''), p:r && r.part ? Math.round(r.sets / c.sets.length * 100) : 0,
    html:`<span class="mark">${mark}</span><span class="t"><b>${esc(exName(e.n))}</b><span>${esc(sub)}</span></span><span class="g">${!r && a.kind === 'up' ? `<span class="up" title="Ready to move up">${icon('arrow-fat-up')}</span>` : ''}${weightGlyph(c.mixed ? c.sets[0].w : c.w)}</span>` };
}
function exSets(i) {
  const e = tday().ex[i], c = cur(tday(), e), d = draftFor(i), s = tsess(), r = s && s.ex[e.n], left = d.rows.filter(x => !x.on).length;
  const kinds = e.w === 'BAND' ? ['BAND'] : e.w === 'BW' || e.bw ? ['BW', '1×5', '1×7.5', '1×10'] : ['5', '7.5', '10'].map(k => c.w.slice(0, 2) + k);
  return `<div class="sets">${d.rows.map((x, j) => { const opts = kinds.includes(x.w) ? kinds : [x.w, ...kinds];
    return `<div class="set${x.on ? ' on' : ''}" data-j="${j}"><span aria-hidden="true">${j + 1}</span>` +
    `<select data-ch="w" aria-label="Set ${j + 1} weight"${opts.length < 2 ? ' disabled' : ''}>${opts.map(w => `<option value="${w}"${w === x.w ? ' selected' : ''}>${w === 'BW' ? 'Body' : wTxt(w)}</option>`).join('')}</select>` +
    `<div class="stepper"><button type="button" data-do="less" aria-label="Set ${j + 1}, fewer">${icon('minus')}</button><input type="text" inputmode="numeric" data-ch="r" value="${x.r ?? ''}" placeholder="–" aria-label="Set ${j + 1} ${c.secs ? 'seconds' : 'reps'}"><button type="button" data-do="more" aria-label="Set ${j + 1}, more">${icon('plus')}</button></div>` +
    `<button type="button" class="tick" data-do="tick" aria-pressed="${x.on}" aria-label="Set ${j + 1} done">${icon('check')}</button></div>`; }).join('')}</div>` +
    `<div class="setacts">${left ? `<button class="btn sm" type="button" data-do="logall">${left === d.rows.length ? `Log all ${left} sets` : `Log the other ${left}`}</button>` : ''}<button class="btn sm" type="button" data-do="rest" data-sec="${parseInt(c.rest, 10)}">${icon('timer')}Rest ${c.rest}</button><button class="btn sm quiet" type="button" data-do="addset">${icon('plus')}Set</button>` +
    (r ? `<button class="btn sm quiet" type="button" data-do="undo">Clear</button>` : `<button class="btn sm quiet" type="button" data-do="skip">Skip</button><button class="btn sm quiet" type="button" data-do="fail">Couldn’t</button>`) + `</div>` +
    `<input type="text" data-ch="note" value="${esc(d.note)}" placeholder="Note, if anything felt off" aria-label="Note">`;
}
function exLadder(i) {
  const e = tday().ex[i], a = advice(tday(), e), c = a.c;
  return (a.kind === 'up' ? `<div class="moveup"><b>You topped the range on ${niceDate(a.last.date)}</b><p>Next step, ${esc(c.next.k)}: ${esc(c.next.now)}</p><button class="btn sm main" type="button" ${mu(a)}>${icon('arrow-fat-up')}Move up</button></div>` : '') +
    `<ol class="ladder" aria-label="Ladder">${e.steps.map((s, j) => `<li class="${j < c.i ? 'past' : j === c.i ? 'here' : ''}"${j === c.i ? ' aria-current="step"' : ''}>${esc(s.k)}</li>`).join('')}</ol>` +
    `<div class="ladder-act">${c.next && a.kind !== 'up' ? `<button class="btn sm quiet" type="button" ${mu(a)}>Move up early</button>` : ''}${c.i ? `<button class="btn sm quiet" type="button" data-do="back" data-day="${trainDay}" data-i="${i}">Step back</button>` : ''}</div>`;
}
const ytHTML = ([id, by]) => `<button class="yt" type="button" data-do="video" data-yt="${id}" data-by="${esc(by)}" aria-label="Play the form video by ${esc(by)}"><img loading="lazy" src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt=""><span class="play">${icon('play')}</span></button>`;
function exBody(i) {
  const e = tday().ex[i], c = cur(tday(), e), last = entriesOf(trainDay, e.n, logDate)[0], hold = holdTxt(c);
  const range = c.mixed ? '' : c.sets[0].hi ? `${c.sr}. ` : '';
  return `<p class="now">${esc(c.st.now)}</p><p class="hint">${esc(range)}${hold ? esc(hold) + '. ' : ''}${last ? `Last time, ${niceDate(last.date)}: ${esc(resultText(last) || (last.s === 'fail' ? 'couldn’t' : 'skipped'))}${last.note ? ` (“${esc(last.note)}”)` : ''}${good(last) && !counts(c, last) ? ', on an earlier step' : ''}.` : 'First time.'}</p>` +
    `<div class="x-sets">${exSets(i)}</div><div class="x-ladder">${exLadder(i)}</div><div class="formbox"><p>${esc(e.cue)}</p>${ytHTML(c.st.v || e.v)}</div>`;
}
function renderEx(i) {
  const li = $(`#x${i}`), h = exHead(i), open = openEx === i;
  li.className = h.cls + (open ? ' open' : ''); li.style.setProperty('--p', h.p + '%');
  const btn = li.querySelector('.ex-h'); btn.innerHTML = h.html; btn.setAttribute('aria-expanded', open);
  const b = li.querySelector('.ex-b'); b.hidden = !open;
  if (!open) { b.innerHTML = ''; return; }
  if (!b.firstChild) b.innerHTML = exBody(i); else { b.querySelector('.x-sets').innerHTML = exSets(i); b.querySelector('.x-ladder').innerHTML = exLadder(i); }   // leaves a playing video alone
}
const ENERGY = { low:'Low', ok:'OK', high:'High' }, FEEL = { good:['Good', 'smiley'], ok:['OK', 'smiley-meh'], rough:['Rough', 'smiley-sad'] };
const factsHTML = d => {
  const v = HD()[d] || {}, y = HD()[addDays(d, -1)] || {}, out = [];
  if (v.sleep) out.push(`<span>${icon('moon')}<b>${fmtMin(v.sleep.asleepMin)}</b> asleep</span>`);
  if (v.restingHr) out.push(`<span>${icon('heartbeat')}<b>${v.restingHr}</b> resting</span>`);
  if (y.steps != null) out.push(`<span>${icon('footprints')}<b>${kc(y.steps)}</b> the day before</span>`);
  return out.length ? `<div class="facts">${out.join('')}</div>` : '';
};
function renderTrainHead() {
  const d = tday(), s = tsess(), today = isoDate(), st = s ? sessionStats(d, s) : null, want = {}, plan = plannedSets([d]), got = s ? doneSets([s]) : {};
  Object.keys(plan).forEach(g => want[g] = shadeOf((got[g] || 0) / plan[g]) || 'want');
  const prev = thisWeekSession(d.id);
  $('#tr-head').innerHTML = `<div class="trh"><div><h1>${esc(d.tag)}</h1><p class="sub">${esc(d.title)}. About ${esc(d.time)} with the warm-up and stretch.</p>` +
    `<div class="dateline"><label>${icon('calendar-dots')}${logDate === today ? `Today, ${niceDate(today)}` : niceDate(logDate)}<input type="date" id="log-date" value="${logDate}" max="${today}" aria-label="Date you’re logging for"></label></div></div><div class="map">${bodySVG(want, `Muscles trained in ${d.tag}`)}</div></div>` +
    (logDate !== today ? `<div class="past"><span>Logging for ${longDate(logDate)}</span><button class="btn sm" type="button" data-do="totoday">Back to today</button></div>` : factsHTML(today)) +
    `<div class="pips" role="img" aria-label="${st ? st.logged : 0} of ${d.ex.length} exercises logged">${d.ex.map(e => { const r = s && s.ex[e.n]; return `<i class="${r && !good(r) ? 'no' : ''}" style="--p:${r && good(r) ? (r.part ? Math.round(r.sets / cur(d, e).sets.length * 100) : 100) : 0}%"></i>`; }).join('')}</div>` +
    (!s && prev && logDate === today ? `<p class="hint" style="margin-top:10px">You already did this one on ${niceDate(prev.date)}. Doing it again just logs a second session.</p>` : '') +
    (canNotify && !ls.get(NKEY) && Notification.permission !== 'denied' && logDate === today && !(st && st.complete) ? `<div class="offer"><p><b>See each set in a notification</b>Tick it or add a rep from the lock screen, and get a buzz when the rest is over.</p><button class="btn sm main" type="button" data-do="noteon">Turn on</button><button class="btn sm quiet" type="button" data-do="noteoff">Not now</button></div>` : '') +
    `<div class="pick"><span>Energy before</span>${Object.entries(ENERGY).map(([k, v]) => `<button type="button" data-do="energy" data-k="${k}" aria-pressed="${!!(s && s.energy === k)}">${v}</button>`).join('')}</div>`;
}
function renderTrainEnd() {
  const d = tday(), s = tsess(), st = s && Object.keys(s.ex).length ? sessionStats(d, s) : null, box = $('#tr-end');
  if (!st) { box.innerHTML = ''; return; }
  if (!st.complete) { box.innerHTML = `<div class="row"><button class="btn" type="button" data-do="finish">Finish here, skip the rest</button></div>`; return; }
  const txt = [`${st.good} of ${st.total} exercises done`, st.fail ? `${st.fail} couldn’t` : '', st.skip ? `${st.skip} skipped` : ''].filter(Boolean).join(', ');
  box.innerHTML = `<section class="finish"><h2>${esc(d.tag)} logged</h2><p class="sub">${txt}${st.start ? `, ${spanTxt(st)}` : ''}.</p><div class="pick"><span>How was it?</span>${Object.entries(FEEL).map(([k, [v, ic]]) => `<button type="button" data-do="feel" data-k="${k}" aria-pressed="${s.feel === k}">${icon(ic)}${v}</button>`).join('')}</div>` +
    `<textarea data-ch="snote" placeholder="Anything to remember about this session" aria-label="Session note">${esc(s.note)}</textarea>${effortHTML(logDate, liftWatch(logDate), d.id) || (logDate === isoDate() && ls.get(TKEY) ? '<p class="hint" style="margin-top:14px">Effort and heart rate show here once your watch has synced. Tap Sync now on Today to fetch them.</p>' : '')}</section>`;
  drawHr(box);
}
function renderSeg() {
  $('#tr-seg').innerHTML = DAYS.map(d => `<button type="button" data-do="day" data-k="${d.id}" aria-pressed="${d.id === trainDay}">${(w => w && (w.date !== isoDate() || sessionStats(d, w).complete))(thisWeekSession(d.id)) ? icon('check') : ''}${d.tag}</button>`).join('');
}
function renderTrain() {
  const d = tday(), stepsHTML = l => `<ol class="steps">${l.map(s => `<li>${s}</li>`).join('')}</ol>`;
  renderSeg(); renderTrainHead();
  $('#tr-warm').innerHTML = `<summary>Warm-up<span class="hint">5 min, moving</span></summary>${stepsHTML(d.warm)}`;
  $('#tr-cool').innerHTML = `<summary>Cool-down<span class="hint">5 min, holding still</span></summary>${stepsHTML(d.cool)}`;
  $('#tr-list').innerHTML = d.ex.map((e, i) => `<li class="ex" id="x${i}" data-i="${i}"><button class="ex-h" type="button" data-do="open"></button><div class="ex-b" hidden></div></li>`).join('');
  d.ex.forEach((e, i) => renderEx(i)); renderTrainEnd();
}
/* Write the ticked rows of an exercise to the log. */
function commit(i, over) {
  const e = tday().ex[i], c = cur(tday(), e), d = draftFor(i), on = d.rows.filter(x => x.on), now = new Date().toISOString();
  const s = tsess(true), old = s.ex[e.n], base = { at:old ? old.at : now, end:logDate === isoDate() ? now : undefined, step:c.st.k, note:d.note };
  if (over) s.ex[e.n] = { s:over, w:c.w, sets:0, reps:null, ...base };
  else if (!on.length) delete s.ex[e.n];
  else {
    const reps = on.map(x => x.r).filter(r => r != null), hit = on.length >= c.sets.length && c.sets.every((q, j) => wNum(on[j].w) >= wNum(q.w) && (on[j].r == null || q.lo == null || on[j].r >= q.lo));
    s.ex[e.n] = { s:hit ? 'done' : 'mod', w:on.reduce((a, x) => wNum(x.w) > wNum(a) ? x.w : a, on[0].w), sets:on.length, reps:reps.length ? Math.min(...reps) : null, log:on.map(x => ({ w:x.w, r:x.r })), ...base };
    if (on.length < d.rows.length) s.ex[e.n].part = true;
  }
  const r = s.ex[e.n]; if (r) Object.keys(r).forEach(k => r[k] === undefined && delete r[k]);
  touch(s); dropIfEmpty(s);
  d.src = JSON.stringify([(tsess() || { ex:{} }).ex[e.n] || null, c.i]);          // keep the editor's unticked rows
  saved(); renderEx(i); renderTrainHead(); renderTrainEnd(); renderSeg();
}
function dropIfEmpty(s) { const k = skey(s.day, s.date); if (!Object.keys(s.ex).length && !s.note && !s.feel && !s.energy) { delete S()[k]; bury([k]); } }
function saved() { scoreMem = {}; persist(); renderBar(); notifySet(); }
function openExercise(i, scroll) {
  const was = openEx; openEx = i;
  if (was != null && $(`#x${was}`)) renderEx(was);
  if (i == null) return;
  renderEx(i);
  if (scroll) requestAnimationFrame(() => { const r = $(`#x${i}`).getBoundingClientRect(); scrollBy({ top:r.top - 76, behavior:matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); });
}
const nextOpen = from => { const s = tsess(), n = tday().ex.length; for (let k = 1; k <= n; k++) { const j = (from + k) % n, r = s && s.ex[tday().ex[j].n]; if (!r || r.part) return j; } return null; };
function afterExercise(i) { const j = nextOpen(i); openExercise(j, j != null); if (j == null) requestAnimationFrame(() => $('#tr-end').scrollIntoView({ block:'center', behavior:'smooth' })); }
function goTrain(dayId, date) {
  trainDay = dayId; logDate = date || isoDate(); drafts = {};
  const s = tsess(); openEx = s && Object.keys(s.ex).length ? (sessionStats(tday(), s).complete ? null : nextOpen(-1)) : null;
}

/* ---------- Rest timer ---------- */
let tEnd = 0, tTick = null, ac = null, hum = null;
const audio = () => { if (!ac || ac.state === 'closed') ac = new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume().catch(() => {}); return ac; };
function beep() {
  try { navigator.vibrate && navigator.vibrate([300, 120, 300, 120, 500]); } catch (e) {}
  try {
    const ac = audio();
    [[0, 880], [.3, 880], [.6, 1175]].forEach(([t, hz]) => { const o = ac.createOscillator(), g = ac.createGain(), at = ac.currentTime + t; o.type = 'triangle'; o.connect(g); g.connect(ac.destination); o.frequency.value = hz; g.gain.setValueAtTime(.8, at); g.gain.setValueAtTime(.8, at + .15); g.gain.exponentialRampToValueAtTime(.001, at + .28); o.start(at); o.stop(at + .3); });
  } catch (e) {}
}
function tick() {
  const left = Math.max(0, Math.round((tEnd - Date.now()) / 1000));
  $('#t-left').textContent = left;
  if (left > 0) return;
  clearInterval(tTick); tTick = null; beep(); notifySet(true);
  $('#timer').classList.add('go'); $('#t-left').textContent = 'Go'; $('#t-for').textContent = '';
  setTimeout(() => { if (!tTick) $('#timer').hidden = true; keepAwake(); }, 2500);
}
/* A web page can't sound a timer once the screen is off, so keep the screen on during a workout: from the first set or rest
   until the session is complete, you leave Train, or 10 minutes pass without a touch. Android drops the lock when the app is hidden. */
const AWAKE = 10 * 60000;
let lock = null, locking = false, touched = 0, awakeTimer = null;
function underWay() { const s = logDate === isoDate() && tsess(); return !!s && Object.keys(s.ex).length > 0 && !sessionStats(tday(), s).complete; }
const training = () => page === 'train' && logDate === isoDate() && document.visibilityState === 'visible' && Date.now() - touched < AWAKE && (!!tTick || underWay());
async function keepAwake() {
  clearTimeout(awakeTimer);
  if (!training()) { if (lock) { lock.release().catch(() => {}); lock = null; } return; }
  awakeTimer = setTimeout(keepAwake, Math.max(1000, touched + AWAKE - Date.now() + 50));
  if (lock || locking || !navigator.wakeLock) return;
  locking = true;
  try { const l = await navigator.wakeLock.request('screen'); lock = l; l.addEventListener('release', () => { if (lock === l) lock = null; }); } catch (e) {}   // refused on low battery
  locking = false; if (lock && !training()) keepAwake();
}
document.addEventListener('click', () => { touched = Date.now(); setTimeout(keepAwake); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { touched = Date.now(); keepAwake(); } });
addEventListener('hashchange', () => setTimeout(keepAwake));

function startRest(sec, label) {
  tEnd = Date.now() + sec * 1000;
  const t = $('#timer'); t.hidden = false; t.classList.remove('go'); $('#t-for').textContent = label;
  clearInterval(tTick); tick(); tTick = setInterval(tick, 250); notifySet();
}
$('#t-stop').innerHTML = icon('x');
$('#t-add').addEventListener('click', () => { tEnd = Math.max(tEnd, Date.now()) + 15000; if (!tTick) { $('#timer').classList.remove('go'); tTick = setInterval(tick, 250); } tick(); notifySet(); });
$('#t-stop').addEventListener('click', () => { clearInterval(tTick); tTick = null; $('#timer').hidden = true; notifySet(); });

/* ---------- The next set in a notification: tick it, or add a rep, from the lock screen ----------
   Chrome on Android gives a web notification two buttons and no way to schedule one, so this page has to stay awake to send the
   "Go". While it is hidden during a workout it plays a tone too low and quiet to hear, which stops Android pausing it. */
const NKEY = 'wt-notify', canNotify = 'Notification' in window && 'serviceWorker' in navigator;
const notifyOn = () => canNotify && Notification.permission === 'granted' && ls.get(NKEY) === 'on';
let noteSeq = 0, noteGo = false;
function nextSet() {
  const free = i => draftFor(i).rows.findIndex(r => !r.on);
  let i = openEx, j = i == null ? -1 : free(i);
  if (j < 0) { i = nextOpen(i ?? -1); if (i == null) return null; j = free(i); if (j < 0) return null; }
  const e = tday().ex[i], x = draftFor(i).rows[j];
  return { i, j, e, x, of:draftFor(i).rows.length, secs:cur(tday(), e).secs };
}
async function notifySet(go) {
  noteGo = noteGo || !!go; const my = ++noteSeq;
  if (!canNotify || (!notifyOn() && !go)) return;
  const reg = await navigator.serviceWorker.getRegistration(); if (my !== noteSeq) return;
  const now = noteGo, n = notifyOn() && (underWay() || tTick && logDate === isoDate()) ? nextSet() : null; noteGo = false; keepAlive();
  if (!reg) return;
  if (!n) { (await reg.getNotifications({ tag:'set' })).forEach(x => x.close()); return; }
  const unit = n.secs ? 's' : n.x.r === 1 ? 'rep' : 'reps', amount = n.x.r != null ? `${n.x.r} ${unit}` : ''; n.x.told = true;
  try {
    await reg.showNotification(`${now ? 'Go: s' : 'S'}et ${n.j + 1} of ${n.of}, ${wTxt(n.x.w)}${n.x.r != null ? ` × ${n.x.r}${n.secs ? ' s' : ''}` : ''}`, {
      tag:'set', body:exName(n.e.n) + (tTick ? `\nRest until ${new Date(tEnd).toLocaleTimeString('en-GB')}` : ''), icon:'app-icon-192.png', badge:'badge.png',
      actions:[{ action:'more', title:n.secs ? '+5 s' : '+1 rep' }, { action:'done', title:`Done${amount ? ', ' + amount : ''}` }],
      data:{ day:trainDay, date:logDate, i:n.i, j:n.j, r:n.x.r, w:n.x.w }, ...(now ? { renotify:true, silent:false, vibrate:[300, 120, 300, 120, 500] } : { silent:true }) });
  } catch (e) {}
}
let humTimer = null;
function keepAlive() {
  clearTimeout(humTimer);
  const on = notifyOn() && underWay() && document.visibilityState === 'hidden' && Date.now() - touched < AWAKE;
  if (on && !hum) try { const a = audio(), g = a.createGain(); hum = a.createOscillator(); hum.frequency.value = 20; g.gain.value = .001; hum.connect(g); g.connect(a.destination); hum.start(); } catch (e) { hum = null; }
  if (on) humTimer = setTimeout(keepAlive, Math.max(1000, touched + AWAKE - Date.now() + 50));   // forgotten workout: let the phone sleep
  if (!on && hum) { try { hum.stop(); hum.disconnect(); } catch (e) {} hum = null; }
}
function fromNote(act, k) {
  touched = Date.now(); if (k.date !== isoDate()) return notifySet();
  if (page !== 'train' || trainDay !== k.day || logDate !== k.date) { goTrain(k.day); keepDate = true; history.replaceState(null, '', '#' + k.day); route(); }
  const x = draftFor(k.i).rows[k.j]; if (!x || x.on) return notifySet();   // an old notification
  if (!x.told) { x.r = k.r; x.w = k.w; }                                  // the page was reloaded since
  if (act === 'more') { x.r = (x.r ?? 0) + (cur(tday(), tday().ex[k.i]).secs ? 5 : 1); renderEx(k.i); notifySet(); }
  if (act === 'done') { x.on = true; setDone(k.i); }
}
if (canNotify) navigator.serviceWorker.addEventListener('message', ev => { const m = ev.data || {}; if (!m.set) return; if (ev.ports[0]) ev.ports[0].postMessage('ok'); fromNote(m.set, m.data); });
document.addEventListener('visibilitychange', () => { keepAlive(); setNotify(); });   // permission may have changed in the phone's settings
function setNotify() {
  const el = $('#note-status'), b = $('#note-btn'), blocked = canNotify && Notification.permission === 'denied';
  el.textContent = !canNotify ? 'This browser can’t show notifications.' : blocked ? 'Blocked. Allow notifications for this app in your phone’s settings, then come back.' : notifyOn() ? 'On. It appears after your first set.' : 'Off.';
  el.className = 'sync ' + (notifyOn() ? 'ok' : ''); b.hidden = !canNotify || blocked; b.textContent = notifyOn() ? 'Turn off' : 'Turn on';
}
async function turnNotify(on) {
  if (on && Notification.permission !== 'granted') { const p = await Notification.requestPermission(); if (p === 'default') return; if (p === 'denied') toast('Notifications are blocked. Allow them in your phone’s settings.'); }
  ls.set(NKEY, on && Notification.permission === 'granted' ? 'on' : 'off'); setNotify(); if (page === 'train') renderTrainHead();
  if (notifyOn()) toast(underWay() ? 'On. Your next set is in the notification.' : 'On. It appears after your first set.');
  if (on) notifySet(); else { const reg = await navigator.serviceWorker.getRegistration(); if (reg) (await reg.getNotifications({ tag:'set' })).forEach(x => x.close()); keepAlive(); }
}

/* ---------- History: one tile per day, then the day itself ---------- */
const METRICS = {
  move:['Lift or walk', d => { const v = HD()[d]; return !v ? null : v.steps >= WALK ? 4 : v.steps >= ZERO_STEPS ? 2 : 0; }],
  steps:['Steps', d => { const v = (HD()[d] || {}).steps; return v == null ? null : v >= STEP_DAY ? 4 : v >= WALK ? 3 : v >= ZERO_STEPS ? 2 : v >= 3000 ? 1 : 0; }, ['3k', '5k', '8k', '10k']],
  sleep:['Sleep', d => { const v = ((HD()[d] || {}).sleep || {}).asleepMin; return v == null ? null : v >= 420 ? 4 : v >= 360 ? 3 : v >= 300 ? 2 : 1; }, ['under 5h', '5h', '6h', '7h']],
  protein:['Protein', d => { const f = foodOn(d); return !f || f.protein == null ? null : f.protein >= 108 ? 4 : f.protein >= 90 ? 3 : f.protein >= 60 ? 2 : 1; }, ['under 60 g', '60 g', '90 g', '108 g']],
};
let hMetric = METRICS[ls.get('h-metric')] ? ls.get('h-metric') : 'move', hDay = isoDate(), hAdd = false;
const sessionsOn = d => allSessions().filter(s => s.date === d);
const liftTile = s => { const st = sessionStats(DAY_BY_ID[s.day], s); return `${half(s.day) === 'upper' ? 'up' : 'lo'} ${st.good / st.total >= .85 ? 'full' : 'some'}`; };
function tileInfo(d) {
  const [, fn, th] = METRICS[hMetric], s = sessionsOn(d).filter(lifted)[0], v = HD()[d] || {};
  if (hMetric === 'move' && s) { const st = sessionStats(DAY_BY_ID[s.day], s); return [liftTile(s), `${DAY_BY_ID[s.day].tag}, ${st.good} of ${st.total} exercises`]; }
  const wl = hMetric === 'move' && watchLift(d), ow = hMetric === 'move' && otherWorkout(d);
  if (wl) return ['watch', `${wl.name || 'Strength training'}, ${wl.activeMin} min on the watch`];
  const n = ow ? Math.max(2, fn(d) || 0) : fn(d);
  const say = ow ? `${ow.name || 'Workout'}, ${ow.activeMin} min, ${kc(v.steps || 0)} steps` : hMetric === 'sleep' ? (v.sleep ? fmtMin(v.sleep.asleepMin) + ' asleep' : 'no sleep data') : hMetric === 'protein' ? (foodOn(d) ? foodOn(d).protein + ' g protein' : 'no food logged') : v.steps != null ? kc(v.steps) + ' steps' : 'no data';
  return [n == null ? 'none' : n ? 'a' + n : '', say];
}
/* Every week since the first day of data, not just since this app. */
function tileWeeks() {
  const first = [Object.keys(HD()).sort()[0], trainWeeks()[0]].filter(Boolean).sort()[0], out = [];
  for (let w = satOf(first); w <= weekRange()[0]; w = addDays(w, 7)) out.push(w);
  return out;
}
let hYear = null, tilesDrawn = false;
const yearOf = w => addDays(w, 6).slice(0, 4);                                     // a week belongs to the year its Friday is in
function renderTiles() {
  $('#h-metric').innerHTML = Object.entries(METRICS).map(([k, [l]]) => `<button type="button" data-do="metric" data-k="${k}" aria-pressed="${k === hMetric}">${l}</button>`).join('');
  const weeks = tileWeeks(), scored = new Set(trainWeeks()), today = isoDate(), box = $('#h-tiles'), W = box.clientWidth || 343, keep = tilesDrawn ? box.scrollLeft : null;
  const size = Math.max(W < 560 ? 24 : 22, Math.min(40, Math.floor((W - 38) / weeks.length) - 3));
  const labels = '<span></span>' + ['Sat', '', 'Mon', '', 'Wed', '', 'Fri'].map(l => `<span class="dl">${l}</span>`).join('') + '<span class="dl"></span>'; let out = '', month = '';
  weeks.forEach(w => {
    const fri = addDays(w, 6), m = fmtDate(fri, { month:'short' }), y = yearOf(w);
    out += `<span class="ml" data-w="${w}">${m === month ? '' : m === 'Jan' || !month ? `${m} ${y}` : m}</span>`; month = m;
    for (let i = 0; i < 7; i++) { const d = addDays(w, i), [c, say] = tileInfo(d); out += d > today ? '<span class="tile future"></span>' : `<button type="button" class="tile ${c}" data-do="pick" data-d="${d}" aria-pressed="${d === hDay}" tabindex="${d === hDay ? 0 : -1}" aria-label="${longDate(d)} ${d.slice(0, 4)}: ${esc(say)}" title="${niceDate(d)}: ${esc(say)}"></button>`; }
    out += scored.has(w) ? `<span class="sc" title="Score for the week of ${dShort(w)}">${scoreWeek(w).score}</span>` : '<span class="sc"></span>';
  });
  const sw = (c, t) => `<span><i class="tile ${c}"></i>${t}</span>`, th = METRICS[hMetric][2];
  box.innerHTML = `<div class="tiles" style="--s:${size}px">${labels}${out}</div>`;
  box.scrollLeft = keep ?? box.scrollWidth; tilesDrawn = true;
  $('#h-key').innerHTML = (th ? th.map((t, i) => sw('a' + (i + 1), t)).join('') : sw('up full', 'Upper body') + sw('lo full', 'Lower body') + sw('watch', 'Lifted, from the watch') + sw('a4', '8k steps') + sw('a2', '5k steps or other exercise') + sw('', 'Neither')) + sw('none', 'No data') + `<span>Bottom row: weekly score</span>`;
  renderYears(weeks);
}
function renderYears(weeks = tileWeeks()) {
  const years = [...new Set(weeks.map(yearOf))], y = years.includes(hYear) ? hYear : years[years.length - 1]; hYear = y;
  $('#h-years').hidden = years.length < 2;
  $('#h-years').innerHTML = years.map(k => `<button type="button" data-do="year" data-k="${k}" aria-pressed="${k === y}">${k}</button>`).join('');
  const ds = Object.keys(HD()).filter(d => d.startsWith(y)), lifts = new Set([...ds.filter(watchLift), ...allSessions().filter(s => lifted(s) && s.date.startsWith(y)).map(s => s.date)]).size, st = avg(ds.map(d => HD()[d].steps));
  $('#h-sum').innerHTML = ds.length ? `<b>${plural(lifts, 'lifting day')}</b> in ${y}, and <b>${kc(st || 0)}</b> steps a day on average.` : '';
}
/* Keep the year buttons in step with whatever has been scrolled into view. */
let yearRaf;
$('#h-tiles').addEventListener('scroll', () => { if (yearRaf) return; yearRaf = requestAnimationFrame(() => { yearRaf = 0; if (page !== 'history') return; const box = $('#h-tiles'), size = parseFloat(getComputedStyle(box.firstChild).getPropertyValue('--s')) + 3, weeks = tileWeeks(), i = Math.max(0, Math.min(weeks.length - 1, Math.floor((box.scrollLeft + box.clientWidth * .75 - 33) / size))), y = yearOf(weeks[i]); if (y !== hYear) { hYear = y; renderYears(weeks); } }); }, { passive:true });
function showYear(y) {
  const weeks = tileWeeks(), box = $('#h-tiles'), size = parseFloat(getComputedStyle(box.firstChild).getPropertyValue('--s')) + 3, i = weeks.findIndex(w => yearOf(w) === y), last = weeks.filter(w => yearOf(w) === y).length + i;
  hYear = y; box.scrollLeft = i === 0 ? 0 : Math.min(i * size, last * size + 33 - box.clientWidth > i * size ? i * size : last * size + 33 - box.clientWidth); renderYears(weeks);
}
function sessionBlock(s, n) {
  const day = DAY_BY_ID[s.day], st = sessionStats(day, s), w = liftWatch(s.date), names = [...day.ex.map(e => e.n).filter(n => s.ex[n]), ...Object.keys(s.ex).filter(n => !day.ex.some(e => e.n === n))];
  const meta = [`${st.good} of ${st.total} exercises`, spanTxt(st), w && w.activeMin ? `${w.activeMin} min on the watch${w.avgHr && hardMin(w) == null ? `, average heart rate ${w.avgHr}` : ''}` : '', s.energy ? `energy ${ENERGY[s.energy].toLowerCase()}` : '', s.feel ? `felt ${FEEL[s.feel][0].toLowerCase()}` : ''].filter(Boolean);
  return `<div class="headrow" style="margin-top:14px"><h3>${esc(day.tag)}</h3><span><button class="btn sm" type="button" data-do="edit" data-day="${s.day}" data-d="${s.date}">${icon('pencil-simple')}Edit</button> <button class="btn sm danger" type="button" data-do="delsess" data-k="${skey(s.day, s.date)}" aria-label="Delete this session">${icon('trash')}</button></span></div>` +
    `<p class="hint">${esc(meta.join(', '))}</p>${n ? '' : effortHTML(s.date, w, s.day)}<ul class="res">${names.map(n => { const r = s.ex[n]; return `<li class="${r.s}">${icon(good(r) ? 'check' : r.s === 'fail' ? 'hand-palm' : 'skip-forward')}<span>${esc(exName(n))}</span><span class="r">${esc(resultText(r) || (r.s === 'fail' ? 'couldn’t' : 'skipped'))}</span>${r.note ? `<span class="q">${esc(r.note)}</span>` : ''}</li>`; }).join('')}</ul>${s.note ? `<p class="notetxt">${esc(s.note)}</p>` : ''}`;
}
function renderDay() {
  const d = hDay, v = HD()[d] || {}, ss = sessionsOn(d), f = foodOn(d), xs = X().map((x, i) => ({ ...x, i })).filter(x => x.date === d), t = isoDate();
  const stat = (b, l) => `<div><b>${b}</b>${l}</div>`, stats = [
    v.steps != null && stat(kc(v.steps), 'steps'), v.sleep && stat(fmtMin(v.sleep.asleepMin), v.sleep.parts ? `asleep, in ${v.sleep.parts.length} parts` : 'asleep'), weightOn(d) != null && stat(weightOn(d).toFixed(1) + ' kg', 'weight'),
    v.restingHr && stat(v.restingHr, 'resting heart rate'), v.hrv && v.hrv.rmssd != null && stat(v.hrv.rmssd + ' ms', 'heart rate variability'),
    f && stat(kc(f.kcal), 'kcal eaten'), f && f.protein != null && stat(f.protein + ' g', 'protein'), v.waterMl && stat((v.waterMl / 1000).toFixed(1) + ' L', 'water')].filter(Boolean);
  const walks = (v.exercises || []).filter(e => e.activeMin >= 3 && !(ss.length && e === liftWatch(d)));
  $('#h-day').innerHTML = `<section class="day"><div class="headrow"><h2>${longDate(d)}${d.slice(0, 4) === t.slice(0, 4) ? '' : ' ' + d.slice(0, 4)}</h2><button class="iconbtn" type="button" data-do="pick" data-d="${addDays(d, -1)}" aria-label="Day before">${icon('caret-left')}</button><button class="iconbtn" type="button" data-do="pick" data-d="${addDays(d, 1)}" aria-label="Day after"${d >= t ? ' disabled style="opacity:.3"' : ''}>${icon('caret-right')}</button></div>` +
    (ss.length ? ss.map(sessionBlock).join('') : `<p class="hint">${watchLift(d) ? 'The watch recorded lifting, but no sets were logged.' : 'No lifting session.'}</p>`) +
    walks.map(e => `<p class="facts"><span>${icon(/walk|run|hik/i.test(e.name || e.type) ? 'person-simple-walk' : 'timer')}<b>${esc(e.name || e.type)}</b> ${e.activeMin} min at ${hhmm(e.start)}${/WALK/.test(e.type) && hardMin(e) ? `, ${hardMin(e)} min at moderate effort or harder` : ''}</span></p>${/WALK|MOTOR/.test(e.type) || e.activeMin < 10 ? '' : effortHTML(d, e)}`).join('') +
    xs.map(x => `<div class="headrow" style="margin:10px 0 0"><span><b>${esc(x.type)}</b>${x.dur ? `, ${esc(x.dur)} min` : ''}${x.note ? `<span class="notetxt" style="display:block;margin:0">${esc(x.note)}</span>` : ''}</span><button class="btn sm danger" type="button" data-do="delx" data-i="${x.i}" aria-label="Delete ${esc(x.type)}">${icon('trash')}</button></div>`).join('') +
    (stats.length ? `<div class="stats">${stats.join('')}</div>` : '') +
    (f && (v.meals || []).length ? `<details><summary>What you ate (${v.meals.length})</summary><ul class="meals">${v.meals.map(m => `<li><span>${esc(m.name)}</span><span>${m.kcal} kcal${m.protein != null ? `, ${m.protein} g` : ''}</span></li>`).join('')}</ul></details>` : '') +
    (hAdd ? addForm() : `<div class="row">${ss.length ? '' : `<button class="btn sm" type="button" data-do="add">${icon('calendar-plus')}Add a session or walk</button>`}${ss.length ? `<button class="btn sm quiet" type="button" data-do="add">${icon('plus')}Add a walk or note</button>` : ''}</div>`) + `</section>`;
  drawHr($('#h-day'));
}
const addForm = () => `<div style="margin-top:16px">${sessionsOn(hDay).length ? '' : `<p class="hint">Which session?</p><div class="row" style="margin-top:8px">${DAYS.map(d => `<button class="btn sm" type="button" data-do="edit" data-day="${d.id}" data-d="${hDay}">${d.tag}</button>`).join('')}</div><p class="hint" style="margin-top:16px">Or something else</p>`}` +
  `<form class="addx" data-addx><label>Type<select name="type"><option>Walk / steps</option><option>Stairs</option><option>Rest day</option><option>Other</option></select></label><label>Minutes<input name="dur" type="text" inputmode="numeric" placeholder="45"></label><label class="all">Note<input name="note" type="text" placeholder="Felt fresh"></label><button class="btn main" type="submit">Add</button><button class="btn quiet" type="button" data-do="add">Cancel</button></form></div>`;
function renderList() {
  const byWeek = {}; allSessions().forEach(s => (byWeek[satOf(s.date)] = byWeek[satOf(s.date)] || []).push(s));
  $('#h-list').innerHTML = Object.keys(byWeek).sort().reverse().map(w => `<div class="wk-h"><b>${dShort(w)} to ${dShort(addDays(w, 6))}</b><span>${new Set(byWeek[w].filter(lifted).map(s => s.day)).size} of 4, score ${scoreWeek(w).score}</span></div>` +
    byWeek[w].sort((a, b) => b.date.localeCompare(a.date)).map(s => { const d = DAY_BY_ID[s.day], st = sessionStats(d, s); return `<button class="sess" type="button" data-do="gowday" data-d="${s.date}"><span class="tile ${lifted(s) ? liftTile(s) : 'none'}"></span><span><b>${d.tag}</b><span>${niceDate(s.date)}, ${st.good} of ${st.total}${s.feel ? `, felt ${FEEL[s.feel][0].toLowerCase()}` : ''}</span></span>${icon('caret-right')}</button>`; }).join('')).join('') || '<p class="hint">Nothing logged yet. Start a session from Today.</p>';
}
function renderHistory() { renderTiles(); renderDay(); renderList(); }
function pickDay(d, focus) {
  if (d > isoDate()) return;
  hDay = d; hAdd = false; document.querySelectorAll('#h-tiles button.tile').forEach(b => { const on = b.dataset.d === d; b.setAttribute('aria-pressed', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); }); renderDay();
}
$('#h-tiles').addEventListener('keydown', e => { const by = { ArrowUp:-1, ArrowDown:1, ArrowLeft:-7, ArrowRight:7 }[e.key]; if (by && e.target.dataset.d) { e.preventDefault(); const d = addDays(e.target.dataset.d, by); if ($(`#h-tiles [data-d="${d}"]`)) pickDay(d, true); } });

/* ---------- Charts ---------- */
const vtip = document.createElement('div'); vtip.className = 'vtip'; vtip.hidden = true; document.body.appendChild(vtip);
function showTip(x, y, title, rows) {
  vtip.replaceChildren();
  const t = document.createElement('div'); t.className = 't'; t.textContent = title; vtip.appendChild(t);
  rows.forEach(([val, name, color]) => {
    const r = document.createElement('div'); r.className = 'r';
    if (color) { const i = document.createElement('i'); i.style.background = color; r.append(i); }
    const b = document.createElement('b'); b.textContent = val; const s = document.createElement('span'); s.textContent = name; r.append(b, s); vtip.appendChild(r);
  });
  vtip.hidden = false;
  const w = vtip.offsetWidth, h = vtip.offsetHeight; let left = x + 14, top = y - h - 12;
  if (left + w > innerWidth - 8) left = x - w - 14; if (left < 8) left = 8; if (top < 8) top = y + 18;
  vtip.style.left = left + 'px'; vtip.style.top = top + 'px';
}
const hideTip = () => { vtip.hidden = true; document.querySelectorAll('.vb.on').forEach(b => b.classList.remove('on')); document.querySelectorAll('.xh').forEach(x => x.setAttribute('visibility', 'hidden')); };
addEventListener('scroll', hideTip, { passive:true });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.chart')) hideTip(); });
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };
const svgText = (parent, attrs, txt) => { const t = svgEl('text', attrs, parent); t.textContent = txt; return t; };
const niceStep = raw => [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 2500, 5000, 10000].find(s => s >= raw) || raw;
const noData = (host, txt) => { const p = document.createElement('p'); p.className = 'hint'; p.textContent = txt; host.appendChild(p); };
const frame = (host, W, h, label) => svgEl('svg', { viewBox:`0 0 ${W} ${h}`, width:W, height:h, tabindex:0, role:'img', 'aria-label':label + '. Use left and right arrow keys to read each value.' }, host);
/* Hover, touch and keyboard for every chart: idxAt(svgX) → index, show(i, clientX, clientY). */
function wire(svg, W, n, idxAt, show, anchor, onPick) {
  let cur = null;
  const pick = e => { const b = svg.getBoundingClientRect(), i = idxAt((e.clientX - b.left) * W / b.width); if (i == null || i < 0 || i >= n) { hideTip(); return; } cur = i; show(i, e.clientX, e.clientY); };
  svg.addEventListener('pointermove', pick); svg.addEventListener('pointerdown', pick);
  svg.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') hideTip(); }); svg.addEventListener('blur', hideTip);
  if (onPick) svg.addEventListener('click', () => { if (cur != null) onPick(cur); });
  svg.addEventListener('keydown', e => {
    if (e.key === 'Enter' && onPick && cur != null) return onPick(cur);
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); cur = Math.max(0, Math.min(n - 1, (cur == null ? n : cur) + (e.key === 'ArrowLeft' ? -1 : 1)));
    const b = svg.getBoundingClientRect(), [ax, ay] = anchor(cur); show(cur, b.left + ax * b.width / W, b.top + ay * b.height / svg.viewBox.baseVal.height);
  });
}
function xLabels(svg, n, PW, xAt, y, rows, edge) {
  const k = Math.max(1, Math.ceil(n * 56 / PW));
  for (let i = n - 1; i >= 0; i -= k) { const x = xAt(i), a = i === n - 1 && n > 1 && (edge || PW / n < 40) ? 'end' : edge && i === 0 ? 'start' : 'middle'; svgText(svg, { x:a === 'end' ? x + 6 : a === 'start' ? x - 6 : x, y, 'text-anchor':a }, rows[i].lab || dShort(rows[i].key)); }
}
const gridY = (svg, L, R, W, ys, y, fmt, base) => ys.forEach(v => { svgEl('line', { x1:L, x2:W - R, y1:y(v), y2:y(v), stroke:v === base ? 'var(--v-axis)' : 'var(--v-grid)', 'stroke-width':1, 'shape-rendering':'crispEdges' }, svg); svgText(svg, { x:L - 7, y:y(v) + 4, 'text-anchor':'end' }, fmt(v)); });
const range = (lo, hi, step) => { const o = []; for (let v = lo; v <= hi + 1e-9; v += step) o.push(+v.toFixed(4)); return o; };
/* Columns, optionally stacked. rows: [{key, title, vals:[...]}], series: [{name, color}] (bottom → top). */
function barChart(host, { label, rows, series, target, targetLabel, yStep, yFmt, tip, mark, h = 200, caps, colorOf, onPick, max }) {
  host.replaceChildren();
  const W = Math.max(280, host.clientWidth), L = 42, R = 6, T = 18, lane = mark ? 16 : 0, B = 22 + lane, PH = h - T - B, PW = W - L - R, n = rows.length, band = PW / n, bw = Math.max(2, Math.min(24, band - 2));
  const tot = rows.map(r => sum(r.vals)), yMax = max || Math.max(yStep, Math.ceil(Math.max(target || 0, ...tot) * 1.04 / yStep) * yStep);
  const y = v => T + PH - v / yMax * PH, cx = i => L + band * i + band / 2, svg = frame(host, W, h, label);
  gridY(svg, L, R, W, range(0, yMax, yStep), y, yFmt, 0);
  const groups = rows.map((r, i) => {
    const g = svgEl('g', { class:'vb' }, svg), x0 = cx(i) - bw / 2, segs = r.vals.map((v, k) => ({ v:v || 0, k })).filter(s => s.v > 0); let acc = 0;
    segs.forEach((s, j) => {
      const yb = y(acc) - (j > 0 ? 2 : 0), yt = y(acc + s.v); acc += s.v; const hh = yb - yt; if (hh <= .5) return;     // 2px surface gap between stacked segments
      const fill = colorOf ? colorOf(r) : series[s.k].color, rr = j === segs.length - 1 ? Math.min(4, bw / 2, hh) : 0;     // rounded data end, square at the baseline
      svgEl('path', { d:`M${x0},${yb}V${yt + rr}Q${x0},${yt} ${x0 + rr},${yt}H${x0 + bw - rr}Q${x0 + bw},${yt} ${x0 + bw},${yt + rr}V${yb}Z`, fill }, g);
    });
    if (caps) svgText(g, { x:cx(i), y:y(tot[i]) - 6, 'text-anchor':'middle', class:'end' }, caps(r));
    if (mark && mark(r)) svgEl('circle', { cx:cx(i), cy:T + PH + 11, r:Math.min(4, Math.max(2.5, band / 2 - 1)), fill:'var(--load)' }, g);
    return g;
  });
  if (target) { svgEl('line', { x1:L, x2:W - R, y1:y(target), y2:y(target), stroke:'var(--ink-2)', 'stroke-width':1.5, 'stroke-dasharray':'6 4' }, svg); const t = svgText(svg, { x:W - R, y:y(target) - 5, 'text-anchor':'end', class:'end' }, targetLabel); t.setAttribute('style', 'paint-order:stroke;stroke:var(--bg);stroke-width:4px'); }
  xLabels(svg, n, PW, cx, h - 4, rows);
  wire(svg, W, n, sx => Math.floor((sx - L) / band), (i, x, yy) => { groups.forEach((g, j) => g.classList.toggle('on', j === i)); showTip(x, yy, rows[i].title, tip(rows[i])); }, i => [cx(i), y(tot[i] || 0)], onPick && (i => onPick(rows[i])));
}
/* A line with gaps where data is missing, an end label, and optional dots behind it. rows: [{key, title, v, dot}] */
function lineChart(host, { label, rows, yFmt, tip, h = 176, unit = '', step:forced, endFmt, join, color = 'var(--v-aqua)', end = true, lines = [] }) {
  host.replaceChildren();
  const vals = rows.flatMap(r => [r.v, r.dot]).filter(v => v != null); if (!vals.length) return noData(host, 'No data in this range yet.');
  lines = lines.filter(v => v != null && v <= Math.max(...vals) + 25); vals.push(...lines);
  const W = Math.max(240, host.clientWidth), L = 42, R = 14, T = 22, B = 22, PH = h - T - B, PW = W - L - R, n = rows.length;
  let lo = Math.min(...vals), hi = Math.max(...vals); const step = forced ? forced(hi - lo) : niceStep(Math.max(1, (hi - lo + 4) / 3)), room = forced ? step * .4 : 1;
  lo = Math.floor((lo - room) / step) * step; hi = Math.ceil((hi + room) / step) * step;
  const x = i => n === 1 ? L + PW / 2 : L + i * PW / (n - 1), y = v => T + PH - (v - lo) / (hi - lo) * PH, svg = frame(host, W, h, label);
  gridY(svg, L, R, W, range(lo, hi, step), y, yFmt, lo);
  lines.forEach(v => { svgEl('line', { x1:L, x2:W - R, y1:y(v), y2:y(v), stroke:'var(--ink-2)', 'stroke-width':1.5, 'stroke-dasharray':'6 4' }, svg); });
  rows.forEach((r, i) => { if (r.dot != null) svgEl('circle', { cx:x(i), cy:y(r.dot), r:n > 70 ? 3 : 4, fill:'var(--v-awake)', stroke:'var(--bg)', 'stroke-width':2 }, svg); });
  const dotAt = i => svgEl('circle', { cx:x(i), cy:y(rows[i].v), r:4.5, fill:color, stroke:'var(--bg)', 'stroke-width':2 }, svg);
  let d = '', pen = false;
  rows.forEach((r, i) => { if (r.v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.v).toFixed(1)}`; pen = true; if ((i === 0 || rows[i - 1].v == null) && (i === n - 1 || rows[i + 1].v == null)) dotAt(i); });
  const known = rows.map((r, i) => i).filter(i => rows[i].v != null);
  if (join) known.forEach((i, k) => { if (k && i - known[k - 1] > 1) svgEl('line', { x1:x(known[k - 1]), y1:y(rows[known[k - 1]].v), x2:x(i), y2:y(rows[i].v), stroke:'var(--v-aqua)', 'stroke-width':1.5, 'stroke-dasharray':'3 5', opacity:.7 }, svg); });   // a gap in the data, not a measured line
  svgEl('path', { d, fill:'none', stroke:color, 'stroke-width':2.5, 'stroke-linejoin':'round', 'stroke-linecap':'round' }, svg);
  let li = n - 1; while (li >= 0 && rows[li].v == null) li--;
  if (li >= 0 && end) { dotAt(li); const t = svgText(svg, { x:x(li) > W - 50 ? W - 2 : x(li), y:y(rows[li].v) - 12, 'text-anchor':x(li) > W - 50 ? 'end' : 'middle', class:'end' }, (endFmt || yFmt)(rows[li].v) + unit); t.setAttribute('style', 'paint-order:stroke;stroke:var(--bg);stroke-width:4px'); }
  const xh = svgEl('line', { class:'xh', y1:T, y2:T + PH, stroke:'var(--ink-3)', 'stroke-width':1, visibility:'hidden' }, svg);
  xLabels(svg, n, PW, x, h - 4, rows, true);
  wire(svg, W, n, sx => n === 1 ? 0 : Math.round((sx - L) / (PW / (n - 1))), (i, cx, cy) => { xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible'); showTip(cx, cy, rows[i].title, tip(rows[i])); }, i => [x(i), rows[i].v != null ? y(rows[i].v) : T + PH / 2]);
}

/* ---------- Progress ---------- */
const RANGES = { 28:'4 weeks', 56:'8 weeks', 365:'1 year', all:'All' };
let pgRange = RANGES[ls.get('pg-range')] ? ls.get('pg-range') : '56', pgWeek = null, pgEx = DAYS[0].id;
function pgDates() {
  const today = isoDate(), first = allSessions().map(s => s.date).concat(weightDays()[0] || [], Object.keys(HD()).sort()[0] || []).sort()[0] || addDays(today, -27);
  const from = pgRange === 'all' ? first : [first, addDays(today, 1 - pgRange)].sort()[1], out = [];
  for (let d = from; d <= today; d = addDays(d, 1)) out.push(d);
  return out;
}
/* Long ranges are drawn as weekly or monthly averages; a bar per day would be thinner than a pixel. */
const bucketOf = n => n > 500 ? 'month' : n > 120 ? 'week' : 'day';
function buckets(dates, by = bucketOf(dates.length)) {
  const m = {}; dates.forEach(d => { const k = by === 'month' ? d.slice(0, 7) : by === 'week' ? satOf(d) : d; (m[k] = m[k] || []).push(d); });
  return Object.entries(m).map(([k, days]) => ({ key:days[0], days, by, lab:by === 'month' ? fmtDate(days[0], { month:'short', year:'2-digit' }) : dShort(by === 'week' ? k : days[0]),
    title:by === 'month' ? fmtDate(days[0], { month:'long', year:'numeric' }) : by === 'week' ? `Week of ${dShort(k)} ${k.slice(0, 4)}` : niceDate(days[0]) }));
}
const perDay = by => by === 'day' ? '' : ' a day on average';
/* date → session tags with at least one exercise done */
function liftDates() { const m = {}; allSessions().filter(lifted).forEach(s => (m[s.date] = m[s.date] || []).push(DAY_BY_ID[s.day].tag)); return m; }
function renderWeight(dates) {
  const t = isoDate(), a = weightAvg(t), p = weightAvg(addDays(t, -7)), by = bucketOf(dates.length), rows = by === 'day' ? dates.map(d => ({ key:d, title:niceDate(d), v:weightAvg(d, 2), dot:weightOn(d) })) : buckets(dates, 'month').map(b => ({ ...b, v:avg(b.days.map(weightOn)), n:b.days.filter(d => weightOn(d) != null).length })), rate = weightRate();
  const start = by === 'day' ? dates.find(d => weightAvg(d, 3) != null && d < addDays(t, -6)) : dates.find(d => weightOn(d) != null), first = start && { key:start, v:by === 'day' ? weightAvg(start) : weightOn(start) };
  const ch = v => v == null ? 'n/a' : Math.abs(v) < .05 ? '0.0' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;
  if (!$('#pg-weight').contains(document.activeElement)) $('#pg-weight').innerHTML = (a != null ? `<div class="wfacts"><div><b>${a.toFixed(1)}<small>kg</small></b>7-day average</div><div><b>${ch(p != null ? a - p : null)}<small>kg</small></b>since last week</div>${first ? `<div><b>${ch(a - first.v)}<small>kg</small></b>since ${by === 'day' ? dShort(first.key) : fmtDate(first.key, { month:'short', year:'numeric' })}</div>` : ''}</div>` : '') + weighForm('w-prog') +
    `<div class="legend" style="margin:16px 0 6px"><span><i class="ln" style="background:var(--v-aqua)"></i>${by === 'day' ? '7-day average' : 'Monthly average, dashed where there were no weigh-ins'}</span>${by === 'day' ? '<span><i class="dot" style="background:var(--v-awake)"></i>Weigh-in</span>' : ''}</div>`;
  lineChart($('#ch-weight'), { label:by === 'day' ? 'Body weight: 7-day average and daily weigh-ins' : 'Body weight, monthly average', rows, h:236, join:by !== 'day', step:r => r > 3 ? 1 : .5, yFmt:v => v.toFixed(1), unit:' kg',
    tip:r => by !== 'day' ? [[r.v != null ? r.v.toFixed(1) + ' kg' : 'No weigh-ins', r.v != null ? `average of ${plural(r.n, 'weigh-in')}` : '']] : [[r.v != null ? r.v.toFixed(1) + ' kg' : 'none', '7-day average', 'var(--v-aqua)'], [r.dot != null ? r.dot.toFixed(1) + ' kg' : 'none', 'weigh-in', 'var(--v-awake)']] });
  $('#w-trend').textContent = rate != null ? `Trend over two weeks: ${Math.abs(rate) < .05 ? 'flat' : `${rate > 0 ? 'up' : 'down'} ${Math.abs(rate).toFixed(2)} kg a week`}. The aim is down 0.25 to 0.75.` : 'Not enough weigh-ins in the last two weeks for a trend. It needs 5, spread over 10 days.';
}
/* Days with lifting: weekly for short ranges, monthly for long ones. */
function renderLifts(dates) {
  const by = bucketOf(dates.length) === 'day' ? 'week' : 'month', S7 = new Set(allSessions().filter(lifted).map(s => s.date)), did = d => S7.has(d) || !!watchLift(d);
  const from = by === 'week' ? satOf(dates[0]) : dates[0].slice(0, 7) + '-01', all = []; for (let d = from; d <= dates[dates.length - 1]; d = addDays(d, 1)) all.push(d);
  const rows = buckets(all, by).map(b => ({ ...b, vals:[b.days.filter(did).length] })), best = rows.reduce((a, r) => r.vals[0] >= a.vals[0] ? r : a, rows[0]);
  barChart($('#ch-lifts'), { label:`Lifting days per ${by}`, rows, series:[{ color:'var(--v-yellow)' }], yStep:by === 'week' ? 1 : 5, yFmt:String, h:200, caps:r => r === best && r.vals[0] ? r.vals[0] : '', target:by === 'week' ? 4 : 0, targetLabel:'goal 4', tip:r => [[String(r.vals[0]), r.vals[0] === 1 ? 'lifting day' : 'lifting days']] });
  $('#pg-lifts').textContent = by === 'month' && best.vals[0] ? `Best month: ${best.title}, with ${best.vals[0]}. Days before 13 October 2026 come from the watch.` : `Days with lifting, by week. ${by === 'week' ? 'Pick 1 year or All to see further back.' : ''}`;
}
/* Minutes in each effort zone: one column per workout, or the average workout of each month for long ranges. */
function renderEffort(dates) {
  const day = bucketOf(dates.length) === 'day', w = d => { const e = liftWatch(d) || watchLift(d); return e && e.activeMin >= 15 && hardMin(e) != null ? e : null; }, tags = liftDates(), Z = [...ZONES].reverse(), r0 = v => v == null ? null : Math.round(v);
  const rows = (day ? dates.filter(w).map(d => ({ key:d, days:[d], title:`${tags[d] ? tags[d].join(', ') : 'Lifting'}, ${niceDate(d)}` })) : buckets(dates, 'month').map(b => ({ ...b, days:b.days.filter(w) })))
    .map(r => ({ ...r, vals:Z.map(([k]) => r0(avg(r.days.map(d => w(d).zonesMin[k] || 0))) || 0), hard:r0(avg(r.days.map(d => hardMin(w(d))))), hr:r0(avg(r.days.map(d => w(d).avgHr).filter(Boolean))) }));
  const some = rows.some(r => r.days.length); $('#pg-effort').hidden = !some; if (!some) return;
  barChart($('#ch-effort'), { label:'Minutes in each effort zone per workout', rows, series:Z.map(z => ({ color:z[2] })), yStep:20, yFmt:String, h:216,
    tip:r => r.days.length ? [[`${r.hard} min`, `moderate or harder${day ? '' : ', average'}`], ...Z.map(([, n, c], i) => [`${r.vals[i]} min`, n.toLowerCase(), c]), ...(r.hr ? [[r.hr + ' bpm', 'average heart rate']] : [])] : [['No workouts', '']] });
  $('#effort-note').textContent = `${day ? 'Each column is one workout' : 'Each column is the average workout of that month'}. The brighter it is, the higher your heart rate. Lower body days run higher, so compare like with like.`;
}
function renderZones(dates) {
  const H = HD(), t = isoDate(), known = dates.filter(d => H[d]), some = known.some(d => H[d].azm), byMonth = bucketOf(dates.length) === 'month', now = weekRange()[0];
  $('#pg-zones').hidden = !some; if (!some) return;
  const rows = byMonth ? buckets(known, 'month').map(b => ({ ...b, vals:[Math.round(zoneMins(b.days) / b.days.length * 7)] }))
    : [...new Set(known.map(satOf))].map(w => ({ key:w, days:weekDays(w).filter(d => d <= t), lab:dShort(w), title:`${dShort(w)} to ${dShort(addDays(w, 6))}`, vals:[zoneMins(weekDays(w))] }));
  barChart($('#ch-zones'), { label:byMonth ? 'Zone minutes a week, monthly average' : 'Zone minutes per week', rows, series:[{ color:'var(--v-aqua)' }], target:ZONE_WEEK, targetLabel:`goal ${ZONE_WEEK}`, yStep:50, yFmt:String, h:216,
    tip:r => [[`${r.vals[0]} min`, byMonth ? 'a week on average' : r.key === now ? 'so far' : `of ${ZONE_WEEK}`]] });
  const full = rows.filter(r => byMonth || r.key !== now), hit = full.filter(r => r.vals[0] >= ZONE_WEEK).length;
  $('#zones-note').textContent = `${full.length ? `${hit} of ${plural(full.length, byMonth ? 'month' : 'full week')} reached ${ZONE_WEEK}. ` : ''}A moderate minute counts once, a vigorous or peak minute twice. Walks count too.`;
}
function renderScoreChart() {
  const weeks = trainWeeks(), now = weekRange()[0]; if (!weeks.includes(pgWeek)) pgWeek = now;
  barChart($('#ch-score'), { label:'Weekly score out of 100', rows:weeks.map(w => ({ key:w, title:`${dShort(w)} to ${dShort(addDays(w, 6))}`, vals:[scoreWeek(w).score], sc:scoreWeek(w) })), series:[{ name:'Score', color:'var(--v-yellow)' }], yStep:25, max:100, yFmt:String, h:220,
    caps:r => r.sc.score, colorOf:r => r.key === pgWeek ? 'var(--load)' : 'var(--load-2)', onPick:r => { pgWeek = r.key; renderScoreChart(); },
    tip:r => [[String(r.sc.score), r.key === now ? 'so far' : 'of 100'], ...r.sc.parts.filter(p => p.of).map(p => [`${p.got}/${p.of}`, p.name.toLowerCase()])] });
  const sc = scoreWeek(pgWeek);
  $('#pg-score').innerHTML = `<p class="hint" style="margin-top:14px">${pgWeek === now ? 'This week so far' : `${dShort(pgWeek)} to ${dShort(addDays(pgWeek, 6))}`}${sc.partial ? `, scored on the ${sc.of} points that were tracked then` : ''}. Tap a column to see another week.</p>${stripsHTML(sc)}`;
}
function renderMuscles() {
  const [a, b] = weekRange(), plan = plannedSets(DAYS), got = doneSets(allSessions().filter(s => s.date >= a && s.date <= b)), shade = {};
  Object.keys(plan).forEach(g => shade[g] = shadeOf((got[g] || 0) / plan[g]));
  const f = n => String(Math.round(n * 2) / 2);
  $('#pg-body-map').innerHTML = `<div class="musc">${bodySVG(shade, 'Muscles trained this week, brighter means more of the planned sets are done')}<ul>${Object.keys(MUSCLES).filter(g => plan[g]).map(g => `<li><span>${MUSCLES[g][0]}</span><span class="track"><i style="width:${Math.min(100, (got[g] || 0) / plan[g] * 100)}%"></i></span><span>${f(got[g] || 0)} of ${f(plan[g])}</span></li>`).join('')}</ul></div><p class="hint" style="margin-top:12px">Sets done out of the week’s plan. Helper muscles count half a set.</p>`;
}
function renderLadders() {
  $('#pg-ex-seg').innerHTML = DAYS.map(d => `<button type="button" data-do="exday" data-k="${d.id}" aria-pressed="${d.id === pgEx}">${d.tag}</button>`).join('');
  const d = DAY_BY_ID[pgEx];
  $('#pg-ex').innerHTML = d.ex.map(e => { const es = entriesOf(d.id, e.n), a = advice(d, e, es), c = a.c;
    return `<article class="lad"><div class="top"><h3>${esc(exName(e.n))}</h3><span class="dots" role="img" aria-label="Step ${c.i + 1} of ${e.steps.length}">${e.steps.map((_, j) => `<i class="${j < c.i ? 'p' : j === c.i ? 'h' : ''}"></i>`).join('')}</span></div>` +
      `<p>${esc(c.st.k)}: ${esc(c.plan)}</p>${es.length ? `<p class="past3">${es.slice(0, 3).map(r => `${dShort(r.date)}: ${esc(resultText(r) || (r.s === 'fail' ? 'couldn’t' : 'skipped'))}`).join('<br>')}</p>` : ''}` +
      (a.kind === 'up' ? `<div class="top" style="margin-top:6px"><p class="k-up">Next step: ${esc(c.next.k)}</p><button class="btn sm main" type="button" ${mu(a)}>Move up</button></div>` : a.kind === 'new' ? '' : `<p class="k-${a.kind}">${esc(a.txt)}</p>`) + `</article>`; }).join('');
}
/* Rules over the last 7 days, most urgent first. */
function renderInsights(H) {
  const items = [], has = Object.keys(H).length > 0, lifts = liftDates(), today = isoDate(), add = (kind, html) => items.push({ kind, html }), n = nextPlan(), done = n.weekDone.length;
  if (n.complete) add('good', '<b>All four sessions done this week.</b> Walk until Saturday.');
  else if (done + n.daysLeft - (lifts[today] ? 1 : 0) < 4) add('bad', `<b>${done} of 4 sessions</b> with ${plural(n.daysLeft, 'day')} left, so four won’t happen. Get <b>${DAY_BY_ID[n.pick].tag}</b> in if you can.`);
  else add('up', `<b>${done} of 4 sessions</b>, ${plural(n.daysLeft, 'day')} left. Next: <b>${DAY_BY_ID[n.pick].tag}</b>.`);
  if (n.last && dayDiff(today, n.last.date) >= 4) add('warn', `<b>${dayDiff(today, n.last.date)} days since your last session.</b> Long gaps make every session feel like a restart.`);
  DAYS.forEach(d => { const l = allSessions().filter(s => s.day === d.id && lifted(s)).map(s => s.date).sort().pop(); if (l && dayDiff(today, l) >= 14) add('warn', `<b>${d.tag} was last done ${dayDiff(today, l)} days ago.</b> Do it before repeating the others.`); });
  if (has) {
    const c7 = lastN(7, 1), n7 = lastN(7), g = f => ds => avg(ds.map(d => H[d] && f(H[d]))), a = g(v => v.steps)(c7), sl = g(v => v.sleep && v.sleep.asleepMin)(n7);
    if (a != null && a < 7000) add('warn', `Averaging <b>${kc(a)} steps a day</b>. The plan needs about 8,000. Make the non-lifting days walking days, and keep the watch on.`);
    else if (a != null) add('good', `<b>${kc(a)} steps a day</b> over the last week.`);
    const restless = n7.filter(d => H[d] && H[d].sleep && (H[d].sleep.stagesMin || {}).awake >= 60).length;
    if (sl != null && sl < SLEEP_MIN) add('warn', `Averaging <b>${fmtMin(sl)}</b> asleep, under 7 hours. An earlier lights-out is the cheapest gain you have.${restless ? ` ${plural(restless, 'night')} had an hour or more awake.` : ''}`);
    else if (sl != null) add('good', `<b>${fmtMin(sl)}</b> of sleep a night on average.`);
    const base = lastN(21, 7), hr = g(v => v.restingHr), hv = g(v => v.hrv && v.hrv.rmssd), r7 = hr(n7), rb = hr(base), v7 = hv(n7), vb = hv(base);
    if (r7 != null && rb != null && r7 - rb >= 3) add('warn', `Resting heart rate is <b>${(r7 - rb).toFixed(1)} above</b> your 3-week normal. You’re under-recovered or getting ill, so go easy next session.`);
    else if (v7 != null && vb != null && v7 < vb * .88) add('warn', `Heart rate variability is <b>${Math.round((1 - v7 / vb) * 100)}% below</b> your normal. Take it easier for a day or two.`);
    else if (r7 != null) add('good', `Recovery is fine: resting heart rate ${Math.round(r7)}${v7 != null ? `, variability ${Math.round(v7)} ms` : ''}.`);
    const fd = c7.filter(d => foodOn(d)), ka = avg(fd.map(d => foodOn(d).kcal)), pa = avg(fd.map(d => foodOn(d).protein)), rate = weightRate();
    if (!Object.keys(H).some(d => foodOn(d))) add('up', 'Log meals and water in <b>Google Health</b>. They show up here.');
    else if (fd.length < 5) add('warn', `Food logged on <b>${fd.length} of the last 7 days</b>. The unlogged days hide where the calories come from.`);
    else {
      if (ka > FOOD.kcal + 150) add('warn', `Averaging <b>${kc(ka)} kcal</b> a day, ${kc(ka - FOOD.kcal)} over the goal.`);
      else if (ka < 1300) add('warn', `Logged food averages only <b>${kc(ka)} kcal</b> a day, so some meals are missing. Log them, even roughly, or the numbers can’t explain your weight.`);
      else if (rate != null && rate > -.1) add('warn', `Logged food averages ${kc(ka)} kcal a day but <b>your weight isn’t dropping</b>. Something isn’t being logged: oil, ghee, snacks, drinks or whole meals.`);
      else add('good', `Averaging <b>${kc(ka)} kcal</b> a day, on goal.`);
      if (pa != null && ka >= 1300 && pa < FOOD.protein * .85) add('warn', `Protein averages <b>${Math.round(pa)} g</b>, short of ${FOOD.protein} g. Put whey, soya chunks, paneer or Greek yogurt in two meals.`);
    }
  }
  const ds = weightDays(), last = ds[ds.length - 1], rate = weightRate();
  if (!ds.length) add('warn', 'No weigh-ins yet. Weigh yourself every morning; it’s the only way to see whether fat is coming off.');
  else if (last < addDays(today, -2)) add('warn', `Last weigh-in was ${niceDate(last)}. Daily weigh-ins make the weekly average trustworthy.`);
  else if (rate != null && rate > -.1) add('warn', `Weight is <b>${rate > .1 ? 'going up' : 'flat'}</b> over two weeks. Fat loss needs a deficit: more walking days and every meal logged.`);
  else if (rate != null && rate < -1) add('warn', `Dropping <b>${Math.abs(rate).toFixed(2)} kg a week</b>, faster than ideal. Eat a little more protein and carbs.`);
  else if (rate != null) add('good', `Losing <b>${Math.abs(rate).toFixed(2)} kg a week</b>, right on target.`);
  const ups = readyList(); if (ups.length) add('up', `<b>${plural(ups.length, 'exercise')} ready to move up:</b> ${ups.map(a => esc(exName(a.c.e.n))).join(', ')}.`);
  const IC = { good:'check', warn:'warning', bad:'warning', up:'arrow-fat-up' }, order = { bad:0, warn:1, up:2, good:3 };
  $('#pg-ins').innerHTML = items.sort((a, b) => order[a.kind] - order[b.kind]).map(it => `<li class="k-${it.kind}">${icon(IC[it.kind])}<div>${it.html}</div></li>`).join('');
}
/* reviews.json in the gist, written after each weekly review */
function renderCoach() {
  const box = $('#pg-coach'), rv = (loadJSON('wt-reviews', {}) || {}).reviews || []; box.hidden = !rv.length; if (!rv.length) return;
  const list = rv.slice().sort((a, b) => (b.week || '').localeCompare(a.week || '')), one = (r, h) => `<div class="coach"><${h}>${esc(r.title)}</${h}><p class="hint">Weekly review, ${esc(r.range || 'week of ' + dShort(r.week))}</p>${(r.body || []).map(p => `<p>${mdBold(p)}</p>`).join('')}${r.focus && r.focus.length ? `<p><b>Focus for the next week</b></p><ol>${r.focus.map(f => `<li>${mdBold(f)}</li>`).join('')}</ol>` : ''}</div>`;
  box.innerHTML = `<details class="fold"><summary><span>Latest weekly review<span class="hint" style="display:block;margin:0">${esc(list[0].title)}</span></span></summary>${one(list[0], 'h2')}<br></details>` + (list.length > 1 ? `<details class="fold"><summary>Earlier reviews (${list.length - 1})</summary>${list.slice(1).map(r => one(r, 'h3') + '<br>').join('')}</details>` : '');
}
function renderWeeks(H) {
  $('#pg-weeks').innerHTML = '<thead><tr><th>Week</th><th>Score</th><th>Sessions</th><th>Steps</th><th>Sleep</th><th>Resting HR</th><th>HRV</th><th>Food a day</th><th>Weight</th></tr></thead><tbody>' + trainWeeks().reverse().map(w => {
    const ds = Array.from({ length:7 }, (_, i) => addDays(w, i)), g = f => avg(ds.map(d => H[d] && f(H[d]))), st = ds.map(d => H[d] && H[d].steps).filter(v => v != null), sl = g(v => v.sleep && v.sleep.asleepMin), r = g(v => v.restingHr), v = g(v => v.hrv && v.hrv.rmssd);
    const fd = ds.filter(d => d < isoDate() && foodOn(d)), wt = avg(ds.map(weightOn)), n = new Set(allSessions().filter(s => ds.includes(s.date) && lifted(s)).map(s => s.day)).size;
    return `<tr><td>${dShort(w)}</td><td>${scoreWeek(w).score}</td><td>${n} of 4</td><td>${st.length ? kc(sum(st)) : '–'}</td><td>${fmtMin(sl) || '–'}</td><td>${r != null ? r.toFixed(1) : '–'}</td><td>${v != null ? Math.round(v) : '–'}</td><td>${fd.length ? `${kc(avg(fd.map(d => foodOn(d).kcal)))} kcal, ${Math.round(avg(fd.map(d => foodOn(d).protein)))} g` : '–'}</td><td>${wt != null ? wt.toFixed(1) : '–'}</td></tr>`;
  }).join('') + '</tbody>';
}
function renderDaily(dates, H) {
  const lifts = liftDates();
  $('#pg-daily').innerHTML = '<thead><tr><th>Day</th><th>Lifted</th><th>Steps</th><th>Asleep</th><th>Deep</th><th>REM</th><th>Resting HR</th><th>HRV</th><th>Kcal</th><th>Protein</th><th>Water</th><th>Weight</th></tr></thead><tbody>' + dates.slice().reverse().map(d => {
    const v = H[d] || {}, s = v.sleep || {}, st = s.stagesMin || {}, f = foodOn(d) || {}, m = x => fmtMin(x) || '–';
    return `<tr><td>${niceDate(d)}</td><td>${lifts[d] ? esc(lifts[d].join(', ')) : ''}</td><td>${v.steps != null ? kc(v.steps) : '–'}</td><td>${m(s.asleepMin)}</td><td>${m(st.deep)}</td><td>${m(st.rem)}</td><td>${v.restingHr ?? '–'}</td><td>${(v.hrv && v.hrv.rmssd) ?? '–'}</td><td>${f.kcal != null ? kc(f.kcal) : '–'}</td><td>${f.protein != null ? f.protein + ' g' : '–'}</td><td>${v.waterMl ? (v.waterMl / 1000).toFixed(1) + ' L' : '–'}</td><td>${weightOn(d) != null ? weightOn(d).toFixed(1) : '–'}</td></tr>`;
  }).join('') + '</tbody>';
}
function renderProgress() {
  hideTip();
  const H = HD(), has = Object.keys(H).length > 0, dates = pgDates(), lifts = liftDates(), empty = !allSessions().length && !has && !weightDays().length;
  $('#pg-empty').hidden = !empty; $('#pg-body').hidden = empty;
  if (empty) { $('#pg-empty').innerHTML = ls.get(TKEY) ? '<h2>Fetching your log</h2><p>If nothing appears, check the sync line in <a href="#guide">Guide and settings</a>.</p>' : '<h2>This device doesn’t have your log yet</h2><p>Your log lives on the device where you train, plus your private cloud copy. To see it here, paste your token in <a href="#guide">Guide and settings</a> and tap <b>Save and sync</b>.</p>'; return; }
  $('#pg-range').innerHTML = Object.entries(RANGES).sort((a, b) => (a[0] === 'all') - (b[0] === 'all')).map(([k, v]) => `<button type="button" data-do="range" data-k="${k}" aria-pressed="${k === pgRange}">${v}</button>`).join('');
  renderWeight(dates); renderLifts(dates); renderEffort(dates); renderZones(dates); renderScoreChart(); renderInsights(H); renderMuscles(); renderCoach(); renderLadders(); renderWeeks(H); renderDaily(dates.slice(-120), H);
  $('#pg-nohealth').hidden = has; $('#pg-health').hidden = !has; if (!has) return;
  const by = bucketOf(dates.length), B = buckets(dates), A = 'var(--v-aqua)', one = b => b.days.length === 1 && by === 'day', mean = (b, f) => avg(b.days.map(d => H[d] ? f(H[d]) : null));
  const T1 = b => b.title + (one(b) && lifts[b.key] ? `, ${lifts[b.key].join(', ')}` : ''), mark = by === 'day' ? r => !!lifts[r.key] : null, pd = perDay(by), r0 = v => v == null ? null : Math.round(v);
  $('#pg-health').classList.toggle('agg', by !== 'day'); $('#pg-avg').hidden = by === 'day'; $('#pg-avg').textContent = `The charts below show ${by}ly averages at this range.`;
  const fb = buckets(dates.filter(d => d >= SINCE.food), 'day').length > 120 ? buckets(dates.filter(d => d >= SINCE.food), 'week') : buckets(dates.filter(d => d >= SINCE.food), 'day'), any = fb.some(b => b.days.some(foodOn));
  $('#pg-food-charts').hidden = !any;
  if (any) {
    const F = (b, k) => r0(avg(b.days.map(d => (foodOn(d) || {})[k]))), ftip = r => { const w = r0(avg(r.days.map(d => (H[d] || {}).waterMl))); return F(r, 'kcal') == null ? [['Nothing logged', '']] : [[kc(F(r, 'kcal')) + ' kcal', 'eaten'], ...['protein', 'carbs', 'fat'].map(k => [(F(r, k) ?? '–') + ' g', k]), ...(w ? [[(w / 1000).toFixed(1) + ' L', 'water']] : [])]; };
    barChart($('#ch-kcal'), { label:'Calories eaten per day', rows:fb.map(b => ({ ...b, title:T1(b), vals:[F(b, 'kcal')] })), series:[{ color:A }], target:FOOD.kcal, targetLabel:`goal ${kc(FOOD.kcal)}`, yStep:500, yFmt:kc, mark:r => r.by === 'day' && !!lifts[r.key], tip:ftip });
    barChart($('#ch-protein'), { label:'Protein eaten per day', rows:fb.map(b => ({ ...b, title:T1(b), vals:[F(b, 'protein')] })), series:[{ color:A }], target:FOOD.protein, targetLabel:`goal ${FOOD.protein} g`, yStep:40, yFmt:String, tip:ftip, h:216 });
  }
  barChart($('#ch-steps'), { label:'Steps per day', rows:B.map(b => ({ ...b, title:T1(b), vals:[r0(mean(b, v => v.steps))] })), series:[{ color:A }], target:STEP_DAY, targetLabel:'walking day 10k', yStep:5000, yFmt:v => v ? v / 1000 + 'k' : '0', mark,
    tip:r => { const st = r.vals[0], km = mean(r, v => v.distanceKm); return [[st != null ? kc(st) : 'No data', st != null ? 'steps' + pd : ''], ...(km != null ? [[km.toFixed(1) + ' km', 'distance' + pd]] : [])]; } });
  const SC = ['var(--v-s1)', 'var(--v-s2)', 'var(--v-s3)', 'var(--v-awake)'], stage = (b, k) => avg(b.days.map(d => { const s = H[d] && H[d].sleep; return s ? (s.stagesMin || {})[k] || 0 : null; }));
  barChart($('#ch-sleep'), { label:'Sleep per night by stage', h:216, rows:B.map(b => ({ ...b, title:one(b) ? 'Night before ' + b.title : b.title, vals:['deep', 'rem', 'light', 'awake'].map(k => stage(b, k)) })), series:SC.map(color => ({ color })), target:SLEEP_MIN, targetLabel:'goal 7h asleep', yStep:120, yFmt:v => v / 60 + 'h',
    tip:r => { const a = mean(r, v => v.sleep && v.sleep.asleepMin), n = r.days.filter(d => H[d] && H[d].sleep).length; return a == null ? [['No data', '']] : [[fmtMin(a), one(r) ? 'asleep' : `asleep, average of ${plural(n, 'night')}`], ...['deep', 'rem', 'light', 'awake'].map((k, i) => [fmtMin(stage(r, k) || 0), k === 'rem' ? 'REM' : k, SC[i]])]; } });
  lineChart($('#ch-rhr'), { label:'Resting heart rate', rows:B.map(b => ({ ...b, v:mean(b, v => v.restingHr) })), yFmt:v => String(Math.round(v)), tip:r => [[r.v != null ? Math.round(r.v) + ' bpm' : 'No data', one(r) ? 'resting' : 'resting, average']] });
  lineChart($('#ch-hrv'), { label:'Heart rate variability', rows:B.map(b => ({ ...b, v:mean(b, v => v.hrv && v.hrv.rmssd) })), join:by !== 'day', yFmt:v => String(Math.round(v)), tip:r => [[r.v != null ? Math.round(r.v) + ' ms' : 'No data', one(r) ? 'variability' : 'variability, average']] });
}

/* ---------- Actions: every button carries data-do ---------- */
const row = b => { const li = b.closest('.ex'), i = +li.dataset.i, set = b.closest('.set'); return { i, d:draftFor(i), x:set && draftFor(i).rows[+set.dataset.j] }; };
const bump = (b, dir) => { const { i, x } = row(b), secs = cur(tday(), tday().ex[i]).secs, j = b.closest('.set').dataset.j; x.r = Math.max(0, (x.r ?? 0) + dir * (secs ? 5 : 1)); if (x.on) commit(i); else { renderEx(i); notifySet(); } const f = $(`#x${i} .set[data-j="${j}"] [data-do="${dir > 0 ? 'more' : 'less'}"]`); if (f) f.focus({ preventScroll:true }); };
function setDone(i) { const all = draftFor(i).rows.every(r => r.on); commit(i); if (logDate === isoDate()) startRest(parseInt(cur(tday(), tday().ex[i]).rest, 10), all ? 'Next exercise' : exName(tday().ex[i].n)); if (all) afterExercise(i); }
const exOf = b => [DAY_BY_ID[b.dataset.day], DAY_BY_ID[b.dataset.day].ex[+b.dataset.i]];
const setMeta = (k, v) => { const s = tsess(true); s[k] = s[k] === v ? null : v; touch(s); dropIfEmpty(s); saved(); };
const ACT = {
  open: b => { const i = +b.closest('.ex').dataset.i; openExercise(openEx === i ? null : i, openEx !== i); },
  day: b => { location.hash = b.dataset.k; },
  tick: b => { const { i, x } = row(b); x.on = !x.on; x.on ? setDone(i) : commit(i); },
  noteon: () => turnNotify(true), noteoff: () => turnNotify(false), notebtn: () => turnNotify(!notifyOn()),
  more: b => bump(b, 1), less: b => bump(b, -1),
  addset: b => { const { i, d } = row(b), l = d.rows[d.rows.length - 1]; d.rows.push({ w:l ? l.w : cur(tday(), tday().ex[i]).w, r:l ? l.r : null, on:false }); renderEx(i); },
  logall: b => { const { i, d } = row(b); d.rows.forEach(r => r.on = true); commit(i); afterExercise(i); },
  rest: b => startRest(+b.dataset.sec, exName(tday().ex[row(b).i].n)),
  skip: b => { const { i } = row(b); commit(i, 'skip'); afterExercise(i); },
  fail: b => { const { i } = row(b); commit(i, 'fail'); afterExercise(i); },
  undo: b => { const { i, d } = row(b); d.rows.forEach(r => r.on = false); commit(i); delete drafts[`${logDate}|${trainDay}|${i}`]; renderEx(i); },
  move: b => moveSteps([exOf(b)], 1, ([st]) => `${exName(exOf(b)[1].n)}: now on “${st.k}”`),
  back: b => moveSteps([exOf(b)], -1, ([st]) => `${exName(exOf(b)[1].n)}: back to “${st.k}”`),
  moveall: () => { const l = readyList().map(a => [a.c.d, a.c.e]); moveSteps(l, 1, () => `${plural(l.length, 'exercise')} moved up`); },
  energy: b => { setMeta('energy', b.dataset.k); renderTrainHead(); }, feel: b => { setMeta('feel', b.dataset.k); renderTrainEnd(); },
  finish: () => { const s = tsess(true), now = new Date().toISOString(); tday().ex.forEach(e => { const r = s.ex[e.n]; if (!r) s.ex[e.n] = { s:'skip', w:cur(tday(), e).w, sets:0, reps:null, note:'', at:now }; else delete r.part; }); touch(s); saved(); openEx = null; drafts = {}; renderTrain(); },
  totoday: () => { goTrain(trainDay); renderTrain(); },
  video: b => { const f = document.createElement('div'); f.className = 'yt'; f.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${b.dataset.yt}?autoplay=1&rel=0&playsinline=1&iv_load_policy=3" title="Form video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`; b.replaceWith(f); },
  year: b => showYear(b.dataset.k), metric: b => { hMetric = b.dataset.k; ls.set('h-metric', hMetric); renderTiles(); }, pick: b => pickDay(b.dataset.d), add: () => { hAdd = !hAdd; renderDay(); },
  gowday: b => { pickDay(b.dataset.d); $('#h-day').scrollIntoView({ block:'center', behavior:'smooth' }); },
  gowk: b => { pgWeek = b.dataset.w; location.hash = 'progress'; },
  edit: b => { goTrain(b.dataset.day, b.dataset.d); openEx = null; keepDate = true; location.hash === '#' + b.dataset.day ? route() : location.hash = b.dataset.day; },
  delsess: b => { if (!confirm('Delete this session? This can’t be undone.')) return; delete S()[b.dataset.k]; bury([b.dataset.k]); saved(); renderHistory(); },
  delx: b => { if (!confirm('Delete this entry?')) return; const x = X().splice(+b.dataset.i, 1)[0]; if (x && x.at) bury(['x:' + x.at]); saved(); renderHistory(); },
  range: b => { pgRange = b.dataset.k; ls.set('pg-range', pgRange); renderProgress(); }, exday: b => { pgEx = b.dataset.k; renderLadders(); },
  pull: () => { if (ls.get(TKEY) && ls.get(RKEY)) return pullNow(); location.hash = 'guide'; setTimeout(() => $(ls.get(TKEY) ? '#pull-box' : '#sync-box').scrollIntoView({ block:'start' }), 60); },
  sync: async () => { if (!ls.get(TKEY)) { location.hash = 'guide'; return; } clearTimeout(syncTimer); await syncNow(); const u = updTxt(); toast($('#sync-status').textContent + (u ? ` Food and watch data: ${u[0].toLowerCase() + u.slice(1)}.` : '')); },
};
document.addEventListener('click', ev => { const b = ev.target.closest('[data-do]'); if (b && !b.disabled && ACT[b.dataset.do]) ACT[b.dataset.do](b); });
document.addEventListener('change', ev => {
  const t = ev.target, k = t.dataset.ch;
  if (t.id === 'log-date' && t.value && t.value <= isoDate()) { goTrain(trainDay, t.value); renderTrain(); return; }
  if (k === 'w' || k === 'r') { const { i, x } = row(t); if (k === 'w') x.w = t.value; else { const n = parseInt(t.value, 10); x.r = isNaN(n) ? null : Math.max(0, Math.min(999, n)); } if (x.on) commit(i); else renderEx(i); }
  if (k === 'note') { const { i, d } = row(t), s = tsess(), r = s && s.ex[tday().ex[i].n]; d.note = t.value.trim(); if (r) { r.note = d.note; touch(s); d.src = JSON.stringify([r, cur(tday(), tday().ex[i]).i]); saved(); } }
});
let noteTimer;
document.addEventListener('input', ev => { if (ev.target.dataset.ch !== 'snote') return; const s = tsess(true); s.note = ev.target.value; touch(s); clearTimeout(noteTimer); noteTimer = setTimeout(saved, 500); });
document.addEventListener('toggle', ev => { if (ev.target.closest && ev.target.closest('#t-ready')) readyOpen = ev.target.open; }, true);
document.addEventListener('submit', ev => {
  const f = ev.target; ev.preventDefault();
  if (f.matches('[data-weigh]')) {
    const inp = f.querySelector('input'), kg = Math.round(parseFloat(inp.value.replace(',', '.')) * 10) / 10;
    if (!(kg >= 30 && kg <= 200)) { toast('Enter your weight in kg, like 71.4'); return inp.focus(); }
    Wt()[isoDate()] = { kg, at:new Date().toISOString() }; inp.blur(); saved(); renderPage(); toast(`Saved ${kg.toFixed(1)} kg for today`);
  }
  if (f.matches('[data-addx]')) { const v = n => f.elements[n].value.trim(); X().push({ date:hDay, type:v('type'), dur:v('dur'), energy:'', sleepFelt:'', note:v('note'), at:new Date().toISOString() }); hAdd = false; saved(); renderHistory(); }
});

/* ---------- Export ---------- */
const download = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };
const payload = () => ({
  exported:new Date().toISOString(),
  program:DAYS.map(d => ({ id:d.id, tag:d.tag, exercises:d.ex.map(e => { const c = cur(d, e); return { name:e.n, plan:c.sr, start:c.w, hold:holdTxt(c), rest:c.rest, step:c.st.k, now:c.st.now, progress:e.steps.slice(c.i + 1).map(s => s.k).join(' → ') }; }) })),
  sessions:Object.values(S()), extras:X(), deleted:T(), weights:Wt(), steps:P(),
});
$('#json').addEventListener('click', () => download(`workout-${isoDate()}.json`, JSON.stringify(payload(), null, 2), 'application/json'));
$('#csv').addEventListener('click', () => {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, STATUS = { done:'Done', mod:'Modified', fail:'Couldn’t', skip:'Skipped' };
  const rows = [['Date', 'Session', 'Start', 'End', 'Done', 'Modified', 'Couldn’t', 'Skipped', 'Feel', 'Exercises', 'Note']];
  allSessions().sort((a, b) => a.date.localeCompare(b.date)).forEach(s => { const st = sessionStats(DAY_BY_ID[s.day], s); rows.push([s.date, DAY_BY_ID[s.day].tag, st.start ? hhmm(st.start) : '', st.end ? hhmm(st.end) : '', st.done, st.mod, st.fail, st.skip, s.feel || '', Object.entries(s.ex).map(([n, r]) => `${n}: ${STATUS[r.s]}${resultText(r) ? ' ' + resultText(r) : ''}${r.note ? ` (${r.note})` : ''}`).join('; '), s.note]); });
  X().forEach(x => rows.push([x.date, x.type, '', '', '', '', '', '', '', x.dur ? x.dur + ' min' : '', x.note]));
  download(`workout-${isoDate()}.csv`, rows.map(r => r.map(q).join(',')).join('\n'), 'text/csv');
});
$('#clear').addEventListener('click', () => {
  if (!confirm('Delete every logged session and entry, here and in the cloud copy? This can’t be undone.')) return;
  bury([...Object.keys(S()), ...X().filter(x => x.at).map(x => 'x:' + x.at)]); sessions = {}; extras = []; saved(); renderPage();
});

/* ---------- Cloud sync: the whole log as workout.json in a secret GitHub gist ---------- */
const TKEY = 'wt-gh-token', GKEY = 'wt-gist', GFILE = 'workout.json', GDESC = 'Workout tracker data';
let syncTimer = null, syncing = false, syncAgain = false;
function setSync(msg, cls = '') {
  const el = $('#sync-status'); el.textContent = msg; el.className = 'sync ' + cls;
  const b = $('#sync-dot'), on = !!ls.get(TKEY), ic = !on ? 'cloud-slash' : cls === 'bad' ? 'cloud-warning' : cls === 'ok' ? 'cloud-check' : 'arrows-clockwise';
  b.innerHTML = icon(ic); b.className = 'iconbtn ' + (on ? cls || 'busy' : ''); b.setAttribute('aria-label', on ? `${msg} Tap to sync now.` : 'Cloud sync is off. Tap to set it up.'); b.title = msg;
}
const gist = () => loadJSON(GKEY, null);
function showSyncInfo() { const g = gist(); $('#sync-info').innerHTML = g ? `Connected to gist <a href="https://gist.github.com/${esc(g.id)}" target="_blank" rel="noopener">${esc(g.id.slice(0, 8))}…</a> as ${esc(g.owner)}.` : ''; }
async function gh(path, method = 'GET', body) {
  const r = await fetch('https://api.github.com' + path, { method, cache:'no-store', body:body ? JSON.stringify(body) : undefined, headers:{ Authorization:'Bearer ' + ls.get(TKEY), Accept:'application/vnd.github+json', 'Content-Type':'application/json' } });
  if (!r.ok) throw new Error(r.status === 401 ? 'token rejected' : r.status === 403 ? 'token lacks the gist scope' : 'GitHub ' + r.status);
  return r.json();
}
/* Find the gist this app made earlier (after a reinstall the id is gone but the token may be re-entered). */
async function findGist() {
  for (let page = 1; page <= 5; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`), g = list.find(g => g.files[GFILE] && g.description === GDESC);
    if (g) return { id:g.id, owner:g.owner.login };
    if (list.length < 100) break;
  }
  return null;
}
function scheduleSync() { if (!ls.get(TKEY)) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 2500); }
async function syncNow() {
  if (!ls.get(TKEY)) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true; setSync('Syncing…');
  try {
    let g = gist();
    if (g) {
      try { mergeRemote(await pullRemote(g)); }
      catch (e) { if (!/404/.test(e.message)) throw e; ls.del(GKEY); g = null; }   // gist was replaced
    }
    if (!g) { g = await findGist(); if (g) { ls.set(GKEY, JSON.stringify(g)); mergeRemote(await pullRemote(g)); } }
    const files = { [GFILE]:{ content:JSON.stringify(payload(), null, 2) } };
    if (g) await gh('/gists/' + g.id, 'PATCH', { files });
    else { const r = await gh('/gists', 'POST', { description:GDESC, public:false, files }); g = { id:r.id, owner:r.owner.login }; ls.set(GKEY, JSON.stringify(g)); }
    ls.set('wt-synced', new Date().toISOString()); setSync(`Synced at ${hhmm(new Date().toISOString())}.`, 'ok');
  } catch (e) { setSync((navigator.onLine ? `Sync failed: ${e.message}` : 'Offline. It will sync when you’re back online') + '. Your data is safe on this device.', 'bad'); }
  syncing = false; showSyncInfo();
  if (syncAgain) { syncAgain = false; scheduleSync(); }
}
const readFile = async f => f.truncated ? (await fetch(f.raw_url)).text() : f.content;
async function pullRemote(g) { const r = await gh('/gists/' + g.id), f = r.files[GFILE]; await takeHealth(r); return f ? JSON.parse(await readFile(f)) : null; }
/* Watch, food and review files come in the same reply as the log, so every sync brings them too. */
async function takeHealth(r) {
  const rv = r.files['reviews.json'], f = r.files['health.json'], was = (health() || {}).updated, rv0 = ls.get('wt-reviews');
  try { if (rv) ls.set('wt-reviews', JSON.stringify(JSON.parse(await readFile(rv)))); } catch (e) {}
  try {
    if (f) { const h = JSON.parse(await readFile(f)), keys = Object.keys(h.days || {}).sort().slice(-1500); healthMem = { updated:h.updated, errors:h.errors, days:Object.fromEntries(keys.map(k => [k, h.days[k]])) }; ls.set(HKEY, JSON.stringify(healthMem)); }
    ls.set('wt-health-at', String(Date.now()));
  } catch (e) {}
  if ((health() || {}).updated !== was || ls.get('wt-reviews') !== rv0) { scoreMem = {}; refresh(); }
}
/* Union of this device and the cloud: newest version of each session wins, tombstones win over older copies. */
const newest = (a, b) => { const o = { ...a }; Object.entries(b || {}).forEach(([k, v]) => { if (!o[k] || (v.at || '') > (o[k].at || '')) o[k] = v; }); return o; };
function mergeRemote(p) {
  if (!p) return false;
  const tomb = { ...(p.deleted || {}) }; Object.entries(T()).forEach(([k, t]) => { if (!tomb[k] || t > tomb[k]) tomb[k] = t; });
  const all = { ...S() }, before = JSON.stringify([S(), Wt(), P()]);
  (p.sessions || []).forEach(s => { const k = skey(s.day, s.date), l = all[k]; if (!l || ver(s) > ver(l)) all[k] = s; });
  Object.keys(all).forEach(k => { if (tomb[k] && ver(all[k]) <= tomb[k]) delete all[k]; });
  const xs = {}; [...(p.extras || []), ...X()].forEach(x => { if (x.at) xs[x.at] = x; });
  const ex = Object.values(xs).filter(x => !tomb['x:' + x.at]).sort((a, b) => a.at.localeCompare(b.at)), n = X().length;
  sessions = all; extras = ex; tombs = tomb; weights = newest(Wt(), p.weights); steps = newest(P(), p.steps);
  saveAll();
  const changed = before !== JSON.stringify([sessions, weights, steps]) || ex.length !== n;
  if (changed) { scoreMem = {}; refresh(); }
  return changed;
}
async function restoreFromCloud(auto) {
  let g = gist();
  if (!g) { g = await findGist(); if (g) ls.set(GKEY, JSON.stringify(g)); }
  if (!g) { if (!auto) setSync('No workout gist on this account yet. It gets created on the first sync.'); return false; }
  const p = await pullRemote(g);
  if (!auto && Object.keys(S()).length && !confirm(`Replace the ${plural(Object.keys(S()).length, 'session')} on this device with the ${p.sessions.length} in the cloud (saved ${new Date(p.exported).toLocaleString()})?`)) return false;
  sessions = Object.fromEntries(p.sessions.map(s => [skey(s.day, s.date), s])); extras = p.extras || []; tombs = p.deleted || {}; weights = { ...Wt(), ...(p.weights || {}) }; steps = p.steps || P();
  saveAll(); scoreMem = {}; refresh(); setSync(`Restored ${plural(p.sessions.length, 'session')} from your gist.`, 'ok');
  return true;
}
/* Sync now: start the Google Health pull on GitHub, wait for it (about 30 s), then sync. Needs its own token, because the gist one can't start it.
   Opening Today, or coming back to it after logging a meal, does the same by itself: GitHub only starts 1 to 3 of the scheduled pulls a day. */
const RKEY = 'wt-gh-pull', WF = '/repos/siddharthjaswal/workout-tracker/actions/workflows/health.yml';
let pulling = false, pullEvery = 3000, pullMax = 180000;
const PULL_GAP = 2 * 60000, tokenError = m => Object.assign(new Error(m), { token:true });
async function ghRun(path, body) {
  const r = await fetch('https://api.github.com' + WF + path, { method:body ? 'POST' : 'GET', cache:'no-store', body:body ? JSON.stringify(body) : undefined, headers:{ Authorization:'Bearer ' + ls.get(RKEY), Accept:'application/vnd.github+json', 'Content-Type':'application/json' } });
  if (r.status === 401) throw tokenError('GitHub rejected the Sync now token. It may have expired, so make a new one in settings');
  if (r.status === 403 || r.status === 404) throw tokenError('The Sync now token can’t start the pull. It needs Actions, read and write, on workout-tracker');
  if (!r.ok) throw new Error('GitHub answered ' + r.status + '. Try again in a minute');
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const lastRun = async () => (await ghRun('/runs?event=workflow_dispatch&per_page=1')).workflow_runs[0] || {};
function setPull() { $('#pull-status').textContent = ls.get(RKEY) ? 'On. Fresh data arrives about 30 seconds after you open Today, or when you tap Sync now.' : 'Off. New food and weight can take hours to show, because GitHub runs the scheduled pull only 1 to 3 times a day.'; $('#pull-status').className = 'sync ' + (ls.get(RKEY) ? 'ok' : ''); }
async function pullNow(auto) {
  if (pulling) return;
  const show = on => { pulling = on; if (page === 'today') renderDayMeters(); };
  ls.set('wt-pull-at', String(Date.now())); show(true); let msg, tell = !auto;
  try {
    const before = (await lastRun()).id; await ghRun('/dispatches', { ref:'main', inputs:{ days:'2' } });
    let run = { id:before }, tries = pullMax / pullEvery;   // counted in tries, so time asleep in the background doesn't use them up
    do { await new Promise(r => setTimeout(r, pullEvery)); run = await lastRun().catch(e => { if (e instanceof TypeError) return run; throw e; }); } while ((run.id === before || run.status !== 'completed') && --tries > 0);
    if (run.id === before || run.status !== 'completed') msg = 'Google Health is taking longer than usual. Tap the cloud in a few minutes.';
    else if (run.conclusion !== 'success') msg = 'The Google Health pull failed. Try again in a few minutes.';
    else { while (syncing) await new Promise(r => setTimeout(r, 200)); clearTimeout(syncTimer); await syncNow(); msg = $('#sync-dot').classList.contains('ok') ? 'Up to date with Google Health.' : $('#sync-status').textContent; }
  } catch (e) { if (e.token) tell = true; else ls.del('wt-pull-at'); msg = navigator.onLine ? (e instanceof TypeError ? 'Couldn’t reach GitHub. Try again in a minute' : e.message) + '.' : 'You’re offline. Try again when you’re connected.'; }
  show(false); if (tell) toast(msg);
}
function autoPull() {
  if (page !== 'today' || document.visibilityState !== 'visible' || !navigator.onLine || !ls.get(TKEY) || !ls.get(RKEY)) return;
  if (Date.now() - Math.max(Date.parse((health() || {}).updated) || 0, +ls.get('wt-pull-at') || 0) > PULL_GAP) pullNow(true);
}
async function fetchHealth(force) {
  const g = gist(); if (!g || !ls.get(TKEY)) return;
  if (!force && Date.now() - (+ls.get('wt-health-at') || 0) < 3 * 60000) return;
  try { await takeHealth(await gh('/gists/' + g.id)); } catch (e) {}
}
$('#sync-save').addEventListener('click', async () => {
  const t = $('#gh-token').value.trim(); if (!t) return $('#gh-token').focus();
  ls.set(TKEY, t); $('#gh-token').value = ''; setSync('Connecting…');
  try { if (!Object.keys(S()).length && await restoreFromCloud(true)) return; await syncNow(); }   // fresh phone: pull what the cloud has
  catch (e) { setSync(`Could not connect: ${e.message}.`, 'bad'); }
});
$('#sync-restore').addEventListener('click', async () => { if (!ls.get(TKEY)) return setSync('Paste a token first.', 'bad'); try { await restoreFromCloud(false); } catch (e) { setSync(`Restore failed: ${e.message}.`, 'bad'); } });
$('#sync-off').addEventListener('click', () => { [TKEY, GKEY, RKEY, 'wt-synced', 'wt-pull-at'].forEach(ls.del); setSync('Cloud sync is off. Your data stays on this device.'); showSyncInfo(); setPull(); });
$('#pull-save').addEventListener('click', () => { const t = $('#pull-token').value.trim(); if (!t) return $('#pull-token').focus(); ls.set(RKEY, t); $('#pull-token').value = ''; setPull(); location.hash = 'today'; pullNow(); });
addEventListener('online', () => { scheduleSync(); fetchHealth(false); });

/* ---------- Pages: the hash decides. A session id opens Train on that session. ---------- */
const PAGES = [['today', 'Today', 'house'], ['train', 'Train', 'barbell'], ['history', 'History', 'calendar-dots'], ['progress', 'Progress', 'chart-line-up']];
const ALIAS = { overview:'today', log:'history', '':'today' };
const RENDER = { today:renderToday, train:renderTrain, history:renderHistory, progress:renderProgress, guide:() => { $('#g-score').innerHTML = SCORE.map(p => `<tr><td>${p.name}</td><td>${p.pts}</td><td>${p.how}</td></tr>`).join(''); } };
let page = null, keepDate = false; const scrolls = {};
function renderBar() {
  $('#brand').innerHTML = markSVG(weekState()) + '<span>Workout</span>';
  $('#nav').innerHTML = PAGES.map(([id, l, ic]) => `<a href="#${id === 'train' && page !== 'train' ? nextPlan().pick : id}"${id === page ? ' aria-current="page"' : ''}>${icon(id === page ? ic + '-fill' : ic)}<span>${l}</span></a>`).join('');
  $('#gear').innerHTML = icon(page === 'guide' ? 'gear-six-fill' : 'gear-six'); page === 'guide' ? $('#gear').setAttribute('aria-current', 'page') : $('#gear').removeAttribute('aria-current');
}
const renderPage = () => { RENDER[page](); renderBar(); };
/* Data arrived in the background: redraw, but never under someone's fingers. */
function refresh() { const a = document.activeElement; if (page && !(a && a.matches('input,textarea,select') && a.closest('main'))) renderPage(); }
function route() {
  let id = location.hash.slice(1); id = ALIAS[id] ?? id;
  if (DAY_BY_ID[id]) { if (!keepDate && (page !== 'train' || id !== trainDay)) goTrain(id); keepDate = false; id = 'train'; }
  else if (id === 'train' && page !== 'train') { const n = nextPlan(); goTrain(n.todaySess ? n.todaySess.day : n.pick); }
  if (!RENDER[id]) id = 'today';
  const same = page === id; if (page) scrolls[page] = scrollY;
  page = id; hideTip();
  document.querySelectorAll('.page').forEach(p => p.hidden = p.id !== 'p-' + id);
  document.title = id === 'today' ? 'Workout' : `${id === 'train' ? tday().tag : id === 'guide' ? 'Guide' : PAGES.find(p => p[0] === id)[1]} | Workout`;
  renderPage();
  if (!same || id === 'train') scrollTo({ top:id === 'train' || same ? 0 : scrolls[id] || 0, behavior:'instant' });
}
addEventListener('hashchange', () => { route(); autoPull(); });
let rz, lastW = innerWidth;
addEventListener('resize', () => { if (innerWidth === lastW) return; lastW = innerWidth; clearTimeout(rz); rz = setTimeout(() => { if (page === 'progress' || page === 'history') renderPage(); }, 150); });

/* ---------- Shared text (Android share sheet → this app) lands in the session note ---------- */
function acceptShare() {
  const u = new URL(location.href), text = ['share_title', 'share_text', 'share_url'].map(k => u.searchParams.get(k)).filter(Boolean).join('\n').trim();
  if (!u.searchParams.has('share_text') && !u.searchParams.has('share_title')) return null;
  history.replaceState(null, '', location.pathname + location.hash);
  if (!text) return null;
  const today = isoDate(), s = sessionsOn(today).sort((a, b) => ver(b).localeCompare(ver(a)))[0] || sessionsOn(addDays(today, -1))[0];   // today's session, else yesterday's, else a standalone note
  if (s) { s.note = (s.note ? s.note.trimEnd() + '\n\n' : '') + text; touch(s); hDay = s.date; persist(); return `Added to ${DAY_BY_ID[s.day].tag}, ${niceDate(s.date)}`; }
  X().push({ date:today, type:'Watch stats', dur:'', note:text, at:new Date().toISOString() }); persist(); return 'Saved as a note for today. No session logged yet.';
}

/* ---------- Boot ---------- */
const shared = acceptShare();
if (shared) { history.replaceState(null, '', location.pathname + '#history'); toast(shared); }
route();
if (ls.get(TKEY)) { const last = ls.get('wt-synced'); setSync(last ? `Last synced at ${hhmm(last)}.` : 'Connected, not synced yet.', last ? 'ok' : ''); scheduleSync(); } else setSync('Off. Connect it so your log survives a reinstall and your phone and laptop stay in step.');
showSyncInfo(); setPull(); setNotify(); notifySet(); fetchHealth(false); autoPull();
/* A new day rolled over while the app stayed open (installed PWA): move everything on to today. */
let bootDate = isoDate();
addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; fetchHealth(false); autoPull(); if (isoDate() === bootDate) return; if (logDate === bootDate) logDate = isoDate(); if (hDay === bootDate) hDay = isoDate(); bootDate = isoDate(); scoreMem = {}; drafts = {}; refresh(); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const had = !!navigator.serviceWorker.controller; navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('The app was updated', ['Reload', () => location.reload()]); });
}
