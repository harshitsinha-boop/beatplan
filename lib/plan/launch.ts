/** Launch scenarios for the expansion simulator: which cities, how many reps, and the capacity result per city. */
import { z } from 'zod';
import type { Memo } from '../tasks';
import { DEFAULT_LAUNCH, simulateLaunch, splitReps, type LaunchInputs, type LaunchResult, type MarketRow } from './capacity';
import { CITIES } from './cities';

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

/** Cities a launch can target: the Gulf markets (Bangalore is the home market and the benchmark). */
export const LAUNCH_CITIES = CITIES.filter((c) => c.key !== 'blr').map((c) => c.city) as [string, ...string[]];

/** What the page may send to the memo route. The server recomputes every number from the database. */
export const scenarioSchema = z
  .object({
    cities: z.array(z.enum(LAUNCH_CITIES)).min(1, 'Pick at least one city').max(4, 'Pick at most 4 cities'),
    totalReps: z.number().int().min(1).max(30),
    inputs: z.object({
      months: z.number().int().min(1).max(24),
      visitsPerDay: z.number().int().min(3).max(14),
      target: z.enum(['A', 'AB']),
      demoRate: z.number().min(0.05).max(0.9),
      winRate: z.number().min(0.05).max(0.9),
      visitsToClose: z.number().int().min(1).max(8),
      rampMonths: z.number().int().min(0).max(6),
      marketMultiplier: z.number().min(1).max(10),
    }),
  })
  .refine((s) => new Set(s.cities).size === s.cities.length, { message: 'Each city only once', path: ['cities'] })
  .refine((s) => s.totalReps >= s.cities.length, { message: 'Give every city at least one rep', path: ['totalReps'] });
export type ScenarioInput = z.infer<typeof scenarioSchema>;

export function toScenario(s: ScenarioInput): Scenario {
  return { cities: s.cities, totalReps: s.totalReps, inputs: { ...DEFAULT_LAUNCH, ...s.inputs, reps: s.totalReps } };
}

/** The memo as plain text, for the copyable, editable draft card. */
export function memoText(m: Memo): string {
  const list = (xs: string[]) => xs.map((x) => `• ${x}`).join('\n');
  return [
    m.title,
    m.summary,
    `Target segments\n${list(m.target_segments)}`,
    `Territories\n${list(m.territories)}`,
    `Reps needed\n${m.reps_needed}`,
    `Months to cover\n${m.months_to_cover}`,
    `Risks\n${list(m.risks)}`,
    `Arabic / English collateral\n${list(m.collateral)}`,
    `Next steps\n${list(m.next_steps)}`,
  ].join('\n\n');
}
