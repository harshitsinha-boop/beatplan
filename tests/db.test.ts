import { describe, expect, it } from 'vitest';
import { query, splitStatements, tableCount } from '@/lib/db';
import { parseCsv, loadProcessed } from '@/lib/loader';
import { cacheGet, cacheKey, cacheSet } from '@/lib/cache';
import { applyCustomPlan, customPlanMeta, PlanInputError } from '@/lib/custom-plan';

describe('db (pglite in memory, auto-migrated)', () => {
  it('has core tables', async () => {
    expect(await tableCount('llm_cache')).toBe(0);
    expect(await tableCount('eval_results')).toBe(0);
  });
  it('llm cache round-trips', async () => {
    const k = cacheKey('m', 'p');
    expect(await cacheGet(k)).toBeNull();
    await cacheSet(k, 'm', '{"a":1}');
    expect(await cacheGet(k)).toBe('{"a":1}');
    expect(cacheKey('m', 'p')).toBe(k);
    expect(cacheKey('m2', 'p')).not.toBe(k);
  });
  it('bulk loads data/processed CSVs', async () => {
    const counts = await loadProcessed();
    expect(counts.accounts).toBeGreaterThan(10000);
    expect(counts.icp_scores).toBe(counts.accounts + counts.market_accounts);
    const [r] = await query<{ n: string }>(`SELECT count(*) n FROM icp_scores WHERE icp_score BETWEEN 0 AND 100 AND tier IN ('A', 'B', 'C')`);
    expect(Number(r.n)).toBe(counts.icp_scores);
    const [p] = await query<{ n: string }>(`SELECT count(*) n FROM beat_plans WHERE plan_id = 'blr-6'`);
    expect(Number(p.n)).toBeGreaterThan(0);
  });
  it('"Use this plan" saves a custom plan with beats, rejects bad plans, and forgets a plan whose rows are gone', async () => {
    expect(await customPlanMeta()).toBeNull();
    const rows = await query<{ locality_id: string; rep: number }>(`SELECT locality_id, rep FROM territories WHERE plan_id = 'blr-6'`);
    const assignment = Object.fromEntries(rows.map((r) => [r.locality_id, Number(r.rep)]));
    await expect(applyCustomPlan({ n: 6, assignment: { ...assignment, 'blr-l999': 1 }, segments: null, tiers: 'AB', moved: 0 }))
      .rejects.toThrow(/Unknown locality/);
    const [first] = rows;
    const partial = Object.fromEntries(Object.entries(assignment).filter(([id]) => id !== first.locality_id));
    await expect(applyCustomPlan({ n: 6, assignment: partial, segments: null, tiers: 'AB', moved: 0 })).rejects.toBeInstanceOf(PlanInputError);
    expect(await customPlanMeta()).toBeNull();

    const before = await tableCount('beat_plans');
    const moved = { ...assignment, [first.locality_id]: (Number(first.rep) % 6) + 1 };
    const saved = await applyCustomPlan({ n: 6, assignment: moved, segments: null, tiers: 'AB', moved: 1 });
    expect(saved.planId).toBe('blr-custom');
    expect(saved.reps).toHaveLength(6);
    expect(saved.visits).toBeGreaterThan(100);
    expect(saved.kmPerDay).toBeLessThan(saved.randomKmPerDay);
    expect(await tableCount('beat_plans')).toBeGreaterThan(before);
    expect(await customPlanMeta()).toMatchObject({ planId: 'blr-custom', n: 6, moved: 1, tiers: 'AB' });

    // Reloading the demo data empties the plan's rows but not plan_meta: the planner must not link to an empty week.
    await query(`DELETE FROM territories WHERE plan_id = 'blr-custom'`);
    expect(await customPlanMeta()).toBeNull();
  });
  it('stores no phone numbers (no phone-like column anywhere)', async () => {
    const cols = await query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name ILIKE '%phone%'`);
    expect(cols).toEqual([]);
  });
  it('parses CSV quirks', () => {
    expect(parseCsv('a,b\n"x,1","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x,1', 'he said "hi"']]);
    expect(splitStatements('-- c\nCREATE TABLE a(x int);\nSELECT 1;')).toHaveLength(2);
  });
});
