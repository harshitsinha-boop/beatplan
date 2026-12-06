/**
 * "Log visit" from the beat page. Free text is checked for phone-like numbers and redacted before it is stored;
 * the restaurant must exist; dates are limited to the last 60 days (no future visits).
 */
import { z } from 'zod';
import { query } from './db';
import { OUTCOMES, redactPhones } from './domain';
import { ACCOUNT_ID_RE, PLAN_ID_RE } from './plan/cities';
import type { VisitRow } from './queries';

type OutcomeId = (typeof OUTCOMES)[number]['id'];
const OUTCOME_IDS = OUTCOMES.map((o) => o.id) as [OutcomeId, ...OutcomeId[]];

/** Real visits a public demo accepts per day (keeps the free database small if someone scripts the form). */
export const DAILY_VISIT_CAP = 500;

export const visitSchema = z.object({
  account_id: z.string().regex(ACCOUNT_ID_RE, 'Unknown restaurant id'),
  plan_id: z.union([z.string().regex(PLAN_ID_RE, 'Unknown plan'), z.literal('')]).default(''),
  rep: z.number().int().min(1).max(12).nullable().default(null),
  visited_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must look like 2026-12-08'),
  outcome: z.enum(OUTCOME_IDS),
  next_step: z.string().trim().max(200, 'Keep the next step under 200 characters').default(''),
  note: z.string().trim().max(500, 'Keep the note under 500 characters').default(''),
});
export type VisitInput = z.infer<typeof visitSchema>;

export class VisitInputError extends Error {}

/** Days between a YYYY-MM-DD date and today (UTC), negative for future dates. */
function daysAgo(isoDate: string, now = new Date()): number {
  const d = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d)) return Number.NaN;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((today - d) / 86_400_000);
}

export async function logVisit(input: VisitInput): Promise<{ visit: VisitRow; redacted: boolean }> {
  const age = daysAgo(input.visited_on);
  // One day of slack for time zones (a rep in Riyadh or Bangalore is ahead of UTC).
  if (Number.isNaN(age) || age < -1) throw new VisitInputError('The visit date can’t be in the future.');
  if (age > 60) throw new VisitInputError('Only visits from the last 60 days can be logged.');
  const [known] = await query<{ n: string }>(
    `SELECT (SELECT count(*) FROM accounts WHERE id = $1) + (SELECT count(*) FROM market_accounts WHERE id = $1) AS n`, [input.account_id]);
  if (!Number(known?.n)) throw new VisitInputError('No restaurant with that id.');
  const [today] = await query<{ n: string }>(`SELECT count(*) AS n FROM visits WHERE simulated = 0 AND created_at > now() - interval '1 day'`);
  if (Number(today?.n) >= DAILY_VISIT_CAP) throw new VisitInputError('The demo’s daily limit for logged visits is reached. Try again tomorrow.');

  const nextStep = redactPhones(input.next_step);
  const note = redactPhones(input.note);
  const [row] = await query<any>(
    `INSERT INTO visits (account_id, plan_id, rep, visited_on, outcome, next_step, note, simulated)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 0) RETURNING *`,
    [input.account_id, input.plan_id, input.rep, input.visited_on, input.outcome, nextStep, note]);
  const visit: VisitRow = {
    ...row, id: Number(row.id), rep: row.rep === null ? null : Number(row.rep), simulated: 0,
    visited_on: row.visited_on instanceof Date ? row.visited_on.toISOString().slice(0, 10) : String(row.visited_on).slice(0, 10),
  };
  return { visit, redacted: nextStep !== input.next_step || note !== input.note };
}
