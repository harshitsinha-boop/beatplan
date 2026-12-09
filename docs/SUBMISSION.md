# Submission checklist: BeatPlan

- [x] Product name + tagline set in `app.config.ts`
- [x] Real datasets prepared in `/pipeline`; licence + real/simulated note in `APP.dataNote`
- [x] Every AI task has a saved answer (fixture) so the app runs with zero keys
- [x] `npm run lint && npm run typecheck && npm test && npm run eval && npm run build` all green
- [x] `evals/REPORT.md` committed; headline numbers on home match it
- [x] README filled (results table, how it works, dataset note); GIF and live link still to add
- [x] `npm run setup:keys`: Gemini → Neon → OpenRouteService routes → Slack / CRON_SECRET → GitHub → Vercel → smoke test
- [x] After keys: `npm run ai:record` (only pitches that pass the facts-only check are saved) → `npm test`
- [ ] After keys: `npm run eval:handcheck` (live pitches) → mark the 10 verdicts → `npm run eval` (small live eval, LLM judge included)
- [x] `npm run smoke -- <prod-url> --live` passes
- [x] Live URL in README, `docs/DEMO.md` numbers updated with road routes and the live memo
- [ ] 2-minute demo recorded (see `DEMO.md`); link added to README
- [ ] Hub `builds.json`: `"status": "live"`, links, 2–3 result chips, only the integrations actually live
- [x] Repo public, MIT licence, CoreUI credit intact

## Result chips for the hub (pick 2–3; all from `evals/REPORT.md`)
- "6 territories within 2.1% of each other (naive split: 69%)"
- "58% fewer km per rep-day than random order" (replace with the road-network figure after `routes:refresh`)
- "Tech-readiness model AUC 78.5% on unseen restaurants"
- "36,008 restaurants scored across 7 cities"

## Copy for the application
**One line:** BeatPlan – which restaurants should my reps visit this week, in what order, with what pitch? Bangalore today; Riyadh and the UAE beyond Dubai next.
**Live:** https://beatplan.vercel.app · **Code:** https://github.com/harshitsinha-boop/beatplan · **Demo video:** <link>
**Result:** fair territories (CV 2.1% vs 69% naive), 58% fewer km per day than random order, tech-readiness AUC 78.5% on unseen restaurants, every pitch fact-checked. Built on free tiers (Vercel, Neon, Gemini, GitHub, OpenStreetMap, OpenRouteService).
