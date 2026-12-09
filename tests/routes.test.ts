import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dayView, sourcesFor } from '@/lib/beat';
import { readCsvObjects } from '@/lib/csv';
import { insertRows, query } from '@/lib/db';
import { loadProcessed } from '@/lib/loader';
import { DEFAULT_BEAT } from '@/lib/plan/beats';
import { BEAT_PLAN_COLS, BEAT_ROUTE_COLS } from '@/lib/plan/build';
import { haversineKm } from '@/lib/plan/geo';
import { directionsBody, optimizationBody, orsError, parseDirections, parseOptimization, roadSchedule, type OrsStop } from '@/lib/plan/ors';
import { getBeat } from '@/lib/queries';

const start = { lat: 25.4, lon: 55.48 };
const stops: OrsStop[] = [
  { id: 'a', lat: 25.41, lon: 55.49 },
  { id: 'b', lat: 25.42, lon: 55.5 },
  { id: 'c', lat: 25.43, lon: 55.47 },
];

/** A directions answer in ORS's geojson shape: legs at 1.3 × straight line, 30 km/h. */
function fakeDirections(coordinates: [number, number][]) {
  const pts = coordinates.map(([lon, lat]) => ({ lat, lon }));
  const segments = pts.slice(1).map((p, i) => {
    const distance = haversineKm(pts[i], p) * 1300;
    return { distance, duration: distance / (30000 / 3600) };
  });
  const sum = (f: 'distance' | 'duration') => segments.reduce((s, x) => s + x[f], 0);
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { segments, summary: { distance: sum('distance'), duration: sum('duration') } } }],
  };
}

describe('ORS request and response helpers', () => {
  it('builds the optimisation problem in [lon, lat] with the working-day window', () => {
    const b = optimizationBody(start, stops, DEFAULT_BEAT);
    expect(b.jobs.map((j) => j.id)).toEqual([1, 2, 3]);
    expect(b.jobs[0].location).toEqual([55.49, 25.41]);
    expect(b.jobs[0].service).toBe((DEFAULT_BEAT.visitMin + DEFAULT_BEAT.parkMin) * 60);
    expect(b.vehicles[0]).toMatchObject({ profile: 'driving-car', start: [55.48, 25.4], time_window: [10 * 3600, 19 * 3600] });
    expect(b.vehicles[0]).not.toHaveProperty('end'); // open route, like the estimated plan
  });

  it('reads the visit order (job or id keys) and keeps stops the optimiser left out', () => {
    const steps = (key: 'job' | 'id') => [{ type: 'start' }, { type: 'job', [key]: 3 }, { type: 'job', [key]: 1 }, { type: 'end' }];
    for (const key of ['job', 'id'] as const) {
      const r = parseOptimization({ code: 0, routes: [{ steps: steps(key) }], unassigned: [{ id: 2 }] }, stops);
      expect(r.order.map((s) => s.id)).toEqual(['c', 'a', 'b']);
      expect(r.unassigned).toBe(1);
    }
    expect(() => parseOptimization({ error: 'x' }, stops)).toThrow();
    expect(() => parseOptimization({ code: 3, error: 'bad', routes: [] }, stops)).toThrow(/code 3/);
  });

  it('turns a directions answer into km, minutes, legs and a [lat, lon] line', () => {
    const body = directionsBody(start, stops);
    expect(body.coordinates).toHaveLength(4);
    expect(body.radiuses).toEqual([1500, 1500, 1500, 1500]);
    const road = parseDirections(fakeDirections(body.coordinates), 3);
    expect(road.legs).toHaveLength(3);
    expect(road.km).toBeCloseTo(road.legs.reduce((s, l) => s + l.km, 0), 6);
    expect(road.geometry[0]).toEqual([25.4, 55.48]);
    expect(() => parseDirections(fakeDirections(body.coordinates), 2)).toThrow(/3 legs for 2/);
    expect(() => parseDirections({}, 3)).toThrow();
  });

  it('splits a directions answer without segments at its way points', () => {
    const body = directionsBody(start, stops);
    const full = fakeDirections(body.coordinates);
    const f = full.features[0];
    const coords = f.geometry.coordinates;
    const bare = { ...full, features: [{ ...f, properties: { summary: f.properties.summary, way_points: coords.map((_: unknown, i: number) => i) } }] };
    const road = parseDirections(bare, 3);
    expect(road.legs).toHaveLength(3);
    expect(road.legs.every((l) => l.km > 0 && l.driveMin > 0)).toBe(true);
    expect(road.legs.reduce((s, l) => s + l.km, 0)).toBeCloseTo(road.km, 6);
    expect(road.legs.reduce((s, l) => s + l.driveMin, 0)).toBeCloseTo(road.driveMin, 6);
    const none = { ...full, features: [{ ...f, properties: { summary: f.properties.summary } }] };
    expect(() => parseDirections(none, 3)).toThrow(/way points/);
  });

  it('times the road day with parking and keeps every stop, flagging a late finish', () => {
    const key = { plan_id: 'ajm-1', rep: 1, day: 1, positions: 'source' as const };
    const road = { km: 3, driveMin: 30, legs: [{ km: 1, driveMin: 10 }, { km: 0.01, driveMin: 0.1 }, { km: 2, driveMin: 20 }], geometry: [] };
    const s = roadSchedule(key, stops, road, DEFAULT_BEAT);
    expect(s.plans.map((p) => [p.seq, p.arrive, p.depart, p.leg_min])).toEqual([
      [1, '10:14', '10:44', 14], // 10 min drive + 4 min parking
      [2, '10:45', '11:15', 1], // under 50 m: 1 minute, as in the estimated plan
      [3, '11:39', '12:09', 24],
    ]);
    expect(s.plans.every((p) => p.source === 'ors')).toBe(true);
    expect(s.late).toBe(false);
    const slow = roadSchedule(key, stops, { ...road, legs: road.legs.map((l) => ({ ...l, driveMin: 300 })) }, DEFAULT_BEAT);
    expect(slow.plans).toHaveLength(3);
    expect(slow.late).toBe(true);
  });

  it('explains a refused key without echoing it', () => {
    process.env.ORS_API_KEY = 'secret-test-key';
    const m = orsError(403, { error: 'Access to this API has been disallowed' });
    expect(m).toMatch(/refused the key/);
    expect(m).not.toContain('secret-test-key');
    delete process.env.ORS_API_KEY;
  });
});

