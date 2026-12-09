import './_env';
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { Writable } from 'node:stream';

/**
 * Interactive "keys come last" checklist. Run: npm run setup:keys
 * Safe to re-run: every step can be skipped and values are only written to .env.local (gitignored) or Vercel.
 * Keys, tokens and connection strings are typed with hidden input and never printed.
 * `npm run setup:keys -- --finish` skips steps 1–3 and takes every default for the rest (no questions).
 * Order: Gemini → Neon → OpenRouteService road routes (offline, into Neon) → optional integrations + CRON_SECRET
 *        → Vercel env → GitHub push (the Vercel project is connected, so this deploys) → Vercel production deploy → smoke test.
 */
// Output goes through a stream that can be muted, so secrets are not echoed while typed or pasted.
let muted = false;
const out = Object.assign(new Writable({ write(chunk, _enc, cb) { if (!muted) process.stdout.write(chunk); cb(); } }), { isTTY: process.stdout.isTTY, columns: process.stdout.columns });
const rl = readline.createInterface({ input: process.stdin, output: out, terminal: Boolean(process.stdin.isTTY) });

/** --finish: Gemini, Neon and routes are already done; take every default (no questions) for the rest. */
const FINISH = process.argv.includes('--finish');
const ask = async (q: string, def = '') => {
  if (FINISH) { console.log(`${q}: ${def} (default)`); return def; }
  return (await rl.question(`${q}${def ? ` [${def}]` : ''}: `)).trim() || def;
};
/** Hidden input for secrets: nothing is echoed while typing or pasting. */
async function askSecret(q: string): Promise<string> {
  const p = rl.question(`${q} (hidden, press Enter when done): `);
  muted = true;
  try { return (await p).trim(); } finally { muted = false; process.stdout.write(process.stdin.isTTY ? '✓ received\n' : '\n'); }
}
const yes = async (q: string, def = true) => /^y/i.test(await ask(`${q} (y/n)`, def ? 'y' : 'n'));
const step = (n: number, t: string) => console.log(`\n━━ Step ${n}: ${t} ━━`);
const sh = (cmd: string, args: string[], opts: { input?: string; env?: NodeJS.ProcessEnv; quiet?: boolean } = {}) => {
  const r = spawnSync(cmd, args, { stdio: opts.quiet ? ['pipe', 'pipe', 'pipe'] : opts.input ? ['pipe', 'inherit', 'inherit'] : 'inherit', input: opts.input, env: { ...process.env, ...opts.env }, encoding: 'utf8' });
  return { ok: r.status === 0, out: String(r.stdout ?? '').trim(), err: String(r.stderr ?? '').trim() };
};
const has = (c: string) => sh('which', [c], { quiet: true }).ok;

function setEnv(k: string, v: string) {
  let env = fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8') : '';
  const re = new RegExp(`^${k}=.*$`, 'm');
  env = re.test(env) ? env.replace(re, `${k}=${v}`) : env + (env && !env.endsWith('\n') ? '\n' : '') + `${k}=${v}\n`;
  fs.writeFileSync('.env.local', env);
  process.env[k] = v;
}

const summary: Record<string, string> = {};
const repoName = await ask('GitHub repo / Vercel project name', JSON.parse(fs.readFileSync('package.json', 'utf8')).name);

