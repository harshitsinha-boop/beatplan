/**
 * Weekly beat plans: which accounts a rep visits each day (Mon–Fri) and in what order.
 *
 * 1. Pick the week: the rep's best accounts by tier, then ICP score (visitsPerDay × days of them).
 * 2. Split them into days with a capacity-constrained k-means (each day at most visitsPerDay stops, compact),
 *    then improve the split by swapping stops between days when that shortens the week.
 * 3. Order each day as an open path from the rep's start point: nearest-neighbour, then 2-opt and or-opt.
 * 4. Schedule from 10:00 with a fixed visit length. A stop that would end after 19:00 spills out of the day.
 *
 * Distances are straight-line (haversine). Drive minutes are MODELLED: km × circuity ÷ assumed city speed
 * + parking. This is the "estimated" plan. Real road ordering and drive times come from OpenRouteService
 * (scripts/routes-refresh.ts) and are stored next to it, so the two can be compared.
 */
import { haversineKm, projector, rng, type LatLon } from './geo';

export interface BeatAccount extends LatLon {
  id: string;
  score: number;
  tier: string;
  name?: string;
}

export interface BeatSettings {
  days: number;
  visitsPerDay: number;
  visitMin: number;
  dayStart: string;
  dayEnd: string;
  /** assumed average driving speed in the city, km/h (an assumption, replaced by ORS road times when available) */
  speedKmh: number;
  /** road km per straight-line km (assumption; the ORS refresh measures the real ratio) */
  circuity: number;
  /** minutes to park and walk in, added to every leg longer than 50 m */
  parkMin: number;
}

export const DEFAULT_BEAT: BeatSettings = {
  days: 5,
  visitsPerDay: 8,
  visitMin: 30,
  dayStart: '10:00',
  dayEnd: '19:00',
  speedKmh: 20,
  circuity: 1.4,
  parkMin: 4,
};

/** Assumed average city driving speeds (km/h) for the modelled minutes. Stated as assumptions in the UI. */
export const CITY_SPEED_KMH: Record<string, number> = {
  Bangalore: 20,
  Riyadh: 35,
  'Abu Dhabi': 35,
  Sharjah: 28,
  'Al Ain': 40,
  'Ras Al Khaimah': 40,
  Ajman: 30,
};

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};
export const toHHMM = (min: number) => {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Modelled drive minutes for one straight-line leg. */
export function legMinutes(km: number, s: Pick<BeatSettings, 'circuity' | 'speedKmh' | 'parkMin'>): number {
  if (km < 0.05) return 1;
  return ((km * s.circuity) / s.speedKmh) * 60 + s.parkMin;
}

const tierRank = (t: string) => (t === 'A' ? 0 : t === 'B' ? 1 : 2);

/** The week's accounts: A-tier first, then B, each by ICP score (ties by id, so it is deterministic). */
export function pickWeek<T extends BeatAccount>(candidates: T[], s: Pick<BeatSettings, 'days' | 'visitsPerDay'>): T[] {
  return [...candidates]
    .sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, s.days * s.visitsPerDay);
}

/** Straight-line km of an open path start → stops[0] → … → stops[n-1]. */
export function pathKm(start: LatLon, stops: LatLon[]): number {
  let km = 0;
  let prev = start;
  for (const p of stops) { km += haversineKm(prev, p); prev = p; }
  return km;
}

/** Modelled drive minutes of an open path. */
export function pathMinutes(start: LatLon, stops: LatLon[], s: Pick<BeatSettings, 'circuity' | 'speedKmh' | 'parkMin'>): number {
  let min = 0;
  let prev = start;
  for (const p of stops) { min += legMinutes(haversineKm(prev, p), s); prev = p; }
  return min;
}

function shuffle<T>(xs: T[], seed: number): T[] {
  const rand = rng(seed);
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

type Dist = (a: number, b: number) => number;

/** Distance matrix over [start, ...stops]; index 0 is the start. */
function matrix(start: LatLon, stops: LatLon[]): Dist {
  const pts = [start, ...stops];
  const n = pts.length;
  const m = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const d = haversineKm(pts[i], pts[j]); m[i * n + j] = d; m[j * n + i] = d; }
  return (a, b) => m[a * n + b];
}

/** Nearest-neighbour open path from node 0 over `ids`. */
function nnIdx(ids: number[], d: Dist): number[] {
  const left = [...ids];
  const path: number[] = [];
  let cur = 0;
  while (left.length) {
    let bi = 0;
    for (let i = 1; i < left.length; i++) if (d(cur, left[i]) < d(cur, left[bi])) bi = i;
    cur = left[bi];
    path.push(cur);
    left.splice(bi, 1);
  }
  return path;
}

