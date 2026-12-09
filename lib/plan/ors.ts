/**
 * OpenRouteService (ORS) helpers for `npm run routes:refresh`: request bodies, response parsing and the
 * beat_plans / beat_routes rows built from road results. Pure functions (no network, no database), so they are
 * unit-tested with recorded-shape responses. The script in scripts/routes-refresh.ts does the calls.
 *
 * Per rep-day and pin set it stores (source = 'ors'):
 *   ors-optimised  the VROOM optimiser's visit order under the working-day window, driven on real roads (+ geometry)
 *   optimised      the straight-line 2-opt plan's order, driven on real roads
 *   random         the same accounts in the eval's random order, driven on real roads
 * Minutes are road drive minutes plus the same parking allowance per stop as the estimated plan, so the two compare
 * like for like. Coordinates go to ORS as [lon, lat]; geometry is stored as [lat, lon] (Leaflet order).
 */
import { haversineKm, type LatLon } from './geo';
import { toHHMM, toMin, type BeatSettings } from './beats';
import type { BeatPlanRow, BeatRouteRow, Positions } from './build';

/**
 * HeiGIT moved openrouteservice from api.openrouteservice.org (switched off in Nov 2026) to api.heigit.org,
 * with one prefix per service. Same API key, same Authorization header.
 */
export const ORS_BASE = 'https://api.heigit.org';
export const ORS_PATHS = { optimization: '/vroom/v0', directions: '/openrouteservice/v2/directions' } as const;
export const ORS_PROFILE = 'driving-car';
/** Free-plan limits (per day / per minute). The script stays under the per-minute limit and stops at the daily one. */
export const ORS_LIMITS = { optimization: { day: 500, minute: 40 }, directions: { day: 2000, minute: 40 } } as const;
/** How far ORS may move a pin to reach a road (metres). Further than this and the rep-day stays estimated. */
export const SNAP_RADIUS_M = 1500;

export interface OrsStop extends LatLon { id: string }

const ll = (p: LatLon): [number, number] => [+p.lon.toFixed(6), +p.lat.toFixed(6)];

/** VROOM problem: one vehicle starting at the rep's start point (open route), one job per visit. */
export function optimizationBody(start: LatLon, stops: OrsStop[], s: Pick<BeatSettings, 'dayStart' | 'dayEnd' | 'visitMin' | 'parkMin'>) {
  return {
    jobs: stops.map((p, i) => ({ id: i + 1, location: ll(p), service: (s.visitMin + s.parkMin) * 60 })),
    vehicles: [{ id: 1, profile: ORS_PROFILE, start: ll(start), time_window: [toMin(s.dayStart) * 60, toMin(s.dayEnd) * 60] }],
  };
}

export interface OptimisedOrder {
  order: OrsStop[];
  /** stops the optimiser could not fit into the working day; appended at the end in their straight-line order */
  unassigned: number;
}

/** Visit order from an ORS optimization response. Job steps carry `job` (older VROOM) or `id` (newer). */
export function parseOptimization(j: any, stops: OrsStop[]): OptimisedOrder {
  if (!j || typeof j !== 'object' || !Array.isArray(j.routes)) throw new Error('unexpected optimization response');
  if (j.code && j.code !== 0) throw new Error(`optimization code ${j.code}${j.error ? `: ${j.error}` : ''}`);
  const steps: any[] = j.routes[0]?.steps ?? [];
  const seen = new Set<number>();
  const order: OrsStop[] = [];
  for (const st of steps) {
    if (st?.type !== 'job') continue;
    const n = Number(st.job ?? st.id);
    if (!Number.isInteger(n) || n < 1 || n > stops.length || seen.has(n)) continue;
    seen.add(n);
    order.push(stops[n - 1]);
  }
  const rest = stops.filter((_, i) => !seen.has(i + 1));
  return { order: [...order, ...rest], unassigned: rest.length };
}

/** Directions request for an open path start → stops. */
export function directionsBody(start: LatLon, stops: LatLon[]) {
  const coordinates = [start, ...stops].map(ll);
  // Without instructions ORS returns no per-leg `segments`; parseDirections splits the line at its way points instead.
  return { coordinates, radiuses: coordinates.map(() => SNAP_RADIUS_M), instructions: false, preference: 'recommended' };
}

export interface RoadPath {
  km: number;
  /** road drive minutes, no parking */
  driveMin: number;
  legs: { km: number; driveMin: number }[];
  /** [lat, lon] pairs, 5 decimals (~1 m) */
  geometry: [number, number][];
}

