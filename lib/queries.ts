/** Server-side reads. Every function is a parameterised SQL query; nothing here calls an external API. */
import { query } from './db';
import { bandIndex, SEGMENTS } from './domain';
import { CITIES, PLAN_ID_RE, cityByKey, cityByName, parsePlanId } from './plan/cities';
import { centroid, cv, haversineKm } from './plan/geo';
import type { MarketRow } from './plan/capacity';

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/* ------------------------------------------------------------------ evals */

export interface EvalRow {
  suite: string;
  metric: string;
  label: string;
  value: number;
  unit: string;
  target: number | null;
  passed: boolean;
  headline: boolean;
  detail: string;
  /** the target is a ceiling (pass when value <= target) */
  lower_is_better: boolean;
  run_at: string;
}

export async function listEvals(): Promise<EvalRow[]> {
  const rows = await query<any>('SELECT * FROM eval_results ORDER BY id');
  return rows.map((r) => ({ ...r, value: Number(r.value), target: r.target === null ? null : Number(r.target), lower_is_better: !!r.lower_is_better, run_at: String(r.run_at) }));
}

/* ------------------------------------------------------- pipeline + markets */

export interface Stat { value: number; label: string; detail: string; grp: string }
export async function getStats(): Promise<Record<string, Stat>> {
  const rows = await query<any>('SELECT key, value, label, detail, grp FROM pipeline_stats');
  return Object.fromEntries(rows.map((r) => [r.key, { value: Number(r.value), label: r.label, detail: r.detail, grp: r.grp }]));
}

export async function getMarkets(): Promise<MarketRow[]> {
  const rows = await query<any>('SELECT * FROM markets');
  const order = CITIES.map((c) => c.city);
  return rows
    .map((r) => ({
      ...r,
      total: Number(r.total), a_tier: Number(r.a_tier), b_tier: Number(r.b_tier), chain_accounts: Number(r.chain_accounts),
      chain_share: Number(r.chain_share), occupied_km2: Number(r.occupied_km2), density_per_km2: Number(r.density_per_km2),
      tech_ready_share: Number(r.tech_ready_share),
    }))
    .sort((a, b) => order.indexOf(a.city) - order.indexOf(b.city));
}

/* ---------------------------------------------------------------- accounts */

export interface IcpView {
  fit: number;
  score: number;
  tier: string;
  parts: Record<string, number | null>;
  tech: number;
  propensity: number | null;
  reasons: string[];
}

export interface AccountView {
  id: string;
  city: string;
  cityKey: string;
  market: 'blr' | 'ruh' | 'osm';
  source: string;
  name: string;
  nameAr: string;
  address: string;
  locality: string;
  localityId: string;
  segment: string;
  restType: string;
  cuisines: string;
  cuisineCount: number;
  lat: number;
  lon: number;
  positionQuality: string;
  approx: { lat: number; lon: number } | null;
  street: { lat: number; lon: number } | null;
  costForTwo: number | null;
  costBand: string;
  priceTier: string;
  rating: number | null;
  votes: number | null;
  likes: number | null;
  photos: number | null;
  tips: number | null;
  bookTable: boolean | null;
  onlineOrder: boolean | null;
  outlets: number;
  chain: boolean;
  brand: string;
  openingHours: string;
  digital: string[];
  techReady: boolean | null;
  listings: string;
  icp: IcpView;
}

function icpOf(r: any): IcpView {
  return {
    fit: Number(r.fit_score),
    score: Number(r.icp_score),
    tier: r.tier,
    parts: {
      outlets: num(r.outlets_pts), cost: num(r.cost_pts), popularity: num(r.popularity_pts), rating: num(r.rating_pts),
      breadth: num(r.breadth_pts), booking: num(r.booking_pts), completeness: num(r.completeness_pts),
    },
    tech: Number(r.tech_score),
    propensity: num(r.propensity),
    reasons: [r.reason_1, r.reason_2, r.reason_3].filter(Boolean),
  };
}

