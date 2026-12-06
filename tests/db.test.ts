import { describe, expect, it } from 'vitest';
import { query, splitStatements, tableCount } from '@/lib/db';
import { parseCsv, loadProcessed } from '@/lib/loader';
import { cacheGet, cacheKey, cacheSet } from '@/lib/cache';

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
  it('stores no phone numbers (no phone-like column anywhere)', async () => {
    const cols = await query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name ILIKE '%phone%'`);
    expect(cols).toEqual([]);
  });
  it('parses CSV quirks', () => {
    expect(parseCsv('a,b\n"x,1","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x,1', 'he said "hi"']]);
    expect(splitStatements('-- c\nCREATE TABLE a(x int);\nSELECT 1;')).toHaveLength(2);
  });
});
