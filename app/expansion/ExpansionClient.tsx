'use client';
import { useMemo, useState } from 'react';
import {
  CAlert, CBadge, CButton, CButtonGroup, CCard, CCardBody, CCardHeader, CCol, CFormInput, CFormLabel, CFormRange, CFormSwitch, CRow,
} from '@coreui/react';
import { AiDraftCard, type AiMetaInfo } from '@/components/AiDraftCard';
import { ChartCard } from '@/components/ChartCard';
import { Explain } from '@/components/ExplainTooltip';
import { KpiCard } from '@/components/KpiCard';
import { REP_COLORS } from '@/lib/domain';
import type { MarketRow } from '@/lib/plan/capacity';
import { DEMO_SCENARIO, LAUNCH_CITIES, memoText, runScenario, toScenario, type ScenarioInput, type SegmentMix } from '@/lib/plan/launch';
import type { Memo } from '@/lib/tasks';

export interface FxView { quote: string; rate: number; source: string; note: string }
interface MemoResponse { memo: Memo; meta: AiMetaInfo; basedOn: string[] }

type Inputs = ScenarioInput['inputs'];
const DEMO_INPUTS: Inputs = {
  months: DEMO_SCENARIO.inputs.months,
  visitsPerDay: DEMO_SCENARIO.inputs.visitsPerDay,
  target: DEMO_SCENARIO.inputs.target,
  demoRate: DEMO_SCENARIO.inputs.demoRate,
  winRate: DEMO_SCENARIO.inputs.winRate,
  visitsToClose: DEMO_SCENARIO.inputs.visitsToClose,
  rampMonths: DEMO_SCENARIO.inputs.rampMonths,
  marketMultiplier: DEMO_SCENARIO.inputs.marketMultiplier,
};
/** Default list price per restaurant per month: a user assumption, not a fact from the data. */
const DEFAULT_PRICE_INR = 1500;

