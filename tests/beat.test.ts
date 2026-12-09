import { beforeAll, describe, expect, it } from 'vitest';
import { loadProcessed } from '@/lib/loader';
import { getBeat, type BeatView } from '@/lib/queries';
import { beatMessage, dayView, fmtDay, lastVisits, pinLabel, pitchText, sourcesFor } from '@/lib/beat';
import { phoneLikeRuns } from '@/lib/domain';
import { logVisit, visitSchema, VisitInputError } from '@/lib/visits';
import { templatePitch } from '@/lib/tasks';
import { getAccount } from '@/lib/queries';

let beat: BeatView;
beforeAll(async () => {
  await loadProcessed();
  beat = (await getBeat('blr-6', 3))!;
});

const iso = (daysFromToday: number) => new Date(Date.now() + daysFromToday * 86_400_000).toISOString().slice(0, 10);

describe('beat page data (Rep 3, default plan)', () => {
  it('Tuesday matches the home page: 8 visits, 4.7 km vs 9.1 km in random order, both pin sets stored', () => {
    const tue = dayView(beat, 2, 'street', 'estimated')!;
    expect(tue.stops).toHaveLength(8);
    expect(tue.km).toBeCloseTo(4.73, 1);
    expect(tue.random!.km).toBeCloseTo(9.1, 1);
    expect(tue.approxPlan!.km).toBeGreaterThan(tue.km);
    expect(tue.stops.map((s) => s.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(tue.streetMatched).toBeGreaterThan(0);
    expect(tue.starts >= '10:00' && tue.ends <= '19:00').toBe(true);
    const approx = dayView(beat, 2, 'approx', 'estimated')!;
    expect(new Set(approx.stops.map((s) => s.account_id))).toEqual(new Set(tue.stops.map((s) => s.account_id)));
    expect(approx.streetMatched).toBe(0);
  });
  it('uses the road network when routes:refresh has stored it, else the estimate', () => {
    // The committed data may already hold real road rows; start from the estimate alone.
    const est: BeatView = { ...beat, stops: beat.stops.filter((s) => s.source !== 'ors'), routes: beat.routes.filter((r) => r.source !== 'ors') };
    expect(sourcesFor(est, 2, 'street')).toEqual(['estimated']);
    const tue = dayView(est, 2, 'street', 'estimated')!;
    const withRoads: BeatView = {
      ...est,
      stops: [...est.stops, ...tue.stops.map((s) => ({ ...s, source: 'ors' }))],
      routes: [
        ...est.routes,
        { ...beat.routes[0], day: 2, positions: 'street', source: 'ors', order_kind: 'ors-optimised', km: 6.1, minutes: 31, geometry: [[12.97, 77.64], [12.96, 77.63]] },
        { ...beat.routes[0], day: 2, positions: 'street', source: 'ors', order_kind: 'optimised', km: 6.4, minutes: 33, geometry: null },
        { ...beat.routes[0], day: 2, positions: 'street', source: 'ors', order_kind: 'random', km: 12.2, minutes: 52, geometry: null },
      ],
    };
    expect(sourcesFor(withRoads, 2, 'street')).toEqual(['ors', 'estimated']);
    const road = dayView(withRoads, 2, 'street', 'ors')!;
    expect(road).toMatchObject({ km: 6.1, minutes: 31, random: { km: 12.2 }, twoOptOnRoads: { km: 6.4 } });
    expect(road.geometry).toHaveLength(2);
  });
  it('labels pins honestly', () => {
    expect(pinLabel({ quality: 'street-matched' }, 'street')).toBe('street-matched');
    expect(pinLabel({ quality: 'street-matched' }, 'approx')).toBe('approximate');
    expect(pinLabel({ quality: 'approximate' }, 'street')).toBe('approximate');
    expect(pinLabel({ quality: 'source coordinates' }, 'source')).toBe('source coordinates');
  });
  it('has nothing for a rep outside the plan, and GCC beats use source coordinates', async () => {
    expect(await getBeat('blr-6', 9)).toBeNull();
    const ruh = (await getBeat('ruh-6', 1))!;
    expect(new Set(ruh.stops.map((s) => s.positions))).toEqual(new Set(['source']));
    expect(dayView(ruh, 1, 'source', 'estimated')!.stops.length).toBeGreaterThan(0);
  });
});

describe('WhatsApp message', () => {
  it('lists every stop with a directions link per leg and no phone numbers', () => {
    const tue = dayView(beat, 2, 'street', 'estimated')!;
    const msg = beatMessage({ rep: 3, city: 'Bangalore', view: tue, start: beat.start, link: 'https://example.test/beat/3?day=2' });
    for (const s of tue.stops) expect(msg).toContain(s.name);
    const sameSpot = tue.stops.filter((s, i) => i > 0 && s.leg_km < 0.05).length;
    expect(msg.match(/openstreetmap\.org\/directions/g)).toHaveLength(tue.stops.length - sameSpot);
    expect(phoneLikeRuns(msg.replace(/https?:\/\/\S+/g, ''))).toEqual([]);
    expect(`https://wa.me/?text=${encodeURIComponent(msg)}`.length).toBeLessThan(4000);
  });
  it('redacts a phone-like number hiding in a name', () => {
    const tue = dayView(beat, 2, 'street', 'estimated')!;
    const view = { ...tue, stops: tue.stops.map((s, i) => (i === 0 ? { ...s, name: 'Call 98450 12345 Cafe' } : s)) };
    const msg = beatMessage({ rep: 3, city: 'Bangalore', view, start: beat.start });
    expect(msg).toContain('[number removed]');
    expect(msg).not.toContain('98450');
  });
});

describe('helpers', () => {
  it('formats dates the same everywhere and keeps the newest visit per restaurant', () => {
    expect(fmtDay('2026-11-09')).toBe('9 Nov 2026');
    const v = (id: number, account_id: string, visited_on: string) => ({ id, account_id, visited_on, plan_id: 'blr-6', rep: 3, outcome: 'revisit', next_step: '', note: '', simulated: 1 });
    const last = lastVisits([v(3, 'a', '2026-11-20'), v(2, 'a', '2026-11-01'), v(1, 'b', '2026-10-01')]);
    expect(last.get('a')!.id).toBe(3);
    expect(last.get('b')!.id).toBe(1);
  });
  it('turns a pitch into readable text with all three questions', async () => {
    const a = (await getAccount('blr-11468'))!;
    const text = pitchText(templatePitch(a));
    expect(text).toContain('Opener');
    expect(text).toMatch(/1\. .+\n2\. .+\n3\. /);
  });
});

describe('log visit', () => {
  const base = { account_id: 'blr-11468', plan_id: 'blr-6', rep: 3, outcome: 'demo_booked', next_step: 'Demo on Friday 4 pm' };
  it('saves a visit and removes phone-like numbers from the text', async () => {
    const input = visitSchema.parse({ ...base, visited_on: iso(0), note: 'Owner said call +91 98450 12345 after 6' });
    const { visit, redacted } = await logVisit(input);
    expect(redacted).toBe(true);
    expect(visit.note).toBe('Owner said call [number removed] after 6');
    expect(visit).toMatchObject({ account_id: 'blr-11468', outcome: 'demo_booked', simulated: 0, rep: 3, visited_on: iso(0) });
  });
  it('rejects future dates, old dates, unknown restaurants and bad input', async () => {
    await expect(logVisit(visitSchema.parse({ ...base, visited_on: iso(5) }))).rejects.toBeInstanceOf(VisitInputError);
    await expect(logVisit(visitSchema.parse({ ...base, visited_on: iso(-90) }))).rejects.toThrow(/60 days/);
    await expect(logVisit(visitSchema.parse({ ...base, visited_on: iso(0), account_id: 'blr-99999' }))).rejects.toThrow(/No restaurant/);
    expect(visitSchema.safeParse({ ...base, visited_on: iso(0), outcome: 'bribed' }).success).toBe(false);
    expect(visitSchema.safeParse({ ...base, visited_on: iso(0), account_id: "blr-1'; drop table visits;--" }).success).toBe(false);
    expect(visitSchema.safeParse({ ...base, visited_on: iso(0), note: 'x'.repeat(501) }).success).toBe(false);
  });
});
