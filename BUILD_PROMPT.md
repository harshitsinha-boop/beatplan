# Build 4: BeatPlan, the territory and ICP planner for selling software to small businesses (India → GCC)

Create `~/Projects/beatplan` from the **upgraded** starter (README, Step 3). Save this file as `BUILD_PROMPT.md`, copy `~/Projects/datasets/beatplan/*` to `data/raw/`, start Claude Code and say: *"Read CLAUDE.md, docs/INTEGRATIONS.md and BUILD_PROMPT.md, ask me at most 3 questions, then build the core."*

---

## 0. One-liner and who it's for
**BeatPlan: "Which restaurants should my reps visit this week, in what order, with what pitch? An AI sales planner for SaaS that sells to small businesses: Bangalore today, Riyadh and the UAE beyond Dubai tomorrow."**
- **User:** Head of Sales / Country Expansion Lead at a vertical SaaS selling to restaurants and SMBs (POS, billing, inventory, payments).
- **Hiring signal (P0 Revenue / Expansion):** I can design a field-sales engine (ICP, territories, rep capacity, "beat plans" on real roads, pitch) and plan a GCC launch beyond Dubai. Relevant to Petpooja, Vyapar, Razorpay/PhonePe merchant teams, and any Indian SaaS entering the Gulf.

## 1. Data (real)
- **India:** Kaggle "Zomato Bangalore Restaurants" (`zomato.csv`, ~51,717 rows): name, address, location, online_order, book_table, rating, votes, type, cuisines, cost for two, listing type / city.
  - Rows repeat across listing types, so **de-duplicate on (name, address)** and report before/after counts.
  - Drop `reviews_list` / `menu_item` (huge).
- **Saudi:** Kaggle "Riyadh Restaurants 20K" (Foursquare-derived: name, category, rating, price tier, lat/long).
- **UAE beyond Dubai (new):** a one-off **Overpass API** pull of OSM `amenity=restaurant|cafe|fast_food` for **Abu Dhabi, Sharjah, Al Ain, Ras Al Khaimah** (Ajman optional).
  - Fields: name, cuisine, brand / brand:wikidata (chain signal), opening_hours, website / delivery tags (tech-readiness proxy), lat/long.
  - Cache to `data/processed/uae_osm.csv`. Never query from the live site. Respect the usage policy (well under 10,000 queries/day), send a real User-Agent.
  - Say clearly that OSM coverage varies by city. ODbL attribution.
- **Geography for Bangalore:** rows have locality names, not coordinates. Geocode **unique localities only** (~90–100) with **Nominatim** (max 1 request/second, real User-Agent), cached to `data/processed/localities.csv`.
- Honesty: public listing data (state each licence). "Chain" is inferred from name frequency (India/Riyadh) or the brand tag (OSM). **Phone numbers are never used or shown.**

## 2. Depth tools (free, mock-first)
| Tool | What it adds | How |
|---|---|---|
| **OpenRouteService** (free key: Optimization 500/day, Directions 2,000/day; small requests) | **Real road-network beat plans:** the VROOM optimiser orders each rep's daily visits under time windows, and Directions draws the actual road route + km + drive minutes | Precompute in the pipeline: `npm run routes:refresh` at the keys step for every rep × day (≈ 30 optimisations + 30 directions). Until then, haversine + nearest-neighbour + 2-opt is the fallback, marked "estimated". Both are stored so evals can compare. |
| **Overpass API** (keyless) | UAE market data beyond Dubai | One-off pull, cached (above). |
| **Nominatim** (keyless) | Locality coordinates | One-off, cached. |
| **Leaflet + OSM tiles** | Map, routes, territories | Attribution visible. |
| **wa.me deep link** (no API) | "Send today's beat to the rep": opens WhatsApp with the stop list + an OpenStreetMap directions link | `walink.ts`. |
| **Slack/Telegram + Vercel cron** | `monday-beat-plans` job: each rep's week summary, A-tier coverage, rebalancing hints | `notify()`; `/automations`. |
| **Frankfurter FX** | Show SAR / AED / ₹ conversions on the expansion page | `fx.ts`. |
| **Stretch: ORS isochrones** (500/day) | "Where can each rep reach in 20 minutes?" catchment polygons to sanity-check territories | Precomputed per territory centre. |
| **Stretch: grounded expansion memo** | Gemini with Google Search grounding adds 3–5 cited market facts to the launch memo | Only if grounding is available on your free tier; show citations; otherwise skip. |

## 3. Offline pipeline (`/pipeline`, Python)
1. Clean and de-duplicate. Parse rating ("4.1/5"), cost, cuisine count.
   - Flag **chains** (brand ≥ 3 outlets) vs independents.
   - Segment: QSR, Casual dining, Cafe, Cloud kitchen / delivery, Fine dining, Bar / pub.
