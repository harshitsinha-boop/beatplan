import { beforeAll, describe, expect, it } from 'vitest';
import { POST as memoRoute } from '@/app/api/expansion/memo/route';
import { describeRate } from '@/lib/integrations/fx';
import { loadProcessed } from '@/lib/loader';
import { DEMO_SCENARIO, LAUNCH_CITIES, memoText, runScenario, scenarioSchema, toScenario, type ScenarioInput } from '@/lib/plan/launch';
import { getMarkets, marketSegments } from '@/lib/queries';
import { templateMemo, type Memo } from '@/lib/tasks';

beforeAll(async () => {
  await loadProcessed();
});

const demo: ScenarioInput = {
  cities: DEMO_SCENARIO.cities,
  totalReps: DEMO_SCENARIO.totalReps,
  inputs: {
    months: 6, visitsPerDay: 8, target: 'AB', demoRate: 0.3, winRate: 0.25, visitsToClose: 3, rampMonths: 2, marketMultiplier: 1,
  },
};
const post = (body: unknown) =>
  memoRoute(new Request('http://localhost/api/expansion/memo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

describe('scenario input', () => {
  it('accepts the demo scenario and rejects bad ones', () => {
    expect(scenarioSchema.safeParse(demo).success).toBe(true);
    expect(LAUNCH_CITIES).not.toContain('Bangalore');
    const bad: unknown[] = [
      { ...demo, cities: ['Bangalore'] },
      { ...demo, cities: ['Sharjah', 'Sharjah'] },
      { ...demo, cities: ['Riyadh', 'Abu Dhabi', 'Sharjah'], totalReps: 2 },
      { ...demo, cities: ['Riyadh', 'Abu Dhabi', 'Sharjah', 'Al Ain', 'Ajman'], totalReps: 6 },
      { ...demo, inputs: { ...demo.inputs, demoRate: 2 } },
      { ...demo, inputs: { ...demo.inputs, months: 0 } },
      { ...demo, totalReps: 2.5 },
    ];
    for (const b of bad) expect(scenarioSchema.safeParse(b).success, JSON.stringify(b)).toBe(false);
  });

  it('splits the team across cities without losing or adding reps', async () => {
    const [markets, mix] = await Promise.all([getMarkets(), marketSegments()]);
    for (const totalReps of [3, 4, 7]) {
      const s = toScenario({ ...demo, cities: ['Riyadh', 'Abu Dhabi', 'Sharjah'], totalReps });
      const cities = runScenario(markets, mix, s);
      expect(cities.reduce((n, c) => n + c.reps, 0)).toBe(totalReps);
      expect(cities.every((c) => c.reps >= 1)).toBe(true);
    }
  });
});

describe('launch memo route', () => {
  it('returns the saved AI memo for the demo scenario (mock mode)', async () => {
    const r = await post(demo);
    expect(r.status).toBe(200);
    const j = (await r.json()) as { memo: Memo; meta: { mode: string }; basedOn: string[] };
    expect(j.meta.mode).toBe('mock');
    expect(j.memo.risks.length).toBeGreaterThanOrEqual(3);
    expect(j.basedOn.join(' ')).toContain('Abu Dhabi with 2 reps');
  });

  it('recomputes the numbers on the server: extra fields from the page are ignored', async () => {
    const s = { ...demo, inputs: { ...demo.inputs, target: 'A' as const } };
    const honest = await (await post(s)).json();
    const tampered = await (await post({ ...s, markets: [{ city: 'Abu Dhabi', a_tier: 99999 }], customers: 5000 })).json();
    expect(tampered.memo).toEqual(honest.memo);
    expect(tampered.basedOn).toEqual(honest.basedOn);
    expect(honest.meta.mode).toBe('template');
    expect(honest.memo.summary).toContain('115 A-tier restaurants');
    expect(honest.memo.summary).not.toContain('(115 A-tier)');
  });

  it('answers 400 for a bad scenario', async () => {
    expect((await post({ cities: [], totalReps: 3, inputs: demo.inputs })).status).toBe(400);
    expect((await post(null)).status).toBe(400);
  });
});

describe('memo text and FX wording', () => {
  it('memo text carries every section', async () => {
    const [markets, mix] = await Promise.all([getMarkets(), marketSegments()]);
    const s = toScenario(demo);
    const text = memoText(templateMemo({ cities: runScenario(markets, mix, s), inputs: s.inputs }));
    for (const h of ['Target segments', 'Territories', 'Reps needed', 'Months to cover', 'Risks', 'Arabic / English collateral', 'Next steps']) {
      expect(text).toContain(`${h}\n`);
    }
  });

  it('turns small rates round so they stay readable', () => {
    expect(describeRate('INR', 'SAR', { rate: 0.0407, date: '2026-12-06', source: 'frankfurter' })).toMatch(/^1 SAR = 24\.57 INR at the 6 Dec/);
    expect(describeRate('USD', 'INR', { rate: 84.5, date: '2026-12-01', source: 'fallback' })).toBe('1 USD = 84.50 INR (fixed fallback rate, 1 Dec)');
  });
});