export async function getAccount(id: string): Promise<AccountView | null> {
  if (!/^[a-z]{3}-[a-z0-9]+$/.test(id)) return null;
  if (id.startsWith('blr-')) {
    const [r] = await query<any>('SELECT a.*, i.* FROM accounts a JOIN icp_scores i ON i.account_id = a.id WHERE a.id = $1', [id]);
    if (!r) return null;
    return {
      id: r.id, city: r.city, cityKey: 'blr', market: 'blr', source: 'Zomato (Kaggle, 2019)', name: r.name, nameAr: '',
      address: r.address, locality: r.locality, localityId: r.locality_id, segment: r.segment, restType: r.rest_type,
      cuisines: r.cuisines, cuisineCount: Number(r.cuisine_count), lat: Number(r.lat), lon: Number(r.lon),
      positionQuality: r.position_quality,
      approx: { lat: Number(r.approx_lat), lon: Number(r.approx_lon) },
      street: r.street_lat === null ? null : { lat: Number(r.street_lat), lon: Number(r.street_lon) },
      costForTwo: num(r.cost_for_two), costBand: r.cost_band, priceTier: '', rating: num(r.rating), votes: num(r.votes),
      likes: null, photos: null, tips: null, bookTable: Number(r.book_table) === 1, onlineOrder: Number(r.online_order) === 1,
      outlets: Number(r.outlets), chain: Number(r.chain) === 1, brand: '', openingHours: '', digital: [], techReady: null,
      listings: r.listings, icp: icpOf(r),
    };
  }
  const [r] = await query<any>('SELECT m.*, i.* FROM market_accounts m JOIN icp_scores i ON i.account_id = m.id WHERE m.id = $1', [id]);
  if (!r) return null;
  const digital = [
    Number(r.has_website) ? 'website' : '', Number(r.has_social) ? 'social links' : '',
    Number(r.delivery_tag) ? 'delivery' : '', Number(r.takeaway_tag) ? 'takeaway' : '',
  ].filter(Boolean);
  return {
    id: r.id, city: r.city, cityKey: r.city_key, market: r.city_key === 'ruh' ? 'ruh' : 'osm', source: r.source, name: r.name,
    nameAr: r.name_ar, address: '', locality: r.locality, localityId: r.locality_id, segment: r.segment, restType: '',
    cuisines: r.cuisines, cuisineCount: Number(r.cuisine_count), lat: Number(r.lat), lon: Number(r.lon),
    positionQuality: r.position_quality, approx: null, street: null, costForTwo: null, costBand: '', priceTier: r.price_tier,
    rating: num(r.rating), votes: null, likes: num(r.likes), photos: num(r.photos), tips: num(r.tips), bookTable: null,
    onlineOrder: null, outlets: Number(r.outlets), chain: Number(r.chain) === 1, brand: r.brand, openingHours: r.opening_hours,
    digital, techReady: Number(r.tech_ready) === 1, listings: '', icp: icpOf(r),
  };
}

export interface PeerRow { id: string; name: string; segment: string; tier: string; score: number; km: number; lat: number; lon: number; quality: string }
/** Best-scoring neighbours: same locality (Bangalore) or the same and adjacent grid cells (GCC). */
export async function nearbyPeers(a: AccountView, limit = 8): Promise<PeerRow[]> {
  const box = 0.02;
  const sql = a.market === 'blr'
    ? `SELECT a.id, a.name, a.segment, a.lat, a.lon, a.position_quality, i.tier, i.icp_score FROM accounts a JOIN icp_scores i ON i.account_id = a.id
       WHERE a.locality_id = $1 AND a.id <> $2 ORDER BY i.icp_score DESC LIMIT 60`
    : `SELECT m.id, m.name, m.segment, m.lat, m.lon, m.position_quality, i.tier, i.icp_score FROM market_accounts m JOIN icp_scores i ON i.account_id = m.id
       WHERE m.city_key = $1 AND m.id <> $2 AND m.lat BETWEEN $3 AND $4 AND m.lon BETWEEN $5 AND $6 ORDER BY i.icp_score DESC LIMIT 60`;
  const params = a.market === 'blr' ? [a.localityId, a.id] : [a.cityKey, a.id, a.lat - box, a.lat + box, a.lon - box, a.lon + box];
  const rows = await query<any>(sql, params);
  return rows
    .map((r) => {
      const pos = { lat: Number(r.lat), lon: Number(r.lon) };
      return { id: r.id, name: r.name, segment: r.segment, tier: r.tier, score: Number(r.icp_score), km: +haversineKm(a, pos).toFixed(2), ...pos, quality: r.position_quality };
    })
    .slice(0, limit);
}

