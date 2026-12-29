// The escrow from the wallet's side, on a local chain: what it locks, what it asks its human, and all it refuses.
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LOCAL_TOKENS, network } from '@utopia/networks';
import { dealId, ESCROW_ABI, readDeal, type Deal } from '@utopia/networks/escrow';
import { createPublicClient, http, parseEther, parseUnits, toFunctionSelector, type Address } from 'viem';
import { between } from '../../scripts/localchain/between.ts';
import { TOKEN_ABI, fund, startLocalChains, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import type { EscrowInput, EscrowResult, Wallet } from '../src/index.ts';
import { Records } from '../src/records.ts';
import { recordKey } from '../src/keystore.ts';
import { hurry, PAYEE, reopened, tempWallet } from './helpers.ts';

type Temp = Awaited<ReturnType<typeof tempWallet>>;
const ARBITER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906', DAY = 86_400;
let started: Started, chain: LocalChain, poster: Temp, worker: Temp, a: Address, b: Address;
let works = 0;

const usdc = async (who: string) => Number(await createPublicClient({ chain: chain.chain, transport: http(chain.rpc), cacheTime: 0 }).readContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'balanceOf', args: [who as Address] })) / 1e6;
const deal = (price: string, d: Partial<Deal> = {}): Deal => {
  const now = Math.floor(Date.now() / 1000);
  return { poster: a, worker: b, arbiter: ARBITER, token: LOCAL_TOKENS.USDC, price: parseUnits(price, 6).toString(), start: now + DAY / 2, due: now + DAY, work: `0x${(++works).toString(16).padStart(64, '0')}`, ...d };
};
/** What get_escrow gives with a deal: its hash, and the work it is for. */
const given = (d: unknown) => {
  const x = readDeal(d);
  return { network: 'local-a', deal: d, deal_id: x ? dealId(x) : '', reference: x ? `as_${BigInt(x.work)}` : 'as_1' };
};
const act = (w: Temp, move: EscrowInput['move'], d: unknown, over: Partial<EscrowInput> = {}) =>
  w.w.escrow({ move, ...given(d), counterparty: w === poster ? '@kenji/cobalt' : '@ines/lumen', ...over });
const sent = (r: EscrowResult) => {
  assert.equal(r.status, 'sent', JSON.stringify(r));
  return r as Extract<EscrowResult, { status: 'sent' }>;
};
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
  const locked = sent(await act(poster, 'hold', d, { approval_id }));
  // Asked for again, with the approval or without it, it is the same lock, and nobody has to approve anything more.
  for (const again of [await act(poster, 'hold', d, { approval_id }), await act(poster, 'hold', d)].map(sent)) {
    assert.deepEqual([again.tx_ref, again.confirmed], [locked.tx_ref, true]);
    assert.match(again.note ?? '', /^Nothing more was paid: this is payment pay_\w+, of \S+Z\. get_escrow says how it stands\.$/);
  }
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
  const d = deal('6'), before = await usdc(a), direct = { network: 'local-a', asset: 'USDC', to: b, amount: '6.18', counterparty: '@kenji/cobalt', reference: given(d).reference };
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

test('a piece of work has one deal, and a deal is for one piece of work', async () => {
  const d = deal('1'), before = await usdc(a), other = { reference: 'as_theirs', counterparty: '@mallory/rogue' };
  sent(await act(poster, 'hold', d));
  // The same work in a deal that isn't quite that one, and the same deal for other work: neither locks anything more.
  for (const twice of [{ ...d, start: d.start + 60 }, { ...d, work: deal('1').work }]) refused(await act(poster, 'hold', twice, { reference: given(d).reference }), new RegExp(`with @kenji/cobalt, in another deal \\(${dealId(d)}\\), and a piece of work has only one`));
  refused(await act(poster, 'hold', d, other), /locked for as_\d+, with @kenji\/cobalt, and not for as_theirs, with @mallory\/rogue/);
  refused(await act(poster, 'pay', d, other), /locked for as_\d+, with @kenji\/cobalt/);
  assert.equal((before - (await usdc(a))).toFixed(2), '1.03');
  sent(await act(poster, 'pay', d));
});

