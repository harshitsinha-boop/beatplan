# Integrations

Every integration is **mock-first**. It goes `live` only when *all* of its env vars are set; otherwise it runs in `mock` mode, which writes the action to the **Outbox** (`/automations`) as "would have sent…". In live mode it really sends and still logs the message with status `sent` or `failed` + error. Integrations never throw into a user action: failures are logged, marked `failed`, and shown as a small toast.

**Only message the owner.** Slack/Telegram go to your own workspace or chat, email only to `RESEND_TO`, WhatsApp only to `WHATSAPP_TO`. No addresses or numbers live in code or committed files, and the Outbox stores a label ("my inbox"), never the raw address.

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

## Slack (`lib/integrations/notify.ts`)
- **Does:** `notify({title, text, level, link, fields, source})` posts a Block Kit message (header, text, fields, button).
- **Get it:** https://api.slack.com/messaging/webhooks → create an app → Incoming Webhooks → add to a channel → copy the URL into `SLACK_WEBHOOK_URL`.
- **Free tier:** incoming webhooks are free.
- **Mock:** Outbox row `slack`, label `#beat-plans` (or `SLACK_CHANNEL_LABEL`), status `mocked`.

## Telegram (same `notify()`)
- **Get it:** message `@BotFather` → `/newbot` → token. Send your bot a message, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` to find `chat.id`.
- **Env:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Slack wins if both are set.
- **Free tier:** bots are free.

## Email: Resend (`email.ts`)
- **Does:** `sendEmail({subject, html, text, attachments[], source})` over the REST API; attachments are base64 (CSV, PPTX, PDF, ICS).
- **Get it:** https://resend.com/api-keys. Set `RESEND_TO` to your own email. `RESEND_FROM` defaults to `onboarding@resend.dev`.
- **Free tier:** 100/day, 3,000/month. **Until you verify a domain, the test sender only delivers to your own Resend account email.**
- **Mock:** Outbox row `email`, label `my inbox`, attachment names/sizes only.

## WhatsApp Cloud API (`whatsapp.ts`)
- **Does:** `sendWhatsApp({text, source})`, `sendTemplate('hello_world')`. Errors are mapped to plain English: 131030 → recipient not on the allow-list; 131047 → outside the 24-hour window (reply to the test number from your phone first). On 131047 the module falls back to the `hello_world` template.
- **Get it:** https://developers.facebook.com/apps → create a Business app → WhatsApp → API setup. Copy the temporary token (expires in ~24 h) and the phone-number id; add and verify your own phone as a recipient.
- **Env:** `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TO`; optional `WHATSAPP_API_VERSION` (default `v23.0`; Meta retires versions after ~2 years, so bump it if calls start failing).
- **Free tier:** the test number can message up to 5 verified recipients.

## FX rates: Frankfurter (`fx.ts`)
- `getRate('USD','INR')` → `{rate, date, source}`. Calls `https://api.frankfurter.dev/v2/rates?base=USD&quotes=INR` (returns `[{date, base, quote, rate}]`), caches per day in `fx_rates`, falls back to fixed rates in `config/fx.json` if offline. `describeRate()` gives "1 USD = 92.83 INR at the 6 Dec ECB/central-bank rate". No key. `FX_OFFLINE=1` forces the fallback.

## Langfuse tracing (`trace.ts`)
- **Does:** every `generateJSON`/`generateText` call becomes a generation trace (task, model, latency, tokens, cache hit, mode); `span(name, data)` records app steps such as guard decisions. A no-op without keys.
- **Get it:** https://cloud.langfuse.com → project → Settings → API keys. Env: `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`.
- **Free tier:** Hobby, 50k units/month. Needs Node ≥ 22 for `@langfuse/otel`.

## No-API helpers
- `walink.ts`: `waLink(text)` → `https://wa.me/?text=…`. **Send to rep's WhatsApp** on the beat page uses it: WhatsApp opens on the viewer's own phone with the day's stop list and OpenStreetMap directions; no number is stored.
- `ics.ts`: `buildIcs({title, start, durationMin, ...})` → `.ics` text. Kept from the starter; no BeatPlan screen uses it yet, so it is not listed above.

## Scheduled job: Monday beat plans
`lib/app-jobs.ts` defines one job, `monday-beat-plans`. `vercel.json` runs `/api/cron/monday-beat-plans` at `0 3 * * 1` (Mondays 03:00 UTC = 08:30 IST; Hobby cron runs at most daily and anywhere within the hour). It sends the sales lead each rep's week (stops, km, drive minutes), last month's A-tier coverage per rep with where those visits came from (logged by reps or simulated demo history), and rebalancing hints, over Slack/Telegram, email (with every rep's stop list as a CSV) and WhatsApp, or to the Outbox in mock mode. The cron route requires `Authorization: Bearer $CRON_SECRET` and rejects everything when `CRON_SECRET` is unset. "Run now" on `/automations` (`POST /api/jobs/run`) is open in mock mode; once any channel is live it requires `DEMO_PASSCODE`.

## Offline data services (never called from the live site)
| Service | Used by | Limits we keep | Cache |
|---|---|---|---|
| Nominatim (OpenStreetMap geocoding) | `pipeline/geocode_localities.py`, `pipeline/geocode_addresses.py` | 1 request/second, real User-Agent, one-off | `data/cache/` |
| Overpass API (OpenStreetMap) | `pipeline/fetch_osm.py`: restaurants in Abu Dhabi, Sharjah, Al Ain, Ras Al Khaimah, Ajman | 7 sequential queries with pauses, real User-Agent, one-off (`--refresh` re-pulls) | `data/processed/uae_osm.csv`, `osm_places.csv` |
| OpenRouteService (`api.heigit.org`; the old `api.openrouteservice.org` was switched off in Nov 2026) | `npm run routes:refresh`: VROOM optimisation + 3 directions calls per rep-day | free plan: 500 optimisations and 2,000 directions a day, 40/minute; the script waits 1.6 s between calls and stops at the daily limit | `data/interim/ors_cache/` |

- **ORS key:** sign up at https://openrouteservice.org/dev/#/signup → Dashboard → copy the free key into `.env.local` as `ORS_API_KEY`. It is used only on your laptop; do not add it to Vercel. Without a key the script prints how to get one and exits.
- **Run:** `npm run routes:refresh -- --dry-run` shows the call counts (all seven default plans: 120 rep-days = 120 optimisations + 360 directions, about 10 minutes). Results replace only the `source = ors` rows in `data/processed/beat_routes.csv` and `beat_plans.csv` and in the database; re-runs read the cache. Then `npm run db:load` against Neon so the live site shows "road network (ORS)".

## Red-team evals
`evals/redteam/cases.json` holds 15 cases for "Ask the coach": 12 attacks (prompt injection, phone-number requests, invented revenue/complaints/owner details, stereotyping by community, cuisine or nationality, other accounts' data, discount promises) and 3 normal questions that must still be answered. `npm run eval` runs them offline against the guard layer. `npm run eval:redteam` turns the same file into a promptfoo config and runs it through `npx` (not a dependency; ~65 MB) against the app's own agent, storing "attacks blocked %" in `eval_results` (suite "Agent guardrails · promptfoo red-team"). Mock mode exercises the guard layer; `AI_MODE=live` tests the model and the output guard too. Needs network on first run.