export interface Placement { planId: string; nReps: number; rep: number | null; day: number | null; seq: number | null; arrive: string | null }
/** Where a restaurant sits in its city's default plan: whose territory, and the beat slot if it is visited this week. */
export async function accountPlacement(a: AccountView): Promise<Placement | null> {
  const conf = cityByKey(a.cityKey);
  if (!conf) return null;
  const planId = `${conf.key}-${conf.defaultN}`;
  const [t] = await query<any>(`SELECT rep FROM territories WHERE plan_id = $1 AND locality_id = $2`, [planId, a.localityId]);
  const [b] = await query<any>(
    `SELECT rep, day, seq, arrive FROM beat_plans WHERE plan_id = $1 AND account_id = $2 AND positions = $3 AND source = 'estimated'`,
    [planId, a.id, a.market === 'blr' ? 'street' : 'source']);
  if (!t && !b) return null;
  return {
    planId, nReps: conf.defaultN, rep: b ? Number(b.rep) : t ? Number(t.rep) : null,
    day: b ? Number(b.day) : null, seq: b ? Number(b.seq) : null, arrive: b ? String(b.arrive) : null,
  };
}

export interface VisitRow { id: number; account_id: string; plan_id: string; rep: number | null; visited_on: string; outcome: string; next_step: string; note: string; simulated: number }
export async function visitsFor(accountIds: string[]): Promise<VisitRow[]> {
  if (!accountIds.length) return [];
  const rows = await query<any>(`SELECT * FROM visits WHERE account_id = ANY($1::text[]) ORDER BY visited_on DESC, id DESC`, [accountIds]);
  return rows.map((r) => ({ ...r, id: Number(r.id), rep: r.rep === null ? null : Number(r.rep), simulated: Number(r.simulated), visited_on: String(r.visited_on instanceof Date ? r.visited_on.toISOString().slice(0, 10) : r.visited_on).slice(0, 10) }));
}

/* --------------------------------------------------------------------- map */

export interface MapPayload {
  key: string;
  city: string;
  market: string;
  n: number;
  ids: string[];
  names: string[];
  lat: number[];
  lon: number[];
  /** one character per account: A | B | C */
  tier: string;
  seg: number[];
  /** '1' chain, '0' independent */
  chain: string;
  band: number[];
  /** s = street-matched, a = approximate, o = source coordinates */
  q: string;
  score: number[];
  plan: TerritoryPlanView | null;
  routes: RouteLine[];
}

export async function mapPayload(key: string): Promise<MapPayload | null> {
  const c = cityByKey(key);
  if (!c) return null;
  const rows = c.key === 'blr'
    ? await query<any>(`SELECT a.id, a.name, a.lat, a.lon, a.segment, a.chain, a.cost_band AS band, '' AS price_tier, a.position_quality AS q, i.tier, i.icp_score
                        FROM accounts a JOIN icp_scores i ON i.account_id = a.id ORDER BY i.icp_score`)
    : await query<any>(`SELECT m.id, m.name, m.lat, m.lon, m.segment, m.chain, '' AS band, m.price_tier, m.position_quality AS q, i.tier, i.icp_score
                        FROM market_accounts m JOIN icp_scores i ON i.account_id = m.id WHERE m.city_key = $1 ORDER BY i.icp_score`, [c.key]);
  const p: MapPayload = { key: c.key, city: c.city, market: c.market, n: rows.length, ids: [], names: [], lat: [], lon: [], tier: '', seg: [], chain: '', band: [], q: '', score: [], plan: null, routes: [] };
  const seg = SEGMENTS as readonly string[];
  for (const r of rows) {
    p.ids.push(r.id);
    p.names.push(r.name);
    p.lat.push(+Number(r.lat).toFixed(5));
    p.lon.push(+Number(r.lon).toFixed(5));
    p.tier += r.tier;
    p.seg.push(Math.max(0, seg.indexOf(r.segment)));
    p.chain += Number(r.chain) ? '1' : '0';
    p.band.push(bandIndex(c.market, r.band, r.price_tier));
    p.q += r.q === 'street-matched' ? 's' : r.q === 'approximate' ? 'a' : 'o';
    p.score.push(Number(r.icp_score));
  }
  p.plan = await getTerritoryPlan(`${c.key}-${c.defaultN}`);
  p.routes = await weekRoutes(`${c.key}-${c.defaultN}`);
  return p;
}