const pct = (x: number) => `${Math.round(x * 100)}%`;
const months = (n: number | null) => (n === null ? 'over 5 years' : n === 1 ? '1 month' : `${n} months`);
const money = (n: number, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-GB', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
const friendly = (e: unknown) => ((e as Error).message === 'Failed to fetch' ? 'Could not reach the server. Try again.' : (e as Error).message);
const cityColor = (city: string) => REP_COLORS[Math.max(0, LAUNCH_CITIES.indexOf(city) + 1) % REP_COLORS.length];

export function ExpansionClient({ markets, mix, fx }: { markets: MarketRow[]; mix: SegmentMix[]; fx: FxView[] }) {
  const [cities, setCities] = useState<string[]>(DEMO_SCENARIO.cities);
  const [totalReps, setTotalReps] = useState(DEMO_SCENARIO.totalReps);
  const [inputs, setInputs] = useState<Inputs>(DEMO_INPUTS);
  const [price, setPrice] = useState(DEFAULT_PRICE_INR);
  const [memo, setMemo] = useState<MemoResponse | null>(null);
  const [memoFor, setMemoFor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const scenario: ScenarioInput = { cities, totalReps: Math.max(totalReps, cities.length), inputs };
  const key = JSON.stringify(scenario);
  const results = useMemo(() => runScenario(markets, mix, toScenario(JSON.parse(key) as ScenarioInput)), [markets, mix, key]);
  const rate = (currency: string) => (currency === 'INR' ? 1 : fx.find((f) => f.quote === currency)?.rate);

  const set = <K extends keyof Inputs>(k: K, v: Inputs[K]) => setInputs((i) => ({ ...i, [k]: v }));
  const toggleCity = (city: string, on: boolean) => {
    const next = on ? [...cities, city] : cities.filter((c) => c !== city);
    // Keep the order of the market cards, and at least one rep per city.
    const ordered = LAUNCH_CITIES.filter((c) => next.includes(c));
    setCities(ordered);
    setTotalReps((r) => Math.max(r, ordered.length));
  };
  const reset = () => {
    setCities(DEMO_SCENARIO.cities);
    setTotalReps(DEMO_SCENARIO.totalReps);
    setInputs(DEMO_INPUTS);
    setPrice(DEFAULT_PRICE_INR);
  };

  const writeMemo = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/expansion/memo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: key });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'Could not write the memo.');
      setMemo(j as MemoResponse);
      setMemoFor(key);
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const sum = (f: (c: (typeof results)[number]) => number) => results.reduce((s, c) => s + f(c), 0);
  const customers = sum((c) => c.result.customersAtEnd);
  const coverMonths = results.map((c) => c.result.monthsToCoverTarget);
  const slowest = coverMonths.includes(null) ? null : Math.max(0, ...(coverMonths as number[]));
  const target = inputs.target === 'A' ? 'A-tier' : 'A- and B-tier';
  const labels = Array.from({ length: inputs.months }, (_, i) => `M${i + 1}`);

  return (
    <>
      <div className="mb-3">
        <h1 className="h3 mb-1">Expansion simulator</h1>
        <p className="text-body-secondary mb-0">
          Size a Gulf launch beyond Dubai: public listing data for each city, plus a capacity model whose assumptions you can change.
          The memo only explains these numbers.
        </p>
      </div>

      <h2 className="h5">Markets</h2>
      <CRow xs={{ cols: 1 }} sm={{ cols: 2 }} lg={{ cols: 4 }} className="g-3 mb-4">
        {markets.map((m) => {
          const launchable = LAUNCH_CITIES.includes(m.city);
          const on = cities.includes(m.city);
          return (
            <CCol key={m.city}>
              <CCard className={`h-100${on ? ' border-primary border-2' : ''}`}>
                <CCardBody className="small">
                  <div className="mb-1">
                    <div className="fw-semibold fs-6">
                      {m.city}
                      {!launchable && <CBadge color="secondary" className="ms-2 align-middle">Home market</CBadge>}
                    </div>
                    <div className="text-body-secondary">{m.country} · {m.source}</div>
                  </div>
                  <div className="fs-4 fw-semibold">{m.total.toLocaleString('en-GB')} <span className="fs-6 fw-normal text-body-secondary">restaurants</span></div>
                  <div>
                    <strong>{m.a_tier.toLocaleString('en-GB')}</strong> A-tier · <strong>{m.b_tier.toLocaleString('en-GB')}</strong> B-tier
                  </div>
                  <div className="text-body-secondary">
                    {pct(m.chain_share)} in chains · <Explain term="density">{m.density_per_km2} per km²</Explain> ·{' '}
                    <Explain term="tech-ready share" text={`Share that looks tech-ready. ${m.tech_ready_definition ?? ''}`}>{pct(m.tech_ready_share)} tech-ready</Explain>
                  </div>
                  {m.coverage_note && <div className="text-warning-emphasis mt-1">{m.coverage_note}</div>}
                  {launchable ? (
                    <CFormSwitch
                      className="mt-2"
                      id={`launch-${m.city}`}
                      label="In the launch"
                      checked={on}
                      disabled={!on && cities.length >= 4}
                      onChange={(e) => toggleCity(m.city, e.target.checked)}
                    />
                  ) : (
                    <div className="mt-2 text-body-secondary">The benchmark: where the beat plans already run.</div>
                  )}
                </CCardBody>
              </CCard>
            </CCol>
          );
        })}
      </CRow>

      <CRow className="g-3">
        <CCol lg={4}>
          <CCard className="sticky-lg">
            <CCardHeader className="d-flex align-items-center">
              <strong>Assumptions</strong>
              <CButton size="sm" color="secondary" variant="ghost" className="ms-auto" onClick={reset}>Reset to the demo</CButton>
            </CCardHeader>
            <CCardBody>
              <Slider id="reps" label="Reps in total" value={scenario.totalReps} min={Math.max(1, cities.length)} max={12} onChange={setTotalReps}
                show={`${scenario.totalReps} rep${scenario.totalReps === 1 ? '' : 's'}`} help="Split across cities by target restaurants, at least one each." />
              <Slider id="months" label="Plan length" value={inputs.months} min={3} max={18} onChange={(v) => set('months', v)} show={`${inputs.months} months`} />
              <div className="mb-3">
                <div className="form-label mb-1">Target list</div>
                <CButtonGroup size="sm" role="group" aria-label="Target list">
                  <CButton color="primary" variant={inputs.target === 'A' ? undefined : 'outline'} onClick={() => set('target', 'A')}>A-tier only</CButton>
                  <CButton color="primary" variant={inputs.target === 'AB' ? undefined : 'outline'} onClick={() => set('target', 'AB')}>A + B tier</CButton>
                </CButtonGroup>
              </div>
              <Slider id="visits" label="Planned visits per rep per day" value={inputs.visitsPerDay} min={4} max={12} onChange={(v) => set('visitsPerDay', v)}
                show={`${inputs.visitsPerDay}`} help="Capped by the working day once driving between targets is counted." />
              <Slider id="demo" label={<Explain term="demo rate">First visits that book a demo</Explain>} value={Math.round(inputs.demoRate * 100)} min={10} max={60} step={5}
                onChange={(v) => set('demoRate', v / 100)} show={pct(inputs.demoRate)} />
              <Slider id="win" label={<Explain term="win rate">Demos that become customers</Explain>} value={Math.round(inputs.winRate * 100)} min={10} max={60} step={5}
                onChange={(v) => set('winRate', v / 100)} show={pct(inputs.winRate)} />
              <Slider id="close" label={<Explain term="visits to close">Visits to close</Explain>} value={inputs.visitsToClose} min={1} max={6} onChange={(v) => set('visitsToClose', v)} show={`${inputs.visitsToClose}`} />
              <Slider id="ramp" label={<Explain term="ramp">New-rep ramp</Explain>} value={inputs.rampMonths} min={0} max={4} onChange={(v) => set('rampMonths', v)}
                show={inputs.rampMonths ? `${inputs.rampMonths} months` : 'none'} />
              <Slider id="mult" label={<Explain term="market multiplier">Market multiplier</Explain>} value={inputs.marketMultiplier} min={1} max={3} step={0.5}
                onChange={(v) => set('marketMultiplier', v)} show={`${inputs.marketMultiplier}×`} help="OpenStreetMap lists only part of each UAE market." />
              <div>
                <CFormLabel htmlFor="price">Price per restaurant per month (₹, your assumption)</CFormLabel>
                <CFormInput id="price" type="number" min={100} max={50000} step={100} value={price}
                  onChange={(e) => setPrice(Math.min(50000, Math.max(0, Number(e.target.value) || 0)))} />
                <div className="form-text">
                  {fx.length ? fx.map((f) => `${money(price * f.rate, f.quote)}`).join(' · ') : 'Exchange rates unavailable.'}
                </div>
              </div>
            </CCardBody>
          </CCard>
        </CCol>

        <CCol lg={8} className="d-flex flex-column gap-3">
          {!results.length ? (
            <CAlert color="info" className="mb-0">Switch on at least one Gulf city above to size a launch.</CAlert>
          ) : (
            <>
              <CRow xs={{ cols: 1 }} md={{ cols: 2 }} xl={{ cols: 4 }} className="g-3">
                <CCol><KpiCard label="Target restaurants" value={sum((c) => c.result.targetAccounts).toLocaleString('en-GB')} sub={`${target} in ${cities.join(' + ')}`} /></CCol>
                <CCol><KpiCard label="First visits done in" term="months to cover" value={months(slowest)} sub={`with ${scenario.totalReps} rep${scenario.totalReps === 1 ? '' : 's'}`} tone={slowest !== null && slowest <= inputs.months ? 'success' : 'warning'} /></CCol>
                <CCol><KpiCard label={`Customers by month ${inputs.months}`} value={customers.toLocaleString('en-GB')} sub={`${pct(inputs.demoRate)} demo × ${pct(inputs.winRate)} win`} tone="info" /></CCol>
                <CCol><KpiCard label="Monthly revenue then" value={money(customers * price, 'INR')} sub={`at ${money(price, 'INR')} a month each`} tone="info" /></CCol>
              </CRow>

              <CCard>
                <CCardHeader>
                  <strong>By city</strong>
                  <div className="small text-body-secondary">Reps are split in proportion to target restaurants</div>
                </CCardHeader>
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0 route-table">
                    <thead>
                      <tr>
                        <th scope="col" className="ps-3">City</th>
                        <th scope="col" className="text-end">Reps</th>
                        <th scope="col" className="text-end">Targets</th>
                        <th scope="col"><abbr title="Every target has had a first visit">Covered in</abbr></th>
                        <th scope="col" className="text-end">Customers</th>
                        <th scope="col" className="text-end pe-3 text-nowrap"><Explain term="capacity used">Capacity</Explain></th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((c) => {
                        const r = c.result;
                        const fxr = rate(c.market.currency);
                        const late = r.monthsToCoverTarget === null || r.monthsToCoverTarget > inputs.months;
                        return (
                          <tr key={c.market.city}>
                            <td className="ps-3" style={{ whiteSpace: 'normal' }}>
                              <span className="legend-dot" style={{ background: cityColor(c.market.city) }} aria-hidden />
                              <strong>{c.market.city}</strong>
                              <div className="small text-body-secondary">
                                {r.effVisitsPerDay} visits/day · {r.travelMinPerVisit} min apart
                              </div>
                            </td>
                            <td className="text-end">
                              {c.reps}
                              <div className="small text-body-secondary" title="Reps needed to give every target a first visit within 6 months">need {r.repsNeededTarget6}</div>
                            </td>
                            <td className="text-end">{r.targetAccounts}<div className="small text-body-secondary">{r.targetA} A{r.targetB ? ` · ${r.targetB} B` : ''}</div></td>
                            <td className={late ? 'text-warning-emphasis' : ''}>
                              {months(r.monthsToCoverTarget)}
                              {inputs.target === 'AB' && <div className="small text-body-secondary">A-tier: {months(r.monthsToCoverA)}</div>}
                            </td>
                            <td className="text-end">
                              {r.customersAtEnd}
                              {fxr !== undefined && <div className="small text-body-secondary">{money(r.customersAtEnd * price * fxr, c.market.currency)}/mo</div>}
                            </td>
                            <td className="text-end pe-3">{pct(r.utilisation)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <CCardBody className="small text-body-secondary pt-2">
                  “Need” is the reps that would give every target a first visit within 6 months. Capacity used below 50% means the reps run out of targets before the plan ends: widen the list or share reps.
                  Over 100% of the time, first visits slip past the plan.
                </CCardBody>
              </CCard>

              <CRow className="g-3">
                <CCol md={6}>
                  <ChartCard
                    type="line"
                    title="Targets with a first visit"
                    subtitle="Share of each city’s target list, by month"
                    data={{
                      labels,
                      datasets: results.map((c) => ({
                        label: c.market.city,
                        data: c.result.series.map((s) => (c.result.targetAccounts ? Math.round(((s.coveredA + s.coveredB) / c.result.targetAccounts) * 100) : 100)),
                        borderColor: cityColor(c.market.city),
                        backgroundColor: cityColor(c.market.city),
                        tension: 0.2,
                      })),
                    }}
                    options={{ scales: { y: { min: 0, max: 100, ticks: { callback: (v: number) => `${v}%` } } } }}
                  />
                </CCol>
                <CCol md={6}>
                  <ChartCard
                    type="bar"
                    title="Customers won so far"
                    subtitle="Cumulative, by month (stacked by city)"
                    data={{
                      labels,
                      datasets: results.map((c) => ({ label: c.market.city, data: c.result.series.map((s) => s.customers), backgroundColor: cityColor(c.market.city) })),
                    }}
                    options={{ plugins: { legend: { display: results.length > 1 } }, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } }}
                  />
                </CCol>
              </CRow>
            </>
          )}
        </CCol>
      </CRow>

      <CCard className="mt-4">
        <CCardHeader className="d-flex align-items-center gap-2 flex-wrap">
          <strong>Launch memo</strong>
          <span className="small text-body-secondary">Target segments, territories, reps, months to cover, risks and Arabic / English collateral</span>
          <CButton color="primary" className="ms-auto" disabled={busy || !results.length} onClick={() => void writeMemo()}>
            {busy ? 'Writing…' : memo ? 'Write it again for these inputs' : 'Write the launch memo'}
          </CButton>
        </CCardHeader>
        <CCardBody>
          {memo && memoFor !== key && (
            <CAlert color="warning" className="py-2">The inputs changed since this memo was written. Write it again to match the numbers above.</CAlert>
          )}
          {error && <CAlert color="danger" className="py-2" role="alert">{error}</CAlert>}
          {memo || busy ? (
            <AiDraftCard
              title="Draft memo"
              body={memo ? memoText(memo.memo) : undefined}
              meta={memo?.meta}
              loading={busy}
              rulesNote="Built by rules from the numbers above (no AI call)"
            />
          ) : (
            <p className="text-body-secondary mb-0">
              Writes a decision-ready memo from the numbers above. The demo scenario (Abu Dhabi + Sharjah, 3 reps, 6 months) has a saved
              AI answer; other inputs get a rules-based memo until a Gemini key is set.
            </p>
          )}
          {memo && (
            <details className="small mt-3">
              <summary>Numbers the memo is limited to</summary>
              <ul className="mt-2 mb-0">{memo.basedOn.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </details>
          )}
        </CCardBody>
      </CCard>

      {fx.length > 0 && (
        <p className="small text-body-secondary mt-3 mb-0">
          Exchange rates: {fx.map((f) => f.note).join(' · ')}. Source: Frankfurter (keyless).
        </p>
      )}
    </>
  );
}

function Slider({ id, label, value, min, max, step = 1, onChange, show, help }: {
  id: string;
  label: React.ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  show: string;
  help?: string;
}) {
  return (
    <div className="mb-3">
      <div className="d-flex justify-content-between align-items-baseline gap-2">
        <CFormLabel htmlFor={id} className="mb-1">{label}</CFormLabel>
        <span className="fw-semibold small text-nowrap">{show}</span>
      </div>
      <CFormRange id={id} min={min} max={max} step={step} value={value} aria-valuetext={show} onChange={(e) => onChange(Number(e.target.value))} />
      {help && <div className="form-text mt-0">{help}</div>}
    </div>
  );
}
