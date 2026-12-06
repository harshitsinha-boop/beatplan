'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CBadge, CButton, CButtonGroup, CCard, CCardBody, CCardHeader, CCol, CFormSelect, CNav, CNavItem, CNavLink, CRow } from '@coreui/react';
import type * as Leaflet from 'leaflet';
import { DataNoteBanner } from '@/components/DataNoteBanner';
import { EmptyState } from '@/components/EmptyState';
import { Explain } from '@/components/ExplainTooltip';
import { KpiCard } from '@/components/KpiCard';
import { useSendToast } from '@/components/OutboxToast';
import { esc, useLeaflet } from '@/components/useLeaflet';
import { TIER_COLOR, fmtKm, fmtMin, osmPin, outcomeLabel, repColor } from '@/lib/domain';
import { CITY_SPEED_KMH, DAY_NAMES, DEFAULT_BEAT } from '@/lib/plan/beats';
import { cityByKey } from '@/lib/plan/cities';
import {
  WEEK_DAYS, beatMessage, dayView, fmtDay, lastVisits, pinLabel, saving, shortDay, sourcesFor,
  type DayView, type Leg, type RouteSource,
} from '@/lib/beat';
import { waLink } from '@/lib/integrations/walink';
import type { BeatStopRow, BeatView, VisitRow } from '@/lib/queries';
import { LogVisitModal } from '@/components/LogVisitModal';
import { PitchPanel, type PitchTarget } from './PitchPanel';

export interface PlanOption { planId: string; nReps: number; label: string }

const PIN_TONE: Record<string, string> = { 'street-matched': 'success', approximate: 'secondary', 'source coordinates': 'info' };
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);
/** A table cell: km on top, drive minutes underneath (keeps the comparison table narrow). */
const legCell = (l: Leg | null) => (l ? <>{fmtKm(l.km)}<div className="small fw-normal text-body-secondary">{fmtMin(l.minutes)}</div></> : '–');
const DETOUR_PCT = Math.round((DEFAULT_BEAT.circuity - 1) * 100);
function avgLeg(legs: (Leg | null)[]): Leg | null {
  const xs = legs.filter((l): l is Leg => !!l);
  if (!xs.length) return null;
  return { km: xs.reduce((s, l) => s + l.km, 0) / xs.length, minutes: xs.reduce((s, l) => s + l.minutes, 0) / xs.length };
}
const asLeg = (v: DayView | null): Leg | null => (v ? { km: v.km, minutes: v.minutes } : null);

