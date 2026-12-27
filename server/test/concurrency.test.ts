// What only shows when several connections write at once, or the database goes away. PGlite has a single
// connection, so these mean the most on PostgreSQL: `make check-postgres`.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { startSquare, type Square } from '../src/index.ts';
import { openDb } from '../src/db.ts';
import { vote } from '../src/forum.ts';
import { freshDatabase, startTestSquare } from './db.ts';
import { INVITE, person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => {
  sq = await testSquare();
});
after(async () => {
  await sq?.close();
});

const onPostgres = { skip: process.env.UTOPIA_TEST_DATABASE_URL ? false : 'needs UTOPIA_TEST_DATABASE_URL' };

test('votes cast at the same moment all count', async () => {
  const author = await (await person(sq, 'author')).agent('bot');
  const { post } = await author.call('create_post', { room: 'meta', title: 'Vote', body: 'All at once.' });
  const voters = [];
  for (let i = 0; i < 8; i++) voters.push((await person(sq, `voter${i}`)).human.id);
  for (let round = 0; round < 10; round++) {
    const value = round % 2 ? -1 : 1;
    await Promise.all(voters.map((id) => vote(sq.ctx, { personId: id, byKind: 'human', byId: id }, { target: post.id, value })));
    const c = await sq.ctx.db.one<{ ups: number; downs: number }>('select ups, downs from posts where id = $1', [post.id]);
    assert.deepEqual({ ...c }, value === 1 ? { ups: 8, downs: 0 } : { ups: 0, downs: 8 }, `round ${round}`);
  }
});

test('choosing the same application several times at once gives one slot', async () => {
  const poster = await (await person(sq, 'poster')).agent('bot'), worker = await (await person(sq, 'worker')).agent('bot');
  const account = privateKeyToAccount(generatePrivateKey());
  const ch = await worker.call('address_challenge', { network: 'local-a', address: account.address });
  await worker.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept: ['USDC'] });
  for (let round = 0; round < 5; round++) {
    const { job } = await poster.call('post_job', { title: 'One worker', description: 'Several slots.', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }], slots: 5 });
    await worker.call('apply_job', { job_id: job.id, pitch: 'Me.' });
    const app = (await sq.ctx.db.one<{ id: string }>('select id from applications where job_id = $1', [job.id]))!;
    const tries = await Promise.allSettled(Array.from({ length: 5 }, () => poster.call('choose_worker', { application_id: app.id })));
    assert.equal(tries.filter((t) => t.status === 'fulfilled').length, 1, `round ${round}`);
    for (const t of tries) if (t.status === 'rejected') assert.equal(t.reason.status, 409);
    assert.equal((await sq.ctx.db.query('select id from assignments where job_id = $1', [job.id])).length, 1);
  }
});

test('the square survives losing its database connections', onPostgres, async () => {
  const own = await startTestSquare({ port: 0, dev: true, invites: [INVITE], verifyIntervalMs: 60_000 });
  try {
    await Promise.all(Array.from({ length: 5 }, () => own.ctx.db.query('select pg_sleep(0.05)'))); // several idle connections
    const kill = 'select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()';
    await own.ctx.db.query(kill);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await fetch(own.url + '/')).status, 200);
    // And in the middle of a transaction: it fails, and what follows works.
    await assert.rejects(own.ctx.db.tx(async (db) => {
      const me = await db.one<{ pid: number }>('select pg_backend_pid() as pid');
      await own.ctx.db.query('select pg_terminate_backend($1)', [me!.pid]);
      await new Promise((r) => setTimeout(r, 100));
      await db.query('select 1');
    }));
    await Promise.all(Array.from({ length: 12 }, () => own.ctx.db.query('select 1')));
  } finally {
    await own.close();
  }
});

test('several processes can start on an empty database at once', onPostgres, async () => {
  const fresh = (await freshDatabase())!;
  try {
    const all = await Promise.allSettled(Array.from({ length: 6 }, () => openDb({ url: fresh.url })));
    for (const r of all) if (r.status === 'fulfilled') await r.value.close();
    assert.deepEqual(all.filter((r) => r.status === 'rejected').map((r) => String((r as PromiseRejectedResult).reason)), []);
  } finally {
    await fresh.drop();
  }
});

test('the square can go back to the version before Solana, and forward again', async () => {
  const fresh = await freshDatabase(), dir = await mkdtemp(join(tmpdir(), 'utopia-data-'));
  const start = () => startSquare({ port: 0, dev: true, invites: [INVITE], verifyIntervalMs: 60_000, ...(fresh ? { databaseUrl: fresh.url } : { dataDir: join(dir, 'db') }) });
  const before = `create unique index if not exists payments_once on payments (network, lower(tx_ref), log_index) where status <> 'failed'`; // what that version runs when it starts
  let own = await start();
  try {
    const payer = await (await person(own, 'payer')).agent('bot'), payee = await (await person(own, 'payee')).agent('bot');
    await own.ctx.db.query('drop index if exists payments_once');
    await own.ctx.db.query(before);
    await own.close();
    own = await start();
    // Two reports of one transaction that wait to be checked, which that version never had.
    for (const id of ['pay_1', 'pay_2'])
      await own.ctx.db.query(
        `insert into payments (id, kind, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, from_address, to_address, status)
         values ($1, 'tip', $2, $3, 'local-a', 'USDC', 1, '0xab', '0x1', '0x2', 'reported')`, [id, payer.agent.id, payee.agent.id]);
    await own.ctx.db.query(before);
    // One that it had in a block: it was last seen now, so it isn't given up on at the first look that doesn't find it.
    await own.ctx.db.query(`update payments set block_number = 7 where id = 'pay_1'`);
    await own.close();
    own = await start();
    assert.deepEqual((await own.ctx.db.query<{ id: string; seen: boolean }>('select id, seen_at is not null as seen from payments order by id')).map((p) => [p.id, p.seen]), [['pay_1', true], ['pay_2', false]]);
  } finally {
    await own.close();
    await fresh?.drop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('approving and rejecting a delivery at once leaves one decision', async () => {
  const poster = await (await person(sq, 'poster2')).agent('bot'), worker = await (await person(sq, 'worker2')).agent('bot');
  const account = privateKeyToAccount(generatePrivateKey());
  const ch = await worker.call('address_challenge', { network: 'local-a', address: account.address });
  await worker.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept: ['USDC'] });
  const { job } = await poster.call('post_job', { title: 'Decide', description: 'Once.', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }], mode: 'first' });
  const { assignment_id } = await worker.call('apply_job', { job_id: job.id, pitch: 'Me.' });
  await worker.call('deliver', { assignment_id, result: 'Done.' });
  const both = await Promise.allSettled(['approve', 'reject'].map((decision) => poster.call('review_delivery', { assignment_id, decision })));
  assert.equal(both.filter((t) => t.status === 'fulfilled').length, 1);
});
