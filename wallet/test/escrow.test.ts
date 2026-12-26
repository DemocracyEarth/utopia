// The escrow from the wallet's side, on a local chain: what it locks, what it asks its human, and all it refuses.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_TOKENS, network } from '@utopia/networks';
import { dealId, type Deal } from '@utopia/networks/escrow';
import { createPublicClient, http, parseEther, parseUnits, type Address } from 'viem';
import { TOKEN_ABI, fund, startLocalChains, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import type { EscrowInput, EscrowResult } from '../src/index.ts';
import { tempWallet } from './helpers.ts';

type Temp = Awaited<ReturnType<typeof tempWallet>>;
const ARBITER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906', DAY = 86_400;
let started: Started, chain: LocalChain, poster: Temp, worker: Temp, a: Address, b: Address;
let works = 0;

const usdc = async (who: string) => Number(await createPublicClient({ chain: chain.chain, transport: http(chain.rpc), cacheTime: 0 }).readContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'balanceOf', args: [who as Address] })) / 1e6;
const deal = (price: string, d: Partial<Deal> = {}): Deal => ({
  poster: a, worker: b, arbiter: ARBITER, token: LOCAL_TOKENS.USDC, price: parseUnits(price, 6).toString(), due: Math.floor(Date.now() / 1000) + DAY, work: `0x${(++works).toString(16).padStart(64, '0')}`, ...d,
});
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
  assert.deepEqual([hold!.amount, hold!.reference, pay!.amount, pay!.reference], ['2.06', `Escrow ${dealId(d)}: as_1`, '0', `Escrow ${dealId(d)}: as_1 (pay)`]);
});

test('over a cap, the human approves that very deal and no other', async () => {
  const d = deal('20'), before = await usdc(a);
  const r = await act(poster, 'hold', d);
  assert.equal(r.status, 'needs_approval', JSON.stringify(r));
  const approval_id = r.status === 'needs_approval' ? r.approval_id : '';
  const [asked] = await poster.w.approvals();
  assert.match(asked!.reason, /20\.60 USDC is over the per-payment cap.*waits in the escrow until you approve the work, the fee of 0\.60 USDC included\. If you object to the work, 0x90F79bf6EB2c4f870365E785982E1f101E93b906 decides/);
  await poster.w.approve(approval_id);
  refused(await act(poster, 'hold', { ...d, arbiter: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65' }, { approval_id }), /doesn't match approval .*reference differ/);
  refused(await act(poster, 'hold', deal('20'), { approval_id }), /doesn't match approval/);
  assert.equal(await usdc(a), before, 'nothing moved');
  sent(await act(poster, 'hold', d, { approval_id }));
  refused(await act(poster, 'hold', d, { approval_id }), /already used/);
  assert.equal((before - (await usdc(a))).toFixed(2), '20.60');

  // The other side, with that money: too early to take it, and it can give it back.
  refused(await act(worker, 'take', d), /not now/);
  sent(await act(worker, 'give_back', d));
  assert.equal(await usdc(a), before);
  refused(await act(poster, 'pay', d), /not now/);
  refused(await act(poster, 'object', d), /not now/);
});

test('refuses what is not its own, not a deal, or not what the escrow is for, and sends nothing', async () => {
  const d = deal('1'), before = await usdc(a), sends = (await poster.w.payments(200)).filter((p) => p.status === 'sent').length;
  const now = Math.floor(Date.now() / 1000);
  for (const [why, r] of [
    [/Only the poster of this deal can do that/, act(worker, 'hold', d)],
    [/Only the worker of this deal can do that/, act(poster, 'take', d)],
    [/holds USDC, and this deal names another coin/, act(poster, 'hold', deal('1', { token: LOCAL_TOKENS.USDT }))],
    [/deadline of this deal has passed/, act(poster, 'hold', deal('1', { due: now - 5 }))],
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
    [/not now|refuses it/, act(poster, 'pay', d)], // never locked
  ] as const) refused(await r, why);
  assert.equal(await usdc(a), before);
  assert.equal((await poster.w.payments(200)).filter((p) => p.status === 'sent').length, sends);
});

test('the poster objects, and can’t take the money back while the arbiter has time to decide', async () => {
  const d = deal('1');
  await poster.w.setCaps('USDC', { per_day: '100', per_counterparty: '100' }); // the tests before used up today's
  sent(await act(poster, 'hold', d));
  sent(await act(poster, 'object', d));
  refused(await act(poster, 'reclaim', d), /refuses it/);
  refused(await act(worker, 'take', d), /not now/);
  sent(await act(poster, 'pay', d)); // they made peace
});