/* ------------------------------------------------- the script, against a fake local ORS */

const ROOT = process.cwd();
let tmp = '';
let server: http.Server;
let base = '';
let mode: 'ok' | 'refuse' = 'ok';
const requests: string[] = [];

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beatplan-routes-'));
  fs.mkdirSync(path.join(tmp, 'data', 'processed'), { recursive: true });
  // Start from the estimated plan only: the committed CSVs may already hold real road rows.
  for (const f of ['beat_plans.csv', 'beat_routes.csv', 'icp_scores.csv']) {
    const lines = fs.readFileSync(path.join(ROOT, 'data', 'processed', f), 'utf8').split('\n');
    const col = lines[0].split(',').indexOf('source');
    const keep = col < 0 ? lines : [lines[0], ...lines.slice(1).filter((l) => l.split(',')[col] !== 'ors')];
    fs.writeFileSync(path.join(tmp, 'data', 'processed', f), keep.join('\n'));
  }
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      requests.push(`${req.url} ${req.headers['user-agent']}`);
      res.setHeader('content-type', 'application/json');
      if (mode === 'refuse') { res.statusCode = 403; res.end(JSON.stringify({ error: 'Access to this API has been disallowed' })); return; }
      const body = JSON.parse(raw);
      if (req.url === '/vroom/v0') {
        // Reverse the given order, so the optimiser's order differs from the 2-opt plan.
        const jobs = [...body.jobs].reverse().map((j: { id: number }) => ({ type: 'job', job: j.id }));
        res.end(JSON.stringify({ code: 0, routes: [{ steps: [{ type: 'start' }, ...jobs, { type: 'end' }] }], unassigned: [] }));
      } else {
        res.end(JSON.stringify(fakeDirections(body.coordinates)));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await loadProcessed();
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

function run(args: string[], env: Record<string, string | undefined>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ORS_API_KEY: undefined, ORS_BASE_URL: undefined, ...env };
    for (const k of Object.keys(childEnv)) if (childEnv[k] === undefined) delete childEnv[k];
    const p = spawn(path.join(ROOT, 'node_modules', '.bin', 'tsx'), [path.join(ROOT, 'scripts', 'routes-refresh.ts'), ...args], { cwd: tmp, env: childEnv });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code: code ?? -1, out }));
  });
}
const csv = (f: string) => readCsvObjects(fs.readFileSync(path.join(tmp, 'data', 'processed', f), 'utf8'));

