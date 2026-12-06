'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CAlert, CButton, CCard, CCardBody, CCardHeader, CCol, CFormSelect, CRow } from '@coreui/react';
import { AiDraftCard, type AiMetaInfo } from '@/components/AiDraftCard';
import { ChartCard } from '@/components/ChartCard';
import { Explain } from '@/components/ExplainTooltip';
import { KpiCard } from '@/components/KpiCard';
import { OUTCOMES, outcomeLabel, repColor } from '@/lib/domain';
import { historyNote, reviewText, type RebalanceHint } from '@/lib/plan/review';
import { parsePlanId } from '@/lib/plan/cities';
import type { ReviewMonth, ReviewView } from '@/lib/queries';
import type { Review } from '@/lib/tasks';

interface ReviewResponse { month: string; review: Review; meta: AiMetaInfo; basedOn: string[] }

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
const num = (n: number) => n.toLocaleString('en-GB');
const planName = (id: string) => (parsePlanId(id).custom ? 'your saved plan' : `${parsePlanId(id).n}-rep plan`);

export function ReviewClient({ view: v, months, plans, hints }: { view: Omit<ReviewView, 'units'>; months: ReviewMonth[]; plans: string[]; hints: RebalanceHint[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ReviewResponse | null>(null);

  const go = (plan: string, month?: string) => {
    setResult(null);
    setError('');
    router.push(`/review?plan=${encodeURIComponent(plan)}${month ? `&month=${month}` : ''}`);
  };

  const write = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ planId: v.planId, month: v.month }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Could not write the review.');
      setResult(j as ReviewResponse);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const aTotal = v.reps.reduce((s, r) => s + r.aTotal, 0);
  const aVisited = v.reps.reduce((s, r) => s + r.aVisited, 0);
  const accounts = v.reps.reduce((s, r) => s + r.accounts, 0);
  const demos = v.reps.reduce((s, r) => s + r.demos, 0);
  const wins = v.reps.reduce((s, r) => s + r.wins, 0);
  const sim = v.totalVisits - v.realVisits;
  const current = months.find((m) => m.month === v.month);
  const running = months[0] && !months[0].complete && months[0].month !== v.month ? months[0] : null;
  const outcomeRows = OUTCOMES.filter((o) => v.outcomes[o.id]);

  return (
    <>
      <div className="d-flex align-items-end gap-3 flex-wrap mb-3">
        <div className="me-auto">
          <h1 className="h3 mb-1">Monthly territory review</h1>
          <div className="text-body-secondary">
            Bangalore · {planName(v.planId)} · {v.monthLabel}{current && !current.complete ? ' (so far)' : ''}
          </div>
        </div>
        {plans.length > 1 && (
          <div>
            <label htmlFor="review-plan" className="form-label small mb-1">Plan</label>
            <CFormSelect id="review-plan" size="sm" value={v.planId} onChange={(e) => go(e.target.value)}>
              {plans.map((p) => <option key={p} value={p}>{planName(p)}</option>)}
            </CFormSelect>
          </div>
        )}
        <div>
          <label htmlFor="review-month" className="form-label small mb-1">Month</label>
          <CFormSelect id="review-month" size="sm" value={v.month} onChange={(e) => go(v.planId, e.target.value)}>
            {months.map((m) => (
              <option key={m.month} value={m.month}>
                {m.label}{m.complete ? '' : ' (so far)'} · {num(m.visits)} visits
              </option>
            ))}
          </CFormSelect>
        </div>
      </div>

      <CAlert color={v.realVisits ? 'light' : 'info'} className="py-2">
        {!v.realVisits ? (
          <>
            <b>Simulated demo history.</b> These {num(v.totalVisits)} visits were generated so the review has something to show (4 weeks, each rep
            visiting A- and B-tier restaurants in their own territory). Log a real visit from any beat page and it counts in the month it happened.
          </>
        ) : sim ? (
          <><b>Mixed history:</b> {historyNote(v)}. Real visits are counted the same way as the simulated ones.</>
        ) : (
          <><b>Field data:</b> every visit this month was logged by a rep.</>
        )}
        {running && (
          <div className="small mt-1">
            {running.label} so far has {num(running.visits)} visit{running.visits === 1 ? '' : 's'}
            {running.real ? ` (${num(running.real)} logged by reps)` : ''}. The review shows the last complete month;{' '}
            <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => go(v.planId, running.month)}>see {running.label} so far</button>.
          </div>
        )}
      </CAlert>

      <CRow xs={{ cols: 2 }} lg={{ cols: 4 }} className="g-3 mb-3">
        <CCol><KpiCard label="Visits" value={num(v.totalVisits)} sub={`${num(accounts)} restaurants, ${v.reps.length} reps`} /></CCol>
        <CCol><KpiCard label="A-tier coverage" term="a-tier penetration" value={`${pct(aVisited, aTotal)}%`} sub={`${num(aVisited)} of ${num(aTotal)} A-tier visited`} tone="success" /></CCol>
        <CCol><KpiCard label="Demos booked" value={num(v.outcomes.demo_booked ?? 0)} sub={`at ${num(demos)} restaurants · ${num(v.outcomes.trial_started ?? 0)} trials started`} tone="info" /></CCol>
        <CCol><KpiCard label="Restaurants signed" value={num(wins)} sub={`${pct(wins, accounts)}% of restaurants visited`} tone="info" /></CCol>
      </CRow>

      <CCard className="mb-3">
        <CCardHeader>
          <strong>By rep</strong>
          <div className="small text-body-secondary">Distinct restaurants count once, however many times they were visited</div>
        </CCardHeader>
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0 route-table">
            <thead>
              <tr>
                <th scope="col">Rep</th>
                <th scope="col">Visits</th>
                <th scope="col">Restaurants</th>
                <th scope="col" style={{ minWidth: 190 }}><Explain term="a-tier penetration">A-tier coverage</Explain></th>
                <th scope="col"><Explain term="a-tier backlog">A-tier left</Explain></th>
                <th scope="col">Demos</th>
                <th scope="col">Trials</th>
                <th scope="col">Signed</th>
              </tr>
            </thead>
            <tbody>
              {v.reps.map((r) => (
                <tr key={r.rep}>
                  <td>
                    <span className="legend-dot" style={{ background: repColor(r.rep) }} aria-hidden="true" />
                    <Link href={`/beat/${r.rep}?plan=${v.planId}`}>Rep {r.rep}</Link>
                    <div className="small text-body-secondary">based in {r.anchor}</div>
                  </td>
                  <td>{num(r.visits)}</td>
                  <td>{num(r.accounts)}</td>
                  <td>
                    <div className="d-flex align-items-center gap-2">
                      <div className="bar-track flex-grow-1" role="img" aria-label={`${pct(r.aVisited, r.aTotal)}% of A-tier visited`}>
                        <div className="bar-fill" style={{ width: `${pct(r.aVisited, r.aTotal)}%`, background: repColor(r.rep) }} />
                      </div>
                      <span className="small">{pct(r.aVisited, r.aTotal)}%</span>
                    </div>
                    <div className="small text-body-secondary">{num(r.aVisited)} of {num(r.aTotal)}</div>
                  </td>
                  <td>{num(Math.max(0, r.aTotal - r.aVisited))}</td>
                  <td>{num(r.demos)}</td>
                  <td>{num(r.trials)}</td>
                  <td>{num(r.wins)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CCard>

      <CRow className="g-3 mb-3">
        <CCol lg={6}>
          <ChartCard
            title="A-tier coverage by rep"
            subtitle="Share of each territory’s A-tier restaurants visited at least once"
            data={{ labels: v.reps.map((r) => `Rep ${r.rep}`), datasets: [{ label: 'A-tier visited (%)', data: v.reps.map((r) => pct(r.aVisited, r.aTotal)), backgroundColor: v.reps.map((r) => repColor(r.rep)) }] }}
            options={{ scales: { y: { beginAtZero: true, ticks: { callback: (x: number) => `${x}%` } } } }}
          />
        </CCol>
        <CCol lg={6}>
          <ChartCard
            title="Visit outcomes"
            subtitle={`All ${num(v.totalVisits)} visits in ${v.monthLabel}`}
            data={{ labels: outcomeRows.map((o) => outcomeLabel(o.id)), datasets: [{ label: 'Visits', data: outcomeRows.map((o) => v.outcomes[o.id]), backgroundColor: '#5856d6' }] }}
            options={{ indexAxis: 'y', scales: { x: { beginAtZero: true }, y: { ticks: { autoSkip: false } } } }}
          />
        </CCol>
      </CRow>

      <CCard className="mb-3">
        <CCardHeader>
          <strong><Explain term="rebalancing">Rebalancing hints</Explain></strong>
          <div className="small text-body-secondary">Computed from the A-tier backlog and the map; nothing changes until you apply it in the planner</div>
        </CCardHeader>
        <CCardBody>
          {hints.length ? (
            <ul className="list-unstyled mb-0 d-grid gap-3">
              {hints.map((h) => (
                <li key={h.unitId}>
                  <div className="fw-semibold">Move {h.unit} from Rep {h.from} to Rep {h.to}</div>
                  <div className="small">{h.why}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-0 text-body-secondary">No rep’s A-tier backlog is far enough above the team average to suggest a move this month.</p>
          )}
          {hints.length > 0 && !parsePlanId(v.planId).custom && (
            <Link className="btn btn-sm btn-outline-primary mt-3" href={`/territories?n=${parsePlanId(v.planId).n}`}>Open the territory planner</Link>
          )}
        </CCardBody>
      </CCard>

      <CCard>
        <CCardHeader className="d-flex align-items-center gap-2 flex-wrap">
          <strong>The review</strong>
          <span className="small text-body-secondary">Coverage, what is working, rebalancing and next month’s focus, in plain words</span>
          <CButton color="primary" className="ms-auto" disabled={busy} onClick={() => void write()}>
            {busy ? 'Writing…' : result ? 'Write it again' : 'Write the review'}
          </CButton>
        </CCardHeader>
        <CCardBody>
          {error && <CAlert color="danger" className="py-2" role="alert">{error}</CAlert>}
          {result || busy ? (
            <AiDraftCard
              title={`Review: ${v.monthLabel}`}
              body={result ? reviewText(result.review) : undefined}
              meta={result?.meta}
              loading={busy}
              rulesNote="Built by rules from the numbers above (no AI call)"
            />
          ) : (
            <p className="text-body-secondary mb-0">
              Explains the numbers above; it can’t change them or invent moves of its own. November’s demo history has a saved AI answer; any
              other month gets a rules-based review until a Gemini key is set.
            </p>
          )}
          {result && (
            <details className="small mt-3">
              <summary>Numbers the review is limited to</summary>
              <ul className="mt-2 mb-0">{result.basedOn.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </details>
          )}
        </CCardBody>
      </CCard>
    </>
  );
}
