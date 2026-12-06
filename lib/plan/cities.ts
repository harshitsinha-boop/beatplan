/** Markets BeatPlan covers, and which precomputed plans exist for each (plan id = `${key}-${reps}`). */
import type { Positions } from './build';

export interface CityConf {
  key: string;
  city: string;
  short: string;
  country: string;
  currency: 'INR' | 'SAR' | 'AED';
  /** scoring flavour: blr = Zomato, ruh = Foursquare, osm = OpenStreetMap */
  market: 'blr' | 'ruh' | 'osm';
  /** rep counts with a precomputed territory plan */
  ns: number[];
  /** the plan shown by default; also the one with precomputed beats in GCC cities */
  defaultN: number;
  centre: [number, number];
  zoom: number;
  positions: Positions[];
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

export const CITIES: CityConf[] = [
  { key: 'blr', city: 'Bangalore', short: 'Bangalore', country: 'India', currency: 'INR', market: 'blr', ns: range(3, 12), defaultN: 6, centre: [12.955, 77.62], zoom: 12, positions: ['street', 'approx'] },
  { key: 'ruh', city: 'Riyadh', short: 'Riyadh', country: 'Saudi Arabia', currency: 'SAR', market: 'ruh', ns: range(2, 12), defaultN: 6, centre: [24.72, 46.68], zoom: 11, positions: ['source'] },
  { key: 'auh', city: 'Abu Dhabi', short: 'Abu Dhabi', country: 'UAE', currency: 'AED', market: 'osm', ns: range(1, 6), defaultN: 2, centre: [24.45, 54.42], zoom: 11, positions: ['source'] },
  { key: 'shj', city: 'Sharjah', short: 'Sharjah', country: 'UAE', currency: 'AED', market: 'osm', ns: range(1, 4), defaultN: 1, centre: [25.33, 55.42], zoom: 12, positions: ['source'] },
  { key: 'aan', city: 'Al Ain', short: 'Al Ain', country: 'UAE', currency: 'AED', market: 'osm', ns: range(1, 3), defaultN: 1, centre: [24.21, 55.74], zoom: 12, positions: ['source'] },
  { key: 'rak', city: 'Ras Al Khaimah', short: 'RAK', country: 'UAE', currency: 'AED', market: 'osm', ns: range(1, 2), defaultN: 1, centre: [25.78, 55.95], zoom: 12, positions: ['source'] },
  { key: 'ajm', city: 'Ajman', short: 'Ajman', country: 'UAE', currency: 'AED', market: 'osm', ns: range(1, 2), defaultN: 1, centre: [25.40, 55.48], zoom: 13, positions: ['source'] },
];

export const cityByKey = (key: string) => CITIES.find((c) => c.key === key);
export const cityByName = (name: string) => CITIES.find((c) => c.city === name);
export const planId = (key: string, n: number, method: 'balanced' | 'naive' = 'balanced') => `${key}-${n}${method === 'naive' ? '-naive' : ''}`;
export const DEFAULT_PLAN = 'blr-6';
export const CUSTOM_PLAN = 'blr-custom';

const KEYS = CITIES.map((c) => c.key).join('|');
/** Restaurant ids look like blr-08609 / ruh-09492 / shj-00033. */
export const ACCOUNT_ID_RE = new RegExp(`^(?:${KEYS})-\\d{5,6}$`);
/** Plans with beats: blr-6, ruh-6, auh-2, blr-custom (never the -naive baselines). */
export const PLAN_ID_RE = new RegExp(`^(?:${KEYS})-(?:\\d{1,2}|custom)$`);

/** Parse 'blr-6' / 'blr-6-naive' / 'blr-custom' */
export function parsePlanId(id: string): { key: string; n: number | null; naive: boolean; custom: boolean } {
  const [key, n, tag] = id.split('-');
  return { key, n: Number.isFinite(Number(n)) ? Number(n) : null, naive: tag === 'naive', custom: n === 'custom' };
}
