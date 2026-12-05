/**
 * Eval runner (importable). CLI wrapper: evals/harness.ts. `npm run eval` -> writes evals/REPORT.md + eval_results table (shown on /evals).
 * Add a case = push a function returning EvalMetric[] into CASES.
 */
import fs from 'node:fs';
import path from 'node:path';
import { migrate, query } from '../lib/db';
import { ensureDemoData } from '../lib/loader';
import { aiMode } from '../lib/ai';
import { generateDraft, type AccountFacts } from '../lib/tasks';

export interface EvalMetric {
  suite: string;
  metric: string;
  label: string;
  value: number;
  unit?: string;
  target?: number;
  /** pass when value >= target (default) or <= target when lowerIsBetter */
  lowerIsBetter?: boolean;
  headline?: boolean;
  detail?: string;
}

type Case = () => Promise<EvalMetric[]>;

/** Rank-based AUC (Mann-Whitney). */
export function auc(scores: number[], labels: number[]): number {
  const idx = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array(scores.length).fill(0);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[idx[k][1]] = r;
    i = j + 1;
  }
  const pos = labels.filter((l) => l === 1).length;
  const neg = labels.length - pos;
  if (!pos || !neg) return NaN;
  const sumPos = labels.reduce((a, l, i) => a + (l === 1 ? ranks[i] : 0), 0);
  return (sumPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

const CASES: Case[] = [
  async () => {
    const rows = await query<{ risk_score: number; churned: number }>('SELECT risk_score, churned FROM accounts');
    if (!rows.length) return [];
    const scores = rows.map((r) => Number(r.risk_score));
    const labels = rows.map((r) => Number(r.churned));
    const a = auc(scores, labels);
    const sorted = [...rows].sort((x, y) => Number(y.risk_score) - Number(x.risk_score));
    const k = Math.max(1, Math.round(rows.length * 0.1));
    const topRate = sorted.slice(0, k).reduce((s, r) => s + Number(r.churned), 0) / k;
    const base = labels.reduce((s, l) => s + l, 0) / labels.length;
    const caught = sorted.slice(0, Math.round(rows.length * 0.3)).reduce((s, r) => s + Number(r.churned), 0) / Math.max(1, labels.reduce((s, l) => s + l, 0));
    return [
      { suite: 'template demo · scoring', metric: 'auc', label: 'Ranking accuracy (AUC)', value: +(a * 100).toFixed(1), unit: '%', target: 70, headline: true, detail: 'How well risky accounts are ranked above safe ones. Baseline (random ranking): 50%.' },
      { suite: 'template demo · scoring', metric: 'lift10', label: 'Top-10% lift', value: +(topRate / base).toFixed(2), unit: 'x', target: 2, headline: true, detail: 'The riskiest 10% leave this many times more often than average. Baseline (random): 1x.' },
      { suite: 'template demo · scoring', metric: 'recall30', label: 'Leavers caught in top 30%', value: +(caught * 100).toFixed(1), unit: '%', target: 60, headline: true, detail: 'Share of customers who really left that sit in the 30% we flag first. Baseline (random): 30%.' },
    ];
  },
  async () => {
    const accts = await query<AccountFacts>('SELECT * FROM accounts ORDER BY risk_score DESC LIMIT 5');
    if (!accts.length) return [];
    let ok = 0;
    let totalMs = 0;
    const bad: string[] = [];
    for (const a of accts) {
      const t0 = Date.now();
      try {
        const { data } = await generateDraft(a);
        totalMs += Date.now() - t0;
        const text = `${data.subject} ${data.body}`.toLowerCase();
        const clean = !/risk score|algorithm|churn/.test(text) && data.body.split(/\s+/).length >= 20;
        if (clean) ok++;
        else bad.push(a.id);
      } catch (e) {
        bad.push(`${a.id}:${(e as Error).message.slice(0, 40)}`);
      }
    }
    return [
      { suite: 'template demo · ai drafts', metric: 'draft_ok', label: 'AI drafts passing safety checks', value: +((ok / accts.length) * 100).toFixed(0), unit: '%', target: 100, headline: true, detail: `Valid structure, no internal jargon leaked, long enough. mode=${aiMode()}${bad.length ? ' failed=' + bad.join(',') : ''}` },
      { suite: 'template demo · ai drafts', metric: 'draft_ms', label: 'Average draft time', value: Math.round(totalMs / accts.length), unit: 'ms', target: 8000, lowerIsBetter: true, detail: aiMode() === 'mock' ? 'Mock mode replays saved answers, so this is near zero.' : 'Live Gemini call incl. queue.' },
    ];
  },
  async () => {
    const [r] = await query<{ n: string; bad: string }>(
      `SELECT count(*) n, count(*) FILTER (WHERE driver_1 = '' OR risk_score < 0 OR risk_score > 100) bad FROM accounts`,
    );
    const n = Number(r?.n ?? 0);
    if (!n) return [];
    return [{ suite: 'template demo · data', metric: 'rows_valid', label: 'Rows passing data checks', value: +(((n - Number(r.bad)) / n) * 100).toFixed(1), unit: '%', target: 100, detail: `${n} accounts; scores in 0-100 and every score has an explanation.` }];
  },
];

export async function runEvals(opts: { quiet?: boolean } = {}): Promise<EvalMetric[]> {
  await migrate();
  await ensureDemoData();
  const all: EvalMetric[] = [];
  for (const c of CASES) all.push(...(await c()));
  await query("DELETE FROM eval_results WHERE suite NOT LIKE '%red-team'");
  for (const m of all) {
    const passed = m.target === undefined ? true : m.lowerIsBetter ? m.value <= m.target : m.value >= m.target;
    await query(
      `INSERT INTO eval_results(suite, metric, label, value, unit, target, passed, headline, detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [m.suite, m.metric, m.label, m.value, m.unit ?? '', m.target ?? null, passed, !!m.headline, m.detail ?? ''],
    );
  }
  const lines = [
    '# Eval report',
    '',
    `_Generated ${new Date().toISOString()} · AI mode: **${aiMode()}**_`,
    '',
    '| Suite | Metric | Value | Target | Pass |',
    '|---|---|---|---|---|',
    ...all.map((m) => {
      const pass = m.target === undefined ? '–' : (m.lowerIsBetter ? m.value <= m.target : m.value >= m.target) ? '✅' : '❌';
      return `| ${m.suite} | ${m.label} | ${m.value}${m.unit ?? ''} | ${m.target === undefined ? '–' : (m.lowerIsBetter ? '≤ ' : '≥ ') + m.target + (m.unit ?? '')} | ${pass} |`;
    }),
    '',
    '## Notes',
    ...all.filter((m) => m.detail).map((m) => `- **${m.label}** – ${m.detail}`),
    '',
  ];
  try {
    fs.writeFileSync(path.join(process.cwd(), 'evals', 'REPORT.md'), lines.join('\n'));
  } catch {
    /* read-only filesystem on serverless: the table in the DB is the source of truth */
  }
  if (!opts.quiet) console.log(lines.join('\n'));
  return all;
}

