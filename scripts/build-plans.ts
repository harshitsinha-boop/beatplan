/**
 * Builds rep territories, estimated beat plans and route summaries from data/processed CSVs.
 *
 *   npm run plans:build
 *
 * Writes data/processed/{territories,beat_plans,beat_routes,visits}.csv and data/interim/beat_accounts.csv
 * (the addresses the one-off street geocoder looks up). Uses the same TypeScript planner as the app.
 * Road-network rows (source = ors, from `npm run routes:refresh`) are kept as long as their day still holds
 * exactly the same accounts; otherwise they are dropped and the script tells you to refresh.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readCsvObjects, toCsv } from '../lib/csv';
import { balancedTerritories, naiveTerritories, type TerritoryPlan, type Unit } from '../lib/plan/territory';
import { CITY_SPEED_KMH, DEFAULT_BEAT, type BeatSettings } from '../lib/plan/beats';
import {
  BEAT_PLAN_COLS,
  BEAT_ROUTE_COLS,
  TERRITORY_COLS,
  buildBeats,
  seedOf,
  territoryRows,
  type BeatPlanRow,
  type BeatRouteRow,
  type PlanAccount,
  type TerritoryRow,
} from '../lib/plan/build';
import { CITIES, planId } from '../lib/plan/cities';
import { rng } from '../lib/plan/geo';

const ROOT = process.cwd();
const P = (f: string) => path.join(ROOT, 'data', 'processed', f);
const read = (f: string) => (fs.existsSync(P(f)) ? readCsvObjects(fs.readFileSync(P(f), 'utf8')) : []);
const t0 = Date.now();

console.log('[plans] reading processed CSVs');
const localities = read('localities.csv');
const icp = new Map(read('icp_scores.csv').map((r) => [r.account_id, r]));
const blr = read('accounts.csv');
const gcc = read('market_accounts.csv');
if (!localities.length || !blr.length) throw new Error('Run the pipeline first (npm run data:prep): localities.csv / accounts.csv missing.');

function unitsFor(city: string): Unit[] {
  return localities
    .filter((l) => l.city === city)
    .map((l) => ({ id: l.id, name: l.name, lat: Number(l.lat), lon: Number(l.lon), potential: Number(l.potential) }));
}

function accountsFor(city: string): PlanAccount[] {
  const src = city === 'Bangalore' ? blr : gcc.filter((r) => r.city === city);
  return src.map((r) => {
    const s = icp.get(r.id);
    const a: PlanAccount = {
      id: r.id,
      name: r.name,
      lat: Number(r.lat),
      lon: Number(r.lon),
      score: Number(s?.icp_score ?? 0),
      tier: s?.tier ?? 'C',
      localityId: r.locality_id,
      quality: r.position_quality,
    };
    if (city === 'Bangalore') a.approx = { lat: Number(r.approx_lat), lon: Number(r.approx_lon) };
    return a;
  });
}

const territories: TerritoryRow[] = [];
const beatPlans: BeatPlanRow[] = [];
const beatRoutes: BeatRouteRow[] = [];
const balanceReport: { plan: string; cvBalanced: number; cvNaive: number }[] = [];
const memberSets = new Map<string, string>(); // `${plan}|${rep}|${day}` → sorted ids (for ORS staleness)
const beatAccountIds = new Set<string>();
let blr6: { plan: TerritoryPlan; ranked: Map<number, PlanAccount[]> } | null = null;

for (const c of CITIES) {
  const units = unitsFor(c.city);
  const accounts = accountsFor(c.city);
  const settings: BeatSettings = { ...DEFAULT_BEAT, speedKmh: CITY_SPEED_KMH[c.city] ?? 30 };
  for (const n of c.ns) {
    const bal = balancedTerritories(units, n, { seed: seedOf(`${c.key}-${n}`) % 100000 });
    const naive = naiveTerritories(units, n, seedOf(`${c.key}-${n}-naive`) % 100000);
    territories.push(...territoryRows(planId(c.key, n), c.city, bal, units));
    territories.push(...territoryRows(planId(c.key, n, 'naive'), c.city, naive, units));
    balanceReport.push({ plan: planId(c.key, n), cvBalanced: bal.cv, cvNaive: naive.cv });
    const withBeats = c.key === 'blr' || n === c.defaultN;
    if (!withBeats) continue;
    const pid = planId(c.key, n);
    const b = buildBeats({ planId: pid, plan: bal, units, accounts, settings, variants: c.positions, evalOrders: true });
    beatPlans.push(...b.plans);
    beatRoutes.push(...b.routes);
    for (const [k, ids] of b.members) {
      memberSets.set(`${pid}|${k}`, [...ids].sort().join(' '));
      if (c.key === 'blr') ids.forEach((id) => beatAccountIds.add(id));
    }
    if (pid === 'blr-6') blr6 = { plan: bal, ranked: b.ranked };
  }
  console.log(`[plans] ${c.city}: ${c.ns.length} plans, ${units.length} units, ${accounts.length} accounts (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

// Keep road-network (ORS) rows whose day still has exactly the same accounts.
const oldPlans = read('beat_plans.csv').filter((r) => r.source === 'ors');
const oldRoutes = read('beat_routes.csv').filter((r) => r.source === 'ors');
const orsKeys = new Map<string, string[]>();
for (const r of oldPlans) {
  const k = `${r.plan_id}|${r.rep}|${r.day}|${r.positions}`;
  if (!orsKeys.has(k)) orsKeys.set(k, []);
  orsKeys.get(k)!.push(r.account_id);
}
const fresh = new Set<string>();
let stale = 0;
for (const [k, ids] of orsKeys) {
  const [pid, rep, day] = k.split('|');
  if (memberSets.get(`${pid}|${rep}|${day}`) === [...ids].sort().join(' ')) fresh.add(k);
  else stale++;
}
const keep = (r: Record<string, string>) => fresh.has(`${r.plan_id}|${r.rep}|${r.day}|${r.positions}`);
const keptPlans = oldPlans.filter(keep);
const keptRoutes = oldRoutes.filter(keep);
if (stale) console.warn(`[plans] ${stale} ORS rep-days no longer match their accounts and were dropped: run npm run routes:refresh`);

// Simulated visit history for blr-6 (clearly labelled simulated = 1): 4 past weeks, reps visit A/B accounts
// in their own territory, A-tier more often. Used to demo the monthly review; real logged visits are kept apart.
const visits: Record<string, unknown>[] = [];
if (blr6) {
  const weeks = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'];
  const OUT: Record<string, [string, number][]> = {
    A: [['met_owner', 0.28], ['revisit', 0.2], ['demo_booked', 0.2], ['trial_started', 0.08], ['won', 0.03], ['not_interested', 0.16], ['closed', 0.05]],
    B: [['met_owner', 0.3], ['revisit', 0.24], ['demo_booked', 0.13], ['trial_started', 0.04], ['won', 0.01], ['not_interested', 0.22], ['closed', 0.06]],
  };
  const NEXT: Record<string, string[]> = {
    met_owner: ['Send the price sheet on WhatsApp', 'Share a 2-minute demo video', 'Come back with the billing-only plan'],
    revisit: ['Owner was out: come back after 3 pm', 'Manager asked to return on a weekday afternoon'],
    demo_booked: ['Demo on a tablet at the counter', 'Bring the inventory module to the demo'],
    trial_started: ['Check the trial set-up in 3 days', 'Train the cashier on KOT printing'],
    won: ['Hand over to onboarding'],
    not_interested: ['Re-check in 6 months'],
    closed: ['Remove from the territory'],
  };
  const rand = rng(20261102);
  const pick = (opts: [string, number][]) => {
    let t = rand();
    for (const [o, p] of opts) { t -= p; if (t <= 0) return o; }
    return opts[opts.length - 1][0];
  };
  for (const [rep, ranked] of blr6.ranked) {
    const pool = ranked.slice(0, 220);
    let followUps: string[] = [];
    weeks.forEach((monday) => {
      const chosen = new Set<string>(followUps.slice(0, 10));
      const w = pool.map((a) => (a.tier === 'A' ? 3 : 1) * (a.score / 100));
      while (chosen.size < 38 && chosen.size < pool.length) {
        let t = rand() * w.reduce((s, x) => s + x, 0);
        for (let i = 0; i < pool.length; i++) {
          t -= w[i];
          if (t <= 0) { chosen.add(pool[i].id); w[i] = 0; break; }
        }
      }
      followUps = [];
      [...chosen].forEach((id, i) => {
        const a = pool.find((x) => x.id === id)!;
        const outcome = pick(OUT[a.tier] ?? OUT.B);
        if (outcome === 'revisit' || outcome === 'demo_booked') followUps.push(id);
        const day = new Date(`${monday}T00:00:00Z`);
        day.setUTCDate(day.getUTCDate() + (i % 5));
        const nexts = NEXT[outcome];
        visits.push({
          account_id: id, plan_id: 'blr-6', rep, visited_on: day.toISOString().slice(0, 10), outcome,
          next_step: nexts[Math.floor(rand() * nexts.length)], note: 'Simulated demo history', simulated: 1,
        });
      });
    });
  }
}

const write = (f: string, cols: string[], rows: Record<string, unknown>[]) => {
  fs.writeFileSync(P(f), toCsv(cols, rows));
  console.log(`[plans] wrote data/processed/${f} (${rows.length.toLocaleString()} rows)`);
};
write('territories.csv', TERRITORY_COLS, territories as unknown as Record<string, unknown>[]);
write('beat_plans.csv', BEAT_PLAN_COLS, [...beatPlans, ...keptPlans] as unknown as Record<string, unknown>[]);
write('beat_routes.csv', BEAT_ROUTE_COLS, [...beatRoutes, ...keptRoutes] as unknown as Record<string, unknown>[]);
write('visits.csv', ['account_id', 'plan_id', 'rep', 'visited_on', 'outcome', 'next_step', 'note', 'simulated'], visits);

// Addresses for the one-off street geocoder (pipeline/geocode_addresses.py): every Bangalore beat account.
const locById = new Map(localities.map((l) => [l.id, l]));
const interim = path.join(ROOT, 'data', 'interim');
fs.mkdirSync(interim, { recursive: true });
const beatRows = blr
  .filter((r) => beatAccountIds.has(r.id))
  .map((r) => ({ id: r.id, name: r.name, address: r.address, locality: r.locality, loc_lat: locById.get(r.locality_id)?.lat, loc_lon: locById.get(r.locality_id)?.lon }));
fs.writeFileSync(path.join(interim, 'beat_accounts.csv'), toCsv(['id', 'name', 'address', 'locality', 'loc_lat', 'loc_lon'], beatRows));
console.log(`[plans] wrote data/interim/beat_accounts.csv (${beatRows.length} Bangalore beat accounts)`);

// Summary.
console.log('\n[plans] territory balance (CV of potential per rep; target < 0.15)');
for (const r of balanceReport.filter((x) => x.plan.startsWith('blr') || x.plan.endsWith(`-${CITIES.find((c) => x.plan.startsWith(c.key))?.defaultN}`))) {
  console.log(`  ${r.plan.padEnd(8)} balanced ${r.cvBalanced.toFixed(3)}   naive ${r.cvNaive.toFixed(3)}`);
}
const sum = (pid: string, pos: string, kind: string) => {
  const rows = beatRoutes.filter((r) => r.plan_id === pid && r.positions === pos && r.order_kind === kind);
  return rows.length ? rows.reduce((s, r) => s + r.km, 0) / rows.length : NaN;
};
for (const pos of ['street', 'approx']) {
  console.log(`[plans] blr-6 ${pos}: mean straight-line km/day optimised ${sum('blr-6', pos, 'optimised').toFixed(1)} · nearest ${sum('blr-6', pos, 'nearest').toFixed(1)} · random ${sum('blr-6', pos, 'random').toFixed(1)}`);
}
console.log(`[plans] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
