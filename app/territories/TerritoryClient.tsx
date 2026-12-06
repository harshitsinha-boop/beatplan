'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CAlert, CBadge, CButton, CButtonGroup, CCard, CCardBody, CCol, CFormCheck, CFormLabel, CFormRange, CFormSelect, CRow, CSpinner } from '@coreui/react';
import type * as Leaflet from 'leaflet';
import type { PlannerData } from '@/lib/queries';
import type { PlanMeta } from '@/lib/custom-plan';
import { SEGMENTS, convexHull, repColor } from '@/lib/domain';
import { balancedTerritories, planFromAssignment, type TerritoryPlan, type Unit } from '@/lib/plan/territory';
import { seedOf } from '@/lib/plan/build';
import { mean } from '@/lib/plan/geo';
import { esc, useLeaflet } from '@/components/useLeaflet';
import { ChartCard } from '@/components/ChartCard';
import { KpiCard } from '@/components/KpiCard';
import { Explain } from '@/components/ExplainTooltip';
import { WhyPanel } from '@/components/WhyPanel';
import { EmptyState } from '@/components/EmptyState';
import { DataNoteBanner } from '@/components/DataNoteBanner';

const fmt = (x: number) => Math.round(x).toLocaleString('en-IN');
const pct1 = (x: number) => `${(x * 100).toFixed(1)}%`;
const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 100))}%`;

interface SaveResult { planId: string; n: number; cv: number; visits: number; kmPerDay: number; randomKmPerDay: number; sig: string }

export function TerritoryClient(props: { data: PlannerData | null; initialN: number; ns: number[]; custom: PlanMeta | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!props.data) {
    return (
      <CCard><CCardBody>
        <EmptyState title="No data loaded yet" text="Load the scored restaurants and precomputed territories first." actionLabel="Load demo data" busy={busy}
          onAction={async () => { setBusy(true); await fetch('/api/demo/load', { method: 'POST' }); setBusy(false); router.refresh(); }} />
      </CCardBody></CCard>
    );
  }
  return <Planner {...props} data={props.data} />;
}

function Planner({ data, initialN, ns, custom }: { data: PlannerData; initialN: number; ns: number[]; custom: PlanMeta | null }) {
  const [n, setN] = useState(initialN);
  const [segs, setSegs] = useState<boolean[]>(() => SEGMENTS.map(() => true));
  const [tiers, setTiers] = useState<'AB' | 'A'>('AB');
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [why, setWhy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<SaveResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const focusDefault = tiers === 'AB' && segs.every(Boolean);

  // Potential and A/B counts per locality under the current focus.
  const stats = useMemo(() => {
    const tierSet = tiers === 'A' ? ['A'] : ['A', 'B'];
    const m = new Map<string, { p: number; a: number; b: number }>();
    for (const c of data.cells) {
      if (c.s < 0 || !segs[c.s] || !tierSet.includes(c.t)) continue;
      const x = m.get(c.l) ?? { p: 0, a: 0, b: 0 };
      x.p += c.p;
      if (c.t === 'A') x.a += c.n; else x.b += c.n;
      m.set(c.l, x);
    }
    return m;
  }, [data.cells, segs, tiers]);

  const units: (Unit & { name: string })[] = useMemo(
    () => data.localities.map((l) => ({ id: l.id, name: l.name, lat: l.lat, lon: l.lon, potential: +(stats.get(l.id)?.p ?? 0).toFixed(1) })),
    [data.localities, stats],
  );

  // The solver's split: precomputed for the default focus, recomputed in the browser otherwise (same code).
  const base: TerritoryPlan = useMemo(() => {
    const pre = data.plans[`blr-${n}`];
    if (focusDefault && pre) return planFromAssignment(units, pre, n);
    return balancedTerritories(units, n, { seed: seedOf(`blr-${n}`) % 100000 });
  }, [units, n, focusDefault, data.plans]);

  const naive = useMemo(() => {
    const pre = data.plans[`blr-${n}-naive`];
    return pre ? planFromAssignment(units, pre, n, 'naive') : null;
  }, [units, n, data.plans]);

  useEffect(() => { setEdits({}); setSaved(null); setError(null); }, [n, tiers, segs]);

  const assignment = useMemo(() => ({ ...base.assignment, ...edits }), [base, edits]);
  const plan = useMemo(() => planFromAssignment(units, assignment, n), [units, assignment, n]);
  const moved = Object.keys(edits).filter((id) => edits[id] !== base.assignment[id]).length;
  const sig = JSON.stringify({ n, tiers, segs, assignment });

  const repRows = plan.reps.map((r) => {
    const mine = units.filter((u) => assignment[u.id] === r.rep);
    return { ...r, a: mine.reduce((s, u) => s + (stats.get(u.id)?.a ?? 0), 0), b: mine.reduce((s, u) => s + (stats.get(u.id)?.b ?? 0), 0) };
  });
  const avgPot = mean(plan.reps.map((r) => r.potential));
  const total = units.reduce((s, u) => s + u.potential, 0);
  const beatPlanId = focusDefault && moved === 0 ? `blr-${n}` : saved && saved.sig === sig ? 'blr-custom' : null;

  /* ------------------------------------------------------------------ map */
  const mapRef = useRef<HTMLDivElement>(null);
  const api = useLeaflet(mapRef, [12.955, 77.62], 11);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  useEffect(() => {
    if (!api) return;
    const { L, map } = api;
    layer.current?.remove();
    const g = L.layerGroup();
    const maxP = Math.max(1, ...units.map((u) => u.potential));
    for (const r of plan.reps) {
      const pts = units.filter((u) => assignment[u.id] === r.rep).map((u) => [u.lat, u.lon] as [number, number]);
      if (pts.length >= 3) L.polygon(convexHull(pts), { color: repColor(r.rep), weight: 2, fillOpacity: 0.08, interactive: false }).addTo(g);
    }
    for (const u of units) {
      const rep = assignment[u.id];
      const isSel = u.id === selected;
      const isMoved = edits[u.id] !== undefined && edits[u.id] !== base.assignment[u.id];
      const m = L.circleMarker([u.lat, u.lon], {
        radius: 4 + 14 * Math.sqrt(u.potential / maxP),
        color: isSel ? '#111' : isMoved ? '#ffffff' : repColor(rep),
        weight: isSel ? 3 : isMoved ? 2.5 : 1,
        dashArray: isMoved ? '3 2' : undefined,
        fillColor: repColor(rep),
        fillOpacity: u.potential > 0 ? 0.75 : 0.2,
      });
      m.bindTooltip(`${esc(u.name)} · Rep ${rep} · potential ${fmt(u.potential)}${isMoved ? ' · moved by you' : ''}`);
      m.on('click', () => setSelected(u.id));
      m.addTo(g);
    }
    for (const r of plan.reps) {
      const anchor = units.find((u) => u.id === r.anchorId);
      if (!anchor) continue;
      L.marker([anchor.lat, anchor.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'rep-pin', html: `<span style="background:${repColor(r.rep)}">${r.rep}</span>`, iconSize: [22, 22] }) }).addTo(g);
    }
    g.addTo(map);
    layer.current = g;
  }, [api, units, plan, assignment, selected, edits, base]);

  /* ---------------------------------------------------------------- save */
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/plans', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ n, assignment, tiers, moved, segments: focusDefault ? null : SEGMENTS.filter((_, i) => segs[i]) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Could not save the plan');
      setSaved({ ...j, sig });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  /* ----------------------------------------------------------------- why */
  const sorted = [...plan.reps].sort((a, b) => b.potential - a.potential);
  const top = sorted[0];
  const bottom = sorted[sorted.length - 1];
  const hot = [...units].sort((a, b) => b.potential - a.potential).slice(0, 3);
  const hotShare = total ? hot.reduce((s, u) => s + u.potential, 0) / total : 0;
  const drivers = [
    `Rep ${top.rep} has the most potential (${fmt(top.potential)}, ${signed(top.potential / avgPot - 1)} vs the average) and Rep ${bottom.rep} the least (${fmt(bottom.potential)}, ${signed(bottom.potential / avgPot - 1)}).`,
    `Good restaurants cluster: ${hot.map((u) => u.name).join(', ')} alone hold ${Math.round(hotShare * 100)}% of all potential, so a split by distance alone ends up at ${naive ? pct1(naive.cv) : '–'} CV.`,
    moved
      ? `You moved ${moved} area${moved === 1 ? '' : 's'} by hand: CV is ${pct1(plan.cv)} now vs ${pct1(base.cv)} for the solver’s split.`
      : naive && plan.compactnessKm > naive.compactnessKm + 0.05
        ? `The solver moves whole localities between neighbouring reps until potential evens out. That costs a little compactness: ${plan.compactnessKm.toFixed(1)} km average distance to the territory centre vs ${naive.compactnessKm.toFixed(1)} km for the naive split.`
        : `The solver moves whole localities between neighbouring reps until potential evens out, keeping each territory compact (${plan.compactnessKm.toFixed(1)} km average distance to its centre vs ${naive ? naive.compactnessKm.toFixed(1) : '–'} km for the naive split).`,
  ];
  const focusLabel = `${tiers === 'A' ? 'A-tier' : 'A- and B-tier'} restaurants, ${segs.every(Boolean) ? 'all segments' : SEGMENTS.filter((_, i) => segs[i]).join(', ')}`;
  const sel = selected ? units.find((u) => u.id === selected) : null;

  const chartData = {
    labels: sorted.map((_, i) => (i === 0 ? 'Largest' : i === sorted.length - 1 ? 'Smallest' : `#${i + 1}`)),
    datasets: [
      { label: moved ? 'Your plan' : 'Balanced plan', data: sorted.map((r) => Math.round(r.potential)), backgroundColor: '#321fdb' },
      ...(naive ? [{ label: 'Naive geographic split', data: [...naive.reps].sort((a, b) => b.potential - a.potential).map((r) => Math.round(r.potential)), backgroundColor: '#9aa1ab' }] : []),
    ],
  };

  return (
    <>
      <DataNoteBanner />
      <div className="d-flex justify-content-between align-items-end flex-wrap gap-2 mb-3">
        <div>
          <h1 className="h3 mb-1">Territory planner</h1>
          <div className="text-body-secondary">
            Split Bangalore’s {units.length} localities between {n} reps so each gets a fair share of <Explain term="potential">potential</Explain>, not just a fair share of the map.
          </div>
        </div>
        {custom && (
          <div className="small text-body-secondary text-end">
            Last saved custom plan: {custom.n} reps, {custom.tiers === 'A' ? 'A-tier' : 'A+B'}{custom.segments.length ? `, ${custom.segments.join(', ')}` : ''} · CV {pct1(custom.cv)}
            <br /><Link href="/beat/1?plan=blr-custom">Open its beat plans →</Link>
          </div>
        )}
      </div>

      <CCard className="mb-3">
        <CCardBody>
          <CRow className="g-3 align-items-end">
            <CCol md={4}>
              <CFormLabel htmlFor="reps" className="fw-semibold mb-1">Reps: {n}</CFormLabel>
              <CFormRange id="reps" min={Math.min(...ns)} max={Math.max(...ns)} step={1} value={n} onChange={(e) => setN(Number(e.target.value))} aria-valuetext={`${n} reps`} />
            </CCol>
            <CCol md={3}>
              <div className="fw-semibold mb-1 small">What counts as potential</div>
              <CButtonGroup size="sm" role="group" aria-label="Tiers that count as potential">
                <CButton color="primary" variant={tiers === 'AB' ? undefined : 'outline'} onClick={() => setTiers('AB')}>A + B tier</CButton>
                <CButton color="primary" variant={tiers === 'A' ? undefined : 'outline'} onClick={() => setTiers('A')}>A tier only</CButton>
              </CButtonGroup>
            </CCol>
            <CCol md={5}>
              <div className="fw-semibold mb-1 small">Segments your product sells to</div>
              <div role="group" aria-label="Segments that count">
                {SEGMENTS.map((s, i) => (
                  <CFormCheck key={s} inline id={`seg-${i}`} label={s} checked={segs[i]}
                    onChange={(e) => { const next = [...segs]; next[i] = e.target.checked; if (next.some(Boolean)) setSegs(next); }} />
                ))}
              </div>
            </CCol>
          </CRow>
          <div className="small text-body-secondary mt-2">
            {focusDefault ? 'Showing the precomputed plan for this team size.' : 'Focus changed: the split is recomputed in your browser with the same code as the offline planner.'}{' '}
            Click an area on the map (or pick it below) to move it to another rep.
          </div>
        </CCardBody>
      </CCard>

      <CRow className="g-3 mb-3">
        <CCol sm={6} lg={3} className="position-relative">
          <KpiCard label="Balance (CV)" term="balance cv" value={pct1(plan.cv)} sub={`naive split ${naive ? pct1(naive.cv) : '–'} · target under 15%`} tone={plan.cv < 0.15 ? 'success' : 'warning'} />
          <CButton size="sm" color="primary" variant="outline" className="position-absolute" style={{ top: '0.75rem', right: '1.25rem' }} onClick={() => setWhy(true)} aria-label={`Why is the balance ${pct1(plan.cv)}?`}>Why?</CButton>
        </CCol>
        <CCol sm={6} lg={3}><KpiCard label="Potential per rep" term="potential" value={fmt(avgPot)} sub={`${focusLabel}`} /></CCol>
        <CCol sm={6} lg={3}><KpiCard label="Largest vs smallest" value={`${signed(top.potential / avgPot - 1)} / ${signed(bottom.potential / avgPot - 1)}`} sub="territory potential vs the average" tone="info" /></CCol>
        <CCol sm={6} lg={3}><KpiCard label="Compactness" term="compactness" value={`${plan.compactnessKm.toFixed(1)} km`} sub={`average distance to the territory centre (naive: ${naive ? naive.compactnessKm.toFixed(1) : '–'} km)`} tone="warning" /></CCol>
      </CRow>

      <CRow className="g-3 mb-3">
        <CCol lg={7}>
          <CCard className="h-100">
            <CCardBody>
              <div ref={mapRef} className="map-box" role="region" aria-label={`Map of ${n} rep territories in Bangalore`} />
              <div className="small text-body-secondary mt-2">Circle size = potential; colour = rep; numbered pins = each rep’s start area. Dashed white ring = an area you moved.</div>
            </CCardBody>
          </CCard>
        </CCol>
        <CCol lg={5}>
          <CCard className="mb-3">
            <CCardBody>
              <h2 className="h6">Move an area</h2>
              <CFormSelect aria-label="Pick an area" value={selected ?? ''} onChange={(e) => setSelected(e.target.value || null)} className="mb-2">
                <option value="">Pick an area…</option>
                {[...units].sort((a, b) => a.name.localeCompare(b.name)).map((u) => <option key={u.id} value={u.id}>{u.name} (Rep {assignment[u.id]})</option>)}
              </CFormSelect>
              {sel ? (
                <>
                  <div className="small mb-2">
                    <b>{sel.name}</b>: potential {fmt(sel.potential)} · {fmt(stats.get(sel.id)?.a ?? 0)} A-tier{tiers === 'AB' ? ` · ${fmt(stats.get(sel.id)?.b ?? 0)} B-tier` : ''} · now Rep {assignment[sel.id]}
                  </div>
                  <div className="d-flex gap-2 align-items-center">
                    <CFormSelect size="sm" aria-label={`Move ${sel.name} to rep`} value={assignment[sel.id]} onChange={(e) => setEdits({ ...edits, [sel.id]: Number(e.target.value) })} style={{ maxWidth: 180 }}>
                      {plan.reps.map((r) => <option key={r.rep} value={r.rep}>Move to Rep {r.rep}</option>)}
                    </CFormSelect>
                    {edits[sel.id] !== undefined && edits[sel.id] !== base.assignment[sel.id] && (
                      <CButton size="sm" color="secondary" variant="ghost" onClick={() => { const next = { ...edits }; delete next[sel.id]; setEdits(next); }}>Undo</CButton>
                    )}
                  </div>
                </>
              ) : <div className="small text-body-secondary">Moving an area updates the balance, chart and table at once.</div>}
              {moved > 0 && <CButton size="sm" color="link" className="px-0 mt-2" onClick={() => setEdits({})}>Undo all {moved} move{moved === 1 ? '' : 's'}</CButton>}
            </CCardBody>
          </CCard>
          <ChartCard title="Potential per territory, largest to smallest" subtitle="Flat bars = a fair split. Grey = the naive split of the same areas." data={chartData} height={220}
            options={{ plugins: { legend: { display: true, position: 'bottom' } } }} />
        </CCol>
      </CRow>

      <CCard className="mb-3">
        <CCardBody>
          <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
            <h2 className="h5 mb-0">Reps and their territories</h2>
            <div className="text-end">
              <CButton color="primary" onClick={save} disabled={saving}>{saving ? <><CSpinner size="sm" className="me-2" />Building beats…</> : 'Use this plan'}</CButton>
              <div className="small text-body-secondary mt-1" style={{ maxWidth: 360 }}>Saves it as the custom plan and builds every rep’s Monday–Friday beats. Replaces the previous custom plan (one per demo).</div>
            </div>
          </div>
          {error && <CAlert color="danger" className="py-2">{error}</CAlert>}
          {saved && saved.sig === sig && (
            <CAlert color="success" className="py-2">
              Saved: {saved.n} reps, {fmt(saved.visits)} visits planned this week, {saved.kmPerDay.toFixed(1)} km a day per rep vs {saved.randomKmPerDay.toFixed(1)} km in random order (<Explain term="estimated">estimated</Explain>).{' '}
              <Link href="/beat/1?plan=blr-custom">Open Rep 1’s beat →</Link>
            </CAlert>
          )}
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr><th>Rep</th><th>Starts at</th><th className="text-end">Areas</th><th className="text-end">A-tier</th>{tiers === 'AB' && <th className="text-end">B-tier</th>}<th className="text-end"><Explain term="potential">Potential</Explain></th><th className="text-end">vs average</th><th>Beat plan</th></tr>
              </thead>
              <tbody>
                {repRows.map((r) => (
                  <tr key={r.rep}>
                    <td><span className="tier-dot me-1" style={{ background: repColor(r.rep) }} />Rep {r.rep}</td>
                    <td>{r.anchorName}</td>
                    <td className="text-end">{r.units}</td>
                    <td className="text-end">{fmt(r.a)}</td>
                    {tiers === 'AB' && <td className="text-end">{fmt(r.b)}</td>}
                    <td className="text-end">{fmt(r.potential)}</td>
                    <td className="text-end"><CBadge color={Math.abs(r.potential / avgPot - 1) <= 0.1 ? 'success' : 'warning'}>{signed(r.potential / avgPot - 1)}</CBadge></td>
                    <td>{beatPlanId ? <Link href={`/beat/${r.rep}?plan=${beatPlanId}`}>Open week →</Link> : <span className="small text-body-secondary">use this plan first</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CCardBody>
      </CCard>

      <WhyPanel open={why} onClose={() => setWhy(false)} title="territory balance" value={`CV ${pct1(plan.cv)}`} drivers={drivers}
        basedOn={[`${units.length} Bangalore localities`, focusLabel, naive ? `naive split ${pct1(naive.cv)}` : '']} />
    </>
  );
}