describe('npm run routes:refresh', () => {
  it('without a key: explains, exits 0 and changes nothing', async () => {
    const before = fs.readFileSync(path.join(tmp, 'data', 'processed', 'beat_routes.csv'), 'utf8');
    const r = await run(['--plans', 'ajm-1', '--no-db'], {});
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/ORS_API_KEY is not set/);
    expect(fs.readFileSync(path.join(tmp, 'data', 'processed', 'beat_routes.csv'), 'utf8')).toBe(before);
    expect(requests).toHaveLength(0);
  }, 60000);

  it('stops cleanly when ORS refuses the key', async () => {
    mode = 'refuse';
    const r = await run(['--plans', 'ajm-1', '--no-db'], { ORS_API_KEY: 'test-key', ORS_BASE_URL: base, ORS_GAP_MS: '0' });
    mode = 'ok';
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/refused the key/);
    expect(r.out).not.toContain('test-key');
    expect(requests).toHaveLength(1);
    requests.length = 0;
  }, 60000);

  it('writes road rows next to the estimated ones, and a re-run is served from the cache', async () => {
    const estBefore = csv('beat_routes.csv').filter((r) => r.source === 'estimated').length;
    const r = await run(['--plans', 'ajm-1', '--no-db'], { ORS_API_KEY: 'test-key', ORS_BASE_URL: base, ORS_GAP_MS: '0' });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/5\/5 rep-days now on the road network/);
    expect(requests.filter((q) => q.startsWith('/vroom/v0'))).toHaveLength(5);
    expect(requests.every((q) => q.includes('BeatPlan-routes/'))).toBe(true);

    const routes = csv('beat_routes.csv');
    const plans = csv('beat_plans.csv');
    expect(routes.filter((x) => x.source === 'estimated')).toHaveLength(estBefore);
    const ors = routes.filter((x) => x.source === 'ors');
    expect(ors).toHaveLength(15);
    expect(new Set(ors.map((x) => x.order_kind))).toEqual(new Set(['ors-optimised', 'optimised', 'random']));
    for (const x of ors) {
      expect(Number(x.km)).toBeGreaterThan(Number(x.straight_km)); // the fake roads are 1.3 × straight line
      expect(x.geometry !== '').toBe(x.order_kind === 'ors-optimised');
    }
    // Same accounts per day as the estimated plan, in the optimiser's (reversed) order.
    for (const day of [1, 2, 3, 4, 5]) {
      const est = plans.filter((p) => p.plan_id === 'ajm-1' && p.day === String(day) && p.source === 'estimated').sort((a, b) => +a.seq - +b.seq);
      const road = plans.filter((p) => p.plan_id === 'ajm-1' && p.day === String(day) && p.source === 'ors').sort((a, b) => +a.seq - +b.seq);
      expect(road.map((p) => p.account_id)).toEqual(est.map((p) => p.account_id).reverse());
    }

    requests.length = 0;
    const again = await run(['--plans', 'ajm-1', '--no-db'], { ORS_API_KEY: 'test-key', ORS_BASE_URL: base, ORS_GAP_MS: '0' });
    expect(again.code).toBe(0);
    expect(again.out).toMatch(/optimisation 0 sent \/ 5 cached/);
    expect(requests).toHaveLength(0);
    expect(csv('beat_routes.csv').filter((x) => x.source === 'ors')).toHaveLength(15); // replaced, not duplicated
  }, 60000);

  it('the beat page prefers the road rows once they are loaded', async () => {
    const plans = csv('beat_plans.csv').filter((r) => r.source === 'ors');
    const routes = csv('beat_routes.csv').filter((r) => r.source === 'ors');
    // The test database was loaded from the committed CSVs, which may already hold road rows.
    await query(`DELETE FROM beat_plans WHERE source = 'ors'`);
    await query(`DELETE FROM beat_routes WHERE source = 'ors'`);
    await insertRows('beat_plans', BEAT_PLAN_COLS, plans);
    await insertRows('beat_routes', BEAT_ROUTE_COLS, routes);
    const beat = await getBeat('ajm-1', 1);
    expect(beat?.hasOrs).toBe(true);
    expect(sourcesFor(beat!, 1, 'source')).toEqual(['ors', 'estimated']);
    const v = dayView(beat!, 1, 'source', 'ors')!;
    expect(v.geometry && v.geometry.length).toBeGreaterThan(1);
    expect(v.twoOptOnRoads).not.toBeNull();
    expect(v.random).not.toBeNull();
    expect(v.km).toBeGreaterThan(0);
  });
});
