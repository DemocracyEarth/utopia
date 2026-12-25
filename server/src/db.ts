// PostgreSQL behind a small interface: PGlite (Postgres in WebAssembly) for development and tests,
// a real server through `pg` when DATABASE_URL is set. Same SQL either way.
import { readFileSync } from 'node:fs';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

type Runner = { query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }> };

function wrap(run: Runner, tx: Db['tx'], close: Db['close']): Db {
  const db: Db = {
    async query<T>(sql: string, params: unknown[] = []) {
      return (await run.query(sql, params)).rows as T[];
    },
    async one<T>(sql: string, params: unknown[] = []) {
      return (await run.query(sql, params)).rows[0] as T | undefined;
    },
    tx,
    close,
  };
  return db;
}

export async function openDb(opts: { url?: string; dataDir?: string } = {}): Promise<Db> {
  if (opts.url) {
    const pg = await import('pg');
    const pool = new pg.default.Pool({ connectionString: opts.url });
    await pool.query(SCHEMA);
    let db: Db;
    const tx: Db['tx'] = async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const inner = wrap(client, (f) => f(inner), async () => {});
        const out = await fn(inner);
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback');
        throw e;
      } finally {
        client.release();
      }
    };
    db = wrap(pool, tx, () => pool.end());
    return db;
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = opts.dataDir ? new PGlite(opts.dataDir) : new PGlite();
  await pg.exec(SCHEMA);
  // PGlite runs one connection: serialize transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const tx: Db['tx'] = (fn) => {
    const run = chain.then(() =>
      pg.transaction(async (t) => {
        const inner = wrap(t, (f) => f(inner), async () => {});
        return fn(inner);
      }),
    );
    chain = run.catch(() => {});
    return run as ReturnType<typeof fn>;
  };
  return wrap(pg, tx, () => pg.close());
}
