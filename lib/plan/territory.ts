/**
 * Rep territories balanced by ICP-weighted potential.
 *
 * Units (Bangalore localities or GCC grid cells) are grouped into N territories. We start from a
 * potential-weighted k-means, then run a local search that moves boundary units to one of their 3
 * nearest neighbouring territories whenever that lowers
 *     J = Σ_t ((P_t − P̄) / P̄)²  +  λ · D / D0
 * (P_t = potential of territory t, D = potential-weighted distance to the territory centre, D0 = the same
 * distance to the city centre). Balance dominates; λ keeps territories compact. Best of several seeded
 * restarts. The naive baseline is plain geographic k-means (what you get by "splitting the map").
 */
import { centroid, cv, haversineKm, projector, rng, type LatLon } from './geo';

export interface Unit extends LatLon {
  id: string;
  potential: number;
  name?: string;
}
export interface RepSummary {
  rep: number;
  potential: number;
  units: number;
  centre: LatLon;
  anchorId: string;
  anchorName: string;
}
export interface TerritoryPlan {
  n: number;
  method: 'balanced' | 'naive';
  assignment: Record<string, number>;
  reps: RepSummary[];
  cv: number;
  /** potential-weighted mean distance (km) from a unit to its territory centre */
  compactnessKm: number;
}
export interface TerritoryOptions {
  seed?: number;
  restarts?: number;
  lambda?: number;
  maxPasses?: number;
}

interface P { x: number; y: number; w: number }

function kmeans(points: P[], k: number, seed: number, weighted: boolean, iters = 25): { x: number; y: number }[] {
  const rand = rng(seed);
  const w = (p: P) => (weighted ? Math.max(p.w, 1e-9) : 1);
  const centres: { x: number; y: number }[] = [];
  // k-means++ initialisation (weighted when asked).
  const total = points.reduce((s, p) => s + w(p), 0);
  let r = rand() * total;
  let first = points[0];
  for (const p of points) { r -= w(p); if (r <= 0) { first = p; break; } }
  centres.push({ x: first.x, y: first.y });
  while (centres.length < k) {
    const d2 = points.map((p) => Math.min(...centres.map((c) => (p.x - c.x) ** 2 + (p.y - c.y) ** 2)) * w(p));
    const s = d2.reduce((a, b) => a + b, 0);
    let t = rand() * s;
    let pick = points[points.length - 1];
    for (let i = 0; i < points.length; i++) { t -= d2[i]; if (t <= 0) { pick = points[i]; break; } }
    centres.push({ x: pick.x + (rand() - 0.5) * 1e-6, y: pick.y + (rand() - 0.5) * 1e-6 });
  }
  for (let it = 0; it < iters; it++) {
    const acc = centres.map(() => ({ x: 0, y: 0, w: 0 }));
    for (const p of points) {
      let best = 0, bd = Infinity;
      centres.forEach((c, j) => { const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2; if (d < bd) { bd = d; best = j; } });
      acc[best].x += p.x * w(p); acc[best].y += p.y * w(p); acc[best].w += w(p);
    }
    acc.forEach((a, j) => { if (a.w > 0) centres[j] = { x: a.x / a.w, y: a.y / a.w }; });
  }
  return centres;
}

const nearest = (p: { x: number; y: number }, cs: { x: number; y: number }[]) => {
  let best = 0, bd = Infinity;
  cs.forEach((c, j) => { const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2; if (d < bd) { bd = d; best = j; } });
  return best;
};

function summarise(units: Unit[], assign: number[], n: number, method: TerritoryPlan['method']): TerritoryPlan {
  const reps: RepSummary[] = [];
  for (let t = 0; t < n; t++) {
    const mine = units.filter((_, i) => assign[i] === t);
    const pot = mine.reduce((s, u) => s + u.potential, 0);
    const centre = centroid(mine.map((u) => ({ lat: u.lat, lon: u.lon, w: u.potential })));
    let anchor = mine[0];
    let bd = Infinity;
    for (const u of mine) { const d = haversineKm(u, centre); if (d < bd && u.potential > 0) { bd = d; anchor = u; } }
    reps.push({ rep: t + 1, potential: +pot.toFixed(1), units: mine.length, centre, anchorId: anchor?.id ?? '', anchorName: anchor?.name ?? anchor?.id ?? '' });
  }
  // Number reps west→east, north→south-ish so "Rep 1" is stable and readable on a map.
  const order = reps.map((r, i) => ({ i, key: -r.centre.lat * 0.6 + r.centre.lon })).sort((a, b) => a.key - b.key).map((o) => o.i);
  const remap = new Map(order.map((old, idx) => [old, idx]));
  const assignment: Record<string, number> = {};
  units.forEach((u, i) => { assignment[u.id] = (remap.get(assign[i]) ?? 0) + 1; });
  const sorted = order.map((old, idx) => ({ ...reps[old], rep: idx + 1 }));
  const totalPot = units.reduce((s, u) => s + u.potential, 0) || 1;
  const comp = units.reduce((s, u, i) => s + u.potential * haversineKm(u, reps[assign[i]].centre), 0) / totalPot;
  return { n, method, assignment, reps: sorted, cv: +cv(sorted.map((r) => r.potential)).toFixed(4), compactnessKm: +comp.toFixed(2) };
}

/** Plain geographic k-means on unit locations (ignores potential): the naive baseline. */
export function naiveTerritories(units: Unit[], n: number, seed = 0): TerritoryPlan {
  const origin = centroid(units);
  const proj = projector(origin);
  const pts = units.map((u) => ({ ...proj(u), w: 1 }));
  const centres = kmeans(pts, Math.min(n, units.length), seed + 101, false, 40);
  return summarise(units, pts.map((p) => nearest(p, centres)), n, 'naive');
}

