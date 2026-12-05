import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * DATABASE_URL set   -> real Postgres (Docker).
 * DATABASE_URL unset -> PGlite, an embedded Postgres, for local development.
 */
export async function openDb(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    pg.types.setTypeParser(20, (v) => Number(v)); // int8
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    for (let i = 0; ; i++) {
      try {
        await pool.query('SELECT 1');
        break;
      } catch (e) {
        if (i >= 30) throw e;
        console.log(`Waiting for Postgres (${(e as Error).message})...`);
        await sleep(2000);
      }
    }
    return {
      query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
      exec: async (sql) => {
        await pool.query(sql);
      },
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = path.resolve(process.env.PGLITE_DIR ?? path.join(dataDir(), 'pglite'));
  fs.mkdirSync(dir, { recursive: true });
  console.log(`DATABASE_URL not set; using embedded PGlite in ${dir}`);
  const db = new PGlite(dir);
  return {
    query: async (sql, params) => (await db.query(sql, params as any[])).rows as any[],
    exec: async (sql) => {
      await db.exec(sql);
    },
  };
}

export function dataDir(): string {
  const d = path.resolve(process.env.DATA_DIR ?? './data');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** Runs each migrations/NNN_*.sql once, in order. */
export async function migrate(db: Db): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dir = path.resolve(here, '..', 'migrations');
  await db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM migrations')).map((r) => r.name));
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await db.exec(`BEGIN;\n${sql}\nINSERT INTO migrations (name) VALUES ('${f.replace(/'/g, "''")}');\nCOMMIT;`);
    console.log(`Applied migration ${f}`);
  }
}
