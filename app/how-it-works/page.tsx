import { CCard, CCardBody, CCol, CRow } from '@coreui/react';
import { APP } from '@/app.config';
import { listEvals } from '@/lib/queries';
import { MermaidDiagram } from '@/components/MermaidDiagram';
import { EvalsTable } from '@/components/EvalsTable';
import { aiBudget, aiCallsToday, aiMode } from '@/lib/ai';
import { IntegrationsCard } from '@/components/IntegrationsCard';
import { dbMode } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'How it works' };

const DIAGRAM = `flowchart LR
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
  JOB --> OUT[Slack · email · WhatsApp<br/>or mocked to the Outbox]`;

export default async function HowItWorks() {
  const evals = await listEvals().catch(() => []);
  const used = await aiCallsToday();
  return (
    <>
      <h1 className="h3">How it works</h1>
      <p className="text-body-secondary">The 2-minute engineering tour. Running now with database <b>{dbMode()}</b> and AI mode <b>{aiMode()}</b>.</p>

      <CCard className="mb-4"><CCardBody>
        <h2 className="h5">Architecture & data flow</h2>
        <MermaidDiagram chart={DIAGRAM} />
        <p className="small text-body-secondary mb-0">Heavy maths and every call to the free map services run offline and are stored as tables, so the website only reads data and calls the AI: it stays fast and inside free-tier limits.</p>
      </CCardBody></CCard>

      <CRow className="g-3 mb-4">
        <CCol lg={6}><CCard className="h-100"><CCardBody>
          <h2 className="h5">What the agent does, step by step</h2>
          <ol className="mb-0">{APP.agentSteps.map((s) => <li key={s} className="mb-1">{s}</li>)}</ol>
        </CCardBody></CCard></CCol>
        <CCol lg={6}><CCard className="h-100"><CCardBody>
          <h2 className="h5">Models used</h2>
          <ul className="mb-0">{APP.models.map((m) => <li key={m.role} className="mb-1"><b>{m.role}</b> – {m.why} <code className="small">{m.env}</code></li>)}</ul>
        </CCardBody></CCard></CCol>
      </CRow>

      <CCard className="mb-4"><CCardBody>
        <h2 className="h5">Monday job and monthly review</h2>
        <ul className="mb-0">
          <li className="mb-1"><b>Every Monday</b> a Vercel cron runs <code>monday-beat-plans</code>: each rep’s week (stops, A-tier share, km per day), last month’s A-tier coverage and up to three rebalancing hints go to the sales lead by Slack, email (with every stop as a CSV) and a short WhatsApp note. Without keys the messages are mocked into the Outbox on <a href="/automations">Automations</a>.</li>
          <li className="mb-1"><b>The monthly review</b> covers the last complete month, so a few visits logged this week don’t replace it; the running month can still be picked. Visits reps log on a beat page count in the month they happened, next to the clearly labelled simulated demo history.</li>
          <li className="mb-0"><b>Rebalancing hints are plain maths</b> (A-tier backlog against the team average, border areas within 3 km). The smart model only explains them; when a logged visit changes a month’s numbers, the saved AI answer is set aside and a labelled rules-based review is used until Gemini is live.</li>
        </ul>
      </CCardBody></CCard>

      <CCard className="mb-4"><CCardBody>
        <h2 className="h5">AI usage today</h2>
        <p className="mb-1"><b>AI calls today: {used} / {aiBudget()}</b> <span className="text-body-secondary small">(live Gemini calls; past the budget the app serves a saved answer so the free tier is never exhausted)</span></p>
        <p className="small text-body-secondary mb-0">Fast model: <code>{process.env.GEMINI_FAST_MODEL || 'not set'}</code> · Smart model: <code>{process.env.GEMINI_SMART_MODEL || 'not set'}</code> · Fallback on rate limit: <code>{process.env.GEMINI_FALLBACK_MODEL || 'none'}</code></p>
      </CCardBody></CCard>

      <IntegrationsCard />

      <CCard className="mb-4"><CCardBody>
        <h2 className="h5">Eval results</h2>
        {evals.length ? <EvalsTable rows={evals} /> : <p className="text-body-secondary mb-0">No evals yet – run <code>npm run eval</code>.</p>}
      </CCardBody></CCard>

      <CCard className="border-warning mb-4"><CCardBody>
        <h2 className="h5">💡 With a paid tier I would…</h2>
        <ul className="mb-0">{APP.paidTier.map((p) => <li key={p}>{p}</li>)}</ul>
      </CCardBody></CCard>
    </>
  );
}
