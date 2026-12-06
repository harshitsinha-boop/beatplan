import { EmptyState } from '@/components/EmptyState';
import { rebalanceHints } from '@/lib/plan/review';
import { reviewData, reviewMonths, reviewPlans, type ReviewView } from '@/lib/queries';
import { ReviewClient } from './ReviewClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Monthly territory review' };

type Search = Promise<{ plan?: string; month?: string }>;

export default async function ReviewPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const plans = await reviewPlans().catch(() => null);
  if (plans === null) {
    return <EmptyState title="The visit data isn’t loaded yet" text="Run npm run db:load to load the cleaned data and the demo visit history, then reload this page." />;
  }
  if (!plans.length) {
    return <EmptyState title="No visits logged yet" text="The review covers a month of logged visits. Log a visit from any Bangalore beat page and it shows up here." />;
  }
  const planId = sp.plan && plans.includes(sp.plan) ? sp.plan : plans.includes('blr-6') ? 'blr-6' : plans[0];
  const [months, v] = await Promise.all([reviewMonths(planId), reviewData(planId, sp.month)]);
  if (!v || !v.totalVisits) {
    return <EmptyState title="Nothing to review for this plan" text="Its territory plan or its visits are missing. Pick another plan or run npm run db:load." />;
  }
  const hints = rebalanceHints(v.units, v.reps);
  // The locality list is only needed for the hints above; keep it out of the page payload.
  const view = Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'units')) as Omit<ReviewView, 'units'>;
  return <ReviewClient view={view} months={months} plans={plans} hints={hints} />;
}
