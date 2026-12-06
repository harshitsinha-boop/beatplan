'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CBadge, CButton, CCard, CCardBody, CCol, CRow } from '@coreui/react';
import { APP } from '@/app.config';
import { TIER_COLOR } from '@/lib/domain';
import { DataNoteBanner } from '@/components/DataNoteBanner';
import { startTour } from '@/components/GuidedTour';
import { KpiCard } from '@/components/KpiCard';
import { Explain } from '@/components/ExplainTooltip';
import { EmptyState } from '@/components/EmptyState';

export interface HomeData {
  markets: { city: string; country: string; source: string; total: number; a: number; b: number }[];
  stats: Record<string, number>;
  evals: { metric: string; label: string; value: number; unit: string; headline: boolean; passed: boolean; target: number | null }[];
  tuesday: {
    stops: { id: string; name: string; segment: string; tier: string; arrive: string; locality: string; quality: string }[];
    km: number; minutes: number; randomKm: number; start: string;
  } | null;
  launch: { city: string; reps: number; targets: number; monthsToCover: number | null; repsNeeded: number; customers: number; utilisation: number }[];
  scenario: { cities: string[]; reps: number; months: number };
}

const n0 = (x: number) => Math.round(x).toLocaleString('en-IN');

/** Plain-English caption for each headline eval, so the hero never shows a bare metric name. */
function headlineCaption(metric: string, ev: Map<string, number>, stats: Record<string, number>): string {
  switch (metric) {
    case 'cv_blr6':
      return `difference in A/B-tier potential between 6 Bangalore territories (a plain geographic split: ${ev.get('cv_blr_naive6') ?? '–'}%)`;
    case 'km_saving':
      return 'fewer kilometres a day than visiting the same restaurants in random order';
    case 'auc_holdout':
      return `AUC: how well the model picks out tech-ready restaurants it never saw (ranking by Zomato votes: ${stats.model_auc_votes_rule ? (stats.model_auc_votes_rule * 100).toFixed(1) + '%' : '–'})`;
    default:
      return '';
  }
}

const STEPS = [
  { n: 1, title: 'Market map', href: '/map', text: 'Every restaurant scored A, B or C for fit, in Bangalore, Riyadh and five UAE cities. Click a pin to see why.' },
  { n: 2, title: 'Territories', href: '/territories', text: 'Split the city between N reps so each gets a fair share of good restaurants, not just a fair share of map.' },
  { n: 3, title: 'Beat plan', href: '/beat/3', text: 'Each rep’s Monday–Friday: which restaurants, in what order, with times, a route map and a WhatsApp link.' },
  { n: 4, title: 'Pitch', href: '/account/blr-08609', text: 'A pitch for one stop, built only from that restaurant’s data and checked for invented facts. Arabic in the Gulf.' },
];

