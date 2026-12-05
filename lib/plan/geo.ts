/** Small, dependency-free geo helpers shared by the planner (browser + Node). */
export interface LatLon { lat: number; lon: number }

const R = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle ("straight-line") distance in km. */
export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Local equirectangular projection to km (fine at city scale). */
export function projector(origin: LatLon) {
  const ky = 111.32;
  const kx = 111.32 * Math.cos(rad(origin.lat));
  return (p: LatLon) => ({ x: (p.lon - origin.lon) * kx, y: (p.lat - origin.lat) * ky });
}

/** Deterministic PRNG (mulberry32) so every plan is reproducible. */
export function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
}

/** Coefficient of variation (population std / mean). 0 = perfectly balanced. */
export function cv(xs: number[]): number {
  const m = mean(xs);
  if (!xs.length || m === 0) return 0;
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) / m;
}

export function centroid(points: (LatLon & { w?: number })[]): LatLon {
  let sw = 0, la = 0, lo = 0;
  for (const p of points) {
    const w = p.w ?? 1;
    sw += w; la += p.lat * w; lo += p.lon * w;
  }
  if (!sw) return { lat: mean(points.map((p) => p.lat)), lon: mean(points.map((p) => p.lon)) };
  return { lat: la / sw, lon: lo / sw };
}