export function balancedTerritories(units: Unit[], n: number, opts: TerritoryOptions = {}): TerritoryPlan {
  const { seed = 7, restarts = 6, lambda = 1, maxPasses = 80 } = opts;
  if (!units.length) return { n, method: 'balanced', assignment: {}, reps: [], cv: 0, compactnessKm: 0 };
  const k = Math.min(n, units.length);
  const origin = centroid(units.map((u) => ({ lat: u.lat, lon: u.lon, w: u.potential })));
  const proj = projector(origin);
  const pts: P[] = units.map((u) => ({ ...proj(u), w: Math.max(0, u.potential) }));
  const totalP = pts.reduce((s, p) => s + p.w, 0);
  if (totalP <= 0) return summarise(units, pts.map((_, i) => i % k), n, 'balanced');
  const pm = totalP / k;
  const d0 = pts.reduce((s, p) => s + p.w * Math.hypot(p.x, p.y), 0) / totalP || 1;
  const dist = (p: { x: number; y: number }, c: { x: number; y: number }) => Math.hypot(p.x - c.x, p.y - c.y);

  let bestAssign: number[] = [];
  let bestJ = Infinity;
  for (let r = 0; r < restarts; r++) {
    let centres = kmeans(pts, k, seed * 1000 + r, true);
    const assign = pts.map((p) => nearest(p, centres));
    const pot = new Array(k).fill(0);
    const cnt = new Array(k).fill(0);
    pts.forEach((p, i) => { pot[assign[i]] += p.w; cnt[assign[i]]++; });
    const recentre = () => {
      const acc = centres.map(() => ({ x: 0, y: 0, w: 0, n: 0, ux: 0, uy: 0 }));
      pts.forEach((p, i) => { const a = acc[assign[i]]; a.x += p.x * p.w; a.y += p.y * p.w; a.w += p.w; a.n++; a.ux += p.x; a.uy += p.y; });
      centres = acc.map((a, j) => (a.w > 0 ? { x: a.x / a.w, y: a.y / a.w } : a.n > 0 ? { x: a.ux / a.n, y: a.uy / a.n } : centres[j]));
    };
    for (let pass = 0; pass < maxPasses; pass++) {
      recentre();
      let moved = 0;
      const order = pts.map((p, i) => ({ i, d: dist(p, centres[assign[i]]) })).sort((a, b) => b.d - a.d);
      for (const { i } of order) {
        const p = pts[i];
        if (p.w <= 0) continue;
        const a = assign[i];
        if (cnt[a] <= 1) continue;
        const cands = centres.map((c, j) => ({ j, d: dist(p, c) })).filter((c) => c.j !== a).sort((x, y) => x.d - y.d).slice(0, 3);
        let bestD = -1e-9;
        let bestT = -1;
        for (const { j: b, d: db } of cands) {
          const dBal = ((pot[a] - p.w - pm) ** 2 + (pot[b] + p.w - pm) ** 2 - (pot[a] - pm) ** 2 - (pot[b] - pm) ** 2) / pm ** 2;
          const dCmp = (lambda * p.w * (db - dist(p, centres[a]))) / (totalP * d0);
          const delta = dBal + dCmp;
          if (delta < bestD) { bestD = delta; bestT = b; }
        }
        if (bestT >= 0) {
          pot[a] -= p.w; pot[bestT] += p.w; cnt[a]--; cnt[bestT]++; assign[i] = bestT; moved++;
        }
      }
      if (!moved) break;
    }
    recentre();
    // Zero-potential units simply join the nearest territory.
    pts.forEach((p, i) => { if (p.w <= 0) assign[i] = nearest(p, centres); });
    const bal = pot.reduce((s, x) => s + ((x - pm) / pm) ** 2, 0);
    const D = pts.reduce((s, p, i) => s + p.w * dist(p, centres[assign[i]]), 0) / totalP;
    const J = bal + (lambda * D) / d0;
    if (J < bestJ) { bestJ = J; bestAssign = [...assign]; }
  }
  return summarise(units, bestAssign, n, 'balanced');
}

/**
 * A plan from a given unit → rep assignment (the planner's manual edits). Unlike the solvers it keeps the rep
 * numbers exactly as given, so "Rep 3" stays Rep 3 after you move one locality.
 */
export function planFromAssignment(units: Unit[], assignment: Record<string, number>, n: number, method: TerritoryPlan['method'] = 'balanced'): TerritoryPlan {
  const reps: RepSummary[] = [];
  for (let rep = 1; rep <= n; rep++) {
    const mine = units.filter((u) => assignment[u.id] === rep);
    const centre = mine.length ? centroid(mine.map((u) => ({ lat: u.lat, lon: u.lon, w: u.potential }))) : centroid(units);
    let anchor = mine[0];
    let bd = Infinity;
    for (const u of mine) { const d = haversineKm(u, centre); if (d < bd && u.potential > 0) { bd = d; anchor = u; } }
    reps.push({ rep, potential: +mine.reduce((s, u) => s + u.potential, 0).toFixed(1), units: mine.length, centre, anchorId: anchor?.id ?? '', anchorName: anchor?.name ?? anchor?.id ?? '' });
  }
  const totalPot = units.reduce((s, u) => s + u.potential, 0) || 1;
  const comp = units.reduce((s, u) => {
    const r = reps[(assignment[u.id] ?? 0) - 1];
    return s + (r ? u.potential * haversineKm(u, r.centre) : 0);
  }, 0) / totalPot;
  return { n, method, assignment: { ...assignment }, reps, cv: +cv(reps.map((r) => r.potential)).toFixed(4), compactnessKm: +comp.toFixed(2) };
}
