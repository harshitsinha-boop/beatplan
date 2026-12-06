import { NextResponse } from 'next/server';
import { z } from 'zod';
import { runAgent } from '@/lib/agent';
import { getAccount } from '@/lib/queries';
import { ACCOUNT_ID_RE } from '@/lib/plan/cities';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const askSchema = z.object({
  id: z.string().regex(ACCOUNT_ID_RE, 'Unknown restaurant id'),
  message: z.string().trim().min(1, 'Type a question first').max(500, 'Keep the question under 500 characters'),
});

/**
 * "Ask the coach" about one restaurant. Input guard → facts-only model (rules in mock mode) → output guard.
 * The question is not saved (a live answer is cached under a hash of the prompt); the reply says how it was made.
 */
export async function POST(req: Request) {
  const parsed = askSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid question' }, { status: 400 });
  try {
    const a = await getAccount(parsed.data.id);
    if (!a) return NextResponse.json({ error: 'No restaurant with that id.' }, { status: 404 });
    return NextResponse.json(await runAgent(parsed.data.message, a));
  } catch (e) {
    console.error('[coach] failed:', (e as Error).message);
    return NextResponse.json({ error: 'The coach is unavailable right now. Use the pitch card, or try again in a moment.' }, { status: 500 });
  }
}
