/**
 * Rep capacity and launch maths for the expansion simulator. Deterministic: the launch-memo agent only
 * explains these numbers, it never invents its own.
 *
 * Every input is an explicit assumption the user can change on the page. Travel time per visit comes from the
 * density of target accounts in the market (straight-line spacing ≈ 0.75 / √density, the typical hop between
 * neighbouring targets on a planned beat), converted to drive minutes with the same city-speed assumptions as
 * the estimated beat plans.
 */
import { CITY_SPEED_KMH, toMin } from './beats';

export interface MarketRow {
  city: string;
  country: string;
  currency: string;
  source: string;
  total: number;
  a_tier: number;
  b_tier: number;
  chain_accounts: number;
  chain_share: number;
  occupied_km2: number;
  density_per_km2: number;
  tech_ready_share: number;
  tech_ready_definition?: string;
  coverage_note?: string;
  licence?: string;
}

export interface LaunchInputs {
  reps: number;
  months: number;
  /** planned visits per rep per day (the beat-plan setting) */
  visitsPerDay: number;
  workingDays: number;
  visitMin: number;
  dayStart: string;
  dayEnd: string;
  /** visits an interested account needs before it decides (first visit + demo + close …) */
  visitsToClose: number;
  /** share of first visits that turn into a demo */
  demoRate: number;
  /** share of demos that become paying customers */
  winRate: number;
  /** months for a new rep to reach full productivity (linear ramp) */
  rampMonths: number;
  target: 'A' | 'AB';
  /** if you think the source lists only part of the market, scale it up (1 = take the data as is) */
  marketMultiplier: number;
  circuity: number;
  parkMin: number;
}

export const DEFAULT_LAUNCH: LaunchInputs = {
  reps: 3,
  months: 6,
  visitsPerDay: 8,
  workingDays: 22,
  visitMin: 30,
  dayStart: '10:00',
  dayEnd: '19:00',
  visitsToClose: 3,
  demoRate: 0.3,
  winRate: 0.25,
  rampMonths: 2,
  target: 'A',
  marketMultiplier: 1,
  circuity: 1.4,
  parkMin: 4,
};

export interface MonthRow {
  month: number;
  productivity: number;
  visits: number;
  newAccounts: number;
  coveredA: number;
  coveredB: number;
  customers: number;
}

export interface LaunchResult {
  city: string;
  targetAccounts: number;
  targetA: number;
  targetB: number;
  hopKm: number;
  travelMinPerVisit: number;
  /** visits a rep can really make per day: the planned number, capped by the working day */
  effVisitsPerDay: number;
  visitsPerAccount: number;
  visitsPerRepMonth: number;
  monthsToCoverA: number | null;
  monthsToCoverTarget: number | null;
  coverageAtEnd: number;
  aCoverageAtEnd: number;
  customersAtEnd: number;
  repsToCoverAIn: (months: number) => number;
  repsNeededA6: number;
  /** reps needed to give every target account (A, or A + B) a first visit within 6 months */
  repsNeededTarget6: number;
  /** share of the team's visits over the horizon actually needed for first coverage (1 = fully used) */
  utilisation: number;
  series: MonthRow[];
}

const ramp = (m: number, rampMonths: number) => (rampMonths <= 0 ? 1 : Math.min(1, m / rampMonths));

