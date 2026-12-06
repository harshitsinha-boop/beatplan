import { notFound } from 'next/navigation';
import { EmptyState } from '@/components/EmptyState';
import { ACCOUNT_ID_RE } from '@/lib/plan/cities';
import { accountPlacement, getAccount, nearbyPeers, visitsFor } from '@/lib/queries';
import { accountFacts } from '@/lib/tasks';
import { AccountClient } from './AccountClient';

export const dynamic = 'force-dynamic';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  const { id } = await params;
  const a = ACCOUNT_ID_RE.test(id) ? await getAccount(id).catch(() => null) : null;
  return { title: a ? `${a.name}: account card` : 'Account card' };
}

/** One restaurant: why it scores what it does, where it sits in the plan, the pitch, the coach and its visits. */
export default async function AccountPage({ params }: { params: Params }) {
  const { id } = await params;
  if (!ACCOUNT_ID_RE.test(id)) notFound();

  // undefined = the database could not be read (not loaded yet); null = no such restaurant.
  const a = await getAccount(id).catch((e: Error) => {
    console.error('[account] load failed:', e.message);
    return undefined;
  });
  if (a === undefined) {
    return (
      <EmptyState
        title="The restaurant data isn’t loaded yet"
        text="Run npm run db:load to load the cleaned data, then reload this page."
      />
    );
  }
  if (!a) notFound();

  const [peers, visits, placement] = await Promise.all([
    nearbyPeers(a, 8).catch(() => []),
    visitsFor([a.id]).catch(() => []),
    accountPlacement(a).catch(() => null),
  ]);
  return <AccountClient account={a} facts={accountFacts(a).lines} peers={peers} visits={visits} placement={placement} />;
}
