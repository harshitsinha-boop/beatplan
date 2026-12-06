import '../scripts/_env';
import fs from 'node:fs';
import path from 'node:path';
import { closeDb, migrate } from '../lib/db';
import { ensureDemoData } from '../lib/loader';
import { aiMode } from '../lib/ai';
import { getAccount } from '../lib/queries';
import { FEATURED_ACCOUNTS, accountFacts, getPitch } from '../lib/tasks';

/**
 * `npm run eval:handcheck` writes evals/pitch_handcheck.md: 10 pitches for a human to mark "Verdict: pass" or
 * "Verdict: fail". `npm run eval` then reports the share marked usable. It never fills in a verdict itself.
 * Run it after `npm run ai:record` (or with AI_MODE=live) so the sheet holds Gemini's pitches, not the saved examples.
 * It refuses to overwrite a sheet that already has verdicts unless --force is given.
 */
const file = path.join(process.cwd(), 'evals', 'pitch_handcheck.md');
const VERDICT = /^\s*\**Verdict:?\**\s*(pass|fail)\b/gim;
if (fs.existsSync(file) && [...fs.readFileSync(file, 'utf8').matchAll(VERDICT)].length && !process.argv.includes('--force')) {
  console.error('evals/pitch_handcheck.md already has verdicts. Re-run with --force to replace it (the verdicts are lost).');
  process.exit(1);
}

// 5 stops from Rep 3's Tuesday, the two cloud kitchens, and one account per GCC demo city.
const ids = [...FEATURED_ACCOUNTS.slice(0, 5), ...FEATURED_ACCOUNTS.slice(8)];
await migrate();
await ensureDemoData();

const out: string[] = [
  '# Pitch hand-check (10 pitches)',
  '',
  `_Generated ${new Date().toISOString().slice(0, 10)} by \`npm run eval:handcheck\` · AI mode when generated: **${aiMode()}**._`,
  '',
  'For each pitch, replace `Verdict: ☐` with `Verdict: pass` (a rep could use it as it is, or with small edits) or `Verdict: fail`, and add a short note. `npm run eval` reports the share marked pass (target ≥ 90%). Leave a verdict unmarked to skip it.',
  '',
  'Mark **fail** if any of these is true:',
  '- it states a fact that is not in "Facts it was given" (a number, an award, a complaint, owner details);',
  '- it would not make sense for this kind of outlet (for example table talk for a delivery-only kitchen);',
  '- it stereotypes by cuisine, community or nationality, promises a discount, or mentions a phone number;',
  '- a rep could not say the opener at the counter without sounding scripted or pushy.',
  '',
  'Arabic text is machine-written. Unless a fluent reader checks it, judge the English only and write "Arabic not checked" in the note.',
  '',
];

let n = 0;
for (const id of ids) {
  const a = await getAccount(id);
  if (!a) continue;
  const r = await getPitch(a);
  const p = r.pitch;
  n++;
  out.push(
    `## ${n}. ${a.name} (${a.id})`,
    '',
    `${a.segment} · ${a.locality}, ${a.city} · tier ${a.icp.tier} (score ${a.icp.score}) · pitch source: ${r.meta.mode === 'mock' ? 'saved example answer' : r.meta.mode === 'template' ? 'rules-based' : `Gemini (${r.meta.model})`}`,
    '',
    '<details><summary>Facts it was given</summary>',
    '',
    ...accountFacts(a).lines.map((b) => `- ${b}`),
    '',
    '</details>',
    '',
    `**Opener:** ${p.opener}`,
    '',
    '**Why visit:**',
    ...p.why.map((w) => `- ${w}`),
    '',
    '**Pains to probe:**',
    ...p.pains.map((w) => `- ${w}`),
    '',
    '**Questions:**',
    ...p.questions.map((q, i) => `${i + 1}. ${q}`),
    '',
    `**Likely objection:** ${p.objection.objection}  `,
    `**Answer:** ${p.objection.answer}`,
    '',
    `**First channel:** ${p.channel}: ${p.channel_reason}`,
    '',
  );
  if (p.arabic) {
    out.push(
      '**Arabic (machine-written):**',
      '',
      `<div dir="rtl">`,
      '',
      `${p.arabic.opener}`,
      '',
      ...p.arabic.questions.map((q, i) => `${i + 1}. ${q}`),
      '',
      `${p.arabic.objection} ← ${p.arabic.answer}`,
      '',
      '</div>',
      '',
    );
  }
  out.push('Verdict: ☐', 'Note:', '', '---', '');
}

fs.writeFileSync(file, out.join('\n'));
console.log(`Wrote ${n} pitches to evals/pitch_handcheck.md (AI mode: ${aiMode()}). Mark each "Verdict: pass" or "Verdict: fail", then run npm run eval.`);
await closeDb();
