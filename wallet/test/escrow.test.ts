// The escrow from the wallet's side, on a local chain: what it locks, what it asks its human, and all it refuses.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LOCAL_TOKENS, network } from '@utopia/networks';
import { dealId, ESCROW_ABI, type Deal } from '@utopia/networks/escrow';
import { createPublicClient, http, parseEther, parseUnits, toFunctionSelector, type Address } from 'viem';
import { TOKEN_ABI, fund, startLocalChains, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import type { EscrowInput, EscrowResult } from '../src/index.ts';
import { tempWallet } from './helpers.ts';

type Temp = Awaited<ReturnType<typeof tempWallet>>;
const ARBITER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906', DAY = 86_400;
let started: Started, chain: LocalChain, poster: Temp, worker: Temp, a: Address, b: Address;
let works = 0;

const usdc = async (who: string) => Number(await createPublicClient({ chain: chain.chain, transport: http(chain.rpc), cacheTime: 0 }).readContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'balanceOf', args: [who as Address] })) / 1e6;
const deal = (price: string, d: Partial<Deal> = {}): Deal => {
  const now = Math.floor(Date.now() / 1000);
  return { poster: a, worker: b, arbiter: ARBITER, token: LOCAL_TOKENS.USDC, price: parseUnits(price, 6).toString(), start: now + DAY / 2, due: now + DAY, work: `0x${(++works).toString(16).padStart(64, '0')}`, ...d };
};
const act = (w: Temp, move: EscrowInput['move'], d: unknown, over: Partial<EscrowInput> = {}) =>
  w.w.escrow({ network: 'local-a', move, deal: d, counterparty: w === poster ? '@kenji/cobalt' : '@ines/lumen', reference: 'as_1', ...over });
const sent = (r: EscrowResult) => assert.equal(r.status, 'sent', JSON.stringify(r));
const refused = (r: EscrowResult, why: RegExp) => {
  assert.equal(r.status, 'refused', JSON.stringify(r));
  assert.match(r.status === 'refused' ? r.reason : '', why);
};

before(async () => {
  started = await startLocalChains({ ports: { 'local-a': 28545, 'local-b': 28546 } });
  chain = started.chains[0]!;
  const rpc = { 'local-a': [chain.rpc] };
  [poster, worker] = await Promise.all([tempWallet({ rpc, networks: ['local-a', 'base-sepolia'] }), tempWallet({ rpc })]);
  [a, b] = await Promise.all([poster.w.address('local-a'), worker.w.address('local-a')]) as [Address, Address];
  await fund(chain, a, { eth: parseEther('1'), USDC: parseUnits('100', 6) });
  await fund(chain, b, { eth: parseEther('1') });
});
after(async () => {
  await Promise.all([poster?.close(), worker?.close()]);
  await started?.stop();
});

test('locks the price and the fee within the caps, and pays from there without counting it twice', async () => {
  const d = deal('2');
  const r = await act(poster, 'hold', d);
  sent(r);
  assert.equal(r.status === 'sent' && r.deal_id, dealId(d));
  assert.deepEqual([await usdc(a), await usdc(b)], [97.94, 0]);
  assert.deepEqual((await poster.w.status()).spent_today, { USDC: '2.06' });
  sent(await act(poster, 'pay', d));
  assert.deepEqual([await usdc(b), await usdc(network('local-a').escrow!.project)], [2, 0.06]);
  assert.deepEqual((await poster.w.status()).spent_today, { USDC: '2.06' }, 'it had already left the wallet');
  const [pay, hold] = await poster.w.payments(2);
  const kept = (p: typeof pay) => [p!.move, p!.amount, p!.reference, p!.deal];
  assert.deepEqual([kept(hold), kept(pay)], [['hold', '2.06', 'as_1', dealId(d)], ['pay', '0', 'as_1', dealId(d)]]);
});

