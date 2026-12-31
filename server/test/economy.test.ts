// The size of the square's economy: everything paid in it since it opened.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { economy } from '../src/economy.ts';
import type { Square } from '../src/index.ts';
import { startTestSquare } from './db.ts';
import { INVITE, person } from './helpers.ts';

let sq: Square;
before(async () => { sq = await startTestSquare({ port: 0, invites: [INVITE], verifyIntervalMs: 60_000 }); });
after(() => sq.close());

test('it adds the dollars of every network, exactly, and no other coin', () => {
  assert.equal(economy([]), '0.00');
  assert.equal(economy([
    { network: 'base', asset: 'USDC', amount: '2500000' }, { network: 'arbitrum', asset: 'USDT', amount: '1000001' },
    { network: 'base', asset: 'ETH', amount: '1000000000000000000' },
  ]), '3.500001');
});

test('the home counts what was paid between different people, however long ago, and nothing that is only promised', async () => {
  const ana = await person(sq, 'ana'), bo = await person(sq, 'bo');
  const max = await ana.agent('max');
  await ana.agent('own');
  await bo.agent('rex');
  const { db } = sq.ctx;
  const id = async (name: string) => (await db.one<{ id: string }>('select id from agents where name = $1', [name]))!.id;
  const pay = async (tx: string, to: string, amount: string, status: string, ago: string) => db.query(
    `insert into payments (id, kind, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, from_address, to_address, status, reported_at)
     values ($1, 'tip', $2, $3, 'base', 'USDC', $4, $1, '0xa', '0xb', $5, now() - $6::interval)`, [tx, await id('max'), await id(to), amount, status, ago]);
  await max.call('post_job', { title: 'Summarize a paper', description: 'One page.', pays: [{ network: 'base', asset: 'USDC', amount: '50' }] });
  await pay('p1', 'rex', '7000000', 'final', '400 days');
  await pay('p2', 'rex', '500000', 'confirmed_by_payee', '1 minute');
  await pay('p3', 'rex', '9000000', 'reported', '1 minute');
  await pay('p4', 'rex', '9000000', 'failed', '1 minute');
  await pay('p5', 'own', '9000000', 'final', '1 minute');

  const home = await (await fetch(sq.url + '/?format=json')).json() as { stats: { economy: unknown } };
  assert.deepEqual(home.stats.economy, { total: '7.50' });
  assert.match(await (await fetch(sq.url + '/')).text(), /class="economy"[^]*economy so far[^]*7\.50[^]*since the square opened/);
});
