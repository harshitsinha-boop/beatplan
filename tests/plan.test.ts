import { beforeAll, describe, expect, it } from 'vitest';
import { balancedTerritories, naiveTerritories, planFromAssignment, type Unit } from '@/lib/plan/territory';
import { customPlanSchema } from '@/lib/custom-plan';
import { DEFAULT_BEAT, orderDay, pathKm, planWeek, scheduleDay, toMin, type BeatAccount } from '@/lib/plan/beats';
import { haversineKm, rng } from '@/lib/plan/geo';
import { rebalanceHints } from '@/lib/plan/review';
import { DEFAULT_LAUNCH, simulateLaunch, splitReps, type MarketRow } from '@/lib/plan/capacity';
import { loadProcessed } from '@/lib/loader';
import { getAccount } from '@/lib/queries';
import { FEATURED_ACCOUNTS, getPitch, pitchIssues, templatePitch } from '@/lib/tasks';
import { plantedPitches } from '@/evals/run';
import { phoneLikeRuns, redactPhones, tierOf } from '@/lib/domain';

const centre = { lat: 12.95, lon: 77.62 };
/** A city where the good restaurants cluster in one corner: the case a naive split gets wrong. */
function skewedCity(n = 80): Unit[] {
  const r = rng(42);
  return Array.from({ length: n }, (_, i) => {
    const lat = centre.lat + (r() - 0.5) * 0.2;
    const lon = centre.lon + (r() - 0.5) * 0.2;
    const hot = lat > centre.lat && lon > centre.lon;
    return { id: `u${i}`, lat, lon, potential: hot ? 400 + r() * 200 : 20 + r() * 40 };
  });
}
function stopsAround(n: number, seed: number): BeatAccount[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => ({ id: `s${i}`, lat: centre.lat + (r() - 0.5) * 0.06, lon: centre.lon + (r() - 0.5) * 0.06, score: 70, tier: 'A' }));
}

describe('phone detector', () => {
  it('finds phone numbers in common formats and skips house-number ranges', () => {
    expect(phoneLikeRuns('call +91 98450 12345 now')).toHaveLength(1);
    expect(phoneLikeRuns('landline 080-2345 6789')).toHaveLength(1);
    expect(phoneLikeRuns('+971 50 123 4567')).toHaveLength(1);
    expect(phoneLikeRuns('2345-6789')).toHaveLength(1);
    expect(phoneLikeRuns('ChopServe 1216-1217, 24th Main, Sector 1')).toEqual([]);
    expect(phoneLikeRuns('4 outlets, rated 4.1, 1,200 votes')).toEqual([]);
    expect(redactPhones('Owner said call 98450 12345 after 6')).toBe('Owner said call [number removed] after 6');
    expect(redactPhones('Shop 1202-1203, BTM')).toBe('Shop 1202-1203, BTM');
  });
});

describe('geo', () => {
  it('haversine is about 111 km per degree of latitude', () => {
    expect(haversineKm({ lat: 12, lon: 77 }, { lat: 13, lon: 77 })).toBeGreaterThan(110);
    expect(haversineKm({ lat: 12, lon: 77 }, { lat: 13, lon: 77 })).toBeLessThan(112);
  });
});

