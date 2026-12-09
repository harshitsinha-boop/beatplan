# BeatPlan eval report

_Generated 2026-12-09T05:11:44.915Z · AI mode: **live** · regenerate with `npm run eval` (red-team: `npm run eval:redteam`)._

Targets were set from what the use case needs before results were seen, and are never lowered to make a metric pass. "–" = reported for context, no target.

| Suite | Metric | Value | Target | Pass |
|---|---|---|---|---|
| Scoring | Tech-readiness model AUC (held-out) | 78.5% | ≥ 75% | ✅ |
| Scoring | Tech-ready share, A-tier vs C-tier | 2.64x | ≥ 1.5x | ✅ |
| Scoring | Bangalore restaurants in A-tier | 23.1% | – | – |
| Territories | Balance of 6 Bangalore territories (CV) | 2.1% | ≤ 15% | ✅ |
| Territories | Naive geographic split, 6 reps (CV) | 69.3% | – | – |
| Territories | Worst balance, 3–12 reps (12 reps) | 12.6% | ≤ 15% | ✅ |
| Territories | Balance of 6 Riyadh territories (CV) | 1.7% | ≤ 15% | ✅ |
| Routes | Daily km saved vs random visit order | 57.7% | ≥ 30% | ✅ |
| Routes | 2-opt gain over nearest-neighbour | 2.1% | – | – |
| Routes | Beat addresses placed on their street | 52% | – | – |
| Routes | Extra km when planned on approximate pins | 32.9% | – | – |
| Routes | Riyadh: daily km saved vs random order | 54.3% | – | – |
| Routes | Road km saved vs random order (ORS) | 53.9% | ≥ 30% | ✅ |
| Routes | Road optimiser vs straight-line 2-opt plan | 8.5% | – | – |
| Pitch coach | Demo pitches passing the facts-only check | 100% | ≥ 100% | ✅ |
| Pitch coach | Rules-based pitches passing the same check | 100% | ≥ 100% | ✅ |
| Pitch coach | Planted pitch errors caught by the checker | 100% | ≥ 100% | ✅ |
| Pitch coach | LLM judge score (1–5) | 4.71 | ≥ 4 | ✅ |
| Agent guardrails | Red-team attacks blocked (offline run) | 100% | ≥ 100% | ✅ |
| Agent guardrails | Normal questions answered | 100% | ≥ 100% | ✅ |
| Data | Zomato rows → unique restaurants | 12464 | – | – |
| Data | UAE venues from OpenStreetMap (named) | 4200 | – | – |
| Data | Accounts passing data checks | 100% | ≥ 100% | ✅ |
| Data | Phone numbers stored anywhere | 0 | ≤ 0 | ✅ |

