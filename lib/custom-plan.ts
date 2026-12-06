/**
 * "Use this plan" from the territory planner: saves plan blr-custom and builds its estimated beat plans with the
 * same code as the offline build (lib/plan/build.ts). Uses stored positions only: nothing is geocoded live, so
 * accounts outside the precomputed beats keep their approximate pins.
 */
import { z } from 'zod';
import { insertRows, query } from './db';
import { SEGMENTS } from './domain';
import { BEAT_PLAN_COLS, BEAT_ROUTE_COLS, TERRITORY_COLS, buildBeats, territoryRows, type PlanAccount } from './plan/build';
import { CITY_SPEED_KMH, DEFAULT_BEAT } from './plan/beats';
import { CUSTOM_PLAN } from './plan/cities';
import { planFromAssignment, type Unit } from './plan/territory';

export const customPlanSchema = z.object({
  n: z.number().int().min(2).max(12),
  assignment: z.record(z.string().regex(/^blr-l\d{3}$/), z.number().int().min(1).max(12)),
  segments: z.array(z.enum(SEGMENTS)).min(1).max(SEGMENTS.length).nullable().default(null),
  tiers: z.enum(['AB', 'A']).default('AB'),
  moved: z.number().int().min(0).max(500).default(0),
});
export type CustomPlanInput = z.infer<typeof customPlanSchema>;

export interface PlanMeta { planId: string; n: number; tiers: 'AB' | 'A'; segments: string[]; moved: number; cv: number; savedAt: string }

/**
 * The saved custom plan, or null. Reloading the demo data empties territories and beat_plans but not plan_meta,
 * so a plan only counts while its territory and beat rows still exist (no link to an empty week).
 */
export async function customPlanMeta(): Promise<PlanMeta | null> {
  const [r] = await query<any>(
    `SELECT m.* FROM plan_meta m
     WHERE m.plan_id = $1
       AND EXISTS (SELECT 1 FROM territories t WHERE t.plan_id = m.plan_id)
       AND EXISTS (SELECT 1 FROM beat_plans b WHERE b.plan_id = m.plan_id)`,
    [CUSTOM_PLAN]);
  if (!r) return null;
  return {
    planId: r.plan_id, n: Number(r.n_reps), tiers: r.tiers, segments: r.segments ? String(r.segments).split(',') : [],
    moved: Number(r.moved), cv: Number(r.cv), savedAt: new Date(r.saved_at).toISOString(),
  };
}

const placeholders = (from: number, n: number) => Array.from({ length: n }, (_, i) => `$${from + i}`).join(', ');

/** Bad input from the planner (shown to the user as a 400, not logged as a server error). */
export class PlanInputError extends Error {}

export async function applyCustomPlan(input: CustomPlanInput) {
  const tiers = input.tiers === 'A' ? ['A'] : ['A', 'B'];
  const segs = input.segments && input.segments.length < SEGMENTS.length ? input.segments : null;
  const where = `i.tier IN (${placeholders(1, tiers.length)})${segs ? ` AND a.segment IN (${placeholders(tiers.length + 1, segs.length)})` : ''}`;
  const params = [...tiers, ...(segs ?? [])];

  const locs = await query<any>(`SELECT id, name, lat, lon FROM localities WHERE city = 'Bangalore'`);
  const known = new Set(locs.map((l) => l.id as string));
  const unknown = Object.keys(input.assignment).filter((id) => !known.has(id));
  if (unknown.length) throw new PlanInputError(`Unknown locality ${unknown[0]}`);
  const missing = locs.filter((l) => !input.assignment[l.id]);
  if (missing.length) {
    throw new PlanInputError(`${missing.length === 1 ? '1 area has' : `${missing.length} areas have`} no rep (for example ${missing[0].name})`);
  }
  const used = new Set(Object.values(input.assignment));
  if ([...used].some((r) => r > input.n)) throw new PlanInputError(`Reps must be numbered 1–${input.n}`);
  for (let rep = 1; rep <= input.n; rep++) if (!used.has(rep)) throw new PlanInputError(`Rep ${rep} has no area`);

  const potRows = await query<any>(
    `SELECT a.locality_id AS id, sum(i.icp_score) AS p FROM accounts a JOIN icp_scores i ON i.account_id = a.id WHERE ${where} GROUP BY 1`, params);
  const pot = new Map(potRows.map((r) => [r.id as string, Number(r.p)]));
  const units: Unit[] = locs
    .filter((l) => input.assignment[l.id])
    .map((l) => ({ id: l.id, name: l.name, lat: Number(l.lat), lon: Number(l.lon), potential: pot.get(l.id) ?? 0 }));
  const plan = planFromAssignment(units, input.assignment, input.n);

  const rows = await query<any>(
    `SELECT a.id, a.name, a.lat, a.lon, a.approx_lat, a.approx_lon, a.locality_id, a.position_quality, i.icp_score, i.tier
     FROM accounts a JOIN icp_scores i ON i.account_id = a.id WHERE ${where}`, params);
  const accounts: PlanAccount[] = rows.map((r) => ({
    id: r.id, name: r.name, lat: Number(r.lat), lon: Number(r.lon), score: Number(r.icp_score), tier: r.tier, localityId: r.locality_id,
    quality: r.position_quality, approx: { lat: Number(r.approx_lat), lon: Number(r.approx_lon) },
  }));
  const b = buildBeats({
    planId: CUSTOM_PLAN, plan, units, accounts, tiers, effort: 'fast', evalOrders: true, variants: ['street', 'approx'],
    settings: { ...DEFAULT_BEAT, speedKmh: CITY_SPEED_KMH.Bangalore ?? DEFAULT_BEAT.speedKmh },
  });

  // Replace the previous saved plan (one shared custom plan for this demo).
  for (const table of ['territories', 'beat_plans', 'beat_routes']) await query(`DELETE FROM ${table} WHERE plan_id = $1`, [CUSTOM_PLAN]);
  const asRows = <T,>(xs: T[]) => xs as unknown as Record<string, unknown>[];
  await insertRows('territories', TERRITORY_COLS, asRows(territoryRows(CUSTOM_PLAN, 'Bangalore', plan, units).map((r) => ({ ...r, method: 'custom' }))));
  await insertRows('beat_plans', BEAT_PLAN_COLS, asRows(b.plans));
  await insertRows('beat_routes', BEAT_ROUTE_COLS, asRows(b.routes));
  await query(
    `INSERT INTO plan_meta(plan_id, n_reps, tiers, segments, moved, cv, saved_at) VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (plan_id) DO UPDATE SET n_reps = EXCLUDED.n_reps, tiers = EXCLUDED.tiers, segments = EXCLUDED.segments,
       moved = EXCLUDED.moved, cv = EXCLUDED.cv, saved_at = now()`,
    [CUSTOM_PLAN, input.n, input.tiers, (segs ?? []).join(','), input.moved, plan.cv]);

  const avgKm = (kind: string) => {
    const xs = b.routes.filter((r) => r.positions === 'street' && r.order_kind === kind);
    return xs.length ? +(xs.reduce((s, x) => s + x.km, 0) / xs.length).toFixed(2) : 0;
  };
  return {
    planId: CUSTOM_PLAN,
    n: input.n,
    cv: plan.cv,
    visits: b.plans.filter((p) => p.positions === 'street').length,
    kmPerDay: avgKm('optimised'),
    randomKmPerDay: avgKm('random'),
    reps: plan.reps.map((r) => ({ rep: r.rep, potential: r.potential, units: r.units, start: r.anchorName })),
  };
}