/** km, minutes, per-leg values and the line from a /v2/directions/<profile>/geojson response. */
export function parseDirections(j: any, legCount: number): RoadPath {
  const f = j?.features?.[0];
  if (!f?.geometry?.coordinates) throw new Error('unexpected directions response');
  const props = f.properties ?? {};
  const segs: any[] = props.segments ?? [];
  const km = Number(props.summary?.distance ?? 0) / 1000;
  const driveMin = Number(props.summary?.duration ?? 0) / 60;
  const coords = f.geometry.coordinates as number[][];
  let legs: { km: number; driveMin: number }[];
  if (segs.length) {
    if (segs.length !== legCount) throw new Error(`directions returned ${segs.length} legs for ${legCount} stops`);
    // ORS leaves out zero-length segments' fields; two stops at the same spot give a 0 km leg.
    legs = segs.map((g) => ({ km: Number(g?.distance ?? 0) / 1000, driveMin: Number(g?.duration ?? 0) / 60 }));
  } else {
    // No segments: split the line at its way points and share the total drive time by distance.
    const wp: number[] = props.way_points ?? [];
    if (wp.length !== legCount + 1) throw new Error(`directions response has neither segments nor ${legCount + 1} way points`);
    const lineKm = (a: number, b: number) => {
      let d = 0;
      for (let i = a; i < b; i++) d += haversineKm({ lat: coords[i][1], lon: coords[i][0] }, { lat: coords[i + 1][1], lon: coords[i + 1][0] });
      return d;
    };
    const raw = Array.from({ length: legCount }, (_, i) => lineKm(wp[i], wp[i + 1]));
    const total = raw.reduce((a, b) => a + b, 0) || 1;
    legs = raw.map((d) => ({ km: (d / total) * km, driveMin: (d / total) * driveMin }));
  }
  const geometry = coords.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)] as [number, number]);
  return { km, driveMin, legs, geometry: dedupe(geometry) };
}

function dedupe(pts: [number, number][]): [number, number][] {
  return pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
}

/** Drive minutes for one road leg plus the estimated plan's parking allowance (same rule: 1 minute under 50 m). */
export const roadLegMinutes = (leg: { km: number; driveMin: number }, s: Pick<BeatSettings, 'parkMin'>) => (leg.km < 0.05 ? 1 : leg.driveMin + s.parkMin);

export interface RepDayKey { plan_id: string; rep: number; day: number; positions: Positions }

export interface RoadSchedule {
  plans: BeatPlanRow[];
  /** minutes including parking */
  minutes: number;
  ends: string;
  /** true when the last visit ends after the working day (kept, so the day holds the same accounts) */
  late: boolean;
}

/**
 * Times the road-ordered day from dayStart with road leg times. Unlike the estimated schedule nothing spills:
 * the day keeps exactly the accounts of the estimated plan (that is how plans:build knows a road route is current),
 * and a day that runs late says so.
 */
export function roadSchedule(key: RepDayKey, ordered: OrsStop[], road: RoadPath, s: Pick<BeatSettings, 'dayStart' | 'dayEnd' | 'visitMin' | 'parkMin'>): RoadSchedule {
  let t = toMin(s.dayStart);
  let minutes = 0;
  const plans = ordered.map((p, i) => {
    const leg = road.legs[i] ?? { km: 0, driveMin: 0 };
    const lm = roadLegMinutes(leg, s);
    minutes += lm;
    const arrive = t + lm;
    t = arrive + s.visitMin;
    return {
      ...key, source: 'ors' as const, seq: i + 1, account_id: p.id, arrive: toHHMM(arrive), depart: toHHMM(t),
      leg_km: +leg.km.toFixed(3), leg_min: +lm.toFixed(1), lat: p.lat, lon: p.lon,
    };
  });
  return { plans, minutes: +minutes.toFixed(1), ends: toHHMM(t), late: t > toMin(s.dayEnd) };
}

/** Straight-line km of the same open path (stored next to the road km, so the circuity can be measured). */
export function straightKm(start: LatLon, stops: LatLon[]): number {
  let km = 0;
  let prev = start;
  for (const p of stops) { km += haversineKm(prev, p); prev = p; }
  return km;
}

export function routeRow(
  key: RepDayKey,
  kind: 'ors-optimised' | 'optimised' | 'random',
  start: LatLon & { name: string },
  stops: LatLon[],
  road: RoadPath,
  s: Pick<BeatSettings, 'parkMin'>,
  computedAt: string,
): BeatRouteRow {
  const minutes = road.legs.reduce((m, l) => m + roadLegMinutes(l, s), 0);
  return {
    ...key, source: 'ors', order_kind: kind, stops: stops.length, km: +road.km.toFixed(2), minutes: +minutes.toFixed(1),
    straight_km: +straightKm(start, stops).toFixed(2),
    // Only the order the rep follows is drawn on the map; the comparison orders keep their numbers only.
    geometry: kind === 'ors-optimised' ? JSON.stringify(road.geometry) : '',
    start_lat: start.lat, start_lon: start.lon, start_name: start.name, computed_at: computedAt,
  };
}

/** Error text from an ORS error body, without echoing anything secret. */
export function orsError(status: number, body: any): string {
  const msg = body?.error?.message ?? body?.error ?? body?.message ?? '';
  const code = body?.error?.code ? ` (code ${body.error.code})` : '';
  if (status === 401 || status === 403) return `ORS refused the key (HTTP ${status}). Check ORS_API_KEY in .env.local.`;
  if (status === 429) return 'ORS rate limit reached (HTTP 429).';
  return `ORS HTTP ${status}${code}${msg ? `: ${String(typeof msg === 'string' ? msg : JSON.stringify(msg)).slice(0, 200)}` : ''}`;
}