/** 2-opt + or-opt on an open path that starts at node 0 (the end is free). */
function improveIdx(path: number[], d: Dist): number[] {
  let nodes = [0, ...path];
  const dd = (a: number, b: number | undefined) => (b === undefined ? 0 : d(a, b));
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 1; i < nodes.length - 1; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const before = dd(nodes[i - 1], nodes[i]) + dd(nodes[j], nodes[j + 1]);
        const after = dd(nodes[i - 1], nodes[j]) + dd(nodes[i], nodes[j + 1]);
        if (after < before - 1e-9) {
          nodes = [...nodes.slice(0, i), ...nodes.slice(i, j + 1).reverse(), ...nodes.slice(j + 1)];
          improved = true;
        }
      }
    }
    for (let len = 1; len <= 3; len++) {
      for (let i = 1; i + len <= nodes.length; i++) {
        const seg = nodes.slice(i, i + len);
        const removed = dd(nodes[i - 1], seg[0]) + dd(seg[len - 1], nodes[i + len]) - dd(nodes[i - 1], nodes[i + len]);
        const rest = [...nodes.slice(0, i), ...nodes.slice(i + len)];
        let bestDelta = -1e-9;
        let bestPos = -1;
        let bestRev = false;
        for (let p = 0; p < rest.length; p++) {
          if (p === i - 1) continue;
          for (const rev of [false, true]) {
            const a = rev ? seg[len - 1] : seg[0];
            const b = rev ? seg[0] : seg[len - 1];
            const added = dd(rest[p], a) + dd(b, rest[p + 1]) - dd(rest[p], rest[p + 1]);
            if (added - removed < bestDelta) { bestDelta = added - removed; bestPos = p; bestRev = rev; }
          }
        }
        if (bestPos >= 0) {
          const ins = bestRev ? [...seg].reverse() : seg;
          nodes = [...rest.slice(0, bestPos + 1), ...ins, ...rest.slice(bestPos + 1)];
          improved = true;
        }
      }
    }
  }
  return nodes.slice(1);
}

function lenIdx(path: number[], d: Dist): number {
  let km = 0;
  let prev = 0;
  for (const i of path) { km += d(prev, i); prev = i; }
  return km;
}

/** 2-opt + or-opt on an open path with a fixed start (the end is free). */
export function improvePath<T extends LatLon>(start: LatLon, path: T[]): T[] {
  const d = matrix(start, path);
  return improveIdx(path.map((_, i) => i + 1), d).map((i) => path[i - 1]);
}

export type OrderKind = 'optimised' | 'nearest' | 'random';

/** Visit order for one day. `random` is the "no planning" baseline used by the route-efficiency eval. */
export function orderDay<T extends LatLon>(start: LatLon, stops: T[], kind: OrderKind = 'optimised', seed = 0): T[] {
  if (stops.length <= 1) return [...stops];
  if (kind === 'random') return shuffle(stops, seed);
  const d = matrix(start, stops);
  const nn = nnIdx(stops.map((_, i) => i + 1), d);
  return (kind === 'nearest' ? nn : improveIdx(nn, d)).map((i) => stops[i - 1]);
}