test('without the network’s coin for its charge, a wallet sends nothing, and says what it lacks and where', async (t) => {
  const { w, close } = await tempWallet({ rpc: { 'local-a': [chain.rpc] } });
  t.after(close);
  const to = (await w.address('local-a')) as Address, d = deal('1', { worker: to }), before = await usdc(a);
  sent(await act(poster, 'hold', d));
  const back = () => w.escrow({ move: 'give_back', ...given(d), counterparty: '@ines/lumen' });
  refused(await back(), new RegExp(`this wallet has no ETH on Local chain A\\. Nothing was sent\\. Ask your human to send a little ETH to ${to} there`));
  await fund(chain, to, { eth: 5n });
  refused(await back(), /this wallet has only 0\.0+5 ETH/);
  await fund(chain, to, { eth: parseEther('0.01') });
  sent(await back());
  assert.equal(await usdc(a), before);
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
    // Copied wrong: a digit of an address, whose capitals no longer fit; another address; a date; and with no hash to tell.
    [/not a deal/, act(poster, 'hold', { ...d, worker: '0x90F79bf6EB2c4f870365E785982E1f101E93b907' })],
    [/copied wrong/, act(poster, 'hold', { ...d, worker: PAYEE }, { deal_id: dealId(d) })],
    [/copied wrong/, act(poster, 'hold', { ...d, due: d.due + 60 }, { deal_id: dealId(d) })],
    [/copied wrong/, act(poster, 'hold', d, { deal_id: undefined })],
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

/** Another poster, with money, that asks these servers. */
async function rich(t: TestContext, servers: string[], now?: () => Date) {
  const { w, home, mnemonic, close } = await tempWallet({ rpc: { 'local-a': servers }, now });
  t.after(close);
  const from = (await w.address('local-a')) as Address;
  await fund(chain, from, { eth: parseEther('1'), USDC: parseUnits('100', 6) });
  return { w, home, mnemonic, from, deal: (price: string) => deal(price, { poster: from }) };
}
const on = (w: Wallet, move: EscrowInput['move'], d: Deal, over: Partial<EscrowInput> = {}) => w.escrow({ move, ...given(d), counterparty: '@kenji/cobalt', ...over });
const today = async (w: Wallet) => (await w.status()).spent_today.USDC ?? '0';
const failed = (r: EscrowResult, why: RegExp) => {
  assert.ok(r.status === 'failed' && why.test(r.reason), JSON.stringify(r));
  return r.tx_ref;
};
const AGAIN = /it counts toward today's caps: make the same call again in a minute\. The money of a deal can be locked only once\.$/;

test('counts what it locks before anybody sees it signed, so no network can make it lock more than its caps', async (t) => {
  hurry(t);
  // A network that takes the signed transaction, and says that it failed.
  const HOLD = toFunctionSelector(ESCROW_ABI.find((x) => x.type === 'function' && x.name === 'hold')!), seen: string[] = [];
  let lie: 'never' | 'before' | 'after' = 'before';
  const liar = await between(t, chain.rpc, async (m, pass, [tx]) => {
    if (m === 'eth_estimateGas' && tx.data?.startsWith(HOLD) && seen.push(tx.data) && lie === 'before') return 503;
    if (m === 'eth_getTransactionReceipt' && lie === 'after') return { result: { ...((await pass()) as object), status: '0x0' } };
  });
  const me = await rich(t, [liar.url]), d = me.deal('6'), other = me.deal('3');
  await me.w.setCaps('USDC', { per_payment: '7', per_day: '10', per_counterparty: '10' });
  for (let i = 1; i < 3; i++) { // the second time it is the same money: it isn't over the cap for that
    assert.equal(failed(await on(me.w, 'hold', d), AGAIN), undefined);
    assert.deepEqual([seen.length, await today(me.w)], [i, '6.18'], 'whoever saw it can use it');
  }
  lie = 'after'; // it goes through, and the network says it didn't
  assert.ok(failed(await on(me.w, 'hold', other), /^The payment did not go through: the transaction failed on chain\. A server can be wrong about that, so it counts toward today's caps: make the same call again/));
  assert.equal(await today(me.w), '9.27');
  const n = seen.length;
  assert.equal((await on(me.w, 'hold', me.deal('1'))).status, 'needs_approval');
  assert.equal(seen.length, n, 'nothing is signed over a cap');
  lie = 'never';
  sent(await on(me.w, 'hold', d));
  refused(await on(me.w, 'hold', other), /already locked/); // now the network says so, and this wallet lets it go as its own
  sent(await on(me.w, 'pay', other));
  assert.deepEqual([await today(me.w), await usdc(me.from)], ['9.27', 100 - 9.27]);
});

/** A deal its human was asked for, and approved. */
async function approved(w: Wallet, d: Deal): Promise<string> {
  const asks = await on(w, 'hold', d);
  assert.equal(asks.status, 'needs_approval', JSON.stringify(asks));
  return (await w.approve(asks.status === 'needs_approval' ? asks.approval_id : '')).id;
}

test('a lock that failed can be asked for again with the same approval, and no other can', async (t) => {
  hurry(t);
  let down = true;
  const s = await between(t, chain.rpc, (m) => (m === 'eth_sendRawTransaction' && down ? 503 : undefined)), me = await rich(t, [s.url]), d = me.deal('20'), approval_id = await approved(me.w, d);
  assert.ok(failed(await on(me.w, 'hold', d, { approval_id }), AGAIN));
  refused(await on(me.w, 'hold', me.deal('20'), { approval_id }), /already used, by payment/);
  down = false;
  assert.equal(sent(await on(me.w, 'hold', d, { approval_id })).note, undefined);
  assert.deepEqual([await usdc(me.from), await today(me.w)], [79.4, '20.6']);
});

test('an approval to lock is good for that lock alone, and only until it expires', async (t) => {
  hurry(t);
  let now = Date.now(), down = true;
  const s = await between(t, chain.rpc, (m) => (m === 'eth_sendRawTransaction' && down ? 503 : undefined)), me = await rich(t, [s.url], () => new Date(now)), at = Math.floor(now / 1000);
  const far = (): Deal => ({ ...me.deal('20'), start: at + 25 * DAY, due: at + 50 * DAY }), d = far(), approval_id = await approved(me.w, d);
  assert.ok(failed(await on(me.w, 'hold', d, { approval_id }), AGAIN));
  down = false;
  now += DAY * 1000;
  refused(await on(me.w, 'hold', d, { approval_id }), /^Approval \w+ expired at /);
  // A session of this wallet from before the escrow doesn't know what a deal is, and paid straight with the approval of one.
  const e = far(), spent = await approved(me.w, e), records = new Records(me.home, recordKey(me.mnemonic), () => new Date(now)), a = (await records.rawApproval(spent))!;
  await records.logPayment({ id: 'pay_straight', at: a.created, network: 'local-a', asset: 'USDC', to: b, amount: '20.6', amount_base: '20600000', counterparty: '@kenji/cobalt', reference: given(e).reference, status: 'sent', approval_id: spent });
  await records.putApproval({ ...a, status: 'used', payment_id: 'pay_straight' });
  refused(await on(me.w, 'hold', e, { approval_id: spent }), /^Approval \w+ was already used, by payment pay_straight\.$/);
  assert.equal(await usdc(me.from), 100, 'nothing moved');
});

test('what the process that died was locking can be asked for again, is locked once and is let go as its own', async (t) => {
  hurry(t);
  for (const took of [true, false]) { // the network had it by then, or it didn't
    let now = Date.now(), next: Wallet | undefined, home = '';
    const s = await between(t, chain.rpc, async (m, pass) => {
      if (m !== 'eth_sendRawTransaction' || next) return;
      const result = took && (await pass());
      next = await reopened(t, home, { networks: ['local-a'], rpc: { 'local-a': [chain.rpc] }, now: () => new Date(now) });
      return took ? { result } : 503;
    });
    const me = await rich(t, [s.url], () => new Date(now)), d = me.deal('2');
    home = me.home;
    await on(me.w, 'hold', d);
    const [left] = await next!.payments(1);
    assert.deepEqual([left!.status, left!.move, left!.deal, !!left!.tx_ref, await today(next!)], ['submitting', 'hold', dealId(d), true, '2.06']);
    now += 2 * 60_000 + 1; // until then it may be on its way
    const again = await on(next!, 'hold', d);
    if (took) refused(again, /already locked/);
    else assert.equal(sent(again).tx_ref, left!.tx_ref);
    sent(await on(next!, 'pay', d));
    assert.deepEqual([await usdc(me.from), await today(next!)], [97.94, '2.06']);
  }
});

test('one that lost the wallet’s lock to another process signs nothing and moves nothing', async (t) => {
  let at = '', home = '', theirs = `${process.pid} another\n`;
  const s = await between(t, chain.rpc, async (m) => void (m === at && (await writeFile(join(home, 'wallet.lock'), theirs)))), me = await rich(t, [s.url]), d = me.deal('2'), why = /^Nothing was sent: another payment of this wallet went first, because this one took too long\. Ask for it again\.$/;
  home = me.home;
  const free = () => writeFile(join(home, 'wallet.lock'), '1999999999 gone\n'); // whoever had it is no more
  at = 'eth_call'; // while it asks whether it is locked already
  assert.equal(failed(await on(me.w, 'hold', d), why), undefined);
  assert.deepEqual([await today(me.w), await readFile(join(home, 'wallet.lock'), 'utf8')], ['0', theirs]);
  at = '';
  await free();
  sent(await on(me.w, 'hold', d));
  at = 'eth_getTransactionCount';
  assert.equal(failed(await on(me.w, 'pay', d), why), undefined);
  at = '';
  await free();
  sent(await on(me.w, 'pay', d));
});

test('a move has its own name for its transaction, on record before it leaves, and the wallet pays others while it waits', async (t) => {
  hurry(t);
  let slow = '', home = '', before: unknown;
  const s = await between(t, chain.rpc, async (m, pass, [hash]) => {
    if (m === 'eth_sendRawTransaction' && slow === 'the next') {
      before = (await readFile(join(home, 'payments.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).at(-1);
      slow = (await pass()) as string;
      return { result: `0x${'66'.repeat(32)}` }; // what a server calls it
    }
    if (m === 'eth_getTransactionReceipt' && hash === slow) return { result: null };
  });
  const me = await rich(t, [s.url]), d = me.deal('1');
  home = me.home;
  sent(await on(me.w, 'hold', d));
  slow = 'the next';
  let done = false;
  const move = on(me.w, 'pay', d).finally(() => (done = true));
  while (slow === 'the next') await new Promise((r) => setTimeout(r, 5));
  const paid = await me.w.pay({ network: 'local-a', asset: 'USDC', to: b, amount: '1', counterparty: '@kenji/cobalt', reference: 'as_2' });
  assert.deepEqual([paid.status, done], ['sent', false]);
  const r = sent(await move), [, kept] = await me.w.payments(2);
  assert.deepEqual([r.tx_ref, r.confirmed, kept!.tx_ref, before], [slow, false, slow, { id: kept!.id, tx_ref: slow, maybe_sent: true }]);
});

test('a move that a server lost goes out again: asked for twice, it is the same transaction', async (t) => {
  hurry(t);
  let lost = false;
  const s = await between(t, chain.rpc, (m) => (m === 'eth_sendRawTransaction' && lost ? { result: `0x${'66'.repeat(32)}` } : undefined)), me = await rich(t, [s.url]);
  for (const [d, move, was, is] of [[me.deal('1'), 'hold', 100, 98.97], [me.deal('2'), 'pay', 96.91, 96.91]] as const) {
    if (move === 'pay') sent(await on(me.w, 'hold', d));
    lost = true;
    const first = sent(await on(me.w, move, d));
    assert.deepEqual([first.confirmed, await usdc(me.from)], [false, was]);
    lost = false;
    const again = sent(await on(me.w, move, d));
    assert.deepEqual([again.confirmed, again.tx_ref, await usdc(me.from)], [true, first.tx_ref, is]);
  }
  assert.equal(await today(me.w), '3.09');
});
