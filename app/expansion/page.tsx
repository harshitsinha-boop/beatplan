import { EmptyState } from '@/components/EmptyState';
import { describeRate, getRate } from '@/lib/integrations/fx';
import { getMarkets, marketSegments } from '@/lib/queries';
import { ExpansionClient, type FxView } from './ExpansionClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Expansion simulator' };

/** Rupee rates for the Gulf currencies on the page (Frankfurter, cached per day, fixed fallback offline). */
async function fxRates(): Promise<FxView[]> {
  return Promise.all(
    ['SAR', 'AED'].map(async (quote) => {
      const r = await getRate('INR', quote);
      return { quote, rate: r.rate, source: r.source, note: describeRate('INR', quote, r) };
    }),
  );
}

export default async function ExpansionPage() {
  const [markets, mix, fx] = await Promise.all([
    getMarkets().catch(() => []),
    marketSegments().catch(() => []),
    fxRates().catch(() => []),
  ]);
  if (!markets.length) {
    return <EmptyState title="The market data isn’t loaded yet" text="Run npm run db:load to load the cleaned data, then reload this page." />;
  }
  return <ExpansionClient markets={markets} mix={mix} fx={fx} />;
}