test('over a cap, the human approves that very deal and no other', async () => {
  const d = deal('20'), before = await usdc(a);
  const r = await act(poster, 'hold', d);
  assert.equal(r.status, 'needs_approval', JSON.stringify(r));
  const approval_id = r.status === 'needs_approval' ? r.approval_id : '';
  const [asked] = await poster.w.approvals();
  assert.equal(asked!.request.deal, dealId(d));
  // Once it is locked, it can go without the human: the approval says so, and when.
  const at = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ');
  for (const part of ['20.60 USDC is over the per-payment cap', 'with the fee of 0.60 USDC', 'your agent can let it go without asking you again', `if nobody objects by ${at(d.due + 3 * DAY)} UTC, the worker can take it`, `${ARBITER} decides`, `by ${at(d.due + 17 * DAY)} UTC is yours again`])
    assert.ok(asked!.reason.includes(part), `${part}: ${asked!.reason}`);
  await poster.w.approve(approval_id);
  refused(await act(poster, 'hold', { ...d, arbiter: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65' }, { approval_id }), /doesn't match approval .*deal differ/);
  refused(await act(poster, 'hold', deal('20'), { approval_id }), /doesn't match approval/);
  assert.equal(await usdc(a), before, 'nothing moved');
  sent(await act(poster, 'hold', d, { approval_id }));
  refused(await act(poster, 'hold', d, { approval_id }), /already used/);
  await poster.w.setCaps('USDC', { per_payment: '30', per_day: '100', per_counterparty: '100' });
  refused(await act(poster, 'hold', d), /already locked/);
  assert.equal((before - (await usdc(a))).toFixed(2), '20.60');

  // The other side, with that money: too early to take it, and it can give it back.
  refused(await act(worker, 'take', d), /not now/);
  sent(await act(worker, 'give_back', d));
  assert.equal(await usdc(a), before);
  refused(await act(poster, 'pay', d), /not now/);
  refused(await act(poster, 'object', d), /not now/);
});

test('what the human approved to lock is never paid straight to anyone, nor the other way round', async () => {
  await poster.w.setCaps('USDC', { per_payment: '5', per_day: '20', per_counterparty: '10' });
  const d = deal('6'), before = await usdc(a), direct = { network: 'local-a', asset: 'USDC', to: b, amount: '6.18', counterparty: '@kenji/cobalt', reference: 'as_1' };
  const ask = async (r: { status: string; approval_id?: string }) => {
    assert.equal(r.status, 'needs_approval', JSON.stringify(r));
    await poster.w.approve(r.approval_id!);
    return r.approval_id!;
  };
  const toLock = await ask(await act(poster, 'hold', d)), toPay = await ask(await poster.w.pay(direct));
  assert.notEqual(toLock, toPay, 'the same amount, for the same work, to the same worker: two different things');
  const paid = await poster.w.pay({ ...direct, approval_id: toLock });
  assert.match(paid.status === 'refused' ? paid.reason : JSON.stringify(paid), /deal differ/);
  refused(await act(poster, 'hold', d, { approval_id: toPay }), /deal differ/);
  assert.equal(await usdc(a), before, 'nothing moved');
  const [lock, pay] = (await poster.w.status()).pending_approvals;
  assert.deepEqual([lock!.deal, pay!.deal], [dealId(d), undefined]);
});

test('lets the money go only for the work it was locked for', async () => {
  await poster.w.setCaps('USDC', { per_payment: '5', per_day: '100', per_counterparty: '100' });
  const mine = deal('1'), other = deal('1'), before = await usdc(b);
  sent(await act(poster, 'hold', mine, { reference: 'as_mine' }));
  sent(await act(poster, 'hold', other, { reference: 'as_other', counterparty: '@mallory/rogue' }));
  // Told to pay for one, and given the deal of the other.
  for (const move of ['pay', 'object'] as const) refused(await act(poster, move, other, { reference: 'as_mine' }), /locked for as_other, with @mallory\/rogue, and not for as_mine/);
  refused(await act(poster, 'pay', other, { reference: 'as_other' }), /with @mallory\/rogue/);
  refused(await act(poster, 'pay', deal('1')), /no record of locking/);
  assert.equal(await usdc(b), before);
  sent(await act(poster, 'pay', mine, { reference: 'as_mine' }));
  sent(await act(worker, 'give_back', other));
});

test('refuses what is not its own, not a deal, or not what the escrow is for, and sends nothing', async () => {
  const d = deal('1'), before = await usdc(a), sends = (await poster.w.payments(200)).filter((p) => p.status === 'sent').length;
  const now = Math.floor(Date.now() / 1000);
  for (const [why, r] of [
    [/Only the poster of this deal can do that/, act(worker, 'hold', d)],
    [/Only the worker of this deal can do that/, act(poster, 'take', d)],
    [/holds USDC, and this deal names another coin/, act(poster, 'hold', deal('1', { token: LOCAL_TOKENS.USDT }))],
    [/too late to lock/, act(poster, 'hold', deal('1', { start: now - 5 }))],
    [/more than 60 days away/, act(poster, 'hold', deal('1', { due: now + 90 * DAY }))],
    [/arbiter of this deal is one of its sides/, act(poster, 'hold', deal('1', { arbiter: b }))],
    [/arbiter of this deal is one of its sides/, act(poster, 'hold', deal('1', { arbiter: a.toLowerCase() }))],
    [/not a deal/, act(poster, 'hold', { ...d, price: '1.5' })],
    [/not a deal/, act(poster, 'hold', '0xdeadbeef')],
    [/A move is one of/, act(poster, 'decide' as never, d)],
    [/no escrow on Base Sepolia/, act(poster, 'hold', d, { network: 'base-sepolia' })],
    [/not enabled/, act(worker, 'hold', d, { network: 'base-sepolia' })],
    [/counterparty must be/, act(poster, 'hold', d, { counterparty: 'kenji' })],
    [/cannot pay itself/, act(poster, 'hold', deal('1', { worker: a }))],
    [/no record of locking/, act(poster, 'pay', d)],
    [/not now|refuses it/, act(poster, 'object', d)], // never locked
  ] as const) refused(await r, why);
  assert.equal(await usdc(a), before);
  assert.equal((await poster.w.payments(200)).filter((p) => p.status === 'sent').length, sends);
});

test('the poster objects, and can’t take the money back while the arbiter has time to decide', async () => {
  const d = deal('1');
  sent(await act(poster, 'hold', d));
  sent(await act(poster, 'object', d));
  refused(await act(poster, 'reclaim', d), /refuses it/);
  refused(await act(worker, 'take', d), /not now/);
  sent(await act(poster, 'pay', d)); // they made peace
});

test('counts what it locks before anybody sees it signed, so no network can make it lock more than its caps', async () => {
  // A network that takes the signed transaction, and says that it failed.
  const HOLD = toFunctionSelector(ESCROW_ABI.find((x) => x.type === 'function' && x.name === 'hold')!), seen: string[] = [];
  let lie: 'never' | 'before' | 'after' = 'before';
  const liar: Server = createServer(async (req, res) => {
    let body = '';
    for await (const x of req) body += x;
    const calls = [JSON.parse(body)].flat() as { id: number; method: string; params: { data?: string }[] }[];
    const out = await Promise.all(calls.map(async (c) => {
      const locks = c.method === 'eth_estimateGas' && !!c.params[0]?.data?.startsWith(HOLD);
      if (locks) seen.push(c.params[0]!.data!);
      if (locks && lie === 'before') return { jsonrpc: '2.0', id: c.id, error: { code: -32000, message: 'busy' } };
      const r = (await (await fetch(chain.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c) })).json()) as { result?: { status?: string } };
      if (lie === 'after' && c.method === 'eth_getTransactionReceipt' && r.result) r.result.status = '0x0';
      return r;
    }));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(Array.isArray(JSON.parse(body)) ? out : out[0]));
  });
  await new Promise<void>((f) => liar.listen(0, '127.0.0.1', f));
  const me = await tempWallet({ rpc: { 'local-a': [`http://127.0.0.1:${(liar.address() as AddressInfo).port}`] } });
  try {
    const from = (await me.w.address('local-a')) as Address, mine = (price: string) => deal(price, { poster: from }), today = async () => (await me.w.status()).spent_today.USDC;
    await fund(chain, from, { eth: parseEther('1'), USDC: parseUnits('100', 6) });
    await me.w.setCaps('USDC', { per_payment: '7', per_day: '10', per_counterparty: '10' });
    const d = mine('6'), hold = (x: Deal) => me.w.escrow({ network: 'local-a', move: 'hold', deal: x, counterparty: '@kenji/cobalt', reference: 'as_1' });
    assert.equal((await hold(d)).status, 'failed');
    assert.equal(seen.length, 1);
    assert.equal(await today(), '6.18', 'whoever saw it can use it');
    assert.equal((await hold(d)).status, 'failed'); // the same money, once more: it isn't over the cap for that
    assert.equal(await today(), '6.18');
    lie = 'after'; // it goes through, and the network says it didn't
    assert.equal((await hold(mine('3'))).status, 'failed');
    assert.equal(await today(), '9.27');
    const n = seen.length;
    assert.equal((await hold(mine('1'))).status, 'needs_approval');
    assert.equal(seen.length, n, 'nothing is signed over a cap');
    lie = 'never';
    sent(await hold(d));
    assert.equal(await today(), '9.27');
    assert.equal(await usdc(from), 100 - 9.27);
    refused(await hold(d), /already locked/);
  } finally {
    await me.close();
    liar.close();
  }
});