// 1 ── Gemini
step(1, 'Gemini API key (free)');
if (!FINISH && (await yes('Set up Gemini now?'))) {
  console.log('Get a free key: https://aistudio.google.com/apikey');
  let key = '';
  for (let i = 0; i < 3 && !key; i++) {
    const k = await askSecret('Paste ONE GEMINI_API_KEY (stored only in .env.local)');
    if (/\s/.test(k) || (k.match(/(AIza|AQ\.)/g) ?? []).length > 1) console.log('That looks like more than one key pasted together. Paste a single key.');
    else key = k;
  }
  if (key) {
    setEnv('GEMINI_API_KEY', key);
    const models = sh('npx', ['tsx', 'scripts/ai-models.ts', '--write']);
    if (!models.ok) console.log('❌ Google refused the key while listing models (see above).');
    process.loadEnvFile('.env.local');
    setEnv('AI_MODE', 'live');
    const smoke = models.ok ? sh('npx', ['tsx', 'scripts/ai-smoke.ts']) : { ok: false };
    if (smoke.ok) console.log('✅ Gemini smoke test passed');
    else {
      // Never ship a broken live setup: fall back to the saved answers until a working key is in.
      setEnv('AI_MODE', 'mock');
      console.log('❌ Gemini smoke test failed – AI_MODE set back to mock (saved answers). Re-run npm run setup:keys with a working key.');
    }
    summary.gemini = smoke.ok ? 'ok' : 'FAILED (mock mode)';
    if (smoke.ok && (await yes('Re-record fixtures from live Gemini now (npm run ai:record)? Claude can do this afterwards and re-run the tests', false))) sh('npm', ['run', 'ai:record']);
  }
}

// 2 ── Neon
step(2, 'Neon Postgres (free)');
if (!FINISH && (await yes('Set up Neon now?'))) {
  let url = '';
  if (has('neonctl') && (await yes('Create a Neon project with neonctl?', false))) {
    sh('neonctl', ['projects', 'create', '--name', repoName]);
    url = await askSecret('Paste the connection string neonctl printed (pooled)');
  } else {
    console.log(`Open the "${repoName}" project at https://console.neon.tech (create it if missing) → Connect → keep "Connection pooling" on → copy the connection string.`);
    url = await askSecret('Paste DATABASE_URL');
  }
  if (url) {
    setEnv('DATABASE_URL', url);
    setEnv('DB_MODE', 'neon');
    console.log('Creating tables and loading data/processed (a few minutes)…');
    sh('npm', ['run', 'db:migrate']);
    sh('npm', ['run', 'db:load']);
    const count = sh('npx', ['tsx', 'scripts/db-count.ts']);
    console.log(count.ok ? '✅ Neon row-count check done (see above)' : '❌ Row-count check failed');
    summary.neon = count.ok ? 'ok' : 'FAILED';
  }
}

// 3 ── OpenRouteService (offline only: the key never goes to Vercel)
step(3, 'OpenRouteService road routes (free, offline only)');
if (!FINISH && (await yes('Compute real road routes now?'))) {
  if (!process.env.ORS_API_KEY) {
    console.log('Free key: https://openrouteservice.org/dev/#/signup → Dashboard → copy the key. It stays in .env.local and is NOT sent to Vercel.');
    const key = await askSecret('Paste ORS_API_KEY');
    if (key) setEnv('ORS_API_KEY', key);
  }
  if (process.env.ORS_API_KEY) {
    if (process.env.DB_MODE !== 'neon') console.log('Note: DB_MODE is not neon, so routes go to the local database and the CSVs; run npm run db:load against Neon later.');
    console.log('All seven default plans: 120 rep-days = 120 optimisations + 360 directions, about 10 minutes (cached, rate-limited).');
    const r = sh('npm', ['run', 'routes:refresh']);
    summary.routes = r.ok ? 'ok' : 'FAILED (re-run npm run routes:refresh; finished rep-days are cached)';
    if (r.ok) sh('npm', ['run', 'eval'], { quiet: true }); // refresh the road-coverage eval in evals/REPORT.md
  }
}

