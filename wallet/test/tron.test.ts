// Real payments between wallets on a local Tron (java-tron), checked on it: what arrives, what it costs, and what the
// wallet does when a server fails.
import { after, before, describe, mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { utils } from 'tronweb';
import { assetOn } from '@utopia/networks';
import { noTron, startLocalTron, type LocalTron } from '../../scripts/localchain/tron.ts';
import type { PayResult } from '../src/index.ts';
import { tempWallet } from './helpers.ts';

const NET = 'tron-nile', TRX = 1_000_000, MINT = 100_000_000n;
let tron: LocalTron, jobs = 0;

const newAddress = () => utils.accounts.generateAccount().address.base58;
const sent = (r: PayResult) => (assert.equal(r.status, 'sent', JSON.stringify(r)), r as Extract<PayResult, { status: 'sent' }>);
const refused = (r: PayResult, why: RegExp) => (assert.equal(r.status, 'refused', JSON.stringify(r)), assert.match('reason' in r ? r.reason : '', why));
const failed = (r: PayResult) => (assert.equal(r.status, 'failed', JSON.stringify(r)), r as Extract<PayResult, { status: 'failed' }>);

/** A wallet that asks these servers. It has 100 USDT and 500 TRX, unless told otherwise. */
async function holder(t: TestContext, rpc = [tron.url], has: Parameters<LocalTron['fund']>[1] = { TRX: 500 * TRX, USDT: MINT }, mnemonic?: string) {
  const { w, close, ...rest } = await tempWallet({ networks: [NET], rpc: { [NET]: rpc }, mnemonic });
  t.after(close);
  for (const asset of ['USDT', 'TRX']) await w.setCaps(asset, { per_payment: '99', per_day: '500', per_counterparty: '500' });
  const address = await w.address(NET);
  await tron.fund(address, has);
  return {
    ...rest, w, address,
    pay: (to: string, amount: string, asset = 'USDT') => w.pay({ network: NET, asset, to, amount, counterparty: '@kenji/cobalt', reference: `job_${++jobs}` }),
    spent: async () => (await w.status()).spent_today.USDT ?? '0',
  };
}

type Holder = Awaited<ReturnType<typeof holder>>;

/** A server between the wallet and the local Tron. `told` answers a call with a status that isn't 200 or with a text,
 *  drops it with null, or passes it on when it says nothing. */
async function between(t: TestContext, told: (method: string, pass: () => Promise<string>) => Promise<string | number | null | void> | string | number | null | void) {
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const method = req.url!.split('/').at(-1)!;
    asked.push(method);
    const pass = async () => (await fetch(tron.url + req.url, { method: 'POST', body })).text(), said = await told(method, pass);
    if (said === null) return void req.socket.destroy();
    if (typeof said === 'number') return void res.writeHead(said).end('{}');
    res.writeHead(200, { 'content-type': 'application/json' }).end(said || (await pass()));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

// A block takes three seconds, so they don't wait for each other.
describe('the wallet on Tron', { skip: noTron, concurrency: true }, () => {
  before(async () => {
    // The wallet looks for a payment for 40 seconds: here, for twenty.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    mock.method(AbortSignal, 'timeout', (ms: number) => timeout(Math.min(ms, 20_000)));
    tron = await startLocalTron(28647);
    assetOn(NET, 'USDT').contract = tron.usdt;
  });
  after(() => (mock.restoreAll(), tron?.stop()));

  test('pays USDT and TRX to someone new: all of it arrives, and the wallet knows what it cost and what is left', async (t) => {
    const p = await holder(t), to = newAddress();
    const a = sent(await p.pay(to, '2.5')), b = sent(await p.pay(to, '3', 'TRX'));
    assert.deepEqual([a.confirmed, b.confirmed, await tron.has(to)], [true, true, { TRX: 3 * TRX, USDT: 2_500_000n }]);
    // Right after a payment the wallet counts what it took, although it can still be undone.
    const left = (await p.w.status()).networks[0]!.balances.map((x) => [x.asset, x.balance]), fees = (await p.w.payments(2)).map((x) => Number(x.fee_base ?? 0));
    assert.deepEqual(await tron.has(p.address), { TRX: 497 * TRX - fees[0]! - fees[1]!, USDT: MINT - 2_500_000n });
    assert.deepEqual(left, [['TRX', String((497 * TRX - fees[0]! - fees[1]!) / TRX)], ['USDT', '97.5']]);
    assert.ok(fees.every((fee) => fee > 0), `they cost ${fees}`);
    // The network itself stops one that would cost more than the wallet's limit, 100 TRX here.
    const { raw_data } = (await (await fetch(`${tron.url}/wallet/gettransactionbyid`, { method: 'POST', body: JSON.stringify({ value: a.tx_ref }) })).json()) as { raw_data: { fee_limit: number } };
    assert.ok(raw_data.fee_limit > 99 * TRX && raw_data.fee_limit <= 100 * TRX, `it stops at ${raw_data.fee_limit}`);
  });

  test('refuses what it can’t pay for, or what costs too much, before anything goes out', async (t) => {
    const dear = await between(t, async (m, pass) => {
      if (m !== 'getchainparameters') return;
      const all = JSON.parse(await pass()) as { chainParameter: { key: string; value?: number }[] };
      all.chainParameter.find((x) => x.key === 'getEnergyFee')!.value = 99_999;
      return JSON.stringify(all);
    });
    const [none, little, rich, late] = await Promise.all([holder(t, undefined, { USDT: MINT }), holder(t, undefined, { USDT: MINT, TRX: 1_000 }), holder(t), holder(t, [dear.url])]), to = newAddress();
    refused(await none.pay(to, '1'), /No TRX on Tron Nile to pay the network fee/);
    refused(await little.pay(to, '1'), /Not enough TRX on Tron Nile for the fee: the wallet has 0\.001 TRX and needs about \d+\.\d+ TRX/);
    refused(await late.pay(to, '1'), /Tron Nile is expensive right now: the fee could reach \d+\.\d+ TRX, and this wallet pays at most 100 TRX/);
    refused(await rich.pay(to, '99', 'USDT').then(async (r) => (sent(r), rich.pay(to, '2'))), /Not enough USDT on Tron Nile: the wallet has 1\.00 USDT and the payment is 2\.00 USDT/);
    refused(await rich.pay(tron.usdt, '1', 'TRX'), /a token’s own contract on Tron Nile/);
    for (const no of [to.slice(0, -1), to.toLowerCase(), '0x' + '1'.repeat(40), 'nobody']) refused(await rich.pay(no, '1'), /is not a valid Tron Nile address/);
    assert.ok(!dear.asked.includes('broadcasttransaction'));
  });

  test('when a server fails, is busy, says nothing or refuses, the next one takes its place', async (t) => {
    let calls = 0;
    const hangs = await between(t, () => new Promise<void>(() => {})), tired = await between(t, () => (++calls > 4 ? 429 : undefined)), lite = await between(t, () => 'this API is closed because this node is a lite fullnode');
    const lost = await between(t, (m) => (m === 'broadcasttransaction' ? '{"code":"SERVER_BUSY","txid":"","message":"536572766572206275737920"}' : undefined)), odd = await between(t, () => '{"Error":"class org.tron.core.exception.BadItemException : no"}');
    const small = await between(t, (m) => (m === 'triggerconstantcontract' ? '{"result":{"code":"CONTRACT_VALIDATE_ERROR","message":"this node does not support constant"}}' : undefined));
    const each = await Promise.all(['http://127.0.0.1:9', tired.url, lite.url, lost.url, odd.url, small.url, hangs.url].map(async (first) => {
      const p = await holder(t, [first, tron.url + '/']), to = newAddress(), r = await p.pay(to, '1');
      return [r.status, 'confirmed' in r && r.confirmed, (await tron.has(to)).USDT];
    }));
    assert.deepEqual(each, each.map(() => ['sent', true, 1_000_000n]));
    assert.ok(lost.asked.includes('broadcasttransaction'));
    assert.deepEqual([calls, lite.asked.length, hangs.asked.length], [5, 1, 1], 'one that fails isn’t asked again while another answers');
  });

  test('a payment whose answer was lost is looked for, and says which it is if it can’t be found', async (t) => {
    // It goes out, and the connection drops before the wallet hears so. By then the wallet has written down which it is.
    let known: string | undefined;
    const drops = await between(t, async (m, pass) => (m === 'broadcasttransaction' ? ((known = (await p.w.payments(1))[0]!.tx_ref), await pass(), null) : undefined));
    // Others answer nothing from then on, so nobody knows. One of them says that it doesn't take it, which proves little:
    // it could have taken it before.
    const dying = (said: string | number) => {
      let down = false;
      return between(t, (m) => (down ? 503 : (down = m === 'broadcasttransaction') ? said : undefined));
    };
    const [dies, busy] = await Promise.all([dying(503), dying('{"code":"SERVER_BUSY","txid":"","message":"536572766572206275737920"}')]);
    const [p, q, s] = await Promise.all([[drops.url], [dies.url], ['http://127.0.0.1:9', busy.url]].map((rpc) => holder(t, rpc))) as [Holder, Holder, Holder], to = newAddress();
    const r = sent(await p.pay(to, '1'));
    assert.deepEqual([r.confirmed, known, (await tron.tx(r.tx_ref)).id, (await tron.has(to)).USDT, await p.spent()], [true, r.tx_ref, r.tx_ref, 1_000_000n, '1']);
    await Promise.all(([[q, 'answered 503'], [s, 'The node refused the transaction (SERVER_BUSY): Server busy']] as const).map(async ([x, why]) => {
      const v = failed(await x.pay(to, '1'));
      assert.match(v.reason, /^Sending failed: .*It may have gone out, so it counts toward today's caps: look for [0-9a-f]{64} on Tron Nile in six minutes, and pay again, with another reference, only if it isn’t there\.$/);
      assert.ok(v.reason.includes(why) && v.tx_ref && v.reason.includes(v.tx_ref), v.reason);
      assert.equal(await x.spent(), '1');
    }));
  });

  test('one that failed and goes out when it is tried again says so, and counts once', async (t) => {
    // Nothing answers from the moment it is sent. Then the server is well, and gives the block it gave at first.
    let down: boolean | undefined, kept = '';
    const s = await between(t, async (m, pass) => ((down ??= m === 'broadcasttransaction' || undefined) ? 503 : m === 'getblock' ? (kept ||= await pass()) : undefined));
    const p = await holder(t, [s.url]), to = newAddress(), lost = failed(await p.pay(to, '1'));
    down = false;
    const r = sent(await p.pay(to, '1'));
    assert.deepEqual([r.tx_ref, r.confirmed, (await tron.has(to)).USDT, await p.spent()], [lost.tx_ref, true, 1_000_000n, '1']);
    assert.deepEqual((await p.w.payments(2)).map((x) => x.status), ['sent', 'sent'], 'what it pays is paid under both references');
  });

  test('no server can keep a payment for later by lying about the time', async (t) => {
    // A payment lasts a minute from the last block. By tomorrow’s time, it could go out once the agent has paid again: the kit looks at the clock.
    const ahead = await between(t, async (m, pass) => {
      if (m !== 'getblock') return;
      const block = JSON.parse(await pass()) as { block_header: { raw_data: { timestamp: number } } };
      block.block_header.raw_data.timestamp += 23 * 3_600_000;
      return JSON.stringify(block);
    });
    const p = await holder(t, [ahead.url]), r = failed(await p.pay(newAddress(), '1'));
    assert.match(r.reason, /^Nothing was sent: The node's latest block is ahead of the device clock\.$/);
    assert.deepEqual([r.tx_ref, ahead.asked.includes('broadcasttransaction'), await p.spent()], [undefined, false, '0']);
  });

  test('what fails before it goes out isn’t counted, and two that are the same transaction are one payment', async (t) => {
    // The last block it knows is what a payment follows: without it there is none to send. A server that gives the same
    // one to both, as those that remember their answers for a while do, makes them one transaction.
    let kept = '';
    const fails = await between(t, (m) => (m === 'getblock' ? 503 : undefined)), same = await between(t, async (m, pass) => (m === 'getblock' ? (kept ||= await pass()) : undefined));
    const [p, q] = await Promise.all([holder(t, [fails.url]), holder(t, [same.url])]), to = newAddress(), r = failed(await p.pay(to, '1'));
    assert.match(r.reason, /^Nothing was sent: /);
    assert.deepEqual([r.tx_ref, fails.asked.includes('broadcasttransaction'), await p.spent()], [undefined, false, '0']);
    sent(await q.pay(to, '1'));
    assert.match(failed(await q.pay(to, '1')).reason, /^Nothing more was paid: it is so equal to payment pay_\w+, made a moment before, that both are one transaction \([0-9a-f]{64}\)/);
    assert.deepEqual([(await tron.has(to)).USDT, await q.spent(), same.asked.filter((m) => m === 'broadcasttransaction').length], [1_000_000n, '1', 1], 'it goes out once');
    sent(await q.pay(to, '1.1'));
  });

  test('a payment that the network takes and then fails is said to have failed, and counts all the same', async (t) => {
    // The money leaves from another copy of the wallet while this one’s payment is on its way.
    const p = await holder(t), to = newAddress(), slow = await between(t, async (m) => void (m === 'broadcasttransaction' && sent(await p.pay(to, '70'))));
    const late = await holder(t, [slow.url], {}, p.mnemonic);
    assert.equal(late.address, p.address);
    const r = failed(await late.pay(to, '60'));
    assert.match(r.reason, /^The payment did not go through: the transaction failed on chain.*A server can be wrong about that, so it counts toward today's caps/);
    assert.deepEqual([(await tron.has(to)).USDT, await late.spent(), (await tron.tx(r.tx_ref!)).receipt.result], [70_000_000n, '60', 'REVERT']);
  });
});