export function HomeClient({ data }: { data: HomeData }) {
  const router = useRouter();
  const [loadingDemo, setLoadingDemo] = useState(false);
  const ev = new Map(data.evals.map((e) => [e.metric, e.value]));
  const ORDER = ['km_saving', 'cv_blr6', 'auc_holdout'];
  const rank = (m: string) => (ORDER.indexOf(m) + 1 || 99);
  const headline = data.evals.filter((e) => e.headline).sort((a, b) => rank(a.metric) - rank(b.metric));
  const blr = data.markets.find((m) => m.city === 'Bangalore');
  const gcc = data.markets.filter((m) => m.city !== 'Bangalore');
  const total = data.markets.reduce((s, m) => s + m.total, 0);
  const t = data.tuesday;
  const launchCustomers = data.launch.reduce((s, c) => s + c.customers, 0);
  const launchNeeded = data.launch.reduce((s, c) => s + c.repsNeeded, 0);

  const loadDemo = async () => {
    setLoadingDemo(true);
    await fetch('/api/demo/load', { method: 'POST' });
    setLoadingDemo(false);
    router.refresh();
  };

  return (
    <>
      <DataNoteBanner />
      <CCard className="hero-card mb-4" data-tour="hero">
        <CCardBody className="p-4">
          <h1 className="h3 mb-1">{APP.name}</h1>
          <p className="mb-3 opacity-75">{APP.tagline}</p>
          <CRow className="g-3 mb-3">
            <CCol md={6} className="hero-step"><small>The problem</small><div>{APP.problem}</div></CCol>
            <CCol md={6} className="hero-step"><small>What BeatPlan does</small><div>{APP.agent}</div></CCol>
          </CRow>
          <div className="hero-step mb-2"><small>The result, in numbers (from the evals)</small></div>
          <CRow className="g-3 mb-4">
            {headline.length ? headline.slice(0, 3).map((h) => (
              <CCol md={4} key={h.metric}>
                <div className="hero-metric h-100"><b>{h.value}{h.unit}</b><span className="small">{headlineCaption(h.metric, ev, data.stats) || h.label}</span></div>
              </CCol>
            )) : <CCol><div className="hero-metric small">No eval results yet: run <code>npm run eval</code>, or load the demo data below.</div></CCol>}
          </CRow>
          <div className="d-flex gap-2 flex-wrap">
            <CButton color="light" onClick={startTour}>▶ Take the 60-second tour</CButton>
            <CButton color="light" variant="outline" as={Link} href="/beat/3?day=2">Open Rep 3’s Tuesday</CButton>
          </div>
        </CCardBody>
      </CCard>

      {!data.markets.length ? (
        <CCard><CCardBody><EmptyState title="No data loaded yet" text="Load the scored restaurants, territories and beat plans (about 30 seconds the first time)." actionLabel="Load demo data" onAction={loadDemo} busy={loadingDemo} /></CCardBody></CCard>
      ) : (
        <>
          <CRow className="g-3 mb-4" data-tour="kpis">
            <CCol sm={6} lg={3}><KpiCard label="Restaurants scored" term="icp" value={n0(total)} sub={`Bangalore ${n0(blr?.total ?? 0)} · Gulf ${n0(total - (blr?.total ?? 0))}`} /></CCol>
            <CCol sm={6} lg={3}><KpiCard label="A-tier in Bangalore" term="a-tier" value={n0(blr?.a ?? 0)} sub="score 68+: visit these first" tone="success" /></CCol>
            <CCol sm={6} lg={3}><KpiCard label="Territory balance" term="balance cv" value={ev.has('cv_blr6') ? `${ev.get('cv_blr6')}%` : '–'} sub={`6 reps; naive split ${ev.get('cv_blr_naive6') ?? '–'}% (lower = fairer)`} tone="info" /></CCol>
            <CCol sm={6} lg={3}><KpiCard label="Addresses on their street" term="match rate" value={`${((data.stats.street_match_rate ?? 0) * 100).toFixed(0)}%`} sub={`${n0(data.stats.street_matched ?? 0)} of ${n0(data.stats.street_attempted ?? 0)} beat-plan addresses; the rest approximate`} tone="warning" /></CCol>
          </CRow>

          <CRow className="g-3 mb-4" data-tour="steps">
            {STEPS.map((s) => (
              <CCol sm={6} lg={3} key={s.n}>
                <CCard className="h-100">
                  <CCardBody className="d-flex flex-column">
                    <div className="small text-body-secondary fw-semibold text-uppercase">Step {s.n}</div>
                    <h2 className="h6 mt-1">{s.title}</h2>
                    <p className="small text-body-secondary flex-grow-1">{s.text}</p>
                    <CButton size="sm" color="primary" variant="outline" as={Link} href={s.href}>Open {s.title.toLowerCase()} →</CButton>
                  </CCardBody>
                </CCard>
              </CCol>
            ))}
          </CRow>

          <CRow className="g-3 mb-4">
            <CCol lg={7} data-tour="beat">
              <CCard className="h-100">
                <CCardBody>
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
                    <div>
                      <h2 className="h5 mb-0">Rep 3’s Tuesday, planned</h2>
                      <div className="small text-body-secondary">Bangalore, 6-rep plan · starts at {t?.start || 'the territory centre'} · 30-minute visits from 10:00</div>
                    </div>
                    {t && t.randomKm > 0 && (
                      <div className="text-end">
                        <div className="fs-4 fw-semibold">{t.km.toFixed(1)} km</div>
                        <div className="small text-body-secondary">vs {t.randomKm.toFixed(1)} km in random order · <Explain term="estimated">estimated</Explain></div>
                      </div>
                    )}
                  </div>
                  {t && t.stops.length ? (
                    <ol className="list-unstyled mb-3">
                      {t.stops.map((s, i) => (
                        <li key={s.id} className="d-flex align-items-center gap-2 py-1 border-bottom">
                          <span className="stop-num" style={{ background: TIER_COLOR[s.tier] ?? '#666', color: '#fff' }} aria-label={`Stop ${i + 1}, tier ${s.tier}`}>{i + 1}</span>
                          <span className="text-body-secondary small" style={{ width: '3rem' }}>{s.arrive}</span>
                          <Link href={`/account/${s.id}`} className="fw-semibold text-decoration-none">{s.name}</Link>
                          <span className="small text-body-secondary d-none d-md-inline">{s.segment} · {s.locality}</span>
                          <CBadge color={s.quality === 'street-matched' ? 'success' : 'secondary'} className="ms-auto pos-badge" title={s.quality === 'street-matched' ? 'Placed on its street by a one-off address lookup' : 'Only the neighbourhood is known; the pin is approximate'}>{s.quality}</CBadge>
                        </li>
                      ))}
                    </ol>
                  ) : <p className="text-body-secondary">The beat plan has not been built yet: run <code>npm run plans:build</code>.</p>}
                  <div className="d-flex gap-2 flex-wrap">
                    <CButton color="primary" as={Link} href="/beat/3?day=2">Open the beat, map and WhatsApp link</CButton>
                    <CButton color="secondary" variant="ghost" as={Link} href="/account/blr-08609">See a pitch (cloud kitchen)</CButton>
                  </div>
                </CCardBody>
              </CCard>
            </CCol>

            <CCol lg={5} data-tour="gcc">
              <CCard className="h-100">
                <CCardBody className="d-flex flex-column">
                  <h2 className="h5 mb-0">Next: the Gulf beyond Dubai</h2>
                  <div className="small text-body-secondary mb-2">Same scoring on Riyadh (Foursquare-derived) and five UAE cities (OpenStreetMap)</div>
                  <table className="table table-sm small mb-3">
                    <thead><tr><th>City</th><th className="text-end">Restaurants</th><th className="text-end"><Explain term="a-tier">A-tier</Explain></th><th className="text-end">B-tier</th></tr></thead>
                    <tbody>
                      {gcc.map((m) => (
                        <tr key={m.city}><td>{m.city}</td><td className="text-end">{n0(m.total)}</td><td className="text-end">{n0(m.a)}</td><td className="text-end">{n0(m.b)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  {data.launch.length > 0 && (
                    <div className="p-2 rounded bg-body-tertiary small mb-3">
                      <b>{data.scenario.cities.join(' + ')} with {data.scenario.reps} reps for {data.scenario.months} months?</b>{' '}
                      The capacity model needs {launchNeeded} rep{launchNeeded === 1 ? '' : 's'} to give every A- and B-tier restaurant a first visit in {data.scenario.months} months
                      ({data.launch.map((c) => `${c.city}: ${c.targets} targets`).join(', ')}), and expects about {Math.round(launchCustomers)} customers by month {data.scenario.months} at the default demo and win rates.
                    </div>
                  )}
                  <div className="mt-auto"><CButton color="primary" variant="outline" as={Link} href="/expansion">Size a Gulf launch →</CButton></div>
                </CCardBody>
              </CCard>
            </CCol>
          </CRow>
        </>
      )}
    </>
  );
}