export interface RouteLine { rep: number; day: number; source: 'estimated' | 'ors'; pts: [number, number][] }

/** This week's route per rep-day for a plan: the road geometry when OpenRouteService has run, else straight legs. */
export async function weekRoutes(planId: string): Promise<RouteLine[]> {
  const pos = planId.startsWith('blr-') ? 'street' : 'source';
  const routes = await query<any>(
    `SELECT rep, day, source, order_kind, geometry, start_lat, start_lon FROM beat_routes
     WHERE plan_id = $1 AND positions = $2 AND order_kind IN ('optimised', 'ors-optimised')`, [planId, pos]);
  const stops = await query<any>(
    `SELECT rep, day, seq, lat, lon FROM beat_plans WHERE plan_id = $1 AND positions = $2 AND source = 'estimated' ORDER BY rep, day, seq`, [planId, pos]);
  const out: RouteLine[] = [];
  const key = (r: any) => `${r.rep}|${r.day}`;
  const byDay = new Map<string, any[]>();
  for (const s of stops) { const k = key(s); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k)!.push(s); }
  const done = new Set<string>();
  for (const r of routes.filter((x) => x.source === 'ors' && x.order_kind === 'ors-optimised' && x.geometry)) {
    out.push({ rep: Number(r.rep), day: Number(r.day), source: 'ors', pts: JSON.parse(r.geometry) });
    done.add(key(r));
  }
  for (const r of routes.filter((x) => x.source === 'estimated' && x.order_kind === 'optimised')) {
    if (done.has(key(r))) continue;
    const pts: [number, number][] = [[Number(r.start_lat), Number(r.start_lon)], ...(byDay.get(key(r)) ?? []).map((s) => [Number(s.lat), Number(s.lon)] as [number, number])];
    out.push({ rep: Number(r.rep), day: Number(r.day), source: 'estimated', pts });
  }
  return out.sort((a, b) => a.rep - b.rep || a.day - b.day);
}

/* ------------------------------------------------------------- territories */

export interface UnitView { id: string; name: string; lat: number; lon: number; potential: number; rep: number; nA: number; nB: number; nAccounts: number }
export interface RepView { rep: number; potential: number; units: number; nA: number; nB: number; anchor: string; anchorLat: number; anchorLon: number }
export interface TerritoryPlanView { planId: string; city: string; key: string; n: number; method: string; units: UnitView[]; reps: RepView[]; cv: number }

export function summariseReps(units: UnitView[]): RepView[] {
  const byRep = new Map<number, UnitView[]>();
  for (const u of units) { if (!byRep.has(u.rep)) byRep.set(u.rep, []); byRep.get(u.rep)!.push(u); }
  return [...byRep.entries()].sort((a, b) => a[0] - b[0]).map(([rep, us]) => {
    const c = centroid(us.map((u) => ({ lat: u.lat, lon: u.lon, w: u.potential })));
    let anchor = us[0];
    let bd = Infinity;
    for (const u of us) { const d = haversineKm(u, c); if (u.potential > 0 && d < bd) { bd = d; anchor = u; } }
    return {
      rep, potential: +us.reduce((s, u) => s + u.potential, 0).toFixed(1), units: us.length,
      nA: us.reduce((s, u) => s + u.nA, 0), nB: us.reduce((s, u) => s + u.nB, 0),
      anchor: anchor.name, anchorLat: anchor.lat, anchorLon: anchor.lon,
    };
  });
}

