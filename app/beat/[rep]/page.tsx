import { notFound } from 'next/navigation';
import { EmptyState } from '@/components/EmptyState';
import { customPlanMeta } from '@/lib/custom-plan';
import { getBeat, listBeatPlans } from '@/lib/queries';
import { CUSTOM_PLAN, DEFAULT_PLAN, PLAN_ID_RE, parsePlanId } from '@/lib/plan/cities';
import { BeatClient, type PlanOption } from './BeatClient';

export const dynamic = 'force-dynamic';

type Params = Promise<{ rep: string }>;
type Search = Promise<{ plan?: string; day?: string; pos?: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  const { rep } = await params;
  return { title: `Rep ${rep}’s beat plan` };
}

function planLabel(planId: string, nReps: number, custom: Awaited<ReturnType<typeof customPlanMeta>>): string {
  const p = parsePlanId(planId);
  if (p.custom) {
    if (!custom) return 'your saved plan';
    const extras = [custom.moved ? `${custom.moved} area${custom.moved === 1 ? '' : 's'} moved by hand` : '', custom.tiers === 'A' ? 'A-tier only' : ''].filter(Boolean);
    return `your saved plan (${custom.n} reps${extras.length ? `, ${extras.join(', ')}` : ''})`;
  }
  // The city is already in the page subtitle, so GCC plans are just "2-rep plan".
  return p.key === 'blr' ? `${nReps}-rep balanced plan` : `${nReps}-rep plan`;
}

export default async function BeatPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { rep: repParam } = await params;
  const sp = await searchParams;
  const rep = Number(repParam);
  if (!/^\d{1,2}$/.test(repParam) || rep < 1 || rep > 12) notFound();
  const planId = sp.plan && PLAN_ID_RE.test(sp.plan) ? sp.plan : DEFAULT_PLAN;

  const [beat, plans, custom] = await Promise.all([
    getBeat(planId, rep).catch(() => null),
    listBeatPlans().catch(() => []),
    planId === CUSTOM_PLAN ? customPlanMeta().catch(() => null) : Promise.resolve(null),
  ]);

  if (!beat) {
    const plan = plans.find((p) => p.planId === planId);
    if (!plans.length) return <EmptyState title="No beat plans yet" text="The demo data isn’t loaded. Load it from the home page; it takes a few seconds." actionLabel="Go to the home page" href="/" />;
    if (!plan) return <EmptyState title="That plan has no beat plans" text={planId === CUSTOM_PLAN ? 'No plan has been saved from the territory planner yet. Pick a split there and press “Use this plan”.' : `There is no plan called ${planId}.`} actionLabel={planId === CUSTOM_PLAN ? 'Open the territory planner' : 'Open Rep 3 in the default plan'} href={planId === CUSTOM_PLAN ? '/territories' : '/beat/3'} />;
    return <EmptyState title={`Rep ${rep} isn’t in this plan`} text={`This plan (${planLabel(planId, plan.nReps, custom)}) has ${plan.nReps === 1 ? 'one rep' : `reps 1–${plan.nReps}`}.`} actionLabel="Open Rep 1" href={`/beat/1?plan=${planId}`} />;
  }

  const key = parsePlanId(planId).key;
  const options: PlanOption[] = plans
    .filter((p) => parsePlanId(p.planId).key === key)
    .map((p) => ({ planId: p.planId, nReps: p.nReps, label: planLabel(p.planId, p.nReps, p.planId === CUSTOM_PLAN ? custom : null) }));
  const day = Math.min(5, Math.max(1, Math.round(Number(sp.day)) || 1));
  const positions = key === 'blr' ? (sp.pos === 'approx' ? 'approx' : 'street') : 'source';

  return <BeatClient beat={beat} initialDay={day} initialPositions={positions} planLabel={planLabel(planId, beat.nReps, custom)} plans={options} />;
}
