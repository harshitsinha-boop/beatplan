import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { POST as reviewRoute } from '@/app/api/review/route';
import { weekSummary } from '@/lib/app-jobs';
import { query } from '@/lib/db';
import { loadProcessed } from '@/lib/loader';
import { historyNote, rebalanceHints, reviewText } from '@/lib/plan/review';
import { defaultReviewMonth, reviewData, reviewMonths, type ReviewMonth } from '@/lib/queries';
import { getReview, templateReview } from '@/lib/tasks';

beforeAll(async () => {
  await loadProcessed();
});
afterEach(async () => {
  await query('DELETE FROM visits WHERE simulated = 0');
});

const NOW = new Date('2026-12-06T09:00:00Z');
const realVisit = (date: string, account = 'blr-11468', rep = 3) =>
  query(`INSERT INTO visits (account_id, plan_id, rep, visited_on, outcome, next_step, note, simulated) VALUES ($1, 'blr-6', $2, $3, 'met_owner', '', '', 0)`, [account, rep, date]);
const post = (body: unknown) =>
  reviewRoute(new Request('http://localhost/api/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

describe('which month the review covers', () => {
  it('prefers the latest complete month, falling back to the running one', () => {
    const m = (month: string, complete: boolean): ReviewMonth => ({ month, label: month, visits: 1, real: 0, complete });
    expect(defaultReviewMonth([m('2026-12', false), m('2026-11', true), m('2026-10', true)])).toBe('2026-11');
    expect(defaultReviewMonth([m('2026-12', false)])).toBe('2026-12');
    expect(defaultReviewMonth([])).toBe('');
  });

  it('reviews November’s demo history by default', async () => {
    const v = (await reviewData('blr-6', undefined, NOW))!;
    expect(v.month).toBe('2026-11');
    expect(v.monthLabel).toBe('November 2026');
    expect(v.totalVisits).toBe(912);
    expect(v.realVisits).toBe(0);
    expect(historyNote(v)).toBe('all simulated demo history');
  });

  it('a visit logged this month does not replace last month’s review', async () => {
    await realVisit('2026-12-04');
    const months = await reviewMonths('blr-6', NOW);
    expect(months[0]).toMatchObject({ month: '2026-12', visits: 1, real: 1, complete: false });
    const v = (await reviewData('blr-6', undefined, NOW))!;
    expect(v.month).toBe('2026-11');
    expect(v.totalVisits).toBe(912);
    // The saved AI review still matches November's numbers.
    expect((await getReview(v, rebalanceHints(v.units, v.reps))).meta.mode).toBe('mock');
    // December can still be picked.
    const dec = (await reviewData('blr-6', '2026-12', NOW))!;
    expect(dec).toMatchObject({ month: '2026-12', totalVisits: 1, realVisits: 1 });
    expect(historyNote(dec)).toBe('all logged by reps');
    // An unknown month falls back to the default instead of an empty review.
    expect((await reviewData('blr-6', '2026-01', NOW))!.month).toBe('2026-11');
  });

  it('a real visit inside November is counted, and the saved AI answer is no longer used', async () => {
    await realVisit('2026-11-20');
    const v = (await reviewData('blr-6', '2026-11', NOW))!;
    expect(v.totalVisits).toBe(913);
    expect(v.realVisits).toBe(1);
    expect(historyNote(v)).toBe('1 logged by reps, 912 simulated demo history');
    const r = await getReview(v, rebalanceHints(v.units, v.reps));
    expect(r.meta.mode).toBe('template');
    expect(r.meta.note).toMatch(/logged by reps changed November 2026/);
    expect(r.review.headline).toContain('1 logged by reps, 912 simulated demo history');
    expect(r.basedOn[0]).toContain('913 visits logged (1 logged by reps, 912 simulated demo history)');
  });
});

describe('review text', () => {
  it('states the real visit counts when reps differ', async () => {
    await realVisit('2026-11-20', 'blr-11468', 3);
    const v = (await reviewData('blr-6', '2026-11', NOW))!;
    const t = templateReview(v, []);
    const pen = (r: (typeof v.reps)[number]) => r.aVisited / r.aTotal;
    const sorted = [...v.reps].sort((a, b) => pen(b) - pen(a));
    const [best, worst] = [sorted[0], sorted[sorted.length - 1]];
    expect(best.visits === worst.visits).toBe(false); // Rep 3's extra visit makes one of them 153
    expect(t.findings[1]).toContain(`with ${worst.visits} visits against ${best.visits}`);
    const text = reviewText(t);
    for (const h of ['Findings', 'Focus next month']) expect(text).toContain(`\n${h}\n`);
    expect(text).not.toContain('Rebalancing\n'); // no hints given
  });
});

describe('/api/review', () => {
  it('returns the saved AI review for November’s demo history', async () => {
    const r = await post({ planId: 'blr-6', month: '2026-11' });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.month).toBe('2026-11');
    expect(j.meta.mode).toBe('mock');
    expect(j.review.findings.length).toBeGreaterThanOrEqual(3);
    expect(j.basedOn.join(' ')).toContain('912 visits logged');
  });

  it('rejects bad requests and months without visits', async () => {
    expect((await post({ planId: 'ruh-6' })).status).toBe(400);
    expect((await post({ planId: 'blr-6', month: '2026-13' })).status).toBe(400);
    expect((await post({ planId: "blr-6'; DROP TABLE visits;--" })).status).toBe(400);
    expect((await post({ planId: 'blr-6', month: '2025-01' })).status).toBe(404);
    expect((await post({ planId: 'blr-9' })).status).toBe(404); // plan exists, no visits
  });
});

describe('Monday job', () => {
  it('says where last month’s visits came from', async () => {
    const w = (await weekSummary())!;
    expect(w.history).toBe('all simulated demo history');
    expect(w.teamPenetration).toBeGreaterThan(0);
    await realVisit('2026-11-21');
    // The job reviews the last complete month as of today; on 6 Dec 2026 that is November.
    if (new Date().toISOString().slice(0, 7) === '2026-12') expect((await weekSummary())!.history).toBe('1 logged by reps, 912 simulated demo history');
  });
});
