/**
 * Road-network beat routes from OpenRouteService (keys step).
 *
 *   npm run routes:refresh                      # every default plan (blr-6, ruh-6, auh-2, shj-1, aan-1, rak-1, ajm-1)
 *   npm run routes:refresh -- --plans blr-6     # one plan
 *   npm run routes:refresh -- --limit 2         # first 2 rep-days only (a cheap trial)
 *   npm run routes:refresh -- --dry-run         # no calls: show what would be requested
 *   npm run routes:refresh -- --no-db           # write the CSVs only (then npm run db:load)
 *
 * For every rep-day and pin set of the stored (estimated) beats it makes 1 optimisation call (VROOM order under the
 * 10:00–19:00 window) and up to 3 directions calls (that order, the 2-opt order and the random order, on real roads).
 * Writes source = 'ors' rows into data/processed/beat_plans.csv + beat_routes.csv and into the database.
 *
 * Usage policy: one-off, run by hand; never called by the live site. At most ~37 requests a minute per endpoint
 * (free limit 40), stops before the daily quota (500 optimisations, 2,000 directions), and every answer is cached
 * in data/interim/ors_cache, so a re-run only pays for what changed. Without ORS_API_KEY it explains and exits 0.
 */
import './_env';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readCsvObjects, toCsv } from '../lib/csv';
import { DEFAULT_BEAT, orderDay } from '../lib/plan/beats';
import { BEAT_PLAN_COLS, BEAT_ROUTE_COLS, seedOf, type BeatPlanRow, type BeatRouteRow, type Positions } from '../lib/plan/build';
import { CITIES, planId } from '../lib/plan/cities';
import {
  ORS_BASE,
  ORS_PATHS,
  ORS_LIMITS,
  ORS_PROFILE,
  directionsBody,
  optimizationBody,
  orsError,
  parseDirections,
  parseOptimization,
  roadSchedule,
  routeRow,
  straightKm,
  type OrsStop,
  type RepDayKey,
  type RoadPath,
} from '../lib/plan/ors';

const ROOT = process.cwd();
const P = (f: string) => path.join(ROOT, 'data', 'processed', f);
const CACHE = path.join(ROOT, 'data', 'interim', 'ors_cache');
const USER_AGENT = 'BeatPlan-routes/0.1 (open-source portfolio demo; one-off cached requests; under 40/minute)';
// Tests point ORS_BASE_URL at a local fake server; only then may ORS_GAP_MS shorten the gap between calls.
const BASE = process.env.ORS_BASE_URL?.trim() || ORS_BASE;
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE);
const GAP_MS = LOCAL && process.env.ORS_GAP_MS ? Number(process.env.ORS_GAP_MS) : 1600; // ≈ 37 requests a minute per endpoint
const SETTINGS = DEFAULT_BEAT;

// ---------- arguments ----------
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const DEFAULT_PLANS = CITIES.map((c) => planId(c.key, c.defaultN));
const plans = (opt('plans')?.split(',').map((s) => s.trim()).filter(Boolean)) ?? DEFAULT_PLANS;
const limit = opt('limit') ? Math.max(1, Number(opt('limit'))) : Infinity;
const dryRun = flag('dry-run');
const noDb = flag('no-db');
const unknown = plans.filter((p) => !DEFAULT_PLANS.includes(p));
if (unknown.length) {
  console.error(`[routes] only plans with stored beats can be refreshed: ${DEFAULT_PLANS.join(', ')} (got ${unknown.join(', ')})`);
  process.exit(1);
}

// ---------- stored beats ----------
const read = (f: string) => (fs.existsSync(P(f)) ? readCsvObjects(fs.readFileSync(P(f), 'utf8')) : []);
const allPlans = read('beat_plans.csv');
const allRoutes = read('beat_routes.csv');
if (!allPlans.length) {
  console.error('[routes] data/processed/beat_plans.csv is missing: run npm run data:prep and npm run plans:build first.');
  process.exit(1);
}
const icp = new Map(read('icp_scores.csv').map((r) => [r.account_id, r]));