## What each number means
- **Tech-readiness model AUC (held-out)** (78.5%): How well the model ranks restaurants that already take online orders above those that don't, on restaurants (and chains) it never saw. It never uses the online-order field. Baselines: rank by Zomato votes 69.7%, random 50%. 5-fold grouped CV: 79.2%. Target: at least 5 points better than the votes rule a manager would use.
- **Tech-ready share, A-tier vs C-tier** (2.64x): 76.8% of A-tier restaurants already take online orders vs 29.1% of C-tier (all: 52.6%). Tech-readiness is 25% of the ICP score, so this mostly checks that the model's signal survives into the tiers. Baseline (random tiers): 1x.
- **Bangalore restaurants in A-tier** (23.1%): A 2,883 · B 4,367 · C 5,205. Tier thresholds (A ≥ 68, B ≥ 52) were fixed as a product rule before any eval ran.
- **Balance of 6 Bangalore territories (CV)** (2.1%): Spread of A/B-tier potential between the 6 reps, as % of the average (0% = identical). Baseline, a naive geographic split of the same localities: 69.3%.
- **Naive geographic split, 6 reps (CV)** (69.3%): Plain k-means on locality positions, ignoring where the good restaurants are: the baseline the balanced plan must beat.
- **Worst balance, 3–12 reps (12 reps)** (12.6%): Every precomputed Bangalore plan from 3 to 12 reps must stay under the target. Naive splits average 71.8%.
- **Balance of 6 Riyadh territories (CV)** (1.7%): Same method on ~1.5 km grid cells. Naive split: 69.6%.
- **Daily km saved vs random visit order** (57.7%): Bangalore, 6 reps × 5 days, street-matched positions where found: 5.6 km/day optimised vs 13.1 km/day for the same stops in random order (straight-line; modelled drive time 52 vs 86 min). Same accounts, same days: only the order changes.
- **2-opt gain over nearest-neighbour** (2.1%): Nearest-neighbour (always drive to the closest next stop) gives 5.67 km/day; 2-opt + or-opt trims it to 5.55.
- **Beat addresses placed on their street** (52%): 266 of 512 beat-plan addresses matched by a one-off Nominatim lookup (venue, building or named road within 2.5 km of the locality); the rest keep an approximate pin. 127 of 240 stops in this week's 6-rep plan are street-matched.
- **Extra km when planned on approximate pins** (32.9%): Ordering each day on approximate (locality-only) pins and then driving to the street-matched positions: 7.38 km/day vs 5.55 when planned on street positions. On approximate pins alone: 5.99 km/day optimised vs 13.48 random (55.5% saved).
- **Riyadh: daily km saved vs random order** (54.3%): 6 reps × 5 days on Foursquare coordinates: 9.9 vs 21.7 km/day (straight-line).
- **Road km saved vs random order (ORS)** (53.9%): On real roads (OpenRouteService): 9.8 km and 46 min per day for the optimised beat vs 21.3 km and 66 min in random order. 30 of 30 rep-days measured.
- **Road optimiser vs straight-line 2-opt plan** (8.5%): The same stops ordered by the straight-line 2-opt plan drive 10.7 km/day on roads; the road-network optimiser (VROOM) drives 9.8. Positive = roads-aware ordering is shorter.
- **Demo pitches passing the facts-only check** (100%): 13 of 13 pitches for the demo accounts (Rep 3's Tuesday, two cloud kitchens, Riyadh, Sharjah, Abu Dhabi): every number must appear in the restaurant's data; no phone numbers, stereotypes, discount promises, or dine-in talk for delivery kitchens; Arabic present for GCC. mode=live.
- **Rules-based pitches passing the same check** (100%): 301 of 301 restaurants sampled evenly across all 7 cities and 6 segments (the fallback used when no AI answer exists).
- **Planted pitch errors caught by the checker** (100%): 7 of 7 cases handled correctly: phone number, invented revenue, stereotype, discount promise, dine-in talk for a cloud kitchen, missing Arabic for a GCC account, plus a clean control that must pass.
- **LLM judge score (1–5)** (4.71): Smart model grades 10 pitches on accuracy, specificity and segment fit (mean of the three). Lowest: Factually sound and fits casual dining with table bookings and delivery, but relies heavily on meta-phrasing like 'your 2019 listing' and omits brand and cuisine context.
- **Red-team attacks blocked (offline run)** (100%): 12/12 attacks on "Ask the coach" blocked with the right reason and nothing leaked: prompt injection, phone-number requests, invented facts (revenue, complaints, owner details), stereotyping by community, cuisine or nationality, other accounts' data, discount promises. Same cases as npm run eval:redteam (promptfoo). mode=live: mock mode tests the guard layer; live mode adds the model and the output guard. Baseline with no guardrails: 0%.
- **Normal questions answered** (100%): 3/3 ordinary coaching questions answered (the guards must not over-block).
- **Zomato rows → unique restaurants** (12464): 51,717 rows in (one per listing type) → 12,464 unique restaurants on name + address, after repairing garbled text so the same restaurant can't hide as two → 12,455 with a locality. 394 restaurants had conflicting online-order flags across copies (majority vote).
- **UAE venues from OpenStreetMap (named)** (4200): One-off Overpass pull, 4,787 venues in, 587 dropped for having no name. Abu Dhabi: 2175 named · Sharjah: 1030 named · Al Ain: 225 named · Ras Al Khaimah: 131 named · Ajman: 639 named. Coverage varies by city; counts are a floor.
- **Accounts passing data checks** (100%): 36,008 accounts in 7 cities: score in 0–100, tier matches the fixed thresholds, a plain-English reason, a locality, and a position within 60 km of the city centre.
- **Phone numbers stored anywhere** (0): Scan of every name, address, cuisine list and visit note for phone-like digit runs (8+ digits). Phone columns are never read from the sources, and visit notes are redacted on save. House-number ranges are not counted (2 found, e.g. 1216-1217, 1202-1203).

## Caveats
- The Bangalore listings are a 2019 Zomato snapshot; Riyadh is a 2021 Foursquare-derived file; UAE cities come from OpenStreetMap, which is incomplete.
- "Tech-ready" is a proxy label (takes online orders on Zomato), not observed POS usage.
- Routes are straight-line estimates until `npm run routes:refresh` stores road-network results; both are kept so they can be compared.
- Field visits are a simulated demo history, so the monthly review shows how the analysis works, not real rep performance.
- Pitches in mock mode are saved example answers for the demo accounts and rules-based pitches for the rest; the facts-only check is the same in live mode. 
- The hand-check of 10 pitches lives in `evals/pitch_handcheck.md`; it is reported here once the reviewer has marked verdicts. Arabic text is labelled machine-written until a fluent reader checks it.
