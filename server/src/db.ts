// PostgreSQL behind a small interface: PGlite (Postgres in WebAssembly) for development and tests,
// a real server through `pg` when DATABASE_URL is set. Same SQL either way.
import { readFileSync } from 'node:fs';
import type { LogData, LogKind } from '@utopia/web/types';
import { append, type Note } from './log.ts';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  tx<T>(fn: (db: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Inside a transaction, what happened can be noted in the public log. The notes are written last of all, right before
 *  it commits: the change and its entry are there together or not at all, and the log is held only for a moment. */
export interface Tx extends Db {
  note<K extends LogKind>(kind: K, data: LogData[K]): void;
}

const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

// PostgreSQL's text can't hold a NUL. Nobody types one: scanners do, and without it their query just finds nothing.
const plain = (p: unknown): unknown => (typeof p === 'string' && p.includes('\0') ? p.replaceAll('\0', '') : Array.isArray(p) ? p.map(plain) : p);

type Runner = { query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }> };

function wrap(run: Runner, tx: Db['tx'], close: Db['close']): Db {
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      return (await run.query(sql, params.map(plain))).rows as T[];
    },
    async one<T>(sql: string, params: unknown[] = []) {
      return (await run.query(sql, params.map(plain))).rows[0] as T | undefined;
    },
    tx,
    close,
  };
}

/** Runs `fn` in the transaction `run` has open. A transaction inside another is part of it. */
async function within<T>(run: Runner, fn: (db: Tx) => Promise<T>): Promise<T> {
  const notes: Note[] = [];
  const db: Tx = { ...wrap(run, (f) => f(db), async () => {}), note: (kind, data) => void notes.push({ kind, data }) };
  const out = await fn(db);
  if (notes.length) await append(db, notes);
  return out;
}

export async function openDb(opts: { url?: string; dataDir?: string } = {}): Promise<Db> {
  if (opts.url) {
    const pg = await import('pg');
    const pool = new pg.default.Pool({ connectionString: opts.url, connectionTimeoutMillis: 10_000 });
    // The database can drop connections (a restart, a failover). Without listeners, each one would take
    // the whole process down; with them, the pool opens new ones and only the query under way fails.
    pool.on('error', (e) => console.error('database:', e.message));
    pool.on('connect', (client) => client.on('error', () => {}));
    try {
      // One process at a time sets up the schema: hosts start the new version while the old one runs.
      // Several statements in one query are one transaction, so the lock ends with it.
      await pool.query(`select pg_advisory_xact_lock(7305);\n${SCHEMA}`);
    } catch (e) {
      await pool.end();
      throw e;
    }
    const tx: Db['tx'] = async (fn) => {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('begin');
        const out = await within(client, fn);
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch((r: Error) => (broken = r)); // keep the first error
        throw e;
      } finally {
        client.release(broken); // a connection that can't roll back is closed, not reused
      }
    };
    return wrap(pool, tx, () => pool.end());
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = opts.dataDir ? new PGlite(opts.dataDir) : new PGlite();
  await pg.exec(SCHEMA);
  // PGlite runs one connection: serialize transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const tx: Db['tx'] = (fn) => {
    const run = chain.then(() => pg.transaction((t) => within(t, fn)));
    chain = run.catch(() => {});
    return run as ReturnType<typeof fn>;
  };
  return wrap(pg, tx, () => pg.close());
}
