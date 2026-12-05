import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { generateJSON, generateText, enqueue, is429, withBackoff, modelFor } from '@/lib/ai';
import { generateDraft, type AccountFacts } from '@/lib/tasks';

const acct: AccountFacts = { id: 'acct-001', name: 'X', segment: 'SMB', risk_score: 80, months_active: 5, missed_payments: 2, support_tickets: 3, last_login_days: 20, driver_1: 'a', driver_2: 'b', driver_3: 'c' };

describe('ai (mock mode)', () => {
  it('returns a validated fixture without any key', async () => {
    const { data, meta } = await generateDraft(acct);
    expect(meta.mode).toBe('mock');
    expect(data.body.length).toBeGreaterThan(40);
  });
  it('throws when the fixture does not match the schema', async () => {
    await expect(generateJSON('x', z.object({ nope: z.string() }), { task: 'example_draft' })).rejects.toThrow();
  });
  it('explains a missing fixture', async () => {
    await expect(generateText('x', { task: 'does_not_exist' })).rejects.toThrow(/No fixture/);
  });
  it('requires explicit model ids in live mode (never hardcoded)', () => {
    delete process.env.GEMINI_FAST_MODEL;
    expect(() => modelFor('fast')).toThrow(/ai:models/);
  });
});

describe('queue + backoff', () => {
  it('serialises tasks in order', async () => {
    const order: number[] = [];
    await Promise.all([1, 2, 3].map((n) => enqueue(async () => { order.push(n); })));
    expect(order).toEqual([1, 2, 3]);
  });
  it('detects 429s and retries then succeeds', async () => {
    expect(is429({ status: 429 })).toBe(true);
    expect(is429(new Error('boom'))).toBe(false);
    let n = 0;
    const out = await withBackoff(async () => { if (++n < 2) throw { status: 429 }; return 'ok'; }, 3, 1);
    expect(out).toBe('ok');
  });
  it('does not retry non-429 errors', async () => {
    let n = 0;
    await expect(withBackoff(async () => { n++; throw new Error('bad'); }, 3, 1)).rejects.toThrow('bad');
    expect(n).toBe(1);
  });
});
