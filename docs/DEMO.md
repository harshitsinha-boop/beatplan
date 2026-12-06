# BeatPlan: 2-minute demo script

Record at 1080p, browser zoom 110%, light mode. Speak to a hiring manager, not an engineer. Numbers below are from the current data and evals; re-check the three marked † after the keys step (road routes and live AI change them).

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00 | **Home** hero | Let the hero sit for a beat. | "Reps selling software to restaurants waste days on weak leads and zig-zag routes. BeatPlan scores 36,000 restaurants in 7 cities, splits the city into fair territories, plans every rep's week and writes the pitch. Here's the measured result: territories within 2% of each other, 58% fewer km than visiting the same stops in random order." |
| 0:15 | **Market map** (`/map`), Bangalore | Toggle to A-tier only; hover a cluster around Indiranagar / Koramangala. | "Every dot is a restaurant, coloured by fit. A-tier means visit first. Click any one and it tells you why in plain words." |
| 0:30 | **Territories** (`/territories`) | Show 6 reps and the balance chart; change to 8 reps and back to 6. | "Six reps, each with almost the same A- and B-tier potential, not just the same area. A plain geographic split would be 69% unbalanced; this one is 2%." |
| 0:45 | **Beat plan** (`/beat/3`), Tuesday | Pick Tuesday; point at the badge, the route and the km comparison; click **Send to WhatsApp**. | "Rep 3's Tuesday: eight A-tier stops from The Punjabi Rasoi in Indiranagar to Barbeque Nation, 10:04 to 14:49. 4.7 km instead of 9.1 km in random order †. The badge says whether that's an estimate or measured on real roads. One tap sends the day to the rep's WhatsApp, with directions." |
| 1:05 | **Pitch coach**: Rep 4's Monday → **Potful** (cloud kitchen, Domlur) | Open the account card; show the pitch, "Based on", then ask the coach one question. | "For a delivery-only kitchen the pitch talks about aggregator orders and prep, never tables. Every number comes from the restaurant's own data, and a checker blocks invented facts, phone numbers and stereotypes before a rep sees it." |
| 1:25 | **Map → Sharjah**, then **Expansion** (`/expansion`) | Switch city to Sharjah; open Expansion with Abu Dhabi + Sharjah, 3 reps; click **Write the launch memo**. | "Same scoring on the Gulf beyond Dubai. Abu Dhabi plus Sharjah with three reps: the memo says go, but with two reps, because OpenStreetMap lists only 437 A- and B-tier targets there; about 33 customers by month 6 †. Numbers in AED, SAR and rupees at today's rate." |
| 1:45 | **Evals** (`/evals`) → **How it works** | Scroll the evals table; open How it works and pause on the diagram. | "I don't claim it works; here are the tests, including the caveats. Heavy maths and the free map services run offline; the site only reads tables and calls the AI. Built on free tiers †." |

**Before recording:** live URL loads in under 3 s · data banner visible · AI mode = live on `/how-it-works` · road badge says "road network (ORS)" on Rep 3's Tuesday after `routes:refresh` · one Regenerate on the pitch works · Outbox empty of test rows.

**† After the keys step:** replace "4.7 km instead of 9.1 km" with the road numbers from `/beat/3` (Tuesday), and the memo's rep count and customer estimate with what the live memo says (the capacity numbers are computed, the wording is the model's).
