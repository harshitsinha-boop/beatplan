import './_env';
import { DEMO_SCENARIO } from '../lib/plan/launch';

/**
 * Usage: npm run smoke -- <base-url> [--live]   (default http://localhost:3000)
 * Read-only checks of every screen and the AI actions. It never logs a visit, saves a plan or runs a job.
 * --live fails the AI checks if they answer from saved fixtures (mode=mock) instead of Gemini or its cache.
 */
const base = (process.argv.find((a) => a.startsWith('http')) ?? process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const live = process.argv.includes('--live');
let failed = 0;

async function check(name: string, fn: () => Promise<string | void>) {
  try {
    const note = await fn();
    console.log(`✅ ${name}${note ? ' – ' + note : ''}`);
  } catch (e) {
    failed++;
    console.log(`❌ ${name} – ${(e as Error).message}`);
  }
}
async function get(p: string) {
  const r = await fetch(base + p);
  if (!r.ok) throw new Error(`${p} -> HTTP ${r.status}`);
  return r;
}
async function post(p: string, body: unknown) {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${p} -> HTTP ${r.status}${j.error ? `: ${j.error}` : ''}`);
  return j;
}
/** In --live runs an AI answer must come from Gemini or its cache, not a saved fixture. Rules-based answers are reported. */
function aiMeta(meta: any): string {
  if (live && meta?.mode === 'mock') throw new Error('expected live/cache mode but got mock (saved fixture)');
  return `mode=${meta?.mode} model=${meta?.model} ${meta?.latencyMs ?? '?'}ms${meta?.mode === 'template' && meta?.note ? ` (${String(meta.note).slice(0, 80)})` : ''}`;
}
const page = (p: string, must: RegExp) => async () => {
  const t = await (await get(p)).text();
  if (!must.test(t)) throw new Error(`expected text ${must} missing`);
};

await check('home page', page('/', /Take the 60-second tour/));
await check('/api/health', async () => {
  const j: any = await (await get('/api/health')).json();
  if (!j.ok) throw new Error(JSON.stringify(j));
  if (!j.accounts) throw new Error('no accounts – run npm run db:load');
  return `db=${j.db} accounts=${j.accounts}`;
});
await check('market map data (Bangalore)', async () => {
  const j: any = await (await get('/api/map?city=blr')).json();
  const n = j.ids?.length ?? 0;
  if (!n) throw new Error('no points');
  const routes: { source: string }[] = j.routes ?? [];
  return `${n} restaurants · ${routes.filter((r) => r.source === 'ors').length} of ${routes.length} rep-days on real roads`;
});
await check('market map data (Sharjah)', async () => { await get('/api/map?city=shj'); });
await check('map page', page('/map', /Market map|map/i));
await check('territory planner', page('/territories', /territor/i));
await check('Rep 3 beat plan', page('/beat/3', /Rep 3/));
await check('account card', page('/account/blr-11468', /blr-11468|ICP|score/i));
await check('pitch coach', async () => {
  const j: any = await (await get('/api/pitch?id=blr-11468')).json();
  if (!j.pitch?.opener) throw new Error('no pitch');
  return aiMeta(j.meta);
});
await check('pitch coach (Arabic, Riyadh)', async () => {
  const j: any = await (await get('/api/pitch?id=ruh-09492')).json();
  if (!j.pitch?.arabic?.opener) throw new Error('no Arabic opener');
  return aiMeta(j.meta);
});
await check('expansion page', page('/expansion', /Expansion|launch/i));
await check('launch memo (Abu Dhabi + Sharjah, 3 reps)', async () => aiMeta((await post('/api/expansion/memo', DEMO_SCENARIO)).meta));
await check('monthly review page', page('/review', /review/i));
await check('monthly review', async () => {
  const j = await post('/api/review', { planId: 'blr-6' });
  return `${j.month} · ${aiMeta(j.meta)}`;
});
await check('automations page', page('/automations', /Automations|Outbox/i));
await check('cron route refuses calls without CRON_SECRET', async () => {
  const r = await fetch(`${base}/api/cron/monday-beat-plans`);
  if (r.status !== 401) throw new Error(`expected 401, got ${r.status}`);
});
await check('how-it-works page', page('/how-it-works', /How it works|how it works/i));
await check('/evals page', page('/evals', /Evals/));

console.log(failed ? `\n${failed} check(s) failed` : '\nAll smoke checks passed');
process.exit(failed ? 1 : 0);
