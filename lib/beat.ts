/**
 * Pure helpers for the rep beat page: one day's view of the stored plan, the WhatsApp message and the pitch as
 * plain text. No database access, so they run in the browser too (types only from the server modules).
 *
 * Route rows (beat_routes) per rep, day and pin set:
 *   source 'estimated': order_kind optimised (2-opt, what the rep follows) | nearest | random | approx-plan
 *   source 'ors' (after `npm run routes:refresh`): ors-optimised (VROOM order on real roads, with geometry)
 *     | optimised (the straight-line plan's order measured on roads) | random (random order measured on roads)
 * Geometry is stored as [lat, lon] pairs (Leaflet order).
 */
import type { BeatRouteRow, BeatStopRow, BeatView, VisitRow } from './queries';
import type { Pitch } from './tasks';
import { DAY_NAMES } from './plan/beats';
import { fmtKm, fmtMin, osmDirections, osmPin, redactPhones } from './domain';

export type RouteSource = 'estimated' | 'ors';
export const WEEK_DAYS = [1, 2, 3, 4, 5] as const;
export const shortDay = (day: number) => DAY_NAMES[day - 1]?.slice(0, 3) ?? `Day ${day}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11-12" → "12 Nov 2026" (same output on server and browser, unlike toLocaleDateString). */
export function fmtDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

/** The kind of pin a stop is drawn at. In the 'approx' pin set every stop uses its approximate pin. */
export function pinLabel(stop: Pick<BeatStopRow, 'quality'>, positions: string): 'street-matched' | 'approximate' | 'source coordinates' {
  if (positions === 'approx') return 'approximate';
  if (positions === 'source') return 'source coordinates';
  return stop.quality === 'street-matched' ? 'street-matched' : 'approximate';
}

export interface Leg { km: number; minutes: number }
export interface DayView {
  day: number;
  positions: string;
  source: RouteSource;
  stops: BeatStopRow[];
  km: number;
  minutes: number;
  geometry: [number, number][] | null;
  random: Leg | null;
  nearest: Leg | null;
  /** street pin set only: the order planned on approximate pins, then driven to the street positions */
  approxPlan: Leg | null;
  /** road network only: the straight-line plan's order, measured on real roads */
  twoOptOnRoads: Leg | null;
  streetMatched: number;
  starts: string;
  ends: string;
  computedAt: string;
}

export function routeRow(beat: Pick<BeatView, 'routes'>, day: number, positions: string, source: RouteSource, kind: string): BeatRouteRow | undefined {
  return beat.routes.find((r) => r.day === day && r.positions === positions && r.source === source && r.order_kind === kind);
}
const leg = (r: BeatRouteRow | undefined): Leg | null => (r ? { km: r.km, minutes: r.minutes } : null);

/** Route sources that have stops for this day and pin set, best first: road network once refreshed, then estimated. */
export function sourcesFor(beat: Pick<BeatView, 'stops'>, day: number, positions: string): RouteSource[] {
  const have = new Set(beat.stops.filter((s) => s.day === day && s.positions === positions).map((s) => s.source));
  return (['ors', 'estimated'] as const).filter((s) => have.has(s));
}

export function dayView(beat: Pick<BeatView, 'stops' | 'routes'>, day: number, positions: string, source: RouteSource): DayView | null {
  const stops = beat.stops.filter((s) => s.day === day && s.positions === positions && s.source === source).sort((a, b) => a.seq - b.seq);
  if (!stops.length) return null;
  const main = routeRow(beat, day, positions, source, source === 'ors' ? 'ors-optimised' : 'optimised');
  return {
    day,
    positions,
    source,
    stops,
    km: main?.km ?? +stops.reduce((s, x) => s + x.leg_km, 0).toFixed(2),
    minutes: main?.minutes ?? +stops.reduce((s, x) => s + x.leg_min, 0).toFixed(1),
    geometry: main?.geometry && main.geometry.length > 1 ? main.geometry : null,
    random: leg(routeRow(beat, day, positions, source, 'random')),
    nearest: leg(routeRow(beat, day, positions, source, 'nearest')),
    approxPlan: leg(routeRow(beat, day, positions, source, 'approx-plan')),
    twoOptOnRoads: source === 'ors' ? leg(routeRow(beat, day, positions, 'ors', 'optimised')) : null,
    streetMatched: stops.filter((s) => pinLabel(s, positions) === 'street-matched').length,
    starts: stops[0].arrive,
    ends: stops[stops.length - 1].depart,
    computedAt: main?.computed_at ?? '',
  };
}

/** Share of distance saved, e.g. 0.48 for 4.7 km vs 9.1 km. */
export const saving = (km: number, vs: Leg | null) => (vs && vs.km > 0 ? 1 - km / vs.km : null);

/** Newest visit per restaurant (visits arrive newest first). */
export function lastVisits(visits: VisitRow[]): Map<string, VisitRow> {
  const out = new Map<string, VisitRow>();
  for (const v of visits) if (!out.has(v.account_id)) out.set(v.account_id, v);
  return out;
}

/**
 * Today's beat as a WhatsApp message: numbered stops with times and an OpenStreetMap directions link per leg.
 * Names pass through the phone redactor; nothing else about the restaurant is sent.
 */
export function beatMessage(o: { rep: number; city: string; view: DayView; start: { lat: number; lon: number; name: string } | null; link?: string }): string {
  const { view } = o;
  const lines = [
    `BeatPlan · Rep ${o.rep} · ${DAY_NAMES[view.day - 1]} in ${o.city}`,
    `${view.stops.length} visits, ${view.starts}–${view.ends} · ${fmtKm(view.km)}, about ${fmtMin(view.minutes)} driving (${view.source === 'ors' ? 'road network' : 'estimated'})`,
  ];
  if (o.start) lines.push(`Start: ${o.start.name}`);
  lines.push('');
  let prev: { lat: number; lon: number } | null = o.start;
  view.stops.forEach((s, i) => {
    const pin = pinLabel(s, view.positions);
    lines.push(`${i + 1}. ${s.arrive} ${redactPhones(s.name)}, ${s.locality} (${s.tier}-tier${pin === 'approximate' ? ', approximate pin: ask nearby' : ''})`);
    // Two outlets in one building: a directions link from a point to itself is useless.
    if (i > 0 && s.leg_km < 0.05) lines.push(`   Same building as stop ${i}`);
    else lines.push(`   ${prev ? `Directions: ${osmDirections(prev, s)}` : `Map: ${osmPin(s.lat, s.lon)}`}`);
    prev = s;
  });
  if (o.link) lines.push('', `Full plan and pitches: ${o.link}`);
  return lines.join('\n');
}

/** The pitch as plain text, for the editable / copyable draft card. */
export function pitchText(p: Pitch): string {
  return [
    'Why this restaurant',
    ...p.why.map((w) => `• ${w}`),
    '',
    'Pains to probe',
    ...p.pains.map((w) => `• ${w}`),
    '',
    'Opener',
    p.opener,
    '',
    'Discovery questions',
    ...p.questions.map((q, i) => `${i + 1}. ${q}`),
    '',
    `Likely objection: ${p.objection.objection}`,
    `Answer: ${p.objection.answer}`,
    '',
    `First contact: ${p.channel} (${p.channel_reason})`,
  ].join('\n');
}
