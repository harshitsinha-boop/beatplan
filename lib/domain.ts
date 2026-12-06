/** Client-safe constants and helpers shared by pages and API routes (no database imports here). */

export const SEGMENTS = ['QSR', 'Casual dining', 'Cafe', 'Cloud kitchen / delivery', 'Fine dining', 'Bar / pub'] as const;
export type Segment = (typeof SEGMENTS)[number];
export const TIERS = ['A', 'B', 'C'] as const;
export type Tier = (typeof TIERS)[number];
/** Same absolute thresholds in every market (pipeline/scoring.py), fixed before any eval ran. */
export const TIER_A = 68;
export const TIER_B = 52;
export const tierOf = (score: number): Tier => (score >= TIER_A ? 'A' : score >= TIER_B ? 'B' : 'C');

export const TIER_COLOR: Record<string, string> = { A: '#1b9e77', B: '#d95f02', C: '#9aa1ab' };
export const TIER_LABEL: Record<string, string> = {
  A: 'A-tier: best fit, visit first',
  B: 'B-tier: good fit, visit when nearby',
  C: 'C-tier: weak fit for now',
};

/** Tableau-10 plus two: distinct, readable on light and dark maps. */
export const REP_COLORS = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#6b6ecf', '#17becf', '#8c564b'];
export const repColor = (rep: number) => REP_COLORS[(rep - 1 + REP_COLORS.length) % REP_COLORS.length];

/** One price scale across sources: 0 unknown, 1 budget … 4 top end. */
export const BAND_LABEL: Record<string, string[]> = {
  blr: ['Unknown', 'Budget (<₹300 for two)', 'Mid (₹300–699)', 'Premium (₹700–1,499)', 'Fine (₹1,500+)'],
  ruh: ['No price tier', 'Cheap', 'Moderate', 'Expensive', 'Very expensive'],
  osm: ['No price data', '', '', '', ''],
};
export function bandIndex(market: string, costBand: string | null | undefined, priceTier: string | null | undefined): number {
  if (market === 'blr') {
    const b = String(costBand ?? '');
    return b.startsWith('Budget') ? 1 : b.startsWith('Mid') ? 2 : b.startsWith('Premium') ? 3 : b.startsWith('Fine') ? 4 : 0;
  }
  const p = String(priceTier ?? '');
  return p === 'Cheap' ? 1 : p === 'Moderate' ? 2 : p === 'Expensive' ? 3 : p === 'Very Expensive' ? 4 : 0;
}

export type PositionQuality = 'street-matched' | 'approximate' | 'source coordinates';
export const POSITION_HELP: Record<string, string> = {
  'street-matched': 'Placed on its street (or the venue itself) by a one-off OpenStreetMap lookup of the Zomato address.',
  approximate: 'Zomato gives only the locality, so this pin is a fixed spot within about 600 m of the locality centre.',
  'source coordinates': 'Coordinates come with the source data (Foursquare or OpenStreetMap).',
};

export const OUTCOMES = [
  { id: 'met_owner', label: 'Met the owner' },
  { id: 'demo_booked', label: 'Demo booked' },
  { id: 'trial_started', label: 'Trial started' },
  { id: 'won', label: 'Won (signed)' },
  { id: 'revisit', label: 'Revisit (owner away)' },
  { id: 'not_interested', label: 'Not interested' },
  { id: 'closed', label: 'Closed down' },
] as const;
export const outcomeLabel = (id: string) => OUTCOMES.find((o) => o.id === id)?.label ?? id;

/** Phone numbers are never shown or stored: anything that looks like one is redacted from free text. */
const PHONE_RUN = /\+?\d[\d\s().-]{7,}\d/g;
/** House-number ranges such as "1216-1217" (two numbers of the same length, close together): never a phone number. */
export function isDoorRange(s: string): boolean {
  const m = s.trim().match(/^(\d{1,5})\s?-\s?(\d{1,5})$/);
  return !!m && m[1].length === m[2].length && Math.abs(Number(m[1]) - Number(m[2])) <= 50;
}
/** Phone-like digit runs (8+ digits with spaces, dots, dashes or brackets), ignoring house-number ranges. */
export function phoneLikeRuns(text: string): string[] {
  return (text.match(PHONE_RUN) ?? []).filter((m) => m.replace(/\D/g, '').length >= 8 && !isDoorRange(m));
}
export function redactPhones(text: string): string {
  return text.replace(PHONE_RUN, (m) => (m.replace(/\D/g, '').length >= 8 && !isDoorRange(m) ? '[number removed]' : m));
}

export const fmtKm = (km: number) => `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
export const fmtMin = (min: number) => (min >= 90 ? `${Math.floor(min / 60)} h ${Math.round(min % 60)} min` : `${Math.round(min)} min`);

/** Andrew's monotone chain convex hull on [lat, lon] points (for drawing territory outlines). */
export function convexHull(points: [number, number][]): [number, number][] {
  const pts = [...points].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  if (pts.length <= 2) return pts;
  const cross = (o: number[], a: number[], b: number[]) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);
  const lower: [number, number][] = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  const upper: [number, number][] = [];
  for (const p of [...pts].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** OpenStreetMap links for the field (no API, no key). */
export const osmPin = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=18/${lat.toFixed(5)}/${lon.toFixed(5)}`;
export const osmDirections = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${a.lat.toFixed(5)}%2C${a.lon.toFixed(5)}%3B${b.lat.toFixed(5)}%2C${b.lon.toFixed(5)}`;
