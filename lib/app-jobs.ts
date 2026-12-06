/** BeatPlan's scheduled job: the Monday beat-plan summary for the sales lead. */
import { query } from './db';
import { notify } from './integrations/notify';
import { sendEmail } from './integrations/email';
import { sendWhatsApp } from './integrations/whatsapp';
import { reviewData } from './queries';
import { DEFAULT_PLAN } from './plan/cities';
import { DAY_NAMES } from './plan/beats';
import { osmPin, redactPhones } from './domain';
import type { JobDef } from './jobs';
import { historyNote, rebalanceHints } from './plan/review';

const csv = (rows: Record<string, unknown>[]) =>
  rows.length ? [Object.keys(rows[0]).join(','), ...rows.map((r) => Object.values(r).map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n') : '';

/** Links in messages: APP_URL if set, else Vercel's production domain (a system env var on Vercel), else local dev. */
const appUrl = () =>
  process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000');

/** Monday of the week containing `d`, as "8 Dec 2026". */
function weekOf(d = new Date()): string {
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7));
  return m.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export interface WeekSummary {
  planId: string;
  week: string;
  reps: { rep: number; stops: number; aStops: number; kmPerDay: number; randomKmPerDay: number; streetShare: number; aPenetration: number | null }[];
  stops: Record<string, unknown>[];
  hints: { action: string; why: string }[];
  roadRoutes: boolean;
  monthLabel: string;
  /** where last month's visits came from, e.g. "all simulated demo history" */
  history: string;
  teamPenetration: number | null;
}

/** Everything the Monday message says, from the stored plan and last month's visits (no AI, no external calls). */
export async function weekSummary(planId = DEFAULT_PLAN): Promise<WeekSummary | null> {
  const stops = await query<any>(
    `SELECT b.rep, b.day, b.seq, b.arrive, b.lat, b.lon, a.name, a.locality, a.position_quality, i.tier, i.icp_score
     FROM beat_plans b JOIN accounts a ON a.id = b.account_id JOIN icp_scores i ON i.account_id = b.account_id
     WHERE b.plan_id = $1 AND b.positions = 'street' AND b.source = 'estimated' ORDER BY b.rep, b.day, b.seq`, [planId]);
  if (!stops.length) return null;
  const routes = await query<any>(
    `SELECT rep, order_kind, source, avg(km) AS km FROM beat_routes WHERE plan_id = $1 AND positions = 'street' GROUP BY rep, order_kind, source`, [planId]);
  const km = (rep: number, kind: string, source = 'estimated') => Number(routes.find((r) => Number(r.rep) === rep && r.order_kind === kind && r.source === source)?.km ?? 0);
  const review = await reviewData(planId).catch(() => null);
  const pen = new Map((review?.reps ?? []).map((r) => [r.rep, r.aTotal ? r.aVisited / r.aTotal : null]));
  const repIds = [...new Set(stops.map((s) => Number(s.rep)))].sort((a, b) => a - b);
  const roadRoutes = routes.some((r) => r.source === 'ors');
  const reps = repIds.map((rep) => {
    const mine = stops.filter((s) => Number(s.rep) === rep);
    return {
      rep,
      stops: mine.length,
      aStops: mine.filter((s) => s.tier === 'A').length,
      kmPerDay: roadRoutes && km(rep, 'ors-optimised', 'ors') ? km(rep, 'ors-optimised', 'ors') : km(rep, 'optimised'),
      randomKmPerDay: roadRoutes && km(rep, 'random', 'ors') ? km(rep, 'random', 'ors') : km(rep, 'random'),
      streetShare: mine.filter((s) => s.position_quality === 'street-matched').length / mine.length,
      aPenetration: pen.get(rep) ?? null,
    };
  });
  const hints = review && review.totalVisits ? rebalanceHints(review.units, review.reps) : [];
  const aTotal = (review?.reps ?? []).reduce((s, r) => s + r.aTotal, 0);
  const aVisited = (review?.reps ?? []).reduce((s, r) => s + r.aVisited, 0);
  return {
    planId,
    week: weekOf(),
    reps,
    roadRoutes,
    hints: hints.map((h) => ({ action: `Move ${h.unit} from Rep ${h.from} to Rep ${h.to}`, why: h.why })),
    monthLabel: review?.monthLabel ?? '',
    history: review ? historyNote(review) : '',
    teamPenetration: aTotal && review?.totalVisits ? aVisited / aTotal : null,
    stops: stops.map((s) => ({
      rep: Number(s.rep), day: DAY_NAMES[Number(s.day) - 1], stop: Number(s.seq), arrive: s.arrive, restaurant: redactPhones(s.name),
      tier: s.tier, score: Number(s.icp_score).toFixed(0), locality: s.locality, position: s.position_quality, map: osmPin(Number(s.lat), Number(s.lon)),
    })),
  };
}

const pct = (x: number | null) => (x === null ? 'n/a' : `${Math.round(x * 100)}%`);

export const APP_JOBS: JobDef[] = [
  {
    id: 'monday-beat-plans',
    title: 'Monday beat plans',
    description: 'Sends the sales lead each rep’s week (stops, A-tier share, km per day), last month’s A-tier coverage and up to three rebalancing hints: Slack, email with every stop as a CSV, and a short WhatsApp note.',
    scheduleHuman: 'Every Monday at 08:30 India time',
    cron: '0 3 * * 1',
    async run() {
      const w = await weekSummary();
      if (!w) return { summary: 'No beat plans loaded, nothing to send.', outbox: [] };
      const total = w.reps.reduce((s, r) => s + r.stops, 0);
      const aStops = w.reps.reduce((s, r) => s + r.aStops, 0);
      const avgKm = w.reps.reduce((s, r) => s + r.kmPerDay, 0) / w.reps.length;
      const avgRandom = w.reps.reduce((s, r) => s + r.randomKmPerDay, 0) / w.reps.length;
      const routeNote = w.roadRoutes ? 'road distances (OpenRouteService)' : 'estimated straight-line distances';
      const coverage = w.teamPenetration === null ? '' : ` ${w.monthLabel}: ${pct(w.teamPenetration)} of A-tier restaurants visited (${w.history}).`;
      const text = `Week of ${w.week}, Bangalore (${w.reps.length} reps): ${total} visits planned, ${aStops} of them A-tier. Average ${avgKm.toFixed(1)} km a day per rep vs ${avgRandom.toFixed(1)} km in random order (${routeNote}).${coverage}${w.hints.length ? ` Suggested: ${w.hints[0].action}.` : ''}`;
      const outbox = [
        await notify({
          title: `Beat plans for the week of ${w.week}`,
          text: w.hints.length ? `${text}\n${w.hints.map((h) => `• ${h.action}: ${h.why}`).join('\n')}` : text,
          level: 'info',
          fields: w.reps.map((r) => ({ label: `Rep ${r.rep}`, value: `${r.stops} stops (${r.aStops} A) · ${r.kmPerDay.toFixed(1)} km/day · A-tier coverage ${pct(r.aPenetration)}` })),
          link: { label: 'Open the beat plans', url: `${appUrl()}/beat/1` },
          source: 'monday-beat-plans',
        }),
        await sendEmail({
          subject: `Beat plans, week of ${w.week}: ${total} visits, ${aStops} A-tier`,
          html: `<h2>Beat plans for the week of ${w.week}</h2><p>${text}</p><table border="1" cellpadding="4" cellspacing="0"><tr><th>Rep</th><th>Stops</th><th>A-tier</th><th>km/day</th><th>Street-matched</th><th>A-tier coverage</th></tr>${w.reps.map((r) => `<tr><td>${r.rep}</td><td>${r.stops}</td><td>${r.aStops}</td><td>${r.kmPerDay.toFixed(1)}</td><td>${pct(r.streetShare)}</td><td>${pct(r.aPenetration)}</td></tr>`).join('')}</table>${w.hints.length ? `<h3>Rebalancing hints</h3><ul>${w.hints.map((h) => `<li><b>${h.action}</b>: ${h.why}</li>`).join('')}</ul>` : ''}<p>Every stop is attached as a CSV with an OpenStreetMap link. Positions marked “approximate” are locality-level only.</p><p><a href="${appUrl()}/beat/1">Open the beat plans</a> · <a href="${appUrl()}/review">Open the monthly review</a></p>`,
          text,
          attachments: [{ filename: `beat-plans-${w.planId}.csv`, content: csv(w.stops), contentType: 'text/csv' }],
          source: 'monday-beat-plans',
        }),
        await sendWhatsApp({ text: `BeatPlan: ${total} visits planned this week (${aStops} A-tier), ${avgKm.toFixed(1)} km/day per rep.${w.hints.length ? ` Hint: ${w.hints[0].action}.` : ''}`, source: 'monday-beat-plans' }),
      ];
      return {
        summary: `${w.reps.length} reps, ${total} visits (${aStops} A-tier), ${w.hints.length} rebalancing hint${w.hints.length === 1 ? '' : 's'}; ${outbox.filter((o) => o.status === 'sent').length} sent, ${outbox.filter((o) => o.status === 'mocked').length} mocked, ${outbox.filter((o) => o.status === 'failed').length} failed.`,
        outbox,
      };
    },
  },
];
