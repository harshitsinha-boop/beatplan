import './_env';
import { closeDb, dbMode, query } from '../lib/db';

/** Row counts of the main tables: `npm run db:count` (checks a fresh Neon load). */
const tables = ['accounts', 'market_accounts', 'icp_scores', 'territories', 'beat_plans', 'beat_routes', 'visits', 'markets', 'schema_migrations'];
const out: string[] = [];
for (const t of tables) {
  const [r] = await query<{ n: string }>(`SELECT count(*) AS n FROM ${t}`);
  out.push(`${t}=${r.n}`);
}
console.log(`[db:count] mode=${dbMode()} ${out.join(' ')}`);
await closeDb();
