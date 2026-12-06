import { NextResponse } from 'next/server';
import { runScenario, scenarioSchema, toScenario } from '@/lib/plan/launch';
import { getMarkets, marketSegments } from '@/lib/queries';
import { getMemo } from '@/lib/tasks';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Launch memo for a scenario: { cities, totalReps, inputs }. Only the scenario is taken from the page: the market
 * counts and the capacity results are recomputed here from the database, so the memo can't be fed made-up numbers.
 * Saved demo answer for the demo scenario in mock mode; otherwise Gemini, or a rules-based memo (labelled).
 */
export async function POST(req: Request) {
  const parsed = scenarioSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid scenario' }, { status: 400 });
  try {
    const s = toScenario(parsed.data);
    const [markets, mix] = await Promise.all([getMarkets(), marketSegments()]);
    const cities = runScenario(markets, mix, s);
    if (!cities.length) return NextResponse.json({ error: 'No market data for those cities yet.' }, { status: 404 });
    return NextResponse.json(await getMemo({ cities, inputs: s.inputs }));
  } catch (e) {
    console.error('[expansion memo] failed:', (e as Error).message);
    return NextResponse.json({ error: 'Could not write the memo right now. The numbers above are still correct; try again in a moment.' }, { status: 500 });
  }
}
