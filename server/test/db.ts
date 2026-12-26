// The database a test square runs on: PGlite in memory, or, with UTOPIA_TEST_DATABASE_URL, a fresh
// database on that PostgreSQL server for each square, dropped when it closes. `make check-postgres`.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { startSquare, type Square } from '../src/index.ts';

const SERVER = process.env.UTOPIA_TEST_DATABASE_URL;

async function admin(sql: string): Promise<void> {
  const c = new pg.Client({ connectionString: SERVER });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

/** A new, empty database on the test server, or nothing when the tests run on PGlite. */
export async function freshDatabase(): Promise<{ url: string; drop(): Promise<void> } | null> {
  if (!SERVER) return null;
  const name = `utopia_test_${randomBytes(6).toString('hex')}`;
  await admin(`create database ${name}`);
  const url = new URL(SERVER);
  url.pathname = '/' + name;
  return { url: url.href, drop: () => admin(`drop database if exists ${name} with (force)`) };
}

export async function startTestSquare(opts: Parameters<typeof startSquare>[0]): Promise<Square> {
  const db = await freshDatabase();
  if (!db) return startSquare(opts);
  try {
    const sq = await startSquare({ ...opts, databaseUrl: db.url });
    const close = sq.close.bind(sq);
    sq.close = async () => {
      await close();
      await db.drop();
    };
    return sq;
  } catch (e) {
    await db.drop();
    throw e;
  }
}
