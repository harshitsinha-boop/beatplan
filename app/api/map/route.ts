import { NextResponse } from 'next/server';
import { mapPayload } from '@/lib/queries';

export const dynamic = 'force-dynamic';

/** Every account of one city in a compact columnar shape (Bangalore ≈ 12,000 points) + the default territory plan. */
export async function GET(req: Request) {
  const city = new URL(req.url).searchParams.get('city') ?? 'blr';
  const p = await mapPayload(city).catch(() => null);
  if (!p) return NextResponse.json({ error: `Unknown city "${city}"` }, { status: 404 });
  return NextResponse.json(p, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=86400, stale-while-revalidate=86400' } });
}
