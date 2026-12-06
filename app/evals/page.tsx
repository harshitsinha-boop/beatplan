import { CCard, CCardBody } from '@coreui/react';
import { listEvals } from '@/lib/queries';
import { EvalsTable } from '@/components/EvalsTable';
import { EvalsEmpty } from './EvalsEmpty';
import { aiMode } from '@/lib/ai';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Evals' };

export default async function EvalsPage() {
  const rows = await listEvals().catch(() => []);
  return (
    <>
      <h1 className="h3">Evals – how well does it actually work?</h1>
      <p className="text-body-secondary">Every number on the home page comes from this table. Evals are repeatable tests: re-run them any time with <code>npm run eval</code>.
        Targets were set from what a sales team needs before any result was seen, and are never lowered to make a metric pass.
        Last run: {rows[0] ? new Date(rows[0].run_at).toUTCString() : 'never'} · AI mode: <b>{aiMode()}</b></p>
      <CCard><CCardBody>{rows.length ? <EvalsTable rows={rows} /> : <EvalsEmpty />}</CCardBody></CCard>
      <div className="small text-body-secondary mt-3">
        <p className="mb-1"><b>Honest caveats.</b></p>
        <ul className="mb-0">
          <li>Bangalore is a 2019 Zomato snapshot, Riyadh a 2021 Foursquare-derived file, and the UAE cities come from OpenStreetMap, which is incomplete.</li>
          <li>“Tech-ready” means the restaurant took online orders on Zomato: a proxy, not observed POS usage. The model AUC is measured on restaurants and chains it never saw.</li>
          <li>Route kilometres are straight-line estimates until road routes are computed with OpenRouteService; both are kept so they can be compared.</li>
          <li>Pitch checks in mock mode run on saved example answers; the same checks run on live Gemini output. The AI judge runs only in live mode.</li>
          <li>Field visits are a simulated demo history, so the monthly review shows the method, not real rep performance.</li>
        </ul>
      </div>
    </>
  );
}
