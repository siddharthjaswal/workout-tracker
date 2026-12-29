/* Sync relay (Cloudflare Worker). Two callers, one job: start the Google Health pull on GitHub.
   POST /google  Google Health says food, water, weight, sleep or a workout changed. It checks HEALTH_KEY.
   POST /sync    the app's Sync now button, or Today being opened. It checks APP_KEY.
   GET  /sync    how the newest pull is doing, so the app knows when to read the result.
   It stores nothing and never sees the health data: Google sends only which type changed and when. */
const WF = 'https://api.github.com/repos/siddharthjaswal/workout-tracker/actions/workflows/health.yml';
const SITE = 'https://siddharthjaswal.github.io';
const CORS = { 'Access-Control-Allow-Origin':SITE, 'Access-Control-Allow-Methods':'GET, POST', 'Access-Control-Allow-Headers':'Authorization', 'Access-Control-Max-Age':'86400', 'Cache-Control':'no-store' };

async function github(env, path, body) {
  const r = await fetch(WF + path, { method:body ? 'POST' : 'GET', body:body && JSON.stringify(body),
    headers:{ Authorization:'Bearer ' + env.GITHUB_TOKEN, Accept:'application/vnd.github+json', 'X-GitHub-Api-Version':'2022-11-28', 'User-Agent':'workout-relay' } });
  if (!r.ok) throw Object.assign(new Error('GitHub answered ' + r.status), { status:r.status });
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const runs = async env => (await github(env, '/runs?per_page=5')).workflow_runs;
/* A pull that is still waiting will pick up the new data, so don't add another. One already running may have read too early, so do. */
async function start(env) {
  const list = await runs(env), waiting = list.find(r => ['queued', 'pending', 'waiting', 'requested'].includes(r.status));
  if (!waiting) await github(env, '/dispatches', { ref:'main', inputs:{ days:'2' } });
  return { before:Math.max(0, ...list.filter(r => r !== waiting).map(r => r.id)) };   // the pull to wait for has a higher id
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname, key = req.headers.get('Authorization'), is = k => !!k && key === 'Bearer ' + k;
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers:{ ...CORS, 'Content-Type':'application/json' } });

    if (path === '/google' && req.method === 'POST') {
      if (!is(env.HEALTH_KEY)) return new Response(null, { status:401 });
      const msg = await req.json().catch(() => null);
      if (msg && msg.type === 'verification') return new Response(null, { status:201 });
      try { await start(env); return new Response(null, { status:204 }); }
      catch (e) { console.error(e.message); return new Response(null, { status:503 }); }   // Google tries again for up to 24 hours
    }
    if (path === '/sync') {
      if (req.method === 'OPTIONS') return new Response(null, { status:204, headers:CORS });
      if (!is(env.APP_KEY)) return json({ error:'key' }, 401);
      try {
        if (req.method === 'POST') return json(await start(env));
        const r = (await runs(env))[0] || {}; return json({ id:r.id, status:r.status, conclusion:r.conclusion });
      } catch (e) { console.error(e.message); return json({ error:'github', status:e.status || 0 }, 502); }
    }
    return new Response('Not found', { status:404 });
  },
};
