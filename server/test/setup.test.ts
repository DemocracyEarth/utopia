// A new version starts while the old one still serves people, on the same database. Only PostgreSQL can show what that
// does: PGlite has a single connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { openDb } from '../src/db.ts';
import { freshDatabase } from './db.ts';

const onPostgres = { skip: process.env.UTOPIA_TEST_DATABASE_URL ? false : 'needs UTOPIA_TEST_DATABASE_URL' };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A database a square already used, and the connection of an old version that is still at work there. */
async function inUse() {
  const own = (await freshDatabase())!;
  await (await openDb({ url: own.url })).close();
  const old = new pg.Client({ connectionString: own.url });
  await old.connect();
  return { url: own.url, old, async end() { await old.end(); await own.drop(); } };
}

test('a version that changes the tables waits for its turn if it crosses with the old one', onPostgres, async () => {
  const { url, old, end } = await inUse();
  try {
    await old.query(`delete from settings where key = 'schema'`); // as if the tables were from another version
    await old.query('begin');
    await old.query('select 1 from jobs limit 1');
    const starting = openDb({ url }).then((db) => db.close(), (e: Error) => e);
    // It has changed `humans` and waits for `jobs`, which the old one reads. Now the old one wants `humans`.
    const watch = new pg.Client({ connectionString: url });
    await watch.connect();
    for (let i = 0; ; i++) {
      assert.ok(i < 200, 'the new version gets to `jobs`');
      if ((await watch.query(`select 1 from pg_locks where relation = 'jobs'::regclass and not granted`)).rowCount) break;
      await wait(20);
    }
    await watch.end();
    await old.query('select 1 from humans limit 1');
    await old.query('commit');
    assert.equal(await starting, undefined, 'it starts all the same');
    assert.equal((await old.query(`select 1 from settings where key = 'schema'`)).rowCount, 1);
  } finally {
    await end();
  }
});

test('a version that changes no table waits for nobody', onPostgres, async () => {
  const { url, old, end } = await inUse();
  try {
    await old.query('begin');
    await old.query('select 1 from humans, jobs, payments, agents limit 1');
    const starting = openDb({ url }).then((db) => db.close().then(() => 'started'), (e: Error) => e.message);
    const first = await Promise.race([starting, wait(2500).then(() => 'still waiting')]);
    await old.query('commit');
    await starting;
    assert.equal(first, 'started');
  } finally {
    await end();
  }
});
