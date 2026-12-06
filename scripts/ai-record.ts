import './_env';
import { closeDb, migrate } from '../lib/db';
import { ensureDemoData } from '../lib/loader';
import { aiMode, generateJSON, writeFixture } from '../lib/ai';
import { getAccount, getMarkets, marketSegments, reviewData } from '../lib/queries';
import {
  FEATURED_ACCOUNTS, memoKey, memoPrompt, memoSchema, pitchIssues, pitchPrompt, pitchSchema, pitchSchemaGcc, reviewPrompt, reviewSchema,
} from '../lib/tasks';
import { DEMO_SCENARIO, runScenario } from '../lib/plan/launch';
import { rebalanceHints } from '../lib/plan/review';
import { DEFAULT_PLAN } from '../lib/plan/cities';

/**
 * Regenerates fixtures/ai/*.json from LIVE Gemini so the offline demo (AI_MODE=mock) replays real model output.
 * Records only the demo path: pitches for FEATURED_ACCOUNTS, the demo launch memo and the latest monthly review.
 * A pitch is saved only if it passes the same facts-only check the app applies; failures are skipped and reported.
 *
 *   RECORD_TASKS=pitch_coach,launch_memo,territory_review npm run ai:record   (default: all three)
 */
if (aiMode() !== 'live') {
  console.error('Set AI_MODE=live (plus GEMINI_API_KEY and the model ids) before recording.');
  process.exit(1);
}
const TASKS = (process.env.RECORD_TASKS ?? 'pitch_coach,launch_memo,territory_review').split(',').map((s) => s.trim());
await migrate();
await ensureDemoData();
console.log(`[ai:record] tasks=${TASKS.join(',')}`);

if (TASKS.includes('pitch_coach')) {
  let saved = 0;
  for (const id of FEATURED_ACCOUNTS) {
    const a = await getAccount(id);
    if (!a) { console.warn(`  skip ${id}: not in the database`); continue; }
    const schema = a.market === 'blr' ? pitchSchema : pitchSchemaGcc;
    const { data } = await generateJSON(pitchPrompt(a), schema, { task: 'pitch_coach', key: a.id, tier: 'fast', noCache: true });
    const issues = pitchIssues(data, a);
    if (issues.length) { console.warn(`  NOT saved pitch_coach/${a.id} (${a.name}): ${issues.join('; ')}`); continue; }
    writeFixture('pitch_coach', a.id, data);
    if (id === 'blr-08609') writeFixture('pitch_coach', 'default', data);
    saved++;
    console.log(`  recorded pitch_coach/${a.id} (${a.name})`);
  }
  console.log(`  ${saved}/${FEATURED_ACCOUNTS.length} pitches saved`);
}

if (TASKS.includes('launch_memo')) {
  const m = { cities: runScenario(await getMarkets(), await marketSegments(), DEMO_SCENARIO), inputs: DEMO_SCENARIO.inputs };
  const key = memoKey(m);
  const { data } = await generateJSON(memoPrompt(m), memoSchema, { task: 'launch_memo', key, tier: 'smart', noCache: true });
  writeFixture('launch_memo', key, data);
  writeFixture('launch_memo', 'default', data);
  console.log(`  recorded launch_memo/${key}`);
}

if (TASKS.includes('territory_review')) {
  const v = await reviewData(DEFAULT_PLAN);
  if (!v || !v.totalVisits) console.warn('  skip territory_review: no visits loaded');
  else {
    const hints = rebalanceHints(v.units, v.reps);
    const key = `${v.planId}|${v.month}|${v.totalVisits}`;
    const { data } = await generateJSON(reviewPrompt(v, hints), reviewSchema, { task: 'territory_review', key, tier: 'smart', noCache: true });
    writeFixture('territory_review', key, data);
    writeFixture('territory_review', 'default', data);
    console.log(`  recorded territory_review/${key}`);
  }
}
await closeDb();