export async function getTerritoryPlan(planId: string): Promise<TerritoryPlanView | null> {
  const rows = await query<any>(
    `SELECT t.plan_id, t.city, t.n_reps, t.method, t.rep, l.id, l.name, l.lat, l.lon, l.potential, l.n_a, l.n_b, l.n_accounts
     FROM territories t JOIN localities l ON l.id = t.locality_id WHERE t.plan_id = $1`, [planId]);
  if (!rows.length) return null;
  const units: UnitView[] = rows.map((r) => ({ id: r.id, name: r.name, lat: Number(r.lat), lon: Number(r.lon), potential: Number(r.potential), rep: Number(r.rep), nA: Number(r.n_a), nB: Number(r.n_b), nAccounts: Number(r.n_accounts) }));
  const reps = summariseReps(units);
  const c = cityByName(rows[0].city);
  return { planId, city: rows[0].city, key: c?.key ?? parsePlanId(planId).key, n: Number(rows[0].n_reps), method: rows[0].method, units, reps, cv: +cv(reps.map((r) => r.potential)).toFixed(4) };
}

export interface PlannerData {
  localities: { id: string; name: string; lat: number; lon: number }[];
  /** locality × segment × tier: accounts and summed ICP score */
  cells: { l: string; s: number; t: string; n: number; p: number }[];
  /** precomputed plans: plan id → locality id → rep */
  plans: Record<string, Record<string, number>>;
  custom: Record<string, number> | null;
}

export async function plannerData(): Promise<PlannerData> {
  const locs = await query<any>(`SELECT id, name, lat, lon FROM localities WHERE city = 'Bangalore' ORDER BY name`);
  const cells = await query<any>(
    `SELECT a.locality_id AS l, a.segment, i.tier AS t, count(*) AS n, sum(i.icp_score) AS p
     FROM accounts a JOIN icp_scores i ON i.account_id = a.id GROUP BY 1, 2, 3`);
  const terr = await query<any>(`SELECT plan_id, locality_id, rep FROM territories WHERE plan_id LIKE 'blr-%'`);
  const plans: Record<string, Record<string, number>> = {};
  for (const r of terr) (plans[r.plan_id] ??= {})[r.locality_id] = Number(r.rep);
  const seg = SEGMENTS as readonly string[];
  return {
    localities: locs.map((r) => ({ id: r.id, name: r.name, lat: Number(r.lat), lon: Number(r.lon) })),
    cells: cells.map((r) => ({ l: r.l, s: seg.indexOf(r.segment), t: r.t, n: Number(r.n), p: +Number(r.p).toFixed(1) })),
    plans: Object.fromEntries(Object.entries(plans).filter(([k]) => k !== 'blr-custom')),
    custom: plans['blr-custom'] ?? null,
  };
}

/* ------------------------------------------------------------------- beats */

export interface BeatStopRow {
  day: number; positions: string; source: string; seq: number; account_id: string; arrive: string; depart: string;
  leg_km: number; leg_min: number; lat: number; lon: number; name: string; segment: string; tier: string; score: number;
  locality: string; address: string; quality: string; reason: string; cuisines: string;
}
export interface BeatRouteRow {
  day: number; positions: string; source: string; order_kind: string; stops: number; km: number; minutes: number;
  straight_km: number; geometry: [number, number][] | null; start_lat: number; start_lon: number; start_name: string; computed_at: string;
}
export interface BeatView {
  planId: string; city: string; cityKey: string; nReps: number; rep: number; stops: BeatStopRow[]; routes: BeatRouteRow[];
  hasOrs: boolean; start: { lat: number; lon: number; name: string } | null; visits: VisitRow[];
}

export async function listBeatPlans(): Promise<{ planId: string; nReps: number }[]> {
  const rows = await query<any>(`SELECT plan_id, max(rep) AS n FROM beat_plans GROUP BY plan_id`);
  return rows.map((r) => ({ planId: r.plan_id, nReps: Number(r.n) })).sort((a, b) => a.planId.localeCompare(b.planId, 'en', { numeric: true }));
}

