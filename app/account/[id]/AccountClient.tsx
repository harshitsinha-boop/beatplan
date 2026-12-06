'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CAlert, CBadge, CButton, CCard, CCardBody, CCardHeader, CCol, CFormInput, CRow } from '@coreui/react';
import { Explain } from '@/components/ExplainTooltip';
import { LogVisitModal } from '@/components/LogVisitModal';
import { useSendToast } from '@/components/OutboxToast';
import { PitchBody, usePitch } from '@/components/PitchCoach';
import { esc, useLeaflet } from '@/components/useLeaflet';
import { WhyPanel } from '@/components/WhyPanel';
import { fmtDay } from '@/lib/beat';
import { COACH_SUGGESTIONS, GUARD_DEMO, REASON_LABEL } from '@/lib/coach';
import { TIER_A, TIER_B, TIER_COLOR, TIER_LABEL, osmPin, outcomeLabel } from '@/lib/domain';
import { DAY_NAMES } from '@/lib/plan/beats';
import { haversineKm } from '@/lib/plan/geo';
import type { AccountView, PeerRow, Placement, VisitRow } from '@/lib/queries';
import { scoreParts, type ScorePart } from '@/lib/score';

const tierColor = (t: string) => TIER_COLOR[t] ?? '#6b7280';
const fmtWeight = (w: number) => `${+(w * 100).toFixed(2)}%`;
/** One decimal, dropping ".0"; the epsilon stops 11.249999… (float noise for 11.25) rounding down. */
const fmt1 = (x: number) => String(Math.round(x * 10 + 1e-9) / 10);
const fmtDist = (km: number) => (km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km.toFixed(1)} km`);
const friendly = (e: unknown) => ((e as Error).message === 'Failed to fetch' ? 'Could not reach the server. Try again.' : (e as Error).message);

const MARKET_NOTE: Record<AccountView['market'], string> = {
  blr: 'Tech-readiness is a model’s estimate from the restaurant’s profile. It never looks at the online-order field itself.',
  ruh: 'Foursquare has no table-booking field, so booking is left out and the other parts scale up to fill its share.',
  osm: 'OpenStreetMap lists no price, rating or popularity, so business fit uses outlets, menu breadth and listing completeness only.',
};

export function AccountClient({ account: a, facts, peers, visits, placement }: {
  account: AccountView;
  facts: string[];
  peers: PeerRow[];
  visits: VisitRow[];
  placement: Placement | null;
}) {
  const toast = useSendToast();
  const pitch = usePitch(a.id);
  const parts = useMemo(() => scoreParts(a.market, a.icp), [a]);
  const [why, setWhy] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [visitList, setVisitList] = useState(visits);

  const onSaved = (v: VisitRow, redacted: boolean) => {
    setVisitList((l) => [v, ...l]);
    setLogOpen(false);
    toast(redacted ? `Visit logged for ${a.name}. A phone-like number was removed from the text.` : `Visit logged for ${a.name}.`);
  };

  const top = [...parts].sort((x, y) => y.contribution - x.contribution).slice(0, 3);
  return (
    <>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-3">
        <div>
          <div className="small text-body-secondary mb-1">
            <Link href={a.cityKey === 'blr' ? '/map' : `/map?city=${a.cityKey}`}>Map</Link> / {a.city} / {a.locality}
          </div>
          <h1 className="h3 mb-1">
            {a.name}
            {a.nameAr && <span className="ar text-body-secondary fs-5 ms-2" lang="ar" dir="rtl">{a.nameAr}</span>}
          </h1>
          <div className="text-body-secondary">{a.segment}{a.cuisines ? ` · ${a.cuisines}` : ''}</div>
          <div className="d-flex flex-wrap gap-2 mt-2 align-items-center">
            <span className="badge" style={{ background: tierColor(a.icp.tier) }}>{a.icp.tier}-tier · {Math.round(a.icp.score)}/100</span>
            <CButton size="sm" color="link" className="p-0" onClick={() => setWhy(true)}>Why?</CButton>
            {a.chain && <span className="badge text-bg-dark"><Explain term="chain">Chain</Explain> · {a.outlets} outlets</span>}
            <span className="badge text-bg-light border">Pin: <Explain term={a.positionQuality}>{a.positionQuality}</Explain></span>
            <a className="small" href={osmPin(a.lat, a.lon)} target="_blank" rel="noreferrer">Open in OpenStreetMap ↗</a>
          </div>
        </div>
        <CButton color="primary" onClick={() => setLogOpen(true)}>Log visit</CButton>
      </div>

      <PlacementLine placement={placement} />

      <CRow className="g-3">
        <CCol lg={7} className="d-flex flex-column gap-3">
          <ScoreCard a={a} parts={parts} />
          <section aria-label="Pitch">
            <PitchBody state={pitch} title="Pitch for this visit" />
          </section>
          <CoachChat account={a} />
        </CCol>
        <CCol lg={5} className="d-flex flex-column gap-3">
          <CCard>
            <AccountMap a={a} peers={peers} />
            <MapNote a={a} />
          </CCard>
          <VisitsCard visits={visitList} onLog={() => setLogOpen(true)} />
          <PeersCard a={a} peers={peers} />
          <CCard>
            <CCardHeader>
              <strong>What the data says</strong>
              <div className="small text-body-secondary">The only facts the pitch and the coach may use</div>
            </CCardHeader>
            <CCardBody>
              <ul className="small mb-0 ps-3">{facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </CCardBody>
          </CCard>
        </CCol>
      </CRow>

      <WhyPanel
        open={why}
        onClose={() => setWhy(false)}
        title="ICP score"
        value={`${Math.round(a.icp.score)}/100 · ${a.icp.tier}-tier`}
        drivers={a.icp.reasons.length ? a.icp.reasons : top.map((p) => `${p.label} adds ${p.contribution.toFixed(1)} points`)}
        basedOn={[`biggest parts: ${top.map((p) => `${p.label.toLowerCase()} +${p.contribution.toFixed(1)}`).join(', ')}`, a.source]}
      />
      <LogVisitModal
        target={logOpen ? { id: a.id, name: a.name } : null}
        planId={placement?.planId ?? ''}
        rep={placement?.rep ?? null}
        onClose={() => setLogOpen(false)}
        onSaved={onSaved}
      />
    </>
  );
}

/** Where the restaurant sits in its city's default plan. */
function PlacementLine({ placement: p }: { placement: Placement | null }) {
  if (!p || p.rep === null) {
    return <p className="small text-body-secondary mb-3">Not in any rep’s territory in the default plan.</p>;
  }
  if (p.day !== null && p.seq !== null) {
    const day = DAY_NAMES[p.day - 1] ?? `day ${p.day}`;
    return (
      <div className="placement mb-3">
        <strong>On this week’s beat:</strong> stop {p.seq} on {day}{p.arrive ? ` at ${p.arrive}` : ''} for Rep {p.rep}.{' '}
        <Link href={`/beat/${p.rep}?plan=${p.planId}&day=${p.day}`}>Open Rep {p.rep}’s {day} →</Link>
      </div>
    );
  }
  return (
    <div className="placement muted mb-3">
      In Rep {p.rep}’s territory ({p.nReps}-rep plan), not on this week’s beat.{' '}
      <Link href={`/beat/${p.rep}?plan=${p.planId}`}>See Rep {p.rep}’s week →</Link>
    </div>
  );
}

function ScoreCard({ a, parts }: { a: AccountView; parts: ScorePart[] }) {
  const tech = parts.find((p) => p.tech)!;
  const { score, tier, fit } = a.icp;
  const gap = tier === 'A' ? `${(score - TIER_A).toFixed(1)} points above the A-tier line (${TIER_A}).`
    : tier === 'B' ? `${(TIER_A - score).toFixed(1)} points short of A-tier (${TIER_A}).`
    : `${(TIER_B - score).toFixed(1)} points short of B-tier (${TIER_B}).`;
  return (
    <CCard>
      <CCardHeader>
        <strong><Explain term="icp score">How the score of {score.toFixed(1)} is built</Explain></strong>
        <div className="small text-body-secondary">{TIER_LABEL[tier] ?? `${tier}-tier`}. {gap}</div>
      </CCardHeader>
      <CCardBody>
        <div className="small text-uppercase fw-semibold text-body-secondary mb-2">
          <Explain term="fit score">Business fit</Explain>: {fit.toFixed(1)} of 100, worth 75%
        </div>
        {parts.filter((p) => !p.tech).map((p) => <ScoreRow key={p.key} p={p} color={tierColor(tier)} />)}
        <div className="small text-uppercase fw-semibold text-body-secondary mt-3 mb-2">
          <Explain term="tech-readiness">Tech-readiness</Explain>: worth 25%
        </div>
        <ScoreRow p={tech} color="#7570b3" />
        <div className="small mt-3 pt-2 border-top">
          Business fit {fit.toFixed(1)} × 75% + {tech.label.toLowerCase()} {fmt1(tech.points)} × 25% = <strong>{score.toFixed(1)}</strong>
        </div>
        {a.icp.reasons.length > 0 && (
          <ul className="small mt-2 mb-0 ps-3">{a.icp.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        )}
        <div className="small text-body-secondary mt-2">
          Each part is first turned into 0–100 <Explain term="points">points</Explain>, then weighted. {MARKET_NOTE[a.market]}
        </div>
      </CCardBody>
    </CCard>
  );
}

function ScoreRow({ p, color }: { p: ScorePart; color: string }) {
  const pts = fmt1(p.points);
  return (
    <div className="mb-2">
      <div className="d-flex justify-content-between gap-2 small">
        <span>{p.label}</span>
        <span className="text-body-secondary text-nowrap">{pts} pts × {fmtWeight(p.weight)} = <strong className="text-body">+{(Math.round(p.contribution * 10 + 1e-9) / 10).toFixed(1)}</strong></span>
      </div>
      <div className="bar-track" role="img" aria-label={`${p.label}: ${pts} of 100 points`}>
        <div className="bar-fill" style={{ width: `${Math.min(100, Math.max(0, p.points))}%`, background: color }} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ coach */

interface Msg { role: 'rep' | 'coach'; text: string; mode?: string; reason?: string | null; blocked?: boolean }

function ReplyLabel({ m }: { m: Msg }) {
  if (m.mode === 'guard') {
    return m.reason === 'output_guard'
      ? <><CBadge color="danger">Withheld</CBadge> the AI’s answer failed the safety check</>
      : <><CBadge color="danger">Blocked</CBadge> before any AI ran: the question {REASON_LABEL[m.reason ?? ''] ?? 'breaks a rule'}</>;
  }
  if (m.mode === 'rules') return <><CBadge color="secondary">⚙ Rules-based</CBadge> built from the listing, no AI call</>;
  if (m.mode === 'cache') return <><CBadge color="info">AI · saved copy</CBadge> an earlier answer, already checked</>;
  if (m.mode === 'live') return <><CBadge color="info">AI</CBadge> Gemini, checked for invented facts</>;
  return <><CBadge color="secondary">Demo</CBadge> saved answer</>;
}

function CoachChat({ account }: { account: AccountView }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, busy]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true);
    setError('');
    setInput('');
    setMsgs((m) => [...m, { role: 'rep', text: question }]);
    try {
      const r = await fetch('/api/coach', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: account.id, message: question }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'The coach is unavailable right now.');
      setMsgs((m) => [...m, { role: 'coach', text: j.reply, mode: j.mode, reason: j.reason, blocked: j.blocked }]);
    } catch (e) {
      // Take the unanswered question back out of the log and give it back to the rep to retry.
      setMsgs((m) => m.slice(0, -1));
      setInput(question);
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <CCard>
      <CCardHeader>
        <strong><Explain term="ask the coach">Ask the coach</Explain></strong>
        <div className="small text-body-secondary">Questions about this restaurant before you walk in</div>
      </CCardHeader>
      <CCardBody>
        <div className="d-flex flex-wrap gap-2 mb-3" role="group" aria-label="Suggested questions">
          {COACH_SUGGESTIONS.map((s) => (
            <CButton key={s} size="sm" color="secondary" variant="outline" disabled={busy} onClick={() => void ask(s)}>{s}</CButton>
          ))}
          <CButton size="sm" color="danger" variant="ghost" disabled={busy} onClick={() => void ask(GUARD_DEMO)}>
            Try a blocked question
          </CButton>
        </div>
        <div ref={logRef} className="coach-log" aria-live="polite">
          {msgs.length === 0 && (
            <p className="small text-body-secondary mb-0">
              Ask about the opener, likely objections, pains to probe or the best first contact. Answers use only this restaurant’s listing.
            </p>
          )}
          {msgs.map((m, i) => m.role === 'rep' ? (
            <div key={i} className="coach-msg rep"><span className="visually-hidden">You asked: </span>{m.text}</div>
          ) : (
            <div key={i} className={`coach-msg coach${m.blocked ? ' blocked' : ''}`}>
              <div className="coach-meta small text-body-secondary mb-1"><ReplyLabel m={m} /></div>
              <div>{m.text}</div>
            </div>
          ))}
          {busy && <div className="coach-msg coach text-body-secondary">Thinking…</div>}
        </div>
        {error && <CAlert color="danger" className="py-2 mt-2 mb-0" role="alert">{error}</CAlert>}
        <form className="d-flex gap-2 mt-3" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
          <CFormInput
            aria-label="Your question for the coach"
            placeholder="e.g. What will the owner push back on?"
            maxLength={500}
            value={input}
            readOnly={busy}
            onChange={(e) => setInput(e.target.value)}
          />
          <CButton type="submit" color="primary" disabled={busy || !input.trim()}>Ask</CButton>
        </form>
        <div className="form-text">
          Questions aren’t saved. Asking for phone numbers, invented facts, stereotypes or discounts is blocked before any AI runs.
        </div>
      </CCardBody>
    </CCard>
  );
}

/* -------------------------------------------------------------- map, lists */

function AccountMap({ a, peers }: { a: AccountView; peers: PeerRow[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const api = useLeaflet(ref, [a.lat, a.lon], 15);
  useEffect(() => {
    if (!api) return;
    const { L, map } = api;
    const g = L.layerGroup().addTo(map);
    const icon = (cls: string, bg: string, label: string) =>
      L.divIcon({ className: cls, html: `<span style="background:${bg}">${label}</span>`, iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -12] });
    const pts: [number, number][] = [[a.lat, a.lon]];

    for (const p of peers) {
      pts.push([p.lat, p.lon]);
      L.circleMarker([p.lat, p.lon], {
        radius: 6, color: '#fff', weight: 1.5, fillColor: tierColor(p.tier), fillOpacity: 0.9,
        dashArray: p.quality === 'approximate' ? '2 2' : undefined,
      })
        .bindPopup(`<b>${esc(p.name)}</b><br/>${esc(p.tier)}-tier · ${Math.round(p.score)}/100<br/><small>${esc(p.quality)} pin</small><br/><a href="/account/${esc(p.id)}">Open account →</a>`)
        .addTo(g);
    }
    // In Bangalore, show where the approximate pin was before the address was matched to its street.
    if (a.positionQuality === 'street-matched' && a.approx) {
      pts.push([a.approx.lat, a.approx.lon]);
      L.polyline([[a.approx.lat, a.approx.lon], [a.lat, a.lon]], { color: '#6b7280', weight: 1.5, dashArray: '4 4' }).addTo(g);
      L.marker([a.approx.lat, a.approx.lon], { icon: icon('stop-pin approx', '#9aa1ab', '≈'), title: 'Approximate pin before street matching', alt: 'Approximate pin before street matching' })
        .bindPopup('<b>Approximate pin</b><br/><small>Where the restaurant would sit with the locality alone.</small>')
        .addTo(g);
    }
    L.marker([a.lat, a.lon], {
      icon: icon(`stop-pin${a.positionQuality === 'approximate' ? ' approx' : ''}`, tierColor(a.icp.tier), a.icp.tier),
      title: a.name, alt: a.name, zIndexOffset: 1000,
    })
      .bindPopup(`<b>${esc(a.name)}</b><br/><small>${esc(a.positionQuality)} pin</small><br/><a href="${osmPin(a.lat, a.lon)}" target="_blank" rel="noreferrer">Open in OpenStreetMap ↗</a>`)
      .addTo(g);

    // Extra room at the bottom so no pin hides under the attribution bar.
    if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [28, 28], paddingBottomRight: [28, 44], maxZoom: 16 });
    else map.setView([a.lat, a.lon], 16);
    return () => { g.remove(); };
  }, [api, a, peers]);
  return <div ref={ref} className="map-box xs" role="region" aria-label={`Map of ${a.name} and its best-scoring neighbours`} />;
}

function MapNote({ a }: { a: AccountView }) {
  const moved = a.positionQuality === 'street-matched' && a.approx ? haversineKm(a, a.approx) : null;
  return (
    <div className="small text-body-secondary px-3 py-2 border-top">
      Big pin: this restaurant ({a.positionQuality}). Dots: best-scoring neighbours.
      {a.market === 'blr' && ' A dashed ring means an approximate pin.'}
      {moved !== null && <> Street matching moved this pin {fmtDist(moved)} from its approximate spot (≈).</>}
    </div>
  );
}

function VisitsCard({ visits, onLog }: { visits: VisitRow[]; onLog: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? visits : visits.slice(0, 5);
  return (
    <CCard>
      <CCardHeader className="d-flex align-items-center gap-2">
        <strong>Visits</strong>
        <span className="small text-body-secondary">{visits.length ? `${visits.length} logged` : 'none yet'}</span>
        <CButton size="sm" color="primary" variant="outline" className="ms-auto" onClick={onLog}>Log visit</CButton>
      </CCardHeader>
      <CCardBody>
        {visits.length === 0 ? (
          <p className="small text-body-secondary mb-0">No visits yet. Log one after you’ve been in.</p>
        ) : (
          <ul className="list-unstyled mb-0">
            {shown.map((v) => (
              <li key={v.id} className="mb-2">
                <div className="small">
                  <strong>{fmtDay(v.visited_on)}</strong> · {outcomeLabel(v.outcome)}{v.rep ? ` · Rep ${v.rep}` : ''}
                  {v.simulated ? <span className="text-body-secondary"> (simulated demo history)</span> : null}
                </div>
                {v.next_step && <div className="small">Next: {v.next_step}</div>}
                {v.note && !(v.simulated && /^simulated demo history\.?$/i.test(v.note)) && <div className="small text-body-secondary">{v.note}</div>}
              </li>
            ))}
          </ul>
        )}
        {visits.length > 5 && (
          <CButton size="sm" color="link" className="px-0" onClick={() => setAll((x) => !x)}>
            {all ? 'Show fewer' : `Show all ${visits.length}`}
          </CButton>
        )}
      </CCardBody>
    </CCard>
  );
}

function PeersCard({ a, peers }: { a: AccountView; peers: PeerRow[] }) {
  const anyApprox = a.positionQuality === 'approximate' || peers.some((p) => p.quality === 'approximate');
  return (
    <CCard>
      <CCardHeader>
        <strong>Best-scoring neighbours</strong>
        <div className="small text-body-secondary">{a.market === 'blr' ? `In ${a.locality}` : 'Within about 2 km'}: worth a stop on the same trip</div>
      </CCardHeader>
      {peers.length === 0 ? (
        <CCardBody><p className="small text-body-secondary mb-0">No other scored restaurants nearby.</p></CCardBody>
      ) : (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr>
                <th scope="col" className="ps-3">Restaurant</th>
                <th scope="col">Tier</th>
                <th scope="col" className="text-end pe-3">Distance</th>
              </tr>
            </thead>
            <tbody>
              {peers.map((p) => {
                const rough = a.positionQuality === 'approximate' || p.quality === 'approximate';
                return (
                  <tr key={p.id}>
                    <td className="ps-3">
                      <Link href={`/account/${p.id}`}>{p.name}</Link>
                      <div className="small text-body-secondary">{p.segment}</div>
                    </td>
                    <td><span className="badge" style={{ background: tierColor(p.tier) }}>{p.tier} · {Math.round(p.score)}</span></td>
                    <td className="text-end pe-3 text-nowrap">{rough ? '≈ ' : ''}{fmtDist(p.km)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {anyApprox && <div className="small text-body-secondary px-3 py-2">≈ straight-line distance using an approximate pin, so treat it as rough.</div>}
        </div>
      )}
    </CCard>
  );
}
