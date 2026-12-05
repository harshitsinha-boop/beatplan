/**
 * Turns a territory plan into table rows: territories, beat_plans and beat_routes (source = estimated).
 * Shared by the offline builder (scripts/build-plans.ts) and the planner's "Apply" API, so a plan made in the
 * app is built exactly like the precomputed ones.
 */
import { haversineKm, type LatLon } from './geo';
import {
  orderDay,
  pathKm,
  pathMinutes,
  pickWeek,
  scheduleDay,
  splitDays,
  type BeatAccount,
  type BeatSettings,
} from './beats';
import type { TerritoryPlan, Unit } from './territory';

export type Positions = 'street' | 'approx' | 'source';

export interface PlanAccount extends BeatAccount {
  localityId: string;
  /** Bangalore: the fixed approximate spot near the locality centre */
  approx?: LatLon;
  /** 'street-matched' | 'approximate' | 'source coordinates' */
  quality: string;
}

export interface TerritoryRow {
  plan_id: string; city: string; n_reps: number; method: string; rep: number; locality_id: string; potential: number;
}
export interface BeatPlanRow {
  plan_id: string; rep: number; day: number; positions: Positions; source: 'estimated' | 'ors'; seq: number;
  account_id: string; arrive: string; depart: string; leg_km: number; leg_min: number; lat: number; lon: number;
}
export interface BeatRouteRow {
  plan_id: string; rep: number; day: number; positions: Positions; source: 'estimated' | 'ors'; order_kind: string;
  stops: number; km: number; minutes: number; straight_km: number; geometry: string;
  start_lat: number; start_lon: number; start_name: string; computed_at: string;
}

export const TERRITORY_COLS = ['plan_id', 'city', 'n_reps', 'method', 'rep', 'locality_id', 'potential'];
export const BEAT_PLAN_COLS = ['plan_id', 'rep', 'day', 'positions', 'source', 'seq', 'account_id', 'arrive', 'depart', 'leg_km', 'leg_min', 'lat', 'lon'];
export const BEAT_ROUTE_COLS = ['plan_id', 'rep', 'day', 'positions', 'source', 'order_kind', 'stops', 'km', 'minutes', 'straight_km', 'geometry', 'start_lat', 'start_lon', 'start_name', 'computed_at'];

/** FNV-1a: a stable numeric seed from a string. */
export function seedOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function territoryRows(planId: string, city: string, plan: TerritoryPlan, units: Unit[]): TerritoryRow[] {
  return units
    .filter((u) => plan.assignment[u.id])
    .map((u) => ({ plan_id: planId, city, n_reps: plan.n, method: plan.method, rep: plan.assignment[u.id], locality_id: u.id, potential: +u.potential.toFixed(1) }));
}

const at = (a: PlanAccount, v: Positions): PlanAccount => (v === 'approx' && a.approx ? { ...a, lat: a.approx.lat, lon: a.approx.lon } : a);

export interface BeatBuild {
  plans: BeatPlanRow[];
  routes: BeatRouteRow[];
  /** `${rep}|${day}` → account ids visited that day (same for every positions variant) */
  members: Map<string, string[]>;
  /** each rep's ranked candidate list (A then B by ICP), for "next week" and the simulated history */
  ranked: Map<number, PlanAccount[]>;
}

export interface BeatBuildInput {
  planId: string;
  plan: TerritoryPlan;
  units: Unit[];
  accounts: PlanAccount[];
  settings: BeatSettings;
  /** first variant decides the day split; Bangalore: ['street', 'approx'], GCC: ['source'] */
  variants: Positions[];
  /** also store the random / nearest-neighbour orders for the route-efficiency eval */
  evalOrders?: boolean;
  tiers?: string[];
  segments?: string[] | null;
  segmentOf?: (id: string) => string;
  /** split effort: offline builds use more restarts */
  effort?: 'full' | 'fast';
}