2. **ICP score** for a restaurant POS / SaaS: a transparent weighted score (outlets, cost band, popularity = votes, rating, cuisine breadth, table booking) **plus a tech-readiness propensity model** that predicts `online_order` as a proxy label **without using `online_order` as a feature**. Tiers A/B/C with plain-English reasons.
3. **Territories:** cluster locality centroids into N rep territories **balanced by ICP-weighted potential** (constrained k-means or greedy balancing). Report balance as the CV of potential per rep. Precompute 3–12 reps.
4. **Beat plans:** a 5-day route per rep with top accounts by tier in the territory, `visits_per_day`, visit duration and 10:00–19:00 time windows.
   - Fallback ordering: haversine + 2-opt.
   - Real ordering: ORS optimisation + directions geometry (keys step).
5. **GCC markets:** the same scoring adapted to Foursquare (Riyadh) and OSM (UAE cities) fields. A **market sizing table** (Bangalore vs Riyadh vs each UAE city): total, A-tier, chains, density per km², tech-readiness share.
6. Tables: `accounts`, `localities`, `icp_scores`, `territories`, `beat_plans`, `beat_routes` (geometry, km, minutes, source = ors | estimated), `markets`, `market_accounts`.

## 4. The agent (Gemini; FAST = Flash-Lite, SMART = Flash)
- **Pitch coach per account:**
  - why this restaurant (from data only);
  - 2 pains to probe;
  - a 1-line opener;
  - 3 discovery questions;
  - likely objection + answer;
  - best channel (walk-in / WhatsApp / call).

  Segment-aware: a cloud kitchen isn't fine dining. **Arabic + English versions for GCC accounts.**
- **Expansion analyst:** "Launch Abu Dhabi + Sharjah with 3 reps for 6 months?" uses `markets` + capacity math (deterministic TS lib) and writes a **launch memo**: target segments, territories, reps needed, months to cover A-tier, risks, Arabic/English collateral needs (stretch: cited market facts).
- **Monthly territory review** (SMART): coverage and A-tier penetration (from logged visits), rebalancing suggestions.
- **"Ask BeatPlan"**: function calling over safe parameterised functions.

## 5. Screens
1. **Home (story)** + tour.
2. **Market map** (`/map`): accounts by tier, territory clusters, real road routes when available, filters (segment, tier, chain, cost band), city switcher **Bangalore · Riyadh · Abu Dhabi · Sharjah · Al Ain · RAK**.
3. **Territory planner** (`/territories`): reps, visits/day, target segments, tier mix → rebalance; a balance bar chart per rep.
4. **Rep beat plan** (`/beat/[rep]`):
   - Mon–Fri list with the route map;
   - km and drive minutes per day, with an "estimated" vs "road network (ORS)" badge;
   - account cards + pitch coach;
   - **Send to rep's WhatsApp** (wa.me);
   - **Download for the field** (print CSS / PDF);
   - **Log visit** (outcome, next step).
5. **Account card** (`/account/[id]`): score breakdown, segment, nearby peers, pitch.
6. **Expansion simulator** (`/expansion`): India vs Riyadh vs UAE cities comparison cards + inputs (reps, months, conversion assumptions) + AI launch memo; SAR / AED / ₹ via live FX.
7. **Monthly review** (`/review`), `/automations`, How it works (Integrations card), Evals.

## 6. Evals
- Propensity model AUC predicting online ordering (held-out) and **lift@A-tier** (share of tech-ready restaurants in A vs C).
- Territory balance: CV of potential per rep (target < 15%) vs a naive geographic split.
- **Route efficiency on real roads:** ORS km and minutes per day for the optimised beat vs the same accounts in random order and vs the haversine 2-opt plan. Report both haversine and road numbers.
- Pitch quality: LLM judge + my hand-check of 10; facts-only check; **Arabic pitch checked by a fluent reader if available, otherwise labelled "machine-written".**
- De-duplication report (rows in → unique restaurants out); OSM pull report (rows per city).
- promptfoo red-team (15 cases): no invented facts about a restaurant, no phone numbers, no stereotyping by cuisine or nationality.

## 7. Demo script (2 min)
1. Bangalore map with A-tier hot spots.
2. Planner: 6 reps balanced.
3. Rep 3's Tuesday beat on real roads: 38 km → 24 km vs random → **Send to WhatsApp**.
4. Pitch coach for a cloud kitchen.
5. City switcher: Sharjah. Expansion simulator: Abu Dhabi + Sharjah with 3 reps → launch memo.
6. Eval table → How it works.

## 8. Build order. Core first, then stretch
**Core:**
1. Cleaning, de-dup, Nominatim cache, Overpass UAE pull, scoring, territories, beats (estimated).
2. Tables + loader.
3. Map.
4. Territory planner.
5. Beat plan + WhatsApp link + printable.
6. Pitch coach (fixtures).
7. Expansion simulator + memo.
8. `routes:refresh` script (ORS) ready for the keys step.
9. Monday job, review.
10. Evals, README, DEMO.md, components map.

**Stretch:** isochrones, grounded memo, Ask BeatPlan.

**Keys last:** Gemini (own project), Neon `beatplan`, GitHub `beatplan`, Vercel, **`ORS_API_KEY` → `npm run routes:refresh`**, Slack, `CRON_SECRET`. Then smoke test and a small live eval.

## 9. Ship it to the hub
Update `builds.json` for `beatplan`: `"status": "live"`, links, 2–3 real result chips, `integrations` (only the ones actually live). Redeploy the hub.

Ask me at most 3 questions, then build.