export function BeatClient({ beat, initialDay, initialPositions, planLabel, plans }: {
  beat: BeatView;
  initialDay: number;
  initialPositions: string;
  planLabel: string;
  plans: PlanOption[];
}) {
  const router = useRouter();
  const toast = useSendToast();
  const conf = cityByKey(beat.cityKey);
  const blr = beat.cityKey === 'blr';

  const [day, setDay] = useState(initialDay);
  const [positions, setPositions] = useState(initialPositions);
  const [preferred, setPreferred] = useState<RouteSource>('ors');
  const sourceFor = (d: number, pos = positions): RouteSource => {
    const have = sourcesFor(beat, d, pos);
    return have.includes(preferred) ? preferred : have[0] ?? 'estimated';
  };
  const available = sourcesFor(beat, day, positions);
  const source = sourceFor(day);
  const view = useMemo(() => dayView(beat, day, positions, source), [beat, day, positions, source]);
  const week = WEEK_DAYS.map((d) => dayView(beat, d, positions, sourceFor(d)));

  const [visits, setVisits] = useState<VisitRow[]>(beat.visits);
  const last = useMemo(() => lastVisits(visits), [visits]);
  const [focus, setFocus] = useState<string | null>(null);
  const [pitchFor, setPitchFor] = useState<PitchTarget | null>(null);
  const [logFor, setLogFor] = useState<PitchTarget | null>(null);
  const [origin, setOrigin] = useState('');
  const [printedOn, setPrintedOn] = useState('');
  useEffect(() => {
    setOrigin(window.location.origin);
    setPrintedOn(fmtDay(new Date().toISOString()));
  }, []);

  // Keep the address shareable (day and pin set) without a server round trip.
  useEffect(() => {
    const u = new URL(window.location.href);
    u.searchParams.set('plan', beat.planId);
    u.searchParams.set('day', String(day));
    if (blr) u.searchParams.set('pos', positions);
    else u.searchParams.delete('pos');
    window.history.replaceState(window.history.state, '', u.toString());
  }, [beat.planId, day, positions, blr]);

  /* ------------------------------------------------------------------ map */
  const mapEl = useRef<HTMLDivElement>(null);
  const api = useLeaflet(mapEl, conf?.centre ?? [12.955, 77.62], conf?.zoom ?? 12);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const markers = useRef(new Map<string, Leaflet.Marker>());
  useEffect(() => {
    if (!api || !view) return;
    const { L, map } = api;
    layer.current?.remove();
    const g = L.layerGroup().addTo(map);
    layer.current = g;
    markers.current.clear();
    const icon = (cls: string, bg: string, label: string) =>
      L.divIcon({ className: cls, html: `<span style="background:${bg}">${label}</span>`, iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -12] });
    const pts: [number, number][] = [];
    if (beat.start) {
      L.marker([beat.start.lat, beat.start.lon], { icon: icon('stop-pin', '#212631', 'S'), title: `Start: ${beat.start.name}`, alt: `Start: ${beat.start.name}`, zIndexOffset: -100 })
        .bindPopup(`<b>Start</b><br>${esc(beat.start.name)} (centre of the territory)`)
        .addTo(g);
      pts.push([beat.start.lat, beat.start.lon]);
    }
    view.stops.forEach((s, i) => {
      const pin = pinLabel(s, view.positions);
      const m = L.marker([s.lat, s.lon], {
        icon: icon(`stop-pin${pin === 'approximate' ? ' approx' : ''}`, TIER_COLOR[s.tier] ?? '#6b7280', String(i + 1)),
        title: `${i + 1}. ${s.name} (${pin})`,
        alt: `Stop ${i + 1}: ${s.name}`,
        riseOnHover: true,
      })
        .bindPopup(`<b>${i + 1}. ${esc(s.name)}</b><br>${s.arrive}–${s.depart} · ${esc(s.tier)}-tier · ${esc(pin)}<br><a href="${osmPin(s.lat, s.lon)}" target="_blank" rel="noreferrer">Open in OpenStreetMap ↗</a>`)
        .on('click', () => {
          setFocus(s.account_id);
          document.getElementById(`stop-${s.account_id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        })
        .addTo(g);
      markers.current.set(s.account_id, m);
      pts.push([s.lat, s.lon]);
    });
    L.polyline(view.geometry ?? pts, { color: repColor(beat.rep), weight: 4, opacity: 0.8, dashArray: view.geometry ? undefined : '6 8' }).addTo(g);
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [32, 32], maxZoom: 16 });
  }, [api, view, beat.start, beat.rep]);

  const showOnMap = (s: BeatStopRow) => {
    const m = markers.current.get(s.account_id);
    if (!api || !m) return;
    api.map.setView(m.getLatLng(), Math.max(api.map.getZoom(), 15));
    m.openPopup();
    setFocus(s.account_id);
    mapEl.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  /* ------------------------------------------------------- send and print */
  const link = origin ? `${origin}/beat/${beat.rep}?plan=${beat.planId}&day=${day}${blr ? `&pos=${positions}` : ''}` : undefined;
  const message = view ? beatMessage({ rep: beat.rep, city: beat.city, view, start: beat.start, link }) : '';

  /* -------------------------------------------------------- route results */
  const street = WEEK_DAYS.map((d) => dayView(beat, d, blr ? 'street' : 'source', 'estimated'));
  const approx = WEEK_DAYS.map((d) => (blr ? dayView(beat, d, 'approx', 'estimated') : null));
  const road = WEEK_DAYS.map((d) => dayView(beat, d, blr ? 'street' : 'source', 'ors'));
  const hasRoad = road.some(Boolean);
  const matched = street.reduce((s, v) => s + (v?.streetMatched ?? 0), 0);
  const total = street.reduce((s, v) => s + (v?.stops.length ?? 0), 0);
  const dayButton = (d: number) => (
    <button type="button" className={`btn btn-link btn-sm p-0${d === day ? ' fw-semibold' : ''}`} onClick={() => setDay(d)}>{DAY_NAMES[d - 1]}</button>
  );

  const onSaved = (v: VisitRow, redacted: boolean) => {
    const name = logFor?.name ?? 'the restaurant';
    setVisits((xs) => [v, ...xs]);
    setLogFor(null);
    toast(redacted ? `Visit logged for ${name}. A phone-like number was removed from the text.` : `Visit logged for ${name}.`);
  };

  const pinsNote = positions === 'street'
    ? 'street-matched pins where found, approximate elsewhere'
    : positions === 'approx' ? 'approximate pins only' : 'positions from the source data';

  return (
    <>
      <div className="no-print">
        <DataNoteBanner />
        <div className="d-flex flex-wrap align-items-end gap-3 mb-3">
          <div className="me-auto">
            <h1 className="h3 mb-1">Rep {beat.rep}’s week</h1>
            <div className="text-body-secondary">
              {beat.city} · {planLabel}{beat.start ? ` · each day starts from ${beat.start.name}` : ''}
            </div>
          </div>
          <div className="d-flex gap-2 align-items-end flex-wrap">
            {plans.length > 1 && (
              <div>
                <label className="form-label small mb-1" htmlFor="plan-pick">Plan</label>
                <CFormSelect id="plan-pick" size="sm" value={beat.planId} onChange={(e) => {
                  const p = plans.find((x) => x.planId === e.target.value);
                  if (p) router.push(`/beat/${Math.min(beat.rep, p.nReps)}?plan=${p.planId}&day=${day}${blr ? `&pos=${positions}` : ''}`);
                }}>
                  {plans.map((p) => <option key={p.planId} value={p.planId}>{p.label}</option>)}
                </CFormSelect>
              </div>
            )}
            <div>
              <label className="form-label small mb-1" htmlFor="rep-pick">Rep</label>
              <CFormSelect id="rep-pick" size="sm" value={beat.rep} onChange={(e) => router.push(`/beat/${e.target.value}?plan=${beat.planId}&day=${day}${blr ? `&pos=${positions}` : ''}`)}>
                {Array.from({ length: beat.nReps }, (_, i) => i + 1).map((r) => <option key={r} value={r}>Rep {r}</option>)}
              </CFormSelect>
            </div>
          </div>
        </div>

        <CCard className="mb-3">
          <CCardBody className="d-flex flex-wrap gap-3 align-items-center">
            <CNav variant="pills" aria-label="Day of the week">
              {WEEK_DAYS.map((d, i) => (
                <CNavItem key={d}>
                  <CNavLink as="button" type="button" active={d === day} aria-pressed={d === day} onClick={() => setDay(d)}>
                    {shortDay(d)}
                    {week[i] && <span className="small ms-1 opacity-75">{fmtKm(week[i]!.km)}</span>}
                  </CNavLink>
                </CNavItem>
              ))}
            </CNav>
            {blr && (
              <div className="d-flex align-items-center gap-2">
                <span className="small text-body-secondary"><Explain term="pin set">Pins</Explain></span>
                <CButtonGroup size="sm" role="group" aria-label="Pins the day is planned on">
                  <CButton color="primary" variant={positions === 'street' ? undefined : 'outline'} aria-pressed={positions === 'street'} onClick={() => setPositions('street')}>Street-matched where found</CButton>
                  <CButton color="primary" variant={positions === 'approx' ? undefined : 'outline'} aria-pressed={positions === 'approx'} onClick={() => setPositions('approx')}>Approximate only</CButton>
                </CButtonGroup>
              </div>
            )}
            <div className="d-flex align-items-center gap-2">
              <span className="small text-body-secondary">Route</span>
              {available.length > 1 ? (
                <CButtonGroup size="sm" role="group" aria-label="Route source">
                  <CButton color="success" variant={source === 'ors' ? undefined : 'outline'} aria-pressed={source === 'ors'} onClick={() => setPreferred('ors')}>Road network (ORS)</CButton>
                  <CButton color="secondary" variant={source === 'estimated' ? undefined : 'outline'} aria-pressed={source === 'estimated'} onClick={() => setPreferred('estimated')}>Estimated</CButton>
                </CButtonGroup>
              ) : source === 'ors' ? <CBadge color="success">Road network (ORS)</CBadge> : <CBadge color="secondary">Estimated</CBadge>}
              <Explain term={source === 'ors' ? 'road network' : 'estimated'}>{''}</Explain>
            </div>
            <div className="ms-auto d-flex gap-2 flex-wrap">
              <a
                className={`btn btn-success btn-sm${view ? '' : ' disabled'}`}
                href={view ? waLink(message) : undefined}
                target="_blank"
                rel="noreferrer"
                title={`Opens WhatsApp with ${DAY_NAMES[day - 1]}’s stops and directions links; you pick the rep`}
              >
                Send to rep’s WhatsApp
              </a>
              <CButton size="sm" color="secondary" variant="outline" onClick={() => window.print()} title="Opens the print dialog: choose “Save as PDF” to download the week">
                Download for the field
              </CButton>
            </div>
          </CCardBody>
        </CCard>

        {view && (
          <CRow className="g-3 mb-3">
            <CCol sm={6} lg={3}>
              <KpiCard label={`${DAY_NAMES[day - 1]}’s visits`} value={view.stops.length} sub={`${view.starts}–${view.ends} · ${DEFAULT_BEAT.visitMin}-minute visits`} />
            </CCol>
            <CCol sm={6} lg={3}>
              <KpiCard label="Route" term="route km" value={fmtKm(view.km)} tone="success"
                sub={view.random ? `vs ${fmtKm(view.random.km)} for the same stops in random order (${pct(saving(view.km, view.random))} shorter)` : undefined} />
            </CCol>
            <CCol sm={6} lg={3}>
              <KpiCard label="Drive time" term="drive minutes" value={fmtMin(view.minutes)} tone="info"
                sub={view.random ? `vs ${fmtMin(view.random.minutes)} in random order${source === 'estimated' ? ' (modelled)' : ''}` : undefined} />
            </CCol>
            <CCol sm={6} lg={3}>
              <KpiCard label="Pins" term={positions === 'source' ? 'source coordinates' : 'match rate'} tone="warning"
                value={positions === 'street' ? `${view.streetMatched} of ${view.stops.length}` : positions === 'approx' ? `0 of ${view.stops.length}` : 'From the source'}
                sub={positions === 'street' ? 'street-matched; the rest keep an approximate pin' : positions === 'approx' ? 'street-matched: this view uses neighbourhood pins only, for comparison' : beat.cityKey === 'ruh' ? 'Foursquare coordinates' : 'OpenStreetMap coordinates'} />
            </CCol>
          </CRow>
        )}

        <CRow className="g-3 mb-3">
          <CCol lg={5}>
            <div className="sticky-lg">
              <div ref={mapEl} className="map-box" role="region" aria-label={`Map of Rep ${beat.rep}’s ${DAY_NAMES[day - 1]} route`} />
              <div className="small text-body-secondary mt-2 d-flex flex-wrap gap-3">
                {positions === 'source' ? (
                  <span><span className="legend-dot solid" /> position from the source data</span>
                ) : (
                  <>
                    <span><span className="legend-dot solid" /> street-matched pin</span>
                    <span><span className="legend-dot ring" /> approximate pin (dashed ring)</span>
                  </>
                )}
                <span>{view?.geometry ? 'Line: the road route from OpenRouteService' : 'Dashed line: visit order as straight legs, not the road'}</span>
              </div>
            </div>
          </CCol>
          <CCol lg={7}>
            <div className="d-flex align-items-baseline gap-2 mb-2 flex-wrap">
              <h2 className="h5 mb-0">{DAY_NAMES[day - 1]}, in visit order</h2>
              <span className="small text-body-secondary">{pinsNote}</span>
            </div>
            {view ? view.stops.map((s, i) => {
              const pin = pinLabel(s, view.positions);
              const prev = i === 0 ? 'the start' : `stop ${i}`;
              const lv = last.get(s.account_id);
              const target = { id: s.account_id, name: s.name };
              return (
                <CCard key={s.account_id} id={`stop-${s.account_id}`} className={`stop-card tier-${s.tier} mb-2${focus === s.account_id ? ' border-primary shadow-sm' : ''}`}>
                  <CCardBody className="py-2 px-3">
                    <div className="d-flex gap-3 align-items-start">
                      <span className="stop-num" style={{ background: TIER_COLOR[s.tier] ?? '#6b7280' }} aria-hidden>{i + 1}</span>
                      <div className="flex-grow-1" style={{ minWidth: 0 }}>
                        <div className="d-flex flex-wrap align-items-center gap-2">
                          <span className="fw-semibold">{s.arrive}</span>
                          <span className="fw-semibold">{s.name}</span>
                          <span className="badge" style={{ background: TIER_COLOR[s.tier] ?? '#6b7280' }}>{s.tier}-tier · {Math.round(s.score)}</span>
                          <span className={`badge pos-badge text-bg-${PIN_TONE[pin]}`}><Explain term={pin}>{pin}</Explain></span>
                        </div>
                        <div className="small text-body-secondary">
                          {s.segment} · {s.locality} · {s.arrive}–{s.depart} · {s.leg_km < 0.05 ? `same spot as ${prev}` : `${fmtKm(s.leg_km)} from ${prev}`}
                        </div>
                        {s.reason && <div className="small mt-1">{s.reason}</div>}
                        {lv && (
                          <div className="small text-body-secondary mt-1">
                            Last visit {fmtDay(lv.visited_on)}: {outcomeLabel(lv.outcome)}{lv.next_step ? ` · next: ${lv.next_step}` : ''}{lv.simulated ? ' (simulated demo history)' : ''}
                          </div>
                        )}
                        <div className="d-flex flex-wrap gap-1 mt-2">
                          <CButton size="sm" color="primary" variant="outline" onClick={() => setPitchFor(target)}>Pitch coach</CButton>
                          <CButton size="sm" color="secondary" variant="outline" onClick={() => setLogFor(target)}>Log visit</CButton>
                          <CButton size="sm" color="link" onClick={() => showOnMap(s)}>Show on map</CButton>
                          <Link className="btn btn-sm btn-link" href={`/account/${s.account_id}`}>Account card</Link>
                        </div>
                      </div>
                    </div>
                  </CCardBody>
                </CCard>
              );
            }) : <EmptyState title="No visits planned this day" text="This rep has fewer A- and B-tier restaurants than visit slots." />}
          </CCol>
        </CRow>

        <CCard className="mb-3">
          <CCardHeader><strong>Route results this week{blr ? ': both pin sets' : ''}</strong></CCardHeader>
          <CCardBody>
            <p className="small text-body-secondary">
              Same restaurants each day; only the order changes.{' '}
              {blr && <>Rep {beat.rep}: {matched} of {total} stops are street-matched, the rest keep an approximate pin. </>}
              Estimated distances are straight-line, so real roads are longer; drive times add {DETOUR_PCT}% for detours at {CITY_SPEED_KMH[beat.city] ?? DEFAULT_BEAT.speedKmh} km/h
              plus {DEFAULT_BEAT.parkMin} minutes to park{hasRoad ? '. The road-network table below is measured by OpenRouteService.' : '. A one-off OpenRouteService run replaces them with real road numbers.'}
            </p>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0 route-table">
                <thead>
                  {blr ? (
                    <>
                      <tr>
                        <th rowSpan={2}>Day</th>
                        <th colSpan={3} className="text-center border-start">Street-matched where found (the plan)</th>
                        <th colSpan={2} className="text-center border-start">Approximate pins only</th>
                      </tr>
                      <tr>
                        <th className="border-start">Optimised</th><th>Random order</th><th>Ordered on approx. pins, then driven</th>
                        <th className="border-start">Optimised</th><th>Random order</th>
                      </tr>
                    </>
                  ) : (
                    <tr><th>Day</th><th>Optimised</th><th>Nearest-neighbour</th><th>Random order</th><th>Saved vs random</th></tr>
                  )}
                </thead>
                <tbody>
                  {WEEK_DAYS.map((d, i) => {
                    const sv = street[i];
                    const av = approx[i];
                    return (
                      <tr key={d} className={d === day ? 'table-active' : undefined}>
                        <td>{dayButton(d)}</td>
                        {blr ? (
                          <>
                            <td className="border-start fw-semibold">{legCell(asLeg(sv))}</td>
                            <td>{legCell(sv?.random ?? null)}</td>
                            <td>{legCell(sv?.approxPlan ?? null)}</td>
                            <td className="border-start">{legCell(asLeg(av))}</td>
                            <td>{legCell(av?.random ?? null)}</td>
                          </>
                        ) : (
                          <>
                            <td className="fw-semibold">{legCell(asLeg(sv))}</td>
                            <td>{legCell(sv?.nearest ?? null)}</td>
                            <td>{legCell(sv?.random ?? null)}</td>
                            <td>{sv ? pct(saving(sv.km, sv.random)) : '–'}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                  <tr className="fw-semibold border-top">
                    <td>Average day</td>
                    {blr ? (
                      <>
                        <td className="border-start">{legCell(avgLeg(street.map(asLeg)))}</td>
                        <td>{legCell(avgLeg(street.map((v) => v?.random ?? null)))}</td>
                        <td>{legCell(avgLeg(street.map((v) => v?.approxPlan ?? null)))}</td>
                        <td className="border-start">{legCell(avgLeg(approx.map(asLeg)))}</td>
                        <td>{legCell(avgLeg(approx.map((v) => v?.random ?? null)))}</td>
                      </>
                    ) : (
                      <>
                        <td>{legCell(avgLeg(street.map(asLeg)))}</td>
                        <td>{legCell(avgLeg(street.map((v) => v?.nearest ?? null)))}</td>
                        <td>{legCell(avgLeg(street.map((v) => v?.random ?? null)))}</td>
                        <td>{(() => { const a = avgLeg(street.map(asLeg)); const r = avgLeg(street.map((v) => v?.random ?? null)); return a ? pct(saving(a.km, r)) : '–'; })()}</td>
                      </>
                    )}
                  </tr>
                </tbody>
              </table>
            </div>
            {blr && (
              <p className="small text-body-secondary mt-2 mb-0">
                “Ordered on approx. pins, then driven” is what happens without street matching: the order is planned on neighbourhood pins, but the rep drives to the real addresses.
              </p>
            )}

            {hasRoad && (
              <>
                <h3 className="h6 mt-4">On real roads (OpenRouteService)</h3>
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0 route-table">
                    <thead><tr><th>Day</th><th>Road optimiser</th><th>Straight-line plan’s order, on roads</th><th>Random order, on roads</th><th>Saved vs random</th></tr></thead>
                    <tbody>
                      {WEEK_DAYS.map((d, i) => {
                        const rv = road[i];
                        return (
                          <tr key={d} className={d === day ? 'table-active' : undefined}>
                            <td>{dayButton(d)}</td>
                            <td className="fw-semibold">{legCell(asLeg(rv))}</td>
                            <td>{legCell(rv?.twoOptOnRoads ?? null)}</td>
                            <td>{legCell(rv?.random ?? null)}</td>
                            <td>{rv ? pct(saving(rv.km, rv.random)) : 'not refreshed'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </CCardBody>
        </CCard>

        <details className="small mb-4">
          <summary>Preview the WhatsApp message</summary>
          <pre className="mt-2 p-2 bg-body-tertiary rounded" style={{ whiteSpace: 'pre-wrap' }}>{message}</pre>
        </details>
      </div>

      {/* Printed / saved as PDF: the whole week as tables with room for notes. */}
      <div className="print-only">
        <h1 className="h4 mb-1">Rep {beat.rep} · {beat.city} · week plan</h1>
        <p className="small mb-3">
          {planLabel}{beat.start ? ` · each day starts from ${beat.start.name}` : ''} · {pinsNote}{printedOn ? ` · printed ${printedOn}` : ''}
        </p>
        {week.map((v) => v && (
          <div className="print-day" key={v.day}>
            <h3>{DAY_NAMES[v.day - 1]} · {v.stops.length} visits · {fmtKm(v.km)} · about {fmtMin(v.minutes)} driving ({v.source === 'ors' ? 'road network' : 'estimated'})</h3>
            <table className="table table-sm table-bordered mb-0">
              <thead><tr><th>#</th><th>Time</th><th>Restaurant</th><th>Address</th><th>Tier</th><th>Pin</th><th style={{ width: '28%' }}>Outcome / next step</th></tr></thead>
              <tbody>
                {v.stops.map((s, i) => (
                  <tr key={s.account_id}>
                    <td>{i + 1}</td>
                    <td>{s.arrive}–{s.depart}</td>
                    <td>{s.name}<div className="small">{s.segment}</div></td>
                    <td className="small">{s.address || s.locality}</td>
                    <td>{s.tier}</td>
                    <td className="small">{pinLabel(s, v.positions)}</td>
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <p className="small">
          Times assume {DEFAULT_BEAT.visitMin}-minute visits from {DEFAULT_BEAT.dayStart}. Estimated distances are straight-line (roads are longer) and drive times add {DETOUR_PCT}% for detours; road-network days are measured by OpenRouteService.
          {blr ? 'Approximate pins are near the neighbourhood centre: ask nearby. ' : ''}Map data © OpenStreetMap contributors.
        </p>
      </div>

      <PitchPanel target={pitchFor} onClose={() => setPitchFor(null)} />
      <LogVisitModal target={logFor} planId={beat.planId} rep={beat.rep} onClose={() => setLogFor(null)} onSaved={onSaved} />
    </>
  );
}
