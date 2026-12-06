import { NextResponse } from 'next/server';
import { getAccount } from '@/lib/queries';
import { getPitch } from '@/lib/tasks';
import { ACCOUNT_ID_RE } from '@/lib/plan/cities';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Pitch coach for one restaurant. GET ?id= returns the saved or cached pitch; POST { id, regenerate: true } asks for
 * a fresh angle. Every AI draft passes the facts-only check first, else a rules-based pitch is returned (labelled).
 */
async function pitchFor(id: unknown, regenerate: boolean) {
  if (typeof id !== 'string' || !ACCOUNT_ID_RE.test(id)) return NextResponse.json({ error: 'Unknown restaurant id.' }, { status: 400 });
  try {
    const a = await getAccount(id);
    if (!a) return NextResponse.json({ error: 'No restaurant with that id.' }, { status: 404 });
    const r = await getPitch(a, { regenerate });
    return NextResponse.json({
      account: { id: a.id, name: a.name, nameAr: a.nameAr, segment: a.segment, tier: a.icp.tier, score: a.icp.score, market: a.market, city: a.city },
      ...r,
    });
  } catch (e) {
    console.error('[pitch] failed:', (e as Error).message);
    return NextResponse.json({ error: 'Could not build the pitch. Try again in a moment.' }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return pitchFor(new URL(req.url).searchParams.get('id'), false);
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { id?: unknown; regenerate?: unknown } | null;
  return pitchFor(body?.id, body?.regenerate === true);
}
