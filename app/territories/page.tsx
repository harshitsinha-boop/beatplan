import { plannerData } from '@/lib/queries';
import { customPlanMeta } from '@/lib/custom-plan';
import { CITIES } from '@/lib/plan/cities';
import { TerritoryClient } from './TerritoryClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Territory planner' };

export default async function TerritoriesPage({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  const { n } = await searchParams;
  const [data, custom] = await Promise.all([plannerData().catch(() => null), customPlanMeta().catch(() => null)]);
  const blr = CITIES[0];
  const want = Number(n);
  const initialN = blr.ns.includes(want) ? want : blr.defaultN;
  return <TerritoryClient data={data && data.localities.length ? data : null} initialN={initialN} ns={blr.ns} custom={custom} />;
}