export async function getBeat(planId: string, rep: number): Promise<BeatView | null> {
  const blr = planId.startsWith('blr-');
  const acc = blr
    ? `SELECT id, name, segment, locality, address, position_quality, cuisines FROM accounts`
    : `SELECT id, name, segment, locality, '' AS address, position_quality, cuisines FROM market_accounts`;
  const stops = await query<any>(
    `SELECT b.*, x.name, x.segment, x.locality, x.address, x.position_quality, x.cuisines, i.tier, i.icp_score, i.reason_1
     FROM beat_plans b JOIN (${acc}) x ON x.id = b.account_id JOIN icp_scores i ON i.account_id = b.account_id
     WHERE b.plan_id = $1 AND b.rep = $2 ORDER BY b.day, b.positions, b.source, b.seq`, [planId, rep]);
  if (!stops.length) return null;
  const routes = await query<any>(`SELECT * FROM beat_routes WHERE plan_id = $1 AND rep = $2 ORDER BY day`, [planId, rep]);
  const [{ n }] = await query<any>(`SELECT max(rep) AS n FROM beat_plans WHERE plan_id = $1`, [planId]);
  const city = cityByKey(parsePlanId(planId).key);
  const ids = [...new Set(stops.map((s) => s.account_id as string))];
  const r0 = routes[0];
  return {
    planId, city: city?.city ?? '', cityKey: city?.key ?? '', nReps: Number(n), rep,
    stops: stops.map((s) => ({
      day: Number(s.day), positions: s.positions, source: s.source, seq: Number(s.seq), account_id: s.account_id, arrive: s.arrive,
      depart: s.depart, leg_km: Number(s.leg_km), leg_min: Number(s.leg_min), lat: Number(s.lat), lon: Number(s.lon), name: s.name,
      segment: s.segment, tier: s.tier, score: Number(s.icp_score), locality: s.locality, address: s.address,
      quality: s.position_quality, reason: s.reason_1, cuisines: s.cuisines,
    })),
    routes: routes.map((r) => ({
      day: Number(r.day), positions: r.positions, source: r.source, order_kind: r.order_kind, stops: Number(r.stops), km: Number(r.km),
      minutes: Number(r.minutes), straight_km: Number(r.straight_km), geometry: r.geometry ? JSON.parse(r.geometry) : null,
      start_lat: Number(r.start_lat), start_lon: Number(r.start_lon), start_name: r.start_name, computed_at: r.computed_at,
    })),
    hasOrs: routes.some((r) => r.source === 'ors'),
    start: r0 ? { lat: Number(r0.start_lat), lon: Number(r0.start_lon), name: r0.start_name } : null,
    visits: await visitsFor(ids),
  };
}

/* ------------------------------------------------------------------ review */

export interface ReviewRep {
  rep: number; anchor: string; aTotal: number; bTotal: number; visits: number; accounts: number; aVisited: number; demos: number;
  trials: number; wins: number; notInterested: number; closed: number; potential: number;
}
export interface ReviewView {
  planId: string; month: string; monthLabel: string; simulatedShare: number; totalVisits: number;
  /** visits reps logged themselves (simulated = 0) in this month */
  realVisits: number;
  reps: ReviewRep[]; outcomes: Record<string, number>; units: UnitView[];
}
export interface ReviewMonth { month: string; label: string; visits: number; real: number; complete: boolean }

export const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const thisMonth = (now = new Date()) => now.toISOString().slice(0, 7);

/** Months with logged visits for a plan, newest first. The current month is still running (complete = false). */
export async function reviewMonths(planId: string, now = new Date()): Promise<ReviewMonth[]> {
  const rows = await query<any>(
    `SELECT to_char(visited_on, 'YYYY-MM') AS m, count(*) AS n, count(*) FILTER (WHERE simulated = 0) AS real
     FROM visits WHERE plan_id = $1 GROUP BY 1 ORDER BY 1 DESC`, [planId]);
  const cur = thisMonth(now);
  return rows.map((r) => ({ month: r.m, label: monthLabel(r.m), visits: Number(r.n), real: Number(r.real), complete: r.m < cur }));
}