export function buildBeats(input: BeatBuildInput): BeatBuild {
  const { planId, plan, units, accounts, settings, variants, evalOrders = false } = input;
  const tiers = new Set(input.tiers ?? ['A', 'B']);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const byRep = new Map<number, PlanAccount[]>();
  for (const a of accounts) {
    const rep = plan.assignment[a.localityId];
    if (!rep || !tiers.has(a.tier)) continue;
    if (input.segments && input.segments.length && input.segmentOf && !input.segments.includes(input.segmentOf(a.id))) continue;
    if (!byRep.has(rep)) byRep.set(rep, []);
    byRep.get(rep)!.push(a);
  }
  const out: BeatBuild = { plans: [], routes: [], members: new Map(), ranked: new Map() };
  for (const r of plan.reps) {
    const anchor = unitById.get(r.anchorId);
    const start: LatLon = anchor ? { lat: anchor.lat, lon: anchor.lon } : r.centre;
    const startName = anchor?.name ?? r.anchorName;
    const cands = byRep.get(r.rep) ?? [];
    const ranked = pickWeek(cands, { days: 1, visitsPerDay: cands.length || 1 });
    out.ranked.set(r.rep, ranked);
    const week = ranked.slice(0, settings.days * settings.visitsPerDay);
    const split = splitDays(start, week.map((a) => at(a, variants[0])), settings.days, seedOf(`${planId}|${r.rep}`), input.effort === 'fast' ? { restarts: 2, passes: 1 } : undefined);
    split.forEach((day, di) => {
      const dayNo = di + 1;
      const ids = day.map((a) => a.id);
      out.members.set(`${r.rep}|${dayNo}`, ids);
      const base = week.filter((a) => ids.includes(a.id));
      const route = (v: Positions, kind: string, ordered: PlanAccount[], measuredOn: Positions = v) => {
        const pts = ordered.map((a) => at(a, measuredOn));
        const km = pathKm(start, pts);
        out.routes.push({
          plan_id: planId, rep: r.rep, day: dayNo, positions: v, source: 'estimated', order_kind: kind, stops: pts.length,
          km: +km.toFixed(2), minutes: +pathMinutes(start, pts, settings).toFixed(1), straight_km: +km.toFixed(2), geometry: '',
          start_lat: start.lat, start_lon: start.lon, start_name: startName, computed_at: '',
        });
      };
      const orders: Partial<Record<Positions, PlanAccount[]>> = {};
      for (const v of variants) {
        const stops = base.map((a) => at(a, v));
        const ordered = orderDay(start, stops);
        orders[v] = ordered;
        const sch = scheduleDay(start, ordered, settings);
        for (const s of sch.stops) {
          out.plans.push({
            plan_id: planId, rep: r.rep, day: dayNo, positions: v, source: 'estimated', seq: s.seq, account_id: s.account.id,
            arrive: s.arrive, depart: s.depart, leg_km: s.legKm, leg_min: s.legMin, lat: s.account.lat, lon: s.account.lon,
          });
        }
        route(v, 'optimised', ordered);
        if (evalOrders) {
          route(v, 'nearest', orderDay(start, stops, 'nearest'));
          route(v, 'random', orderDay(start, stops, 'random', seedOf(`${planId}|${r.rep}|${dayNo}|random`)));
        }
      }
      // Planning on approximate spots, then driving to the street-matched ones: what geocoding is worth.
      if (evalOrders && orders.approx && variants.includes('street')) {
        const order = orders.approx.map((a) => base.find((b) => b.id === a.id)!);
        route('street', 'approx-plan', order, 'street');
      }
    });
  }
  return out;
}

/** Potential-weighted distance from each unit to its rep's anchor (for the planner's compactness readout). */
export function meanAnchorKm(plan: TerritoryPlan, units: Unit[]): number {
  const unitById = new Map(units.map((u) => [u.id, u]));
  let w = 0;
  let s = 0;
  for (const u of units) {
    const rep = plan.reps.find((r) => r.rep === plan.assignment[u.id]);
    const anchor = rep && unitById.get(rep.anchorId);
    if (!anchor || u.potential <= 0) continue;
    s += u.potential * haversineKm(u, anchor);
    w += u.potential;
  }
  return w ? +(s / w).toFixed(2) : 0;
}
