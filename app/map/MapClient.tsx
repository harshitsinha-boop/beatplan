'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CBadge, CButton, CButtonGroup, CCard, CCardBody, CCol, CFormCheck, CFormSelect, CFormSwitch, CRow } from '@coreui/react';
import type * as Leaflet from 'leaflet';
import { CITIES, cityByKey } from '@/lib/plan/cities';
import { BAND_LABEL, SEGMENTS, TIER_COLOR, convexHull, repColor } from '@/lib/domain';
import { DAY_NAMES } from '@/lib/plan/beats';
import type { MapPayload } from '@/lib/queries';
import { esc, useLeaflet } from '@/components/useLeaflet';
import { Explain } from '@/components/ExplainTooltip';
import { DataNoteBanner } from '@/components/DataNoteBanner';
import { Skeleton } from '@/components/Skeleton';
import { EmptyState } from '@/components/EmptyState';

interface MarketLite { city: string; total: number; a: number; source: string }
const fmt = (n: number) => n.toLocaleString('en-IN');

export function MapClient({ initialCity, markets }: { initialCity: string; markets: MarketLite[] }) {
  const [city, setCity] = useState(initialCity);
  const [data, setData] = useState<MapPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [seg, setSeg] = useState(-1);
  const [tiers, setTiers] = useState<Record<string, boolean>>({ A: true, B: true, C: true });
  const [chain, setChain] = useState<'all' | 'chain' | 'indie'>('all');
  const [band, setBand] = useState(-1);
  const [showTerr, setShowTerr] = useState(true);
  const [showRoutes, setShowRoutes] = useState(false);
  const conf = cityByKey(city)!;

  const box = useRef<HTMLDivElement>(null);
  const api = useLeaflet(box, conf.centre, conf.zoom);
  const layers = useRef<{ pts?: Leaflet.LayerGroup; terr?: Leaflet.LayerGroup; routes?: Leaflet.LayerGroup }>({});

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    fetch(`/api/map?city=${city}`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? 'Could not load the map'); return j as MapPayload; })
      .then((j) => { if (alive) { setData(j); setLoading(false); } })
      .catch((e) => { if (alive) { setError((e as Error).message); setLoading(false); } });
    window.history.replaceState(null, '', city === 'blr' ? '/map' : `/map?city=${city}`);
    setSeg(-1); setBand(-1); setChain('all');
    return () => { alive = false; };
  }, [city]);

  useEffect(() => { if (api) api.map.setView(conf.centre, conf.zoom); }, [api, conf]);

  const visible = useMemo(() => {
    if (!data) return [] as number[];
    const out: number[] = [];
    for (let i = 0; i < data.n; i++) {
      if (!tiers[data.tier[i]]) continue;
      if (seg >= 0 && data.seg[i] !== seg) continue;
      if (chain === 'chain' && data.chain[i] !== '1') continue;
      if (chain === 'indie' && data.chain[i] !== '0') continue;
      if (band >= 0 && data.band[i] !== band) continue;
      out.push(i);
    }
    return out;
  }, [data, tiers, seg, chain, band]);

  const counts = useMemo(() => {
    const c = { A: 0, B: 0, C: 0, s: 0, a: 0 };
    if (!data) return c;
    for (const i of visible) { c[data.tier[i] as 'A' | 'B' | 'C']++; if (data.q[i] === 's') c.s++; if (data.q[i] === 'a') c.a++; }
    return c;
  }, [data, visible]);

  // Restaurants
  useEffect(() => {
    if (!api || !data || data.key !== city) return;
    const { L, map } = api;
    layers.current.pts?.remove();
    const g = L.layerGroup();
    const renderer = L.canvas({ padding: 0.3 });
    for (const i of visible) {
      const t = data.tier[i];
      const approx = data.q[i] === 'a';
      const m = L.circleMarker([data.lat[i], data.lon[i]], {
        renderer,
        radius: t === 'A' ? 4.5 : t === 'B' ? 3.5 : 2.5,
        color: approx ? TIER_COLOR[t] : '#ffffff',
        weight: approx ? 1.2 : 0.6,
        fillColor: TIER_COLOR[t],
        fillOpacity: approx ? 0.25 : t === 'C' ? 0.55 : 0.9,
        dashArray: approx ? '2 2' : undefined,
      });
      m.bindPopup(() => {
        const q = data.q[i] === 's' ? 'street-matched position' : data.q[i] === 'a' ? 'approximate position (locality only)' : 'position from the source data';
        return `<div style="min-width:180px"><b>${esc(data.names[i])}</b><br/>${t}-tier · score ${data.score[i].toFixed(0)}/100<br/>${esc(SEGMENTS[data.seg[i]])}${data.chain[i] === '1' ? ' · chain' : ''}<br/><small>${q}</small><br/><a href="/account/${data.ids[i]}">Open account →</a></div>`;
      });
      g.addLayer(m);
    }
    g.addTo(map);
    layers.current.pts = g;
  }, [api, data, visible, city]);

  // Territories
  useEffect(() => {
    if (!api) return;
    layers.current.terr?.remove();
    if (!data?.plan || !showTerr) return;
    const { L, map } = api;
    const g = L.layerGroup();
    for (const r of data.plan.reps) {
      const pts = data.plan.units.filter((u) => u.rep === r.rep).map((u) => [u.lat, u.lon] as [number, number]);
      const hull = convexHull(pts);
      const shape = hull.length >= 3 ? L.polygon(hull, { color: repColor(r.rep), weight: 2, fillOpacity: 0.07 }) : L.circle(pts[0] ?? [0, 0], { radius: 900, color: repColor(r.rep), weight: 2, fillOpacity: 0.07 });
      shape.bindTooltip(`Rep ${r.rep} · ${r.units} areas · ${fmt(r.nA)} A-tier · potential ${fmt(Math.round(r.potential))}`, { sticky: true });
      g.addLayer(shape);
      g.addLayer(L.marker([r.anchorLat, r.anchorLon], { title: `Rep ${r.rep} starts at ${r.anchor}`, alt: `Rep ${r.rep}`, icon: L.divIcon({ className: 'rep-pin', html: `<span style="background:${repColor(r.rep)}">${r.rep}</span>`, iconSize: [22, 22] }) }).bindTooltip(`Rep ${r.rep} starts at ${r.anchor}`));
    }
    g.addTo(map);
    layers.current.terr = g;
  }, [api, data, showTerr]);

  // This week's routes
  useEffect(() => {
    if (!api) return;
    layers.current.routes?.remove();
    if (!data?.routes?.length || !showRoutes) return;
    const { L, map } = api;
    const g = L.layerGroup();
    for (const r of data.routes) {
      g.addLayer(L.polyline(r.pts, { color: repColor(r.rep), weight: 3, opacity: 0.85, dashArray: r.source === 'estimated' ? '6 5' : undefined })
        .bindTooltip(`Rep ${r.rep} · ${DAY_NAMES[r.day - 1]} · ${r.source === 'ors' ? 'road network (ORS)' : 'estimated (straight legs)'}`, { sticky: true }));
    }
    g.addTo(map);
    layers.current.routes = g;
  }, [api, data, showRoutes]);

  const hotspots = useMemo(() => (data?.plan ? [...data.plan.units].sort((a, b) => b.nA - a.nA).slice(0, 6) : []), [data]);
  const bands = BAND_LABEL[conf.market === 'osm' ? 'osm' : conf.market];
  const market = markets.find((m) => m.city === conf.city);

  return (
    <>
      <DataNoteBanner />
      <div className="d-flex flex-wrap align-items-end gap-2 mb-3">
        <div className="me-auto">
          <h1 className="h3 mb-0">Market map</h1>
          <p className="text-body-secondary mb-0">Every restaurant, coloured by <Explain term="tier">tier</Explain>, with rep <Explain term="territory">territories</Explain> and this week’s routes.</p>
        </div>
        <CButtonGroup role="group" aria-label="Choose a city" className="flex-wrap" data-tour="city-switcher">
          {CITIES.map((c) => (
            <CButton key={c.key} color="primary" variant={c.key === city ? undefined : 'outline'} size="sm" onClick={() => setCity(c.key)} aria-pressed={c.key === city}>{c.short}</CButton>
          ))}
        </CButtonGroup>
      </div>

      <CRow className="g-3">
        <CCol lg={9}>
          <CCard>
            <CCardBody className="p-2">
              <div className="d-flex flex-wrap gap-2 align-items-center px-1 pb-2 map-filters">
                <CFormSelect size="sm" aria-label="Filter by segment" value={seg} onChange={(e) => setSeg(Number(e.target.value))} style={{ maxWidth: 210 }}>
                  <option value={-1}>All segments</option>
                  {SEGMENTS.map((s, i) => <option key={s} value={i}>{s}</option>)}
                </CFormSelect>
                <CFormSelect size="sm" aria-label="Filter by chain or independent" value={chain} onChange={(e) => setChain(e.target.value as typeof chain)} style={{ maxWidth: 170 }}>
                  <option value="all">Chains + independents</option>
                  <option value="chain">Chains only</option>
                  <option value="indie">Independents only</option>
                </CFormSelect>
                <CFormSelect size="sm" aria-label="Filter by price band" value={band} onChange={(e) => setBand(Number(e.target.value))} style={{ maxWidth: 210 }} disabled={conf.market === 'osm'} title={conf.market === 'osm' ? 'OpenStreetMap has no price data' : undefined}>
                  <option value={-1}>{conf.market === 'osm' ? 'No price data in OSM' : 'All price bands'}</option>
                  {conf.market !== 'osm' && bands.map((b, i) => <option key={b} value={i}>{b}</option>)}
                </CFormSelect>
                <div className="d-flex gap-2 align-items-center" role="group" aria-label="Tiers to show">
                  {(['A', 'B', 'C'] as const).map((t) => (
                    <CFormCheck key={t} inline id={`tier-${t}`} aria-label={`Show ${t}-tier restaurants`} label={<span><span className="tier-dot" style={{ background: TIER_COLOR[t] }} />{t}</span>} checked={tiers[t]} onChange={(e) => setTiers({ ...tiers, [t]: e.target.checked })} />
                  ))}
                </div>
                <CFormSwitch className="mb-0" id="show-terr" label="Territories" checked={showTerr} onChange={(e) => setShowTerr(e.target.checked)} />
                <CFormSwitch className="mb-0" id="show-routes" label="This week’s routes" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} disabled={!data?.routes?.length} />
              </div>
              <div className="position-relative">
                <div ref={box} className="map-box" role="region" aria-label={`Map of restaurants in ${conf.city}`} />
                {loading && <div className="map-overlay"><Skeleton lines={3} /></div>}
                {error && !loading && (
                  <div className="map-overlay"><EmptyState title="The map data isn't loaded" text={error} actionLabel="Load demo data" href="/?load=1" /></div>
                )}
              </div>
              <div className="d-flex flex-wrap gap-3 small text-body-secondary px-1 pt-2" aria-live="polite">
                {data && <span>Showing <b>{fmt(visible.length)}</b> of {fmt(data.n)} restaurants · A {fmt(counts.A)} · B {fmt(counts.B)} · C {fmt(counts.C)}</span>}
                {conf.key === 'blr' && data && (
                  <span><span className="legend-dot solid" /> <Explain term="street-matched">street-matched</Explain> {fmt(counts.s)} · <span className="legend-dot ring" /> <Explain term="approximate">approximate</Explain> {fmt(counts.a)}</span>
                )}
                {conf.key !== 'blr' && <span>Positions come with the source data ({market?.source ?? conf.market}).</span>}
                {showRoutes && <span>Dashed route = <Explain term="estimated">estimated</Explain>; solid = <Explain term="road network">road network</Explain>.</span>}
              </div>
            </CCardBody>
          </CCard>
        </CCol>
        <CCol lg={3}>
          <CCard className="mb-3">
            <CCardBody>
              <h2 className="h6 text-uppercase text-body-secondary mb-2">{conf.city} at a glance</h2>
              {market ? (
                <>
                  <div className="fs-4 fw-semibold">{fmt(market.total)} <span className="fs-6 fw-normal text-body-secondary">restaurants</span></div>
                  <div><CBadge style={{ background: TIER_COLOR.A }}>{fmt(market.a)} A-tier</CBadge> <span className="small text-body-secondary">visit first</span></div>
                  <div className="small text-body-secondary mt-2">Source: {market.source}</div>
                </>
              ) : <Skeleton lines={2} />}
            </CCardBody>
          </CCard>
          <CCard className="mb-3" data-tour="hotspots">
            <CCardBody>
              <h2 className="h6 text-uppercase text-body-secondary mb-2">A-tier hot spots</h2>
              <ol className="ps-3 mb-0 small">
                {hotspots.map((u) => (
                  <li key={u.id} className="mb-1">
                    <button type="button" className="btn btn-link p-0 text-start" onClick={() => api?.map.flyTo([u.lat, u.lon], 15)}>{u.name}</button>
                    <span className="text-body-secondary"> · {u.nA} A-tier · Rep {u.rep}</span>
                  </li>
                ))}
              </ol>
            </CCardBody>
          </CCard>
          <CCard>
            <CCardBody className="small">
              <h2 className="h6 text-uppercase text-body-secondary mb-2">Next</h2>
              <p className="mb-2">{data?.plan ? `${data.plan.n} reps, territories balanced by potential (balance ${(data.plan.cv * 100).toFixed(1)}% CV).` : 'Territories load with the map.'}</p>
              <div className="d-grid gap-2">
                <Link className="btn btn-sm btn-primary" href="/territories">Plan territories →</Link>
                <Link className="btn btn-sm btn-outline-primary" href={city === 'blr' ? '/beat/3' : `/beat/1?plan=${conf.key}-${conf.defaultN}`}>Open a rep’s beat plan →</Link>
                {city !== 'blr' && <Link className="btn btn-sm btn-outline-secondary" href="/expansion">Size a launch here →</Link>}
              </div>
            </CCardBody>
          </CCard>
        </CCol>
      </CRow>
    </>
  );
}
