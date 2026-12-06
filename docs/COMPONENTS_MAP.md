# Components map

Pages are server components that read the database through `lib/queries.ts` and pass plain data to one client component (`*Client.tsx`). Client components never import server-only modules (`lib/db`, `lib/ai`, `lib/tasks`); shared pure helpers live in `lib/plan/*`.

```mermaid
flowchart TD
  layout[app/layout.tsx] --> Shell[AppShell<br/>sidebar · header · footer · theme · OutboxToast]
  Shell --> Tour[GuidedTour<br/>driver.js, steps from APP.tour]

  subgraph Pages
    Home["/ Home<br/>HomeClient"]
    Map["/map<br/>MapClient"]
    Terr["/territories<br/>TerritoryClient"]
    Beat["/beat/[rep]<br/>BeatClient + PitchPanel"]
    Acc["/account/[id]<br/>AccountClient"]
    Exp["/expansion<br/>ExpansionClient"]
    Rev["/review<br/>ReviewClient"]
    Auto["/automations<br/>AutomationsClient"]
    How["/how-it-works"]
    Ev["/evals"]
  end

  Home --> KPI[KpiCard] & Note[DataNoteBanner] & Empty[EmptyState]
  Map --> Leaf[useLeaflet] & Skel[Skeleton]
  Terr --> Leaf & Chart[ChartCard] & Why[WhyPanel]
  Beat --> Leaf & Log[LogVisitModal] & Coach[PitchCoach]
  Acc --> Leaf & Why & Log & Coach
  Exp --> Draft[AiDraftCard] & Chart
  Rev --> Draft & Chart
  Coach --> Draft
  How --> Mer[MermaidDiagram] & EvT[EvalsTable] & Int[IntegrationsCard]
  Ev --> EvT
  Auto --> Pill[StatusPill]

  Map -.-> AMap[/api/map/]
  Terr -.-> APlans[/api/plans/]
  Coach -.-> APitch[/api/pitch/]
  Acc -.-> ACoach[/api/coach/]
  Log -.-> AVis[/api/visits/]
  Exp -.-> AMemo[/api/expansion/memo/]
  Rev -.-> ARev[/api/review/]
  Auto -.-> AJobs[/api/jobs/run/]
  Home & Terr & Ev -.-> ADemo[/api/demo/load/]
  Cron([Vercel cron]) -.-> ACron[/api/cron/monday-beat-plans/]

  APitch & ACoach & AMemo & ARev --> Tasks[lib/tasks.ts<br/>prompts · facts · guards · rules fallback]
  ACoach --> Agent[lib/agent.ts<br/>input guard · facts-only prompt · output guard]
  Tasks & Agent --> AI[lib/ai.ts<br/>queue · cache · budget]
  AI --> Cache[(llm_cache)] & Fx[fixtures/ai/*.json] & Gem[Gemini]
  AJobs & ACron --> Jobs[lib/app-jobs.ts] --> Integ[lib/integrations/*<br/>Slack · Telegram · email · WhatsApp] --> Outbox[(outbox)]
  APlans --> Plan[lib/custom-plan.ts → lib/plan/*]
  AVis --> Vis[lib/visits.ts<br/>redacts phone numbers] --> DB
  AMap & ARev & Tasks --> Q[lib/queries.ts] --> DB[(lib/db.ts → PGlite or Neon)]
```

## Shared components (`components/`)

| Component | Purpose | Used by |
|---|---|---|
| `AppShell` | CoreUI sidebar + header, light/dark, footer badge, toast host | layout |
| `GuidedTour` | 6-step tour from `APP.tour` (driver.js) | Shell |
| `KpiCard` | One headline number with an optional ⓘ | Home, Territories, Beat, Expansion, Review |
| `Explain` (`ExplainTooltip`) | Plain-English tooltip from `lib/explain.ts` | everywhere |
| `WhyPanel` | Side panel with the top 3 reasons behind a score or a territory | Territories, Account |
| `AiDraftCard` | ✨ AI draft badge, "Based on", Regenerate, Edit, Copy; labels saved, cached and rules-based answers | PitchCoach, Expansion, Review |
| `PitchCoach` | Pitch for one restaurant (English + machine-written Arabic in the Gulf), facts used, Regenerate | Beat (PitchPanel), Account |
| `LogVisitModal` | Log a visit: date, outcome, next step, note (phone numbers redacted on save) | Beat, Account |
| `DataNoteBanner` | Dismissible data honesty note from `APP.dataNote` | Home, Map, Territories, Beat |
| `EmptyState` | No dead ends: explains what's missing, offers "Load demo data" | most pages |
| `ChartCard` | Chart.js via CoreUI in a card | Territories, Expansion, Review |
| `MermaidDiagram` | Renders Mermaid client-side, theme-aware | How it works |
| `EvalsTable` | Eval rows with target direction (≥ / ≤), pass / below target | Evals, How it works |
| `IntegrationsCard` | Live / mock / built-in status of every integration | How it works |
| `StatusPill` | Coloured badge | EvalsTable, IntegrationsCard, Automations |
| `OutboxToast` | "Sent ✓" / "Mock mode: would have sent…" toasts | Shell, Beat, Account, Automations |
| `Skeleton` | Loading placeholder | Map |
| `useLeaflet` | Loads Leaflet once, OpenStreetMap tiles with attribution | Map, Territories, Beat, Account |
| `usePanelKeyboard` | Esc to close, focus handling for side panels | WhyPanel, PitchPanel |
| `DataTable` | Sort / filter / paginate table | kept from the starter, not used by a BeatPlan screen |

## Server modules (`lib/`)

| Module | Purpose |
|---|---|
| `queries.ts` | Every read the pages and APIs make: map payload, plans, beats, accounts, review months, evals |
| `tasks.ts` | AI tasks (pitch, coach, launch memo, monthly review): facts, prompts, schemas, facts-only check, rules-based fallbacks |
| `agent.ts` | "Ask the coach": input guard → facts-only prompt → model (rules in mock mode) → output guard; what the red-team attacks |
| `visits.ts` | "Log visit": validation and phone-number redaction before a visit is stored |
| `ai.ts` | The only Gemini caller: queue with 429 backoff, `llm_cache`, daily budget, mock fixtures |
| `app-jobs.ts`, `jobs.ts` | The Monday job and its run log |
| `custom-plan.ts` | Saves the planner's territories as `blr-custom` and builds its beats |
| `loader.ts` | Loads `data/processed/*.csv`; keeps visits logged by reps when it reloads |
| `beat.ts`, `coach.ts`, `score.ts`, `domain.ts` | Browser-safe helpers: one day's beat view (road route preferred over estimate), the WhatsApp message, coach wording, the ICP score breakdown, shared constants |
| `plan/*` | Pure planning code shared by the browser and the offline build: geo, territories, beats, routes, ORS parsing, launch maths, review hints |
| `integrations/*` | Slack, Telegram, email (Resend), WhatsApp Cloud API, Langfuse, FX, wa.me links: mock-first, owner-only |
