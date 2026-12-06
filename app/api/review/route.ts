import { NextResponse } from 'next/server';
import { z } from 'zod';
import { rebalanceHints } from '@/lib/plan/review';
import { PLAN_ID_RE } from '@/lib/plan/cities';
import { reviewData } from '@/lib/queries';
import { getReview } from '@/lib/tasks';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const bodySchema = z.object({
  planId: z.string().regex(PLAN_ID_RE, 'Unknown plan').refine((p) => p.startsWith('blr-'), 'Reviews cover Bangalore plans').default('blr-6'),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must look like 2026-11').optional(),
});

/**
 * Monthly territory review for { planId, month }. Only the plan and month come from the page: visits, coverage and
 * the rebalancing candidates are recomputed here, and the AI only explains them (saved answer in mock mode,
 * Gemini when live, otherwise a labelled rules-based review).
 */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  try {
    const v = await reviewData(parsed.data.planId, parsed.data.month);
    if (!v) return NextResponse.json({ error: 'No territory plan with that id.' }, { status: 404 });
    if (!v.totalVisits) return NextResponse.json({ error: 'No visits logged for this plan yet, so there is nothing to review.' }, { status: 404 });
    if (parsed.data.month && v.month !== parsed.data.month) return NextResponse.json({ error: `No visits logged in ${parsed.data.month}.` }, { status: 404 });
    const hints = rebalanceHints(v.units, v.reps);
    return NextResponse.json({ month: v.month, ...(await getReview(v, hints)) });
  } catch (e) {
    console.error('[review] failed:', (e as Error).message);
    return NextResponse.json({ error: 'Could not write the review right now. The numbers on the page are still correct; try again in a moment.' }, { status: 500 });
  }
}