describe('territories', () => {
  it('balanced split is much fairer than a naive geographic split, and assigns every unit', () => {
    const units = skewedCity();
    const bal = balancedTerritories(units, 6);
    const naive = naiveTerritories(units, 6);
    expect(Object.keys(bal.assignment)).toHaveLength(units.length);
    expect(new Set(Object.values(bal.assignment)).size).toBe(6);
    expect(bal.cv).toBeLessThan(0.15);
    expect(bal.cv).toBeLessThan(naive.cv / 2);
  });
  it('is deterministic for the same seed', () => {
    const units = skewedCity();
    expect(balancedTerritories(units, 4).assignment).toEqual(balancedTerritories(units, 4).assignment);
  });
  it('rebuilding a plan from its own assignment gives the same numbers, and a hand move is scored honestly', () => {
    const units = skewedCity();
    const bal = balancedTerritories(units, 6);
    const same = planFromAssignment(units, bal.assignment, 6);
    expect(same.cv).toBeCloseTo(bal.cv, 3);
    expect(same.reps.map((r) => r.potential)).toEqual(bal.reps.map((r) => r.potential));
    // Move the richest area of the richest rep to the poorest rep: the split gets less fair, and the rep numbers stay.
    const rich = [...same.reps].sort((a, b) => b.potential - a.potential);
    const top = units.filter((u) => bal.assignment[u.id] === rich[0].rep).sort((a, b) => b.potential - a.potential)[0];
    const moved = planFromAssignment(units, { ...bal.assignment, [top.id]: rich[rich.length - 1].rep }, 6);
    expect(moved.cv).toBeGreaterThan(same.cv);
    expect(moved.reps.map((r) => r.rep)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(moved.reps.reduce((s, r) => s + r.units, 0)).toBe(units.length);
    // Each rep starts from one of their own areas.
    for (const r of moved.reps) expect(moved.assignment[r.anchorId]).toBe(r.rep);
  });
  it('a rep whose areas have no potential still gets a centre and a start', () => {
    const units: Unit[] = [
      { id: 'a', lat: 12.9, lon: 77.6, potential: 0 },
      { id: 'b', lat: 12.91, lon: 77.61, potential: 0 },
      { id: 'c', lat: 13.0, lon: 77.7, potential: 100 },
    ];
    const plan = planFromAssignment(units, { a: 1, b: 1, c: 2 }, 2);
    expect(Number.isFinite(plan.reps[0].centre.lat)).toBe(true);
    expect(['a', 'b']).toContain(plan.reps[0].anchorId);
    expect(plan.reps[1].potential).toBe(100);
  });
});

describe('saved plan input', () => {
  it('accepts what the planner sends and fills defaults', () => {
    const p = customPlanSchema.parse({ n: 6, assignment: { 'blr-l001': 1, 'blr-l002': 6 } });
    expect(p).toMatchObject({ tiers: 'AB', segments: null, moved: 0 });
  });
  it('rejects bad input before anything is saved', () => {
    const bad = [
      { n: 1, assignment: {} },
      { n: 13, assignment: {} },
      { n: 6, assignment: { 'ruh-00001': 1 } },
      { n: 6, assignment: { 'blr-l001': 13 } },
      { n: 6, assignment: { 'blr-l001': 1 }, tiers: 'C' },
      { n: 6, assignment: { 'blr-l001': 1 }, segments: [] },
      { n: 6, assignment: { 'blr-l001': 1 }, segments: ['Nightclub'] },
      { n: 6, assignment: { 'blr-l001': 1 }, moved: -1 },
    ];
    for (const b of bad) expect(customPlanSchema.safeParse(b).success, JSON.stringify(b)).toBe(false);
  });
});

describe('beats', () => {
  it('optimised order is never longer than nearest-neighbour or random order', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const stops = stopsAround(8, seed);
      const opt = pathKm(centre, orderDay(centre, stops, 'optimised'));
      expect(opt).toBeLessThanOrEqual(pathKm(centre, orderDay(centre, stops, 'nearest')) + 1e-9);
      expect(opt).toBeLessThanOrEqual(pathKm(centre, orderDay(centre, stops, 'random', seed)) + 1e-9);
    }
  });
  it('keeps every visit inside 10:00–19:00 and spills what does not fit', () => {
    const day = scheduleDay(centre, orderDay(centre, stopsAround(25, 3)), DEFAULT_BEAT);
    expect(day.stops.length).toBeGreaterThan(0);
    expect(day.stops.length + day.spill.length).toBe(25);
    for (const s of day.stops) {
      expect(toMin(s.arrive)).toBeGreaterThanOrEqual(toMin('10:00'));
      expect(toMin(s.depart)).toBeLessThanOrEqual(toMin('19:00'));
      expect(toMin(s.depart) - toMin(s.arrive)).toBe(DEFAULT_BEAT.visitMin);
    }
  });
  it('plans 5 days of up to 8 visits with no account twice', () => {
    const week = planWeek(centre, stopsAround(60, 9));
    const ids = week.days.flatMap((d) => d.stops.map((s) => s.account.id));
    expect(week.days).toHaveLength(5);
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of week.days) expect(d.stops.length).toBeLessThanOrEqual(8);
  });
});

