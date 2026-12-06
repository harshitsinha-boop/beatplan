import { getMarkets } from '@/lib/queries';
import { CITIES } from '@/lib/plan/cities';
import { MapClient } from './MapClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Market map' };

export default async function MapPage({ searchParams }: { searchParams: Promise<{ city?: string }> }) {
  const { city } = await searchParams;
  const markets = await getMarkets().catch(() => []);
  const key = CITIES.some((c) => c.key === city) ? city! : 'blr';
  return <MapClient initialCity={key} markets={markets.map((m) => ({ city: m.city, total: m.total, a: m.a_tier, source: m.source }))} />;
}
