import fs from 'node:fs';
import path from 'node:path';
import { query, migrate, tableCount } from './db';
import { parseCsv } from './csv';

export { parseCsv } from './csv';

export function processedDir() {
  return path.join(process.cwd(), 'data', 'processed');
}

/** Tables that also hold user-entered rows: only the rows the pipeline owns are replaced. */
const PARTIAL: Record<string, string> = {
  visits: 'DELETE FROM visits WHERE simulated = 1',
};

async function tableExists(table: string): Promise<boolean> {
  const r = await query<{ n: string }>(
    `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  return Number(r[0]?.n ?? 0) > 0;
}

/**
 * Bulk-load every data/processed/<table>.csv into table <table> (replacing its rows).
 * CSVs with no table of the same name (pipeline caches such as uae_osm.csv) are skipped.
 */
export async function loadProcessed(): Promise<Record<string, number>> {
  const dir = processedDir();
  const out: Record<string, number> = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.csv')).sort()) {
    const table = f.replace(/\.csv$/, '');
    if (!/^[a-z_][a-z0-9_]*$/.test(table) || !(await tableExists(table))) continue;
    const [header, ...rows] = parseCsv(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (!header) continue;
    await query(PARTIAL[table] ?? `TRUNCATE ${table}`);
    const cols = header.map((h) => h.trim());
    const BATCH = Math.max(1, Math.floor(30000 / cols.length));
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      const params: unknown[] = [];
      const tuples = chunk.map((r) => {
        // Empty cells take the column default ('' for text columns declared NOT NULL DEFAULT '', else NULL).
        const ph = cols.map((_, j) => {
          if (r[j] === '' || r[j] === undefined) return 'DEFAULT';
          params.push(r[j]);
          return `$${params.length}`;
        });
        return `(${ph.join(',')})`;
      });
      await query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')}`, params);
    }
    out[table] = await tableCount(table);
  }
  return out;
}

/** Used by dev bootstrap and the "Load demo data" button. */
export async function ensureDemoData(): Promise<{ migrated: string[]; loaded: Record<string, number> }> {
  const migrated = await migrate();
  let loaded: Record<string, number> = {};
  if ((await tableCount('accounts')) === 0) loaded = await loadProcessed();
  return { migrated, loaded };
}
