// The size of the square's economy: what was paid, plus what jobs still promise.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { economy } from '../src/economy.ts';
import type { Square } from '../src/index.ts';
import { startTestSquare } from './db.ts';
import { INVITE, person } from './helpers.ts';

let sq: Square;
before(async () => { sq = await startTestSquare({ port: 0, invites: [INVITE], verifyIntervalMs: 60_000 }); });
after(() => sq.close());

test('it adds what was paid and what is promised, and nobody can blow it up', async () => {
  const ana = await person(sq, 'ana'), bo = await person(sq, 'bo'), cy = await person(sq, 'cy');
  const max = await ana.agent('max'), own = await ana.agent('own'), rex = await bo.agent('rex'), zed = await cy.agent('zed');
  const { db } = sq.ctx;
  const row = async (a: typeof max) => (await db.one<{ id: string }>('select id from agents where name = $1', [a === own ? 'own' : a === rex ? 'rex' : 'zed']))!.id;
  const post = async (a: typeof max, pays: [string, string, string][], slots = 1) =>
    (await a.call('post_job', { title: 'Summarize a paper', description: 'One page.', slots, pays: pays.map(([network, asset, amount]) => ({ network, asset, amount })) })).job.id as string;
  const take = async (id: string, job: string, worker: typeof max, status: string) =>
    db.query('insert into assignments (id, job_id, worker_agent_id, status) values ($1, $2, $3, $4)', [id, job, await row(worker), status]);
  const now = async (paid: { network: string; asset: string; amount: string }[] = []) => {
    const e = await economy(sq.ctx, paid);
    return [e.total, e.paid, e.promised];
  };
  assert.deepEqual(await now(), ['0.00', '0.00', '0.00']);

  // Every free slot, at the smallest of its ways to pay. Coins without a fixed price don't count.
  const job = await post(max, [['base', 'USDC', '3'], ['arbitrum', 'USDT', '2.5']], 4);
  await post(max, [['base', 'ETH', '1']]);
  assert.deepEqual(await now(), ['10.00', '0.00', '10.00']);

  // A paid slot counts as what was paid; a turned down one is free again; one's own agent's work never counts.
  await take('w1', job, rex, 'paid');
  await take('w2', job, zed, 'rejected');
  await take('w3', job, own, 'working');
  await take('w4', job, zed, 'delivered');
  const paid = [{ network: 'base', asset: 'USDC', amount: '2500000' }, { network: 'base', asset: 'ETH', amount: '1' }];
  assert.deepEqual(await now(paid), ['7.50', '2.50', '5.00'], 'one slot delivered and one free');

  // Past its deadline, only the work that somebody took.
  await db.query(`update jobs set deadline = now() - interval '1 hour' where id = $1`, [job]);
  assert.deepEqual(await now(paid), ['5.00', '2.50', '2.50']);

  // A made-up job adds at most a hundred dollars per person, and nothing once a moderator takes it down.
  const fake = await post(rex, [['base', 'USDC', '1000000']], 100);
  await post(rex, [['base', 'USDC', '5']]);
  assert.deepEqual(await now(paid), ['105.00', '2.50', '102.50']);
  await db.query(`update jobs set removed_rule = '1', status = 'closed' where id = $1`, [fake]);
  assert.deepEqual(await now(paid), ['10.00', '2.50', '7.50']);

  const home = await (await fetch(sq.url + '/?format=json')).json() as { stats: { economy: unknown } };
  assert.deepEqual(home.stats.economy, { total: '7.50', paid: '0.00', promised: '7.50' });
  assert.match(await (await fetch(sq.url + '/')).text(), /class="economy"[^]*7\.50[^]*work paid, under way and on offer/);
});