interface Job {
  key: RepDayKey;
  start: OrsStop & { name: string };
  twoOpt: OrsStop[];
  random: OrsStop[];
}
const k = (r: Record<string, unknown> | RepDayKey) => { const x = r as Record<string, unknown>; return `${x.plan_id}|${x.rep}|${x.day}|${x.positions}`; };
const groups = new Map<string, Record<string, string>[]>();
for (const r of allPlans) {
  if (r.source !== 'estimated' || !plans.includes(r.plan_id)) continue;
  if (!groups.has(k(r))) groups.set(k(r), []);
  groups.get(k(r))!.push(r);
}
const startRow = new Map(allRoutes.filter((r) => r.source === 'estimated' && r.order_kind === 'optimised').map((r) => [k(r), r]));
const randomKm = new Map(allRoutes.filter((r) => r.source === 'estimated' && r.order_kind === 'random').map((r) => [k(r), Number(r.km)]));
const tierRank = (t: string) => (t === 'A' ? 0 : t === 'B' ? 1 : 2);

const jobs: Job[] = [];
let randomMismatch = 0;
for (const [key, rows] of groups) {
  const sr = startRow.get(key);
  if (!sr) continue;
  const [plan_id, rep, day, positions] = key.split('|');
  const stops = rows.sort((a, b) => Number(a.seq) - Number(b.seq)).map((r) => ({ id: r.account_id, lat: Number(r.lat), lon: Number(r.lon) }));
  const start = { id: 'start', name: sr.start_name, lat: Number(sr.start_lat), lon: Number(sr.start_lon) };
  // The eval's random order: the day's accounts in week order (tier, then score, then id), shuffled with the same seed.
  const weekOrder = [...stops].sort((a, b) => {
    const x = icp.get(a.id), y = icp.get(b.id);
    return tierRank(x?.tier ?? 'C') - tierRank(y?.tier ?? 'C') || Number(y?.icp_score ?? 0) - Number(x?.icp_score ?? 0) || a.id.localeCompare(b.id);
  });
  const random = orderDay(start, weekOrder, 'random', seedOf(`${plan_id}|${rep}|${day}|random`));
  const want = randomKm.get(key);
  if (want !== undefined && Math.abs(straightKm(start, random) - want) > 0.02) randomMismatch++;
  jobs.push({ key: { plan_id, rep: Number(rep), day: Number(day), positions: positions as Positions }, start, twoOpt: stops, random });
}
jobs.sort((a, b) => plans.indexOf(a.key.plan_id) - plans.indexOf(b.key.plan_id) || a.key.rep - b.key.rep || a.key.day - b.key.day || a.key.positions.localeCompare(b.key.positions));
const todo = jobs.slice(0, limit);

// ---------- cache + rate-limited calls ----------
type Endpoint = 'optimization' | 'directions';
const cachePath = (ep: Endpoint, body: unknown) =>
  path.join(CACHE, `${ep}-${crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 16)}.json`);
