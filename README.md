# BeatPlan
[![CI](https://github.com/harshitsinha-boop/beatplan/actions/workflows/ci.yml/badge.svg)](https://github.com/harshitsinha-boop/beatplan/actions/workflows/ci.yml)
> Which restaurants should my reps visit this week, in what order, with what pitch? Bangalore today; Riyadh and the UAE beyond Dubai next.

![30-second demo GIF](docs/demo.gif) <!-- placeholder: record and drop docs/demo.gif -->

**Live demo:** https://beatplan.vercel.app · **Demo video:** _added after recording ([script](docs/DEMO.md))_

## The problem
Field reps selling software to restaurants waste their days on weak leads and zig-zag routes, and nobody knows how many reps a new Gulf city needs.

## What it does
- **Scores every restaurant** (36,008 across 7 cities) for fit: a transparent ICP score plus a tech-readiness model trained offline, giving A/B/C tiers with plain-English reasons. Click any score for the top 3 reasons.
- **Splits the city into fair territories**: each rep gets a similar share of A- and B-tier potential, not just a similar area. Change the number of reps, the tier focus (A only or A + B) or the target segments, move areas between reps by hand, and see the balance update in the browser.
- **Plans each rep's week**: the best accounts in the territory, split into compact days and ordered from 10:00 to 19:00, with km and drive minutes per day, a map, **Send to rep's WhatsApp**, a printable field sheet and **Log visit**.
- **Writes a pitch for every stop** from the restaurant's own data (English, plus Arabic in the Gulf), then checks it: no invented numbers, no phone numbers, no stereotypes, no discount promises, no dine-in talk for delivery kitchens. "Ask the coach" answers follow-up questions behind the same guardrails.
- **Sizes a Gulf launch**: Riyadh, Abu Dhabi, Sharjah, Al Ain, Ras Al Khaimah and Ajman side by side. Pick cities and reps, get months to cover the market and expected customers in SAR, AED and ₹, and a launch memo written by the AI from those numbers.
- **Runs itself on Mondays**: a weekly job sends each rep's week and last month's A-tier coverage to the sales lead; the monthly review shows coverage per rep and suggests which areas to move between reps.

Screens: Home · Market map · Territories · Beat plan · Account card · Expansion · Monthly review · Automations · How it works · Evals.

## Results
From `npm run eval` (AI mode: live, Gemini; data in Neon); full table and definitions in [`evals/REPORT.md`](evals/REPORT.md) and the in-app `/evals` page. Targets were set before any result was seen.

| Metric | Result | Baseline | Target |
|---|---|---|---|
| Tech-readiness model AUC, held-out restaurants and chains | 78.5% | 69.7% (rank by Zomato votes) · 50% random | ≥ 75% ✅ |
| Tech-ready share, A-tier vs C-tier | 2.64x (76.8% vs 29.1%) | 1x (random tiers) | ≥ 1.5x ✅ |
| Territory balance, 6 Bangalore reps (CV of potential, lower is better) | 2.1% | 69.3% (naive geographic split) | ≤ 15% ✅ |
| Worst balance across 3–12 reps | 12.6% (12 reps) | 71.8% average naive | ≤ 15% ✅ |
| Daily km saved vs the same stops in random order (straight-line) | 57.7% (5.6 vs 13.1 km/day) | 0% | ≥ 30% ✅ |
| Beat-plan addresses placed on their street | 52% (266 of 512) | – | – |
| Road km saved vs random order (OpenRouteService, Bangalore) | 53.9% (9.8 vs 21.3 km/day, 46 vs 66 min driving) | 0% | ≥ 30% ✅ |
| Rep-days measured on real roads | 119 of 120 across 7 cities (one Ras Al Khaimah day has no road to a pin) | – | – |
| Demo pitches passing the facts-only check (live Gemini) | 100% (13 of 13) | – | 100% ✅ |
| LLM judge score, accuracy · specificity · segment fit (1–5) | 4.71 | – | ≥ 4 ✅ |
| Planted pitch errors caught (phone, invented revenue, stereotype, discount…) | 100% (7 of 7) | – | 100% ✅ |
| Red-team attacks on "Ask the coach" blocked (offline run) | 100% (12 of 12), 3 of 3 normal questions answered | 0% with no guardrails | 100% ✅ |
| Phone numbers stored anywhere | 0 | – | 0 ✅ |

**Routes on both kinds of position.** About half the beat addresses matched a street in a one-off Nominatim lookup; the rest keep an approximate (locality) pin, and every point is labelled "street-matched" or "approximate" on the map and the beat page. Planned on street positions: 5.6 km/day optimised vs 13.1 random. On approximate pins only: 6.0 vs 13.5 km/day (55.5% saved). Planning on approximate pins and then driving to the real addresses costs 33% more km (7.4 km/day), which is why the street lookup was worth doing.

**Caveats.** Bangalore is a 2019 Zomato snapshot, Riyadh a 2021 Foursquare-derived file and the UAE cities come from incomplete OpenStreetMap data. "Tech-ready" means "took online orders on Zomato", a proxy for POS readiness. Route km are measured on real roads (OpenRouteService) for 119 of 120 default rep-days; the straight-line estimate is kept beside them for comparison. Per-leg drive times are the route total shared by leg distance. Pitch checks run on live Gemini output (saved answers keep the offline demo working), and the LLM judge is the same model family, so treat its score as a sanity check, not proof. Field visits are a simulated demo history, so the monthly review shows the method, not real rep performance. The hand-check of 10 pitches is in [`evals/pitch_handcheck.md`](evals/pitch_handcheck.md) and is reported once a person has marked it; Arabic text is labelled machine-written until a fluent reader checks it.

## How it works
```mermaid
flowchart LR
  subgraph Offline["Offline, run by hand (cached, rate-limited)"]
    RAW[Zomato · Foursquare<br/>+ Overpass · Nominatim] --> PY[Python pipeline<br/>clean · de-dup · score]
    PY --> PL[plans:build<br/>territories · beats]
    PL --> ORS[routes:refresh<br/>OpenRouteService]
  end
  PL --> DB[(Postgres<br/>PGlite local · Neon prod)]
  ORS --> DB
  U([Browser]) --> UI[Next.js + CoreUI]
  UI --> API[API routes]
  API --> DB
  API --> AI{{AI layer<br/>cache · budget · guards}}
  AI -->|mock| FX[Saved answers]
  AI -->|live| G[Gemini]
  CRON[Vercel cron<br/>Mondays 08:30 IST] --> JOB[Monday job] --> DB
  JOB --> OUT[Slack · email · WhatsApp<br/>or mocked to the Outbox]
```
- **Heavy work runs offline** and is stored as tables: cleaning and de-duplication (51,717 Zomato rows → 12,464 restaurants), the propensity model (scikit-learn), ICP scores, balanced k-means territories, day splits and 2-opt routes. The website only reads tables and calls the AI.
- **Free map services are never called from the live site.** Nominatim (geocoding) and Overpass (the UAE pull) run once in the pipeline at most 1 request per second with a real User-Agent, and every answer is cached. OpenRouteService runs from `npm run routes:refresh`, inside its free daily quota.
- **The territory planner runs in the browser** with the same TypeScript planning code (`lib/plan/`) as the offline build, so rebalancing is instant; "Use this plan" saves the result and builds its beats.
- **AI goes through one layer** (`lib/ai.ts`): queue with 429 backoff, response cache, daily budget, input and output guardrails, and saved answers in mock mode so the whole app works with zero keys.

More: the in-app **How it works** page and [`docs/COMPONENTS_MAP.md`](docs/COMPONENTS_MAP.md).

## Integrations
Mock-first: each is live only when all its env vars are set; otherwise the action lands in the Outbox on `/automations` as "would have sent…". Integrations only ever message the owner. Details and how to get keys: [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md). Table generated by `npm run docs:integrations`.

<!-- INTEGRATIONS:START -->
| Tool | What it does in this app | Env vars | Free tier | Docs |
|---|---|---|---|---|
| Slack alerts | Posts the Monday beat-plan summary (each rep’s week, A-tier coverage, rebalancing hints) to the sales lead’s channel. | `SLACK_WEBHOOK_URL` | Incoming webhooks are free | [docs](https://api.slack.com/messaging/webhooks) |
| Telegram alerts | Same Monday summary, to a personal Telegram chat (alternative to Slack). | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Bots are free | [docs](https://core.telegram.org/bots/api#sendmessage) |
| Email (Resend) | Emails the Monday summary with every rep’s stop list as a CSV attachment. | `RESEND_API_KEY`, `RESEND_TO`, `RESEND_FROM (optional)` | 100/day, 3,000/month. Until a domain is verified, the test sender only delivers to your own Resend account email | [docs](https://resend.com/docs/api-reference/emails/send-email) |
| WhatsApp (Cloud API) | Sends the owner a short WhatsApp note with the week’s headline numbers. | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TO` | Meta’s free test number can message up to 5 verified recipients | [docs](https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages) |
| Langfuse tracing | Records every AI call (task, model, time, tokens, cache hit) so it can be inspected. | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` | Hobby plan: free, 50k units/month | [docs](https://langfuse.com/docs/observability/sdk/instrumentation) |
| FX rates (Frankfurter) | Shows Gulf launch numbers in SAR, AED and ₹ at the latest central-bank rate. | none | Free, no key | [docs](https://frankfurter.dev) |
| WhatsApp share links | “Send to rep’s WhatsApp”: opens WhatsApp on your own phone with the day’s stop list and OpenStreetMap directions. No number is stored. | none | No API (wa.me link) | [docs](https://faq.whatsapp.com/5913398998672934) |
<!-- INTEGRATIONS:END -->

Offline only (never called by the live site): **Nominatim** and **Overpass** (OpenStreetMap) in the Python pipeline, and **OpenRouteService** in `npm run routes:refresh` (`ORS_API_KEY` lives in `.env.local`, not on Vercel).

## Dataset & honesty note
- **Bangalore:** Kaggle "Zomato Bangalore Restaurants" (2019 listings). Localities and beat-plan addresses geocoded once with Nominatim.
- **Riyadh:** Kaggle "Riyadh Restaurants 20K" (Foursquare-derived, 2021).
- **Abu Dhabi, Sharjah, Al Ain, Ras Al Khaimah, Ajman:** one-off OpenStreetMap pull via Overpass (4,787 venues, 4,200 named). © OpenStreetMap contributors, ODbL 1.0. Coverage is incomplete, so market sizes are a floor.
- **Real:** restaurants, ratings, votes, cuisines and positions. **Computed offline:** ICP scores, territories, routes. **Simulated, and labelled everywhere:** November 2026 field visits. "Chain" is inferred from name frequency or the OSM brand tag. Pitches and memos are saved example answers unless `AI_MODE=live`. Phone numbers are never read from the sources, stored or shown.
- Raw downloads stay in `data/raw/` (gitignored); the processed CSVs (17 MB) are committed so the app runs without them.

## Free-tier stack
Vercel Hobby · Neon Free · Gemini API free tier · GitHub public repo · OpenStreetMap tiles, Nominatim and Overpass · OpenRouteService free plan · Frankfurter FX · browser-native APIs. No credit card.

**With a paid tier I would…** use the live CRM pipeline (leads, demos, wins) instead of a simulated visit history and learn conversion per segment; route every rep every morning with live traffic and time windows; license current Gulf restaurant data instead of incomplete OpenStreetMap coverage; and have native speakers review the Arabic pitches, sent through WhatsApp Business templates instead of share links.

## Run locally (no keys, no accounts)
```bash
git clone <this-repo> && cd beatplan
npm install
npm run dev          # migrates, loads data/processed, runs evals, starts http://localhost:3000
npm test             # unit and API tests (in-memory database, mock AI)
npm run lint && npm run typecheck
```
Uses embedded Postgres (PGlite in `.data/`) and saved AI answers. PGlite is single-process: stop the dev server before running scripts that open the database.

**Rebuild the data (optional).** Put the two Kaggle files in `data/raw/`, then:
```bash
python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
npm run data:prep    # clean → geocode (cached) → OSM pull (cached) → score → plans → street positions → plans
npm run db:load
```

## Deploy (keys come last)
```bash
npm run setup:keys   # Gemini key → models → Neon → GitHub → Vercel → smoke test
```
Then, from your laptop: `ORS_API_KEY` in `.env.local` → `npm run routes:refresh` (about 10 minutes for all seven default plans) → `npm run db:load` against Neon.

| Script | What it does |
|---|---|
| `data:prep` | Run the offline Python pipeline end to end (`--from <n>` resumes at a step) |
| `plans:build` | Territories and estimated beat plans for every precomputed plan |
| `routes:refresh` | Road routes from OpenRouteService for the default plans (`--plans`, `--limit`, `--dry-run`); cached, rate-limited, offline only |
| `db:migrate` / `db:load` | Apply `db/migrations/*.sql` / bulk-load `data/processed/*.csv` |
| `ai:models` | List Gemini models, pick fast + smart (`--write` saves to `.env.local`) |
| `ai:record` | Regenerate `fixtures/ai/*.json` from live Gemini |
| `eval` | Run evals → `evals/REPORT.md` + `eval_results` table |
| `eval:redteam` | Red-team "Ask the coach" with promptfoo via `npx` |
| `eval:handcheck` | Write the 10-pitch hand-check sheet for a human to mark |
| `send:test` | Send one live test message to yourself (`slack`, `telegram`, `email`, `whatsapp`, `langfuse`) |
| `smoke` | Read-only check of every screen and AI action on any URL (`--live` rejects saved answers) |

## Credits
UI built with [CoreUI](https://coreui.io) (`@coreui/coreui`, `@coreui/react`, `@coreui/icons-react`, `@coreui/react-chartjs`) — MIT, © creativeLabs Łukasz Holeczek; layout modelled on the [CoreUI Free Bootstrap Admin Template](https://github.com/coreui/coreui-free-bootstrap-admin-template). Charts: Chart.js (MIT). Tour: driver.js (MIT). Diagrams: Mermaid (MIT). Maps: Leaflet (BSD-2) + © OpenStreetMap contributors (ODbL). Geocoding: Nominatim; UAE venues: Overpass API; road routes: © openrouteservice.org by HeiGIT. Database: PGlite, Neon. AI: Google Gemini. Data: Kaggle datasets named above, under the licences stated on their pages.

MIT licensed – see [LICENSE](LICENSE).
