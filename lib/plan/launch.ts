/** Launch scenarios for the expansion simulator: which cities, how many reps, and the capacity result per city. */
import { DEFAULT_LAUNCH, simulateLaunch, splitReps, type LaunchInputs, type LaunchResult, type MarketRow } from './capacity';

export interface SegmentMix { city: string; segment: string; a: number; b: number }
export interface Scenario { cities: string[]; totalReps: number; inputs: LaunchInputs }
export interface ScenarioCity {
  market: MarketRow;
  reps: number;
  result: LaunchResult;
  /** the same team with the other target (A ↔ A + B), so the memo can say which makes sense */
  alt: LaunchResult;
  segments: { segment: string; a: number; b: number }[];
}

/** The demo question: "Launch Abu Dhabi + Sharjah with 3 reps for 6 months?" */
export const DEMO_SCENARIO: Scenario = { cities: ['Abu Dhabi', 'Sharjah'], totalReps: 3, inputs: { ...DEFAULT_LAUNCH, reps: 3, months: 6, target: 'AB' } };

export function targetsOf(m: MarketRow, inputs: LaunchInputs): number {
  const mult = Math.max(0.1, inputs.marketMultiplier);
  return Math.round(m.a_tier * mult) + (inputs.target === 'AB' ? Math.round(m.b_tier * mult) : 0);
}

export function runScenario(markets: MarketRow[], mix: SegmentMix[], s: Scenario): ScenarioCity[] {
  const chosen = s.cities.map((c) => markets.find((m) => m.city === c)).filter((m): m is MarketRow => !!m);
  const reps = splitReps(s.totalReps, chosen.map((m) => ({ city: m.city, accounts: targetsOf(m, s.inputs) })));
  return chosen.map((m) => ({
    market: m,
    reps: reps[m.city],
    result: simulateLaunch(m, { ...s.inputs, reps: reps[m.city] }),
    alt: simulateLaunch(m, { ...s.inputs, reps: reps[m.city], target: s.inputs.target === 'A' ? 'AB' : 'A' }),
    segments: mix
      .filter((x) => x.city === m.city)
      .sort((a, b) => b.a - a.a || b.b - a.b)
      .map(({ segment, a, b }) => ({ segment, a, b })),
  }));
}