const cached = (ep: Endpoint, body: unknown) => fs.existsSync(cachePath(ep, body));
const sent: Record<Endpoint, number> = { optimization: 0, directions: 0 };
const hits: Record<Endpoint, number> = { optimization: 0, directions: 0 };
const lastCall: Record<Endpoint, number> = { optimization: 0, directions: 0 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class QuotaStop extends Error {}

async function ors(ep: Endpoint, body: unknown): Promise<any> {
  const file = cachePath(ep, body);
  if (fs.existsSync(file)) {
    hits[ep]++;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  // Leave a margin under the daily quota for the account's other use.
  if (sent[ep] >= ORS_LIMITS[ep].day - 10) throw new QuotaStop(`daily ${ep} quota nearly used`);
  const url = ep === 'optimization' ? `${BASE}${ORS_PATHS.optimization}` : `${BASE}${ORS_PATHS.directions}/${ORS_PROFILE}/geojson`;
  for (let attempt = 1; ; attempt++) {
    const wait = lastCall[ep] + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall[ep] = Date.now();
    sent[ep]++;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: process.env.ORS_API_KEY!.trim(), 'Content-Type': 'application/json', Accept: 'application/json, application/geo+json', 'User-Agent': USER_AGENT },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      if (attempt < 3) { await sleep(5000); continue; }
      throw new Error(`network error: ${(e as Error).message}`);
    }
    const j = await res.json().catch(() => null);
    if (res.ok) {
      fs.mkdirSync(CACHE, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(j));
      return j;
    }
    if (res.status === 401 || res.status === 403) throw new QuotaStop(orsError(res.status, j));
    if (res.status === 429 && attempt < 3) {
      // Per-minute limit: wait a full minute. A daily-quota 429 fails again and stops the run.
      console.warn('[routes] rate limit reached, waiting 65 s');
      await sleep(65000);
      continue;
    }
    if (res.status === 429) throw new QuotaStop(orsError(res.status, j));
    if (res.status >= 500 && attempt < 2) { await sleep(5000); continue; }
    throw new Error(orsError(res.status, j));
  }
}

// ---------- plan ----------
const optCalls = todo.filter((j) => !cached('optimization', optimizationBody(j.start, j.twoOpt, SETTINGS))).length;
console.log(`[routes] ${todo.length} rep-days to refresh (${[...new Set(todo.map((j) => j.key.plan_id))].join(', ')}), ${optCalls} not cached yet`);
console.log(`[routes] at most ${optCalls} optimisation + ${optCalls * 3} directions calls (free plan: ${ORS_LIMITS.optimization.day} + ${ORS_LIMITS.directions.day} a day), about ${Math.ceil((optCalls * 3 * GAP_MS) / 60000)} min`);
if (randomMismatch) console.warn(`[routes] ${randomMismatch} rep-days: the random order no longer matches plans:build (compare with care)`);

if (dryRun) {
  console.log('[routes] dry run: nothing requested, nothing written.');
  process.exit(0);
}
if (!process.env.ORS_API_KEY?.trim()) {
  console.log(
    [
      '[routes] ORS_API_KEY is not set, so nothing was requested. Beat routes stay "estimated" (straight-line + modelled minutes).',
      '         Get a free key at https://openrouteservice.org/dev/#/signup, add ORS_API_KEY=… to .env.local, then run npm run routes:refresh.',
    ].join('\n'),
  );
  process.exit(0);
}

// ---------- run ----------
const computedAt = new Date().toISOString().slice(0, 19) + 'Z';
const newPlans: BeatPlanRow[] = [];
const newRoutes: BeatRouteRow[] = [];
const done = new Set<string>();
const failed: string[] = [];
let late = 0;
let unassigned = 0;
let stoppedEarly = '';
const t0 = Date.now();