export function simulateLaunch(market: MarketRow, input: Partial<LaunchInputs> = {}): LaunchResult {
  const p = { ...DEFAULT_LAUNCH, ...input };
  const mult = Math.max(0.1, p.marketMultiplier);
  const targetA = Math.round(market.a_tier * mult);
  const targetB = p.target === 'AB' ? Math.round(market.b_tier * mult) : 0;
  const targetAccounts = targetA + targetB;

  // Spacing between neighbouring target accounts, from their density over the occupied area.
  const area = Math.max(1, market.occupied_km2);
  const density = Math.max(1e-6, targetAccounts / area);
  const hopKm = 0.75 / Math.sqrt(density);
  const speed = CITY_SPEED_KMH[market.city] ?? 30;
  const travelMinPerVisit = (hopKm * p.circuity / speed) * 60 + p.parkMin;
  const dayMin = toMin(p.dayEnd) - toMin(p.dayStart);
  const fit = Math.floor(dayMin / (p.visitMin + travelMinPerVisit));
  const effVisitsPerDay = Math.max(1, Math.min(p.visitsPerDay, fit));

  // Each new account costs one first visit; the ones that book a demo need (visitsToClose - 1) follow-ups.
  const visitsPerAccount = 1 + p.demoRate * Math.max(0, p.visitsToClose - 1);
  const visitsPerRepMonth = effVisitsPerDay * p.workingDays;

  const series: MonthRow[] = [];
  let leftA = targetA;
  let leftB = targetB;
  let covered = 0;
  let monthsToCoverA: number | null = targetA === 0 ? 0 : null;
  let monthsToCoverTarget: number | null = targetAccounts === 0 ? 0 : null;
  const horizon = Math.max(p.months, 1);
  for (let m = 1; m <= Math.max(horizon, 60); m++) {
    const prod = ramp(m, p.rampMonths);
    const visits = p.reps * visitsPerRepMonth * prod;
    let capacity = visits / visitsPerAccount;
    const fromA = Math.min(leftA, capacity);
    leftA -= fromA;
    capacity -= fromA;
    const fromB = Math.min(leftB, capacity);
    leftB -= fromB;
    covered += fromA + fromB;
    if (monthsToCoverA === null && leftA <= 1e-9) monthsToCoverA = m;
    if (monthsToCoverTarget === null && leftA + leftB <= 1e-9) monthsToCoverTarget = m;
    if (m <= horizon) {
      series.push({
        month: m,
        productivity: +prod.toFixed(2),
        visits: Math.round(visits),
        newAccounts: Math.round(fromA + fromB),
        coveredA: Math.round(targetA - leftA),
        coveredB: Math.round(targetB - leftB),
        customers: Math.round(covered * p.demoRate * p.winRate),
      });
    }
    if (m >= horizon && monthsToCoverTarget !== null) break;
  }
  const last = series[series.length - 1];
  const effMonths = (months: number) => {
    let eff = 0;
    for (let m = 1; m <= months; m++) eff += ramp(m, p.rampMonths);
    return Math.max(eff, 1e-9);
  };
  const repsToCoverAIn = (months: number) => (targetA ? Math.ceil((targetA * visitsPerAccount) / (visitsPerRepMonth * effMonths(months))) : 0);
  const repsNeededTarget6 = targetAccounts ? Math.ceil((targetAccounts * visitsPerAccount) / (visitsPerRepMonth * effMonths(6))) : 0;
  const capacityVisits = p.reps * visitsPerRepMonth * effMonths(horizon);
  const utilisation = capacityVisits ? Math.min(1, (targetAccounts * visitsPerAccount) / capacityVisits) : 0;
  return {
    city: market.city,
    targetAccounts,
    targetA,
    targetB,
    hopKm: +hopKm.toFixed(2),
    travelMinPerVisit: +travelMinPerVisit.toFixed(1),
    effVisitsPerDay,
    visitsPerAccount: +visitsPerAccount.toFixed(2),
    visitsPerRepMonth,
    monthsToCoverA,
    monthsToCoverTarget,
    coverageAtEnd: targetAccounts ? +((last.coveredA + last.coveredB) / targetAccounts).toFixed(3) : 1,
    aCoverageAtEnd: targetA ? +(last.coveredA / targetA).toFixed(3) : 1,
    customersAtEnd: last.customers,
    repsToCoverAIn,
    repsNeededA6: repsToCoverAIn(6),
    repsNeededTarget6,
    utilisation: +utilisation.toFixed(3),
    series,
  };
}

/** Split a launch team across several cities in proportion to their target accounts (at least 1 rep each). */
export function splitReps(totalReps: number, targets: { city: string; accounts: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!targets.length) return out;
  const n = Math.max(totalReps, targets.length);
  const sum = targets.reduce((s, t) => s + t.accounts, 0) || 1;
  const raw = targets.map((t) => ({ city: t.city, share: (t.accounts / sum) * n }));
  raw.forEach((r) => { out[r.city] = Math.max(1, Math.floor(r.share)); });
  let left = n - Object.values(out).reduce((s, x) => s + x, 0);
  const byRemainder = [...raw].sort((a, b) => (b.share - Math.floor(b.share)) - (a.share - Math.floor(a.share)));
  for (let i = 0; left > 0; i = (i + 1) % byRemainder.length, left--) out[byRemainder[i].city]++;
  while (left < 0) {
    const biggest = Object.entries(out).sort((a, b) => b[1] - a[1])[0];
    if (biggest[1] <= 1) break;
    out[biggest[0]]--;
    left++;
  }
  return out;
}
