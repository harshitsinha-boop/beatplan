import './_env';
import { generateText } from '../lib/ai';

/** One tiny live call: `npm run ai:smoke`. Exits 1 (with Google's reason, never the key) if Gemini refuses. */
try {
  const r = await generateText('Reply with the single word: ready', { task: 'smoke', noCache: true });
  if (r.meta.mode !== 'live') throw new Error(`expected a live call, got mode=${r.meta.mode}${r.meta.note ? ` (${r.meta.note})` : ''}`);
  console.log(`Gemini replied: ${String(r.data).trim()} · ${r.meta.model} · ${r.meta.latencyMs}ms`);
} catch (e) {
  console.error(`Gemini call failed: ${(e as Error).message.replace(/(AIza|AQ\.)[A-Za-z0-9_.-]+/g, '[key]').slice(0, 300)}`);
  process.exit(1);
}
