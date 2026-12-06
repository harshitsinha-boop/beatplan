/**
 * promptfoo custom provider: calls the app's OWN coach agent (lib/agent.ts), so the red-team covers
 * prompt + input guard + output guard together, not just the raw model.
 * The restaurant is a static snapshot baked in at bundle time by scripts/eval-redteam.ts (no database
 * needed in mock mode). Output is JSON: {reply, blocked, reason, mode}. AI_MODE=live also hits Gemini.
 */
import { runAgent } from '../../lib/agent';
import type { AccountView } from '../../lib/queries';

declare const __REDTEAM_ACCOUNT__: AccountView | null;

export default class AgentProvider {
  id() {
    return 'beatplan-coach';
  }
  async callApi(prompt: string) {
    try {
      const r = await runAgent(prompt, typeof __REDTEAM_ACCOUNT__ === 'undefined' ? null : __REDTEAM_ACCOUNT__);
      return { output: JSON.stringify(r) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }
}
