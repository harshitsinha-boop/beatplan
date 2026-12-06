import { NextResponse } from 'next/server';
import { logVisit, visitSchema, VisitInputError } from '@/lib/visits';

export const dynamic = 'force-dynamic';

/** Log a field visit (outcome + next step). Phone-like numbers in the text are removed before saving. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = visitSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid visit' }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await logVisit(parsed.data)) });
  } catch (e) {
    if (e instanceof VisitInputError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error('[visits] save failed:', (e as Error).message);
    return NextResponse.json({ error: 'Could not save the visit. Try again in a moment.' }, { status: 500 });
  }
}