for (const [i, j] of todo.entries()) {
  const label = `${j.key.plan_id} rep ${j.key.rep} day ${j.key.day} ${j.key.positions}`;
  try {
    const vroom = parseOptimization(await ors('optimization', optimizationBody(j.start, j.twoOpt, SETTINGS)), j.twoOpt);
    unassigned += vroom.unassigned;
    const drive = async (stops: OrsStop[]): Promise<RoadPath> => parseDirections(await ors('directions', directionsBody(j.start, stops)), stops.length);
    const roadOpt = await drive(vroom.order);
    const roadTwo = await drive(j.twoOpt);
    const roadRnd = await drive(j.random);
    const sch = roadSchedule(j.key, vroom.order, roadOpt, SETTINGS);
    if (sch.late) late++;
    newPlans.push(...sch.plans);
    newRoutes.push(
      routeRow(j.key, 'ors-optimised', j.start, vroom.order, roadOpt, SETTINGS, computedAt),
      routeRow(j.key, 'optimised', j.start, j.twoOpt, roadTwo, SETTINGS, computedAt),
      routeRow(j.key, 'random', j.start, j.random, roadRnd, SETTINGS, computedAt),
    );
    done.add(k(j.key));
    if ((i + 1) % 10 === 0 || i === todo.length - 1) console.log(`[routes] ${i + 1}/${todo.length} rep-days (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
  } catch (e) {
    if (e instanceof QuotaStop) { stoppedEarly = e.message; break; }
    failed.push(`${label}: ${(e as Error).message}`);
  }
}

// ---------- write ----------
if (done.size) {
  const keepPlans = allPlans.filter((r) => !(r.source === 'ors' && done.has(k(r))));
  const keepRoutes = allRoutes.filter((r) => !(r.source === 'ors' && done.has(k(r))));
  fs.writeFileSync(P('beat_plans.csv'), toCsv(BEAT_PLAN_COLS, [...keepPlans, ...(newPlans as unknown as Record<string, unknown>[])]));
  fs.writeFileSync(P('beat_routes.csv'), toCsv(BEAT_ROUTE_COLS, [...keepRoutes, ...(newRoutes as unknown as Record<string, unknown>[])]));
  console.log(`[routes] wrote ${newPlans.length} stops and ${newRoutes.length} routes (source = ors) to data/processed`);

  if (!noDb) {
    try {
      const { closeDb, dbMode, insertRows, migrate, query } = await import('../lib/db');
      await migrate();
      for (const key of done) {
        const [pid, rep, day, pos] = key.split('|');
        for (const t of ['beat_plans', 'beat_routes']) {
          await query(`DELETE FROM ${t} WHERE source = 'ors' AND plan_id = $1 AND rep = $2 AND day = $3 AND positions = $4`, [pid, Number(rep), Number(day), pos]);
        }
      }
      await insertRows('beat_plans', BEAT_PLAN_COLS, newPlans as unknown as Record<string, unknown>[]);
      await insertRows('beat_routes', BEAT_ROUTE_COLS, newRoutes as unknown as Record<string, unknown>[]);
      console.log(`[routes] database updated (mode=${dbMode()})`);
      await closeDb();
    } catch (e) {
      console.warn(`[routes] could not update the database (${(e as Error).message.slice(0, 160)}). Stop the dev server and run npm run db:load.`);
    }
  }
}

// ---------- summary ----------
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
const of = (kind: string, pos: string, f: 'km' | 'minutes' | 'straight_km' = 'km') => mean(newRoutes.filter((r) => r.order_kind === kind && r.positions === pos).map((r) => r[f]));
console.log(`\n[routes] requests: optimisation ${sent.optimization} sent / ${hits.optimization} cached · directions ${sent.directions} sent / ${hits.directions} cached`);
for (const pos of [...new Set(newRoutes.map((r) => r.positions))]) {
  const o = of('ors-optimised', pos), t = of('optimised', pos), r = of('random', pos);
  console.log(
    `[routes] ${pos}: road km/day optimiser ${o.toFixed(1)} · 2-opt plan ${t.toFixed(1)} · random ${r.toFixed(1)} ` +
      `(saves ${((1 - o / r) * 100).toFixed(1)}% vs random) · road/straight-line ${(o / of('ors-optimised', pos, 'straight_km')).toFixed(2)}`,
  );
}
if (unassigned) console.log(`[routes] ${unassigned} visits did not fit the optimiser's 10:00–19:00 window and were added at the end of their day`);
if (late) console.log(`[routes] ${late} rep-days end after ${SETTINGS.dayEnd} on real roads (kept, shown with their real times)`);
if (failed.length) {
  console.warn(`[routes] ${failed.length} rep-days stay estimated:`);
  for (const f of failed.slice(0, 10)) console.warn(`  ${f}`);
}
if (stoppedEarly) console.warn(`[routes] stopped early: ${stoppedEarly} Re-run later; cached answers are reused.`);
console.log(`[routes] ${done.size}/${todo.length} rep-days now on the road network.`);
if (done.size) console.log('[routes] next: npm run eval (road-km metrics) and check a beat page for the "road network" badge.');
process.exit(stoppedEarly && !done.size ? 1 : 0);