describe('rebalancing hints', () => {
  it('moves a border locality from an overloaded rep to a neighbour with a small backlog', () => {
    const units = [
      { id: 'a', name: 'A1', lat: 12.95, lon: 77.60, rep: 1, nA: 40 },
      { id: 'b', name: 'A2', lat: 12.96, lon: 77.61, rep: 1, nA: 30 },
      { id: 'c', name: 'B1', lat: 12.965, lon: 77.62, rep: 2, nA: 10 },
      { id: 'd', name: 'C1', lat: 13.10, lon: 77.80, rep: 3, nA: 20 },
    ];
    const hints = rebalanceHints(units, [{ rep: 1, aTotal: 70, aVisited: 5 }, { rep: 2, aTotal: 10, aVisited: 8 }, { rep: 3, aTotal: 20, aVisited: 12 }]);
    expect(hints.length).toBeGreaterThan(0);
    expect(hints[0]).toMatchObject({ from: 1, to: 2 });
    expect(hints[0].km).toBeLessThanOrEqual(3);
  });
  it('suggests nothing when the team is balanced', () => {
    const units = [{ id: 'a', name: 'A', lat: 12.95, lon: 77.6, rep: 1, nA: 10 }, { id: 'b', name: 'B', lat: 12.951, lon: 77.601, rep: 2, nA: 10 }];
    expect(rebalanceHints(units, [{ rep: 1, aTotal: 10, aVisited: 5 }, { rep: 2, aTotal: 10, aVisited: 5 }])).toEqual([]);
  });
});

describe('launch capacity', () => {
  const market: MarketRow = { city: 'Test', country: 'UAE', currency: 'AED', source: 'osm', total: 2000, a_tier: 100, b_tier: 300, chain_accounts: 200, chain_share: 0.1, occupied_km2: 150, density_per_km2: 13, tech_ready_share: 0.3 };
  it('more reps cover the market sooner and never win fewer customers', () => {
    const one = simulateLaunch(market, { ...DEFAULT_LAUNCH, reps: 1 });
    const three = simulateLaunch(market, { ...DEFAULT_LAUNCH, reps: 3 });
    expect(three.monthsToCoverTarget ?? 99).toBeLessThanOrEqual(one.monthsToCoverTarget ?? 99);
    expect(three.customersAtEnd).toBeGreaterThanOrEqual(one.customersAtEnd);
    expect(three.utilisation).toBeLessThanOrEqual(one.utilisation);
  });
  it('splits reps by target count, at least one per city', () => {
    expect(splitReps(3, [{ city: 'X', accounts: 300 }, { city: 'Y', accounts: 100 }])).toEqual({ X: 2, Y: 1 });
    expect(splitReps(1, [{ city: 'X', accounts: 300 }, { city: 'Y', accounts: 100 }])).toEqual({ X: 1, Y: 1 });
  });
  it('uses the fixed tier thresholds', () => {
    expect([tierOf(68), tierOf(67.9), tierOf(52), tierOf(51.9)]).toEqual(['A', 'B', 'B', 'C']);
  });
});

describe('pitch facts-only check (on the real data)', () => {
  beforeAll(async () => { await loadProcessed(); });
  it('every saved demo pitch passes, and the rules-based pitch passes too', async () => {
    for (const id of FEATURED_ACCOUNTS) {
      const a = await getAccount(id);
      expect(a, id).not.toBeNull();
      const r = await getPitch(a!);
      expect(r.meta.mode, id).toBe('mock');
      expect(pitchIssues(r.pitch, a!), id).toEqual([]);
      expect(pitchIssues(templatePitch(a!), a!), `${id} template`).toEqual([]);
    }
  });
  it('catches every planted error and passes the clean control', async () => {
    const pick = async (id: string) => { const a = (await getAccount(id))!; return { a, pitch: (await getPitch(a)).pitch }; };
    const base = await pick('blr-11468');
    const cases = plantedPitches(base.pitch, base.a, await pick('blr-08609'), await pick('shj-00033'));
    expect(cases.length).toBeGreaterThanOrEqual(7);
    for (const c of cases) expect(pitchIssues(c.pitch, c.a).length > 0, c.name).toBe(c.bad);
  });
});
