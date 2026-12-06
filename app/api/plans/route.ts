import { NextResponse } from 'next/server';
import { applyCustomPlan, customPlanMeta, customPlanSchema, PlanInputError } from '@/lib/custom-plan';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** The saved custom plan's settings (or null). */
export async function GET() {
  return NextResponse.json({ custom: await customPlanMeta().catch(() => null) });
}

/**
 * "Use this plan": save the planner's territories as blr-custom and build its Monday–Friday beats (estimated
 * routes, stored positions only). Replaces the previous custom plan; the precomputed plans are never touched.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = customPlanSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: `Invalid plan: ${parsed.error.issues[0]?.message ?? 'bad input'}` }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await applyCustomPlan(parsed.data)) });
  } catch (e) {
    if (e instanceof PlanInputError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error('[plans] save failed:', (e as Error).message);
    return NextResponse.json({ error: 'Could not save the plan. Try again in a moment.' }, { status: 500 });
  }
}
