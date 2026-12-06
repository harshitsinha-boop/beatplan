import { getBeat, getMarkets, getStats, listEvals, marketSegments } from '@/lib/queries';
import { DEMO_SCENARIO, runScenario } from '@/lib/plan/launch';
import { DEFAULT_PLAN } from '@/lib/plan/cities';
import { HomeClient, type HomeData } from './HomeClient';

export const dynamic = 'force-dynamic';

/** Rep 3's Tuesday in the default plan: the demo beat the tour points at. */
const DEMO_REP = 3;
const DEMO_DAY = 2;

export default async function Home() {
  const [markets, stats, evals, beat, mix] = await Promise.all([
    getMarkets().catch(() => []),
    getStats().catch(() => ({}) as Awaited<ReturnType<typeof getStats>>),
    listEvals().catch(() => []),
    getBeat(DEFAULT_PLAN, DEMO_REP).catch(() => null),
    marketSegments().catch(() => []),
  ]);

  const route = (kind: string) => beat?.routes.find((r) => r.day === DEMO_DAY && r.positions === 'street' && r.source === 'estimated' && r.order_kind === kind);
  const tuesday = beat
    ? {
        stops: beat.stops
          .filter((s) => s.day === DEMO_DAY && s.positions === 'street' && s.source === 'estimated')
          .map((s) => ({ id: s.account_id, name: s.name, segment: s.segment, tier: s.tier, arrive: s.arrive, locality: s.locality, quality: s.quality })),
        km: route('optimised')?.km ?? 0,
        minutes: route('optimised')?.minutes ?? 0,
        randomKm: route('random')?.km ?? 0,
        start: beat.start?.name ?? '',
      }
    : null;

  const launch = markets.length
    ? runScenario(markets, mix, DEMO_SCENARIO).map((c) => ({
        city: c.market.city,
        reps: c.reps,
        targets: c.result.targetAccounts,
        monthsToCover: c.result.monthsToCoverTarget,
        repsNeeded: c.result.repsNeededTarget6,
        customers: c.result.customersAtEnd,
        utilisation: c.result.utilisation,
      }))
    : [];

  const data: HomeData = {
    markets: markets.map((m) => ({ city: m.city, country: m.country, source: m.source, total: m.total, a: m.a_tier, b: m.b_tier })),
    stats: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v.value])),
    evals: evals.map((e) => ({ metric: e.metric, label: e.label, value: e.value, unit: e.unit, headline: e.headline, passed: e.passed, target: e.target })),
    tuesday,
    launch,
    scenario: { cities: DEMO_SCENARIO.cities, reps: DEMO_SCENARIO.totalReps, months: DEMO_SCENARIO.inputs.months },
  };
  return <HomeClient data={data} />;
}