// 4 ── Optional integrations
step(4, 'Optional integrations (all skippable: mock mode works without them)');
// What Vercel gets in step 6. ORS_API_KEY is deliberately absent: routes are computed offline.
const ENV_KEYS = ['DB_MODE', 'DATABASE_URL', 'AI_MODE', 'GEMINI_API_KEY', 'GEMINI_FAST_MODEL', 'GEMINI_SMART_MODEL', 'GEMINI_FALLBACK_MODEL', 'AI_DAILY_BUDGET', 'APP_URL', 'NEXT_PUBLIC_PORT_URL',
  'SLACK_WEBHOOK_URL', 'SLACK_CHANNEL_LABEL', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'RESEND_API_KEY', 'RESEND_TO', 'RESEND_FROM',
  'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TO', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL', 'CRON_SECRET', 'DEMO_PASSCODE'];

async function optional(name: string, help: string, fields: { k: string; q: string; def?: string; secret?: boolean }[], test?: string) {
  if (!(await yes(`Set up ${name}?`, false))) return;
  console.log(help);
  for (const f of fields) { const v = f.secret ? await askSecret(f.q) : await ask(f.q, f.def); if (v) setEnv(f.k, v); }
  if (test) {
    const r = sh('npx', ['tsx', 'scripts/test-send.ts', test]);
    summary[name] = r.ok ? 'ok' : 'FAILED';
    console.log(r.ok ? `✅ ${name} test sent (Vercel gets the values in step 5)` : `❌ ${name} test failed: read the message above, fix .env.local and re-run`);
  }
}
await optional('Slack', 'Create an incoming webhook: https://api.slack.com/messaging/webhooks', [{ k: 'SLACK_WEBHOOK_URL', q: 'SLACK_WEBHOOK_URL', secret: true }, { k: 'SLACK_CHANNEL_LABEL', q: 'Channel name to show in the UI', def: '#beat-plans' }], 'slack');
await optional('Telegram', 'Create a bot with @BotFather, send it a message, then get your chat id from https://api.telegram.org/bot<TOKEN>/getUpdates', [{ k: 'TELEGRAM_BOT_TOKEN', q: 'TELEGRAM_BOT_TOKEN', secret: true }, { k: 'TELEGRAM_CHAT_ID', q: 'TELEGRAM_CHAT_ID' }], 'telegram');
await optional('Resend email', 'Free key: https://resend.com/api-keys . Until you verify a domain, RESEND_TO must be your own Resend account email.', [{ k: 'RESEND_API_KEY', q: 'RESEND_API_KEY', secret: true }, { k: 'RESEND_TO', q: 'RESEND_TO (your own email)' }], 'email');
await optional('WhatsApp test number', 'Meta for Developers → your app → WhatsApp → API setup: https://developers.facebook.com/apps . Add and verify your phone as a recipient. The temporary token expires in ~24 h.', [{ k: 'WHATSAPP_TOKEN', q: 'WHATSAPP_TOKEN', secret: true }, { k: 'WHATSAPP_PHONE_NUMBER_ID', q: 'WHATSAPP_PHONE_NUMBER_ID' }, { k: 'WHATSAPP_TO', q: 'WHATSAPP_TO (your number, digits only with country code)', secret: true }], 'whatsapp');
await optional('Langfuse tracing', 'Free Hobby project: https://cloud.langfuse.com → Settings → API keys', [{ k: 'LANGFUSE_PUBLIC_KEY', q: 'LANGFUSE_PUBLIC_KEY' }, { k: 'LANGFUSE_SECRET_KEY', q: 'LANGFUSE_SECRET_KEY', secret: true }, { k: 'LANGFUSE_BASE_URL', q: 'LANGFUSE_BASE_URL', def: 'https://cloud.langfuse.com' }], 'langfuse');
if (!process.env.CRON_SECRET && (await yes('Generate a CRON_SECRET (lets Vercel Cron run the Monday job)?', true))) { setEnv('CRON_SECRET', (await import('node:crypto')).randomBytes(24).toString('hex')); console.log('✅ CRON_SECRET generated (not printed).'); }
if (await yes('Set a DEMO_PASSCODE (required to press "Run now" once live sending is on)?', false)) { const p = await askSecret('DEMO_PASSCODE'); if (p) setEnv('DEMO_PASSCODE', p); }

// 5 ── Vercel env (before the push: the Vercel project is connected to GitHub, so a push deploys)
step(5, 'Vercel project env (Hobby)');
let vercelReady = false;
if (await yes('Send the env values to the Vercel project now?')) {
  if (!has('vercel')) console.log('Install the CLI first: npm i -g vercel');
  else {
    sh('vercel', ['link', '--yes', '--project', repoName]);
    for (const k of ENV_KEYS) {
      const v = process.env[k];
      if (!v) continue;
      sh('vercel', ['env', 'rm', k, 'production', '--yes'], { quiet: true });
      sh('vercel', ['env', 'add', k, 'production'], { input: v + '\n' });
    }
    vercelReady = true;
  }
}

// 6 ── GitHub
step(6, 'GitHub repo');
let repoUrl = '';
if (await yes('Create the public GitHub repo (if needed) and push?')) {
  if (!sh('gh', ['auth', 'status'], { quiet: true }).ok) { console.log('Run `gh auth login` in another terminal, then continue.'); await ask('Press Enter when done'); }
  if (!fs.existsSync('.git')) { sh('git', ['init', '-b', 'main']); sh('git', ['add', '-A']); sh('git', ['commit', '-m', 'Initial commit']); }
  // Commit only what this script changed (road routes and the refreshed eval report); never sweep in other files.
  sh('git', ['add', '--', 'data/processed/beat_routes.csv', 'data/processed/beat_plans.csv', 'evals/REPORT.md'], { quiet: true });
  if (!sh('git', ['diff', '--cached', '--quiet'], { quiet: true }).ok) {
    sh('git', ['commit', '-q', '-m', 'Road routes from OpenRouteService\n\nnpm run routes:refresh for the seven default plans; evals/REPORT.md refreshed.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>']);
  }
  const hasOrigin = sh('git', ['remote', 'get-url', 'origin'], { quiet: true }).ok;
  const r = hasOrigin ? sh('git', ['push', '-u', 'origin', 'HEAD']) : sh('gh', ['repo', 'create', repoName, '--public', '--source', '.', '--remote', 'origin', '--push']);
  repoUrl = sh('gh', ['repo', 'view', '--json', 'url', '-q', '.url'], { quiet: true }).out;
  summary.github = r.ok ? repoUrl : 'FAILED';
}

// 7 ── Vercel deploy
step(7, 'Vercel production deploy');
let liveUrl = '';
if (vercelReady && (await yes('Deploy to production now?'))) {
  console.log('Building on Vercel (2–4 minutes)…');
  const d = sh('vercel', ['--prod', '--yes'], { quiet: true });
  const deployment = (d.out.match(/https:\/\/[^\s]+\.vercel\.app/g) ?? []).pop() ?? '';
  // The deployment's own URL can sit behind Vercel's login; the production alias (shortest *.vercel.app) is public.
  const ins = sh('vercel', ['inspect', deployment], { quiet: true });
  const aliases = [...new Set(`${ins.out}\n${ins.err}`.match(/https:\/\/[a-z0-9-]+\.vercel\.app/g) ?? [])].filter((u) => u !== deployment).sort((a, b) => a.length - b.length);
  liveUrl = aliases[0] ?? deployment;
  console.log(d.ok ? `✅ Deployed: ${liveUrl}` : `❌ Deploy failed – run \`vercel --prod\` to see the log\n${d.err.split('\n').slice(-15).join('\n')}`);
  if (d.ok && repoUrl) sh('gh', ['repo', 'edit', '--homepage', liveUrl], { quiet: true });
  summary.vercel = d.ok ? liveUrl : 'FAILED';
}

// 8 ── Smoke test
step(8, 'Smoke test the production URL');
if (liveUrl && (await yes('Run the smoke test against production?'))) {
  const r = sh('npx', ['tsx', 'scripts/smoke-test.ts', liveUrl, ...(process.env.AI_MODE === 'live' ? ['--live'] : [])]);
  summary.smoke = r.ok ? 'passed' : 'FAILED';
}

// 9 ── Summary
step(9, 'Done');
console.log(`Live URL : ${liveUrl || '(not deployed)'}\nRepo URL : ${repoUrl || '(not created)'}\nChecks   : ${JSON.stringify(summary)}`);
console.log('\nNext (Claude can do these): re-record the saved AI answers and re-run the tests, regenerate the pitch hand-check with live pitches, a small live eval, and the hub entry. Demo script: docs/DEMO.md.');
rl.close();