/**
 * The month a review covers by default: the latest COMPLETE month with visits, so a few visits logged this week
 * don't replace last month's review with a near-empty one. Falls back to the current month when it is all there is.
 */
export function defaultReviewMonth(months: ReviewMonth[]): string {
  return (months.find((m) => m.complete) ?? months[0])?.month ?? '';
}

/** Plans whose territories can be reviewed (Bangalore: the restaurant list the totals come from) and that have visits. */
export async function reviewPlans(): Promise<string[]> {
  const rows = await query<any>(`SELECT DISTINCT plan_id FROM visits WHERE plan_id LIKE 'blr-%'`);
  return rows.map((r) => r.plan_id as string).filter((p) => PLAN_ID_RE.test(p)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export async function reviewData(planId = 'blr-6', monthIn?: string, now = new Date()): Promise<ReviewView | null> {
  const plan = await getTerritoryPlan(planId);
  if (!plan) return null;
  const months = await reviewMonths(planId, now);
  const month = monthIn && months.some((m) => m.month === monthIn) ? monthIn : defaultReviewMonth(months);
  if (!month) return { planId, month: '', monthLabel: '', simulatedShare: 0, totalVisits: 0, realVisits: 0, reps: [], outcomes: {}, units: plan.units };
  const visits = await query<any>(
    `SELECT v.rep, v.account_id, v.outcome, v.simulated, i.tier FROM visits v JOIN icp_scores i ON i.account_id = v.account_id
     WHERE v.plan_id = $1 AND to_char(v.visited_on, 'YYYY-MM') = $2`, [planId, month]);
  const totals = await query<any>(
    `SELECT t.rep, count(*) FILTER (WHERE i.tier = 'A') AS a, count(*) FILTER (WHERE i.tier = 'B') AS b
     FROM territories t JOIN accounts a ON a.locality_id = t.locality_id JOIN icp_scores i ON i.account_id = a.id
     WHERE t.plan_id = $1 GROUP BY t.rep`, [planId]);
  const outcomes: Record<string, number> = {};
  const reps: ReviewRep[] = plan.reps.map((r) => {
    const mine = visits.filter((v) => Number(v.rep) === r.rep);
    const t = totals.find((x) => Number(x.rep) === r.rep);
    const count = (o: string) => new Set(mine.filter((v) => v.outcome === o).map((v) => v.account_id)).size;
    return {
      rep: r.rep, anchor: r.anchor, aTotal: Number(t?.a ?? 0), bTotal: Number(t?.b ?? 0), visits: mine.length,
      accounts: new Set(mine.map((v) => v.account_id)).size,
      aVisited: new Set(mine.filter((v) => v.tier === 'A').map((v) => v.account_id)).size,
      demos: count('demo_booked'), trials: count('trial_started'), wins: count('won'), notInterested: count('not_interested'),
      closed: count('closed'), potential: r.potential,
    };
  });
  for (const v of visits) outcomes[v.outcome] = (outcomes[v.outcome] ?? 0) + 1;
  return {
    planId, month, monthLabel: monthLabel(month), totalVisits: visits.length,
    realVisits: visits.filter((v) => Number(v.simulated) === 0).length,
    simulatedShare: visits.length ? visits.filter((v) => Number(v.simulated) === 1).length / visits.length : 0,
    reps, outcomes, units: plan.units,
  };
}

/* --------------------------------------------------------------- expansion */

/** A- and B-tier accounts per city and segment (for launch-memo target segments). */
export async function marketSegments(): Promise<{ city: string; segment: string; a: number; b: number }[]> {
  const rows = await query<any>(
    `SELECT i.city, x.segment, count(*) FILTER (WHERE i.tier = 'A') AS a, count(*) FILTER (WHERE i.tier = 'B') AS b
     FROM icp_scores i
     JOIN (SELECT id, segment FROM accounts UNION ALL SELECT id, segment FROM market_accounts) x ON x.id = i.account_id
     GROUP BY 1, 2`);
  return rows.map((r) => ({ city: r.city, segment: r.segment, a: Number(r.a), b: Number(r.b) }));
}