/** Split the week's accounts into compact days of at most ceil(n / days) stops each. */
export function splitDays<T extends LatLon>(start: LatLon, stops: T[], days: number, seed = 1, effort: { restarts: number; passes: number } = { restarts: 6, passes: 4 }): T[][] {
  const n = stops.length;
  if (!n) return Array.from({ length: days }, () => []);
  const k = Math.min(days, n);
  const cap = Math.ceil(n / days);
  const proj = projector(start);
  const pts = stops.map((p) => proj(p));
  const d = matrix(start, stops);
  // Groups hold node ids (1..n); route length of a group = optimised open path from the start.
  const routeKm = (g: number[]) => lenIdx(improveIdx(nnIdx(g, d), d), d);

  let best: number[][] = [];
  let bestKm = Infinity;
  for (let r = 0; r < effort.restarts; r++) {
    const rand = rng(seed * 7919 + r * 104729 + 1);
    const centres: { x: number; y: number }[] = [{ ...pts[Math.floor(rand() * n)] }];
    while (centres.length < k) {
      const d2 = pts.map((p) => Math.min(...centres.map((c) => (p.x - c.x) ** 2 + (p.y - c.y) ** 2)));
      let t = rand() * d2.reduce((a, b) => a + b, 0);
      let pick = n - 1;
      for (let i = 0; i < n; i++) { t -= d2[i]; if (t <= 0) { pick = i; break; } }
      centres.push({ ...pts[pick] });
    }
    let assign: number[] = new Array(n).fill(-1);
    for (let it = 0; it < 15; it++) {
      const pairs: [number, number, number][] = [];
      pts.forEach((p, i) => centres.forEach((c, j) => pairs.push([(p.x - c.x) ** 2 + (p.y - c.y) ** 2, i, j])));
      pairs.sort((a, b) => a[0] - b[0]);
      const next = new Array(n).fill(-1);
      const load = new Array(k).fill(0);
      for (const [, i, j] of pairs) if (next[i] < 0 && load[j] < cap) { next[i] = j; load[j]++; }
      const same = next.every((v, i) => v === assign[i]);
      assign = next;
      centres.forEach((c, j) => {
        const mine = pts.filter((_, i) => assign[i] === j);
        if (mine.length) { c.x = mine.reduce((s, p) => s + p.x, 0) / mine.length; c.y = mine.reduce((s, p) => s + p.y, 0) / mine.length; }
      });
      if (same) break;
    }
    const groups: number[][] = Array.from({ length: k }, () => []);
    assign.forEach((j, i) => groups[j].push(i + 1));
    const km = groups.map(routeKm);
    // Move / swap stops between days while it shortens the week (every day stays within capacity).
    let moved = true;
    let passes = 0;
    while (moved && passes++ < effort.passes) {
      moved = false;
      for (let a = 0; a < k; a++) {
        for (let b = 0; b < k; b++) {
          if (a === b) continue;
          let done = false;
          for (let x = 0; x < groups[a].length && !done; x++) {
            for (let y = -1; y < groups[b].length && !done; y++) {
              const na = [...groups[a]];
              const nb = [...groups[b]];
              if (y < 0) {
                if (nb.length >= cap || na.length <= 1) continue;
                nb.push(na.splice(x, 1)[0]);
              } else {
                if (b < a) continue; // each swap pair once
                [na[x], nb[y]] = [nb[y], na[x]];
              }
              const ka = routeKm(na);
              const kb = routeKm(nb);
              if (ka + kb < km[a] + km[b] - 1e-6) {
                groups[a] = na; groups[b] = nb; km[a] = ka; km[b] = kb; moved = true; done = true;
              }
            }
          }
        }
      }
    }
    const total = km.reduce((s, x) => s + x, 0);
    if (total < bestKm - 1e-9) { bestKm = total; best = groups.map((g) => [...g]); }
  }
  // Monday → Friday sweeps clockwise around the start point (stable and easy to read on a map).
  const angle = (g: number[]) => {
    const c = g.reduce((s, i) => ({ x: s.x + pts[i - 1].x / g.length, y: s.y + pts[i - 1].y / g.length }), { x: 0, y: 0 });
    return (Math.atan2(c.x, c.y) + 2 * Math.PI) % (2 * Math.PI);
  };
  const ordered = best.filter((g) => g.length).sort((a, b) => angle(a) - angle(b));
  while (ordered.length < days) ordered.push([]);
  return ordered.map((g) => g.map((i) => stops[i - 1]));
}

export interface ScheduledStop<T extends BeatAccount = BeatAccount> {
  account: T;
  seq: number;
  arrive: string;
  depart: string;
  legKm: number;
  legMin: number;
}
export interface DaySchedule<T extends BeatAccount = BeatAccount> {
  stops: ScheduledStop<T>[];
  spill: T[];
  km: number;
  driveMin: number;
  ends: string;
}

/** Time the day from dayStart; anything that would finish after dayEnd spills out. */
export function scheduleDay<T extends BeatAccount>(start: LatLon, ordered: T[], s: BeatSettings): DaySchedule<T> {
  let t = toMin(s.dayStart);
  const end = toMin(s.dayEnd);
  let prev: LatLon = start;
  const stops: ScheduledStop<T>[] = [];
  const spill: T[] = [];
  let km = 0;
  let driveMin = 0;
  for (const a of ordered) {
    if (spill.length) { spill.push(a); continue; }
    const legKm = haversineKm(prev, a);
    const lm = legMinutes(legKm, s);
    const arrive = t + lm;
    const depart = arrive + s.visitMin;
    if (depart > end) { spill.push(a); continue; }
    stops.push({ account: a, seq: stops.length + 1, arrive: toHHMM(arrive), depart: toHHMM(depart), legKm: +legKm.toFixed(3), legMin: +lm.toFixed(1) });
    km += legKm;
    driveMin += lm;
    t = depart;
    prev = a;
  }
  return { stops, spill, km: +km.toFixed(2), driveMin: +driveMin.toFixed(1), ends: toHHMM(t) };
}

export interface WeekPlan<T extends BeatAccount = BeatAccount> {
  days: DaySchedule<T>[];
  members: T[][];
}

/** The whole estimated week for one rep: pick, split into days, order, schedule. */
export function planWeek<T extends BeatAccount>(start: LatLon, candidates: T[], s: BeatSettings = DEFAULT_BEAT, seed = 1): WeekPlan<T> {
  const week = pickWeek(candidates, s);
  const members = splitDays(start, week, s.days, seed);
  const days = members.map((m) => scheduleDay(start, orderDay(start, m), s));
  return { days, members };
}
