import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { enqueue, fixturesDir, generateJSON, generateText, is429, modelFor, readFixture, withBackoff } from '@/lib/ai';
import { memoSchema, pitchSchema, pitchSchemaGcc, reviewSchema } from '@/lib/tasks';

describe('ai (mock mode)', () => {
  it('returns a validated saved answer without any key', async () => {
    const { data, meta } = await generateJSON('x', pitchSchema, { task: 'pitch_coach', key: 'blr-08609' });
    expect(meta.mode).toBe('mock');
    expect(data.opener.length).toBeGreaterThan(20);
    expect(data.questions).toHaveLength(3);
  });
  it('every saved answer matches its schema, and every fixture has a default', () => {
    const schemas: Record<string, (key: string) => z.ZodType> = {
      pitch_coach: (key) => (key === 'default' || key.startsWith('blr-') ? pitchSchema : pitchSchemaGcc),
      launch_memo: () => memoSchema,
      territory_review: () => reviewSchema,
      coach_chat: () => z.object({ reply: z.string().min(20) }),
    };
    const files = fs.readdirSync(fixturesDir()).filter((f) => f.endsWith('.json')).map((f) => path.basename(f, '.json'));
    expect(files.sort()).toEqual(Object.keys(schemas).sort());
    for (const task of files) {
      const fx = readFixture(task);
      expect(fx.responses.default, `${task} needs a default`).toBeDefined();
      for (const [key, v] of Object.entries(fx.responses)) expect(() => schemas[task](key).parse(v), `${task}/${key}`).not.toThrow();
    }
  });
  it('GCC pitches carry an Arabic version', () => {
    const fx = readFixture('pitch_coach');
    const gcc = Object.entries(fx.responses).filter(([k]) => !k.startsWith('blr-') && k !== 'default');
    expect(gcc.length).toBeGreaterThan(0);
    for (const [, v] of gcc) expect((v as { arabic?: { opener: string } }).arabic?.opener).toMatch(/[؀-ۿ]/);
  });
  it('throws when the fixture does not match the schema', async () => {
    await expect(generateJSON('x', z.object({ nope: z.string() }), { task: 'pitch_coach' })).rejects.toThrow();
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
