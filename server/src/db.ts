// PostgreSQL behind a small interface: PGlite (Postgres in WebAssembly) for development and tests,
// a real server through `pg` when DATABASE_URL is set. Same SQL either way.
import { createHash } from 'node:crypto';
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

// How the tables really are: columns, indexes, constraints and views. An older version that ran in between may have
// changed them back, so having set them up once isn't enough to know.
const TABLES = `select md5(coalesce(string_agg(x, E'\\n' order by x collate "C"), '')) as now from (
  select concat_ws(' ', 'column', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)) as x
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
    where c.relnamespace = current_schema()::regnamespace and c.relkind in ('r', 'v')
  union all select concat_ws(' ', 'index', pg_get_indexdef(i.indexrelid), i.indisvalid) from pg_index i join pg_class c on c.oid = i.indrelid where c.relnamespace = current_schema()::regnamespace
  union all select concat_ws(' ', 'constraint', conrelid::regclass, conname, pg_get_constraintdef(oid)) from pg_constraint where connamespace = current_schema()::regnamespace
  union all select concat_ws(' ', 'view', c.relname, md5(r.ev_action::text)) from pg_rewrite r join pg_class c on c.oid = r.ev_class where c.relnamespace = current_schema()::regnamespace
) t`;
// What an older version may have written its own way, put right on every start, even if no table changed: it only takes
// the rows it finds. Payments in a block, from before the square wrote down when it last found them.
const EACH_START = `update payments set seen_at = now() where status = 'reported' and block_number is not null and seen_at is null`;
const CROSSED = new Set(['40P01', '55P03']); // a deadlock, or a table it waited too long for
const TRIES = 10;

/** Sets up the tables. Hosts start a new version while the old one still serves people, and changing a table takes it
 *  whole, even to find that there is nothing to change. So this touches none if they are as this version left them, and
 *  if it crosses with the old one it lets go of everything and tries again. */
async function setUp(connect: () => Promise<Runner & { release(broken?: Error): void }>): Promise<void> {
  const text = createHash('sha256').update(SCHEMA).digest('hex');
  for (let n = 1; ; n++) {
    const client = await connect();
    let broken: Error | undefined;
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(7305)'); // one process at a time
      const as = async () => ({ text, tables: ((await client.query(TABLES)).rows[0] as { now: string }).now });
      const had = ((await client.query(`select to_regclass('settings') is not null as yes`)).rows[0] as { yes: boolean }).yes
        ? ((await client.query(`select value from settings where key = 'schema'`)).rows[0] as { value: { text: string; tables: string } } | undefined)?.value : undefined;
      const now = await as();
      if (had?.text !== now.text || had.tables !== now.tables) {
        // Whoever asks for a table after us waits behind us, so we don't wait for long either.
        await client.query(`set local lock_timeout = '3s'`);
        await client.query(SCHEMA);
        await client.query(`insert into settings (key, value) values ('schema', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify(await as())]);
      }
      await client.query(EACH_START);
      await client.query('commit');
      return;
    } catch (e) {
      await client.query('rollback').catch((r: Error) => (broken = r));
      if (!CROSSED.has((e as { code?: string }).code ?? '') || n === TRIES) throw e;
      console.log(`Setting up the tables crossed with another version (${(e as Error).message}). Trying again.`);
    } finally {
      client.release(broken);
    }
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 1500));
  }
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
      await setUp(() => pool.connect());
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
  await setUp(async () => ({ query: async (sql, params) => (params ? await pg.query(sql, params) : (await pg.exec(sql)).at(-1)!), release() {} }));
  // PGlite runs one connection: serialize transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const tx: Db['tx'] = (fn) => {
    const run = chain.then(() => pg.transaction((t) => within(t, fn)));
    chain = run.catch(() => {});
    return run as ReturnType<typeof fn>;
  };
  return wrap(pg, tx, () => pg.close());
}
