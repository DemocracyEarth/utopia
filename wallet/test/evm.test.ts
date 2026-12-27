// Real payments between two wallets on local chain A (anvil, instant mining), checked on chain with viem.
// The only wallet test that starts chains: on ports 28545/28546, apart from the other packages' tests.
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { LOCAL_TOKENS } from '@utopia/networks';
import { createPublicClient, decodeEventLog, formatEther, http, parseEther, parseUnits, type Address, type Hex, type PublicClient } from 'viem';
import { TOKEN_ABI, fund, mine, rpc, startLocalChains, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import { Chains, type Chain } from '../src/chains.ts';
import type { PayResult, Wallet } from '../src/index.ts';
import { hurry, reopened, tempWallet } from './helpers.ts';

type Temp = Awaited<ReturnType<typeof tempWallet>>;
let started: Started;
let chain: LocalChain;
let pub: PublicClient;
let payer: Temp, payee: Temp, broke: Temp;
let from: Address, to: Address;

const usdcOf = (a: Address) => pub.readContract({ address: LOCAL_TOKENS.USDC as Address, abi: TOKEN_ABI, functionName: 'balanceOf', args: [a] }) as Promise<bigint>;
const sent = (r: PayResult) => {
  assert.equal(r.status, 'sent', JSON.stringify(r));
  return r as Extract<PayResult, { status: 'sent' }>;
};
const pay = (amount: string, over: Record<string, string> = {}) =>
  payer.w.pay({ network: 'local-a', asset: 'USDC', to, amount, counterparty: '@kenji/cobalt', reference: 'job_1', ...over });

before(async () => {
  started = await startLocalChains({ ports: { 'local-a': 28545, 'local-b': 28546 } });
  chain = started.chains.find((c) => c.id === 'local-a')!;
  pub = createPublicClient({ chain: chain.chain, transport: http(chain.rpc) });
  const rpc = { 'local-a': [chain.rpc] };
  [payer, payee, broke] = await Promise.all([tempWallet({ rpc }), tempWallet({ rpc }), tempWallet({ rpc })]);
  from = (await payer.w.address('local-a')) as Address;
  to = (await payee.w.address('local-a')) as Address;
  await fund(chain, from, { eth: parseEther('1'), USDC: parseUnits('100', 6) });
  await fund(chain, (await broke.w.address('local-a')) as Address, { USDC: parseUnits('10', 6) });
});

after(async () => {
  await Promise.all([payer?.close(), payee?.close(), broke?.close()]);
  await started?.stop();
});

test('pays USDC to another wallet: the transfer is on chain, and log_index points at its Transfer log', async () => {
  const r = sent(await pay('2.5'));
  assert.deepEqual({ ...r, tx_ref: undefined, log_index: undefined }, {
    status: 'sent', network: 'local-a', asset: 'USDC', amount: '2.5', amount_base: '2500000', from, to, tx_ref: undefined, log_index: undefined, confirmed: true,
  });
  const receipt = await pub.getTransactionReceipt({ hash: r.tx_ref as Hex });
  assert.equal(receipt.status, 'success');
  assert.equal(receipt.from.toLowerCase(), from.toLowerCase());
  const log = receipt.logs.find((l) => l.logIndex === r.log_index);
  assert.ok(log, 'a log at log_index');
  assert.equal(log.address.toLowerCase(), LOCAL_TOKENS.USDC.toLowerCase());
  const ev = decodeEventLog({ abi: TOKEN_ABI, data: log.data, topics: log.topics }) as unknown as { eventName: string; args: { from: Address; to: Address; value: bigint } };
  assert.equal(ev.eventName, 'Transfer');
  assert.deepEqual([ev.args.from, ev.args.to, ev.args.value], [from, to, 2_500_000n]);
  assert.equal(await usdcOf(to), 2_500_000n);
  assert.equal(await usdcOf(from), 97_500_000n);

  const [p] = await payer.w.payments(1);
  assert.equal(p?.status, 'sent');
  assert.equal(p?.tx_ref, r.tx_ref);
  assert.equal(p?.log_index, r.log_index);
  assert.equal(p?.confirmed, true);
});

test('pays ETH to another wallet', async () => {
  const before = await pub.getBalance({ address: to });
  const r = sent(await pay('0.001', { asset: 'ETH', reference: 'job_2' }));
  assert.equal(r.log_index, undefined);
  assert.equal(r.amount_base, '1000000000000000');
  const tx = await pub.getTransaction({ hash: r.tx_ref as Hex });
  assert.equal(tx.to?.toLowerCase(), to.toLowerCase());
  assert.equal(tx.value, parseEther('0.001'));
  assert.equal((await pub.getTransactionReceipt({ hash: r.tx_ref as Hex })).status, 'success');
  assert.equal((await pub.getBalance({ address: to })) - before, parseEther('0.001'));
});

test("payments right after each other get their own nonces and see each other's balance", async () => {
  const a = sent(await pay('0.5', { reference: 'job_3' }));
  const b = sent(await pay('0.5', { reference: 'job_4' }));
  const [ta, tb] = await Promise.all([pub.getTransaction({ hash: a.tx_ref as Hex }), pub.getTransaction({ hash: b.tx_ref as Hex })]);
  assert.equal(tb.nonce, ta.nonce + 1);
  assert.equal(await usdcOf(to), 3_500_000n);
});

test("status reads balances and today's spending", async () => {
  const s = await payee.w.status();
  const n = s.networks[0]!;
  assert.equal(n.error, undefined);
  assert.equal(n.address, to);
  assert.deepEqual(n.balances.map((b) => [b.asset, b.balance]), [['ETH', '0.001'], ['USDC', '3.5'], ['USDT', '0']]);
  const mine = await payer.w.status();
  assert.deepEqual(mine.spent_today, { USDC: '3.5', ETH: '0.001' });
});

test('over a cap the payment waits; once the human approves, the same call with approval_id pays once', async () => {
  const r = await pay('6', { reference: 'job_5' });
  assert.equal(r.status, 'needs_approval');
  if (r.status !== 'needs_approval') return;
  assert.equal(await usdcOf(to), 3_500_000n, 'nothing sent');
  await payer.w.approve(r.approval_id);
  const p = sent(await pay('6', { reference: 'job_5', approval_id: r.approval_id }));
  assert.equal(await usdcOf(to), 9_500_000n);
  const again = sent(await pay('6', { reference: 'job_5', approval_id: r.approval_id }));
  assert.deepEqual([again.tx_ref, await usdcOf(to)], [p.tx_ref, 9_500_000n], 'asked again, it is the same payment');
  // Approved payments still count: @kenji/cobalt has 9.5 USDC today, so 1 more is over the per-counterparty cap of 10.
  const next = await pay('1', { reference: 'job_6' });
  assert.equal(next.status, 'needs_approval');
  assert.match(next.status === 'needs_approval' ? next.reason : '', /per-counterparty cap of 10\.00 USDC/);
});

test('concurrent payments cannot all slip under a cap', async () => {
  const other = '0x000000000000000000000000000000000000dEaD';
  const rs = await Promise.all([1, 2, 3, 4].map((i) => pay('4', { to: other, counterparty: '@zoe/ledger', reference: `job_z${i}` })));
  // Two fit; a third would pass today's USDC cap (20) and the per-counterparty cap (10).
  assert.deepEqual(rs.map((r) => r.status).sort(), ['needs_approval', 'needs_approval', 'sent', 'sent']);
  assert.equal(await usdcOf(other), 8_000_000n);
});

test('refuses what it cannot pay, before anything is broadcast', async () => {
  const noEth = await broke.w.pay({ network: 'local-a', asset: 'USDC', to, amount: '1', counterparty: '@kenji/cobalt', reference: 'job_7' });
  assert.deepEqual(noEth, { status: 'refused', reason: 'No ETH on Local chain A to pay the network fee.' });
  await payer.w.setCaps('USDT', { per_payment: '1000', per_day: '1000', per_counterparty: '1000' });
  const noUsdt = await pay('50', { asset: 'USDT', reference: 'job_8' });
  assert.equal(noUsdt.status, 'refused');
  assert.match(noUsdt.status === 'refused' ? noUsdt.reason : '', /Not enough USDT on Local chain A: the wallet has 0\.00 USDT/);
  await payer.w.setCaps('ETH', { per_payment: '5', per_day: '5', per_counterparty: '5' });
  const left = await pub.getBalance({ address: from });
  const tooMuch = await pay(formatEther(left - 1000n), { asset: 'ETH', reference: 'job_9' }); // less than the balance, but not with the fee
  assert.equal(tooMuch.status, 'refused');
  assert.match(tooMuch.status === 'refused' ? tooMuch.reason : '', /Not enough ETH on Local chain A for the payment plus about [\d.]+ ETH in fees/);
  assert.equal(await pub.getBalance({ address: from }), left, 'nothing sent');
  const log = await payer.w.payments(2);
  assert.deepEqual(log.map((p) => p.status), ['refused', 'refused']);
  assert.ok(log.every((p) => !('to_key' in p)));
});

test('a busy network: a fee over the most this wallet pays is refused, and nothing goes out', async () => {
  const baseFee = async (gwei: bigint) => {
    await pub.request({ method: 'anvil_setNextBlockBaseFeePerGas', params: ['0x' + (gwei * 10n ** 9n).toString(16)] } as never);
    await mine(chain, 1);
  };
  await baseFee(1_000n);
  try {
    const nonce = await pub.getTransactionCount({ address: from });
    const r = await pay('0.01', { reference: 'job_busy' });
    assert.equal(r.status, 'refused');
    assert.match('reason' in r ? r.reason : '', /expensive right now: the fee could reach 0\.\d+ ETH, and this wallet pays at most 0\.05 ETH/);
    assert.equal(await pub.getTransactionCount({ address: from }), nonce);
  } finally {
    await baseFee(1n);
  }
});

/** A server between a wallet and the local chain. `told` answers a call with a status or with a result of its own, drops it
 *  with null, or passes it on when it says nothing. */
async function between(t: TestContext, told: (method: string, pass: () => Promise<unknown>) => unknown) {
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const all = JSON.parse(body) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[], out = [];
    for (const { id, method, params } of [all].flat()) {
      asked.push(method);
      const pass = () => rpc(chain.rpc, method, params), said = (await told(method, pass)) as { result: unknown } | number | null | undefined;
      if (said === null) return void req.socket.destroy();
      if (typeof said === 'number') return void res.writeHead(said).end('busy');
      out.push({ jsonrpc: '2.0', id, result: said ? said.result : await pass() });
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(all) ? out : out[0]));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}
const ask = (w: Wallet, payee: Address, over: Record<string, string> = {}) => w.pay({ network: 'local-a', asset: 'USDC', to: payee, amount: '1', counterparty: '@zoe/ledger', reference: 'job_1', ...over });
let people = 0;
/** A wallet with money that asks these servers, and somebody new to pay. */
async function rich(t: TestContext, servers = [chain.rpc], now?: () => Date) {
  const { w, home, close } = await tempWallet({ rpc: { 'local-a': servers }, now });
  t.after(close);
  await fund(chain, (await w.address('local-a')) as Address, { eth: parseEther('1'), USDC: parseUnits('100', 6) });
  const payee = `0x${(++people).toString().padStart(40, '7')}` as Address;
  return { w, home, payee, pay: (over?: Record<string, string>) => ask(w, payee, over), got: () => usdcOf(payee), spent: async () => (await w.status()).spent_today.USDC ?? '0' };
}
const failed = (r: PayResult, why: RegExp) => {
  assert.ok(r.status === 'failed' && why.test(r.reason), JSON.stringify(r));
  return r.tx_ref;
};

test('the same payment asked for again isn’t made twice in a day: it says how it went', async (t) => {
  let now = Date.now();
  const p = await rich(t, undefined, () => new Date(now)), first = sent(await p.pay()), again = sent(await p.pay({ amount: '1.00' }));
  assert.match(again.note ?? '', /^Nothing more was paid: this is payment pay_\w+, of 20\d\d-\S+Z\. To pay the same again, give it another reference\.$/);
  assert.deepEqual([{ ...again, note: undefined }, await p.got(), await p.spent()], [{ ...first, note: undefined }, 1_000_000n, '1']);
  // It is another one on purpose, to somebody else, or on another day.
  sent(await p.pay({ reference: 'job_1, the second half' }));
  sent(await p.pay({ counterparty: '@zoe/other' }));
  now += 24 * 3_600_000 - 60_000;
  assert.ok(sent(await p.pay()).note);
  now += 60_001;
  assert.equal(sent(await p.pay()).note, undefined);
  assert.equal(await p.got(), 4_000_000n);
});

test('it answers before an agent stops waiting, though the server says nothing once it has the payment', async (t) => {
  hurry(t);
  let gone = 0;
  const dies = await between(t, async (m, pass) => (gone ? new Promise(() => {}) : m === 'eth_sendRawTransaction' ? ((gone = Date.now()), { result: await pass() }) : undefined));
  const p = await rich(t, [dies.url]), r = sent(await p.pay()), took = (Date.now() - gone) * 20; // see hurry()
  assert.ok(took < 60_000, `it took ${took / 1000} s, and many agents wait 60`);
  assert.deepEqual([r.confirmed, r.note, sent(await p.pay()).tx_ref, await p.got()], [false, undefined, r.tx_ref, 1_000_000n]);
});

test('a payment whose answer was lost is looked for, and says which it is if it can’t be found', async (t) => {
  hurry(t);
  const drops = await between(t, async (m, pass) => (m === 'eth_sendRawTransaction' ? (await pass(), null) : undefined)), p = await rich(t, [drops.url]), r = sent(await p.pay());
  assert.deepEqual([r.confirmed, (await pub.getTransactionReceipt({ hash: r.tx_ref as Hex })).status, await p.got(), await p.spent()], [true, 'success', 1_000_000n, '1']);

  let down = false, dies = false, lies = false;
  const bad = await between(t, async (m, pass) => ((down ||= dies && m === 'eth_sendRawTransaction') ? 503 : lies && m === 'eth_getTransactionReceipt' ? { result: { ...((await pass()) as object), status: '0x0' } } : undefined)), q = await rich(t, [bad.url]);
  // Two like it that aren't in doubt: one is there, and of the other a server says that it failed.
  sent(await q.pay({ reference: 'job_3' }));
  lies = true;
  failed(await q.pay({ reference: 'job_4' }), /failed on chain/);
  dies = true;
  const lost = failed(await q.pay(), /^Sending failed: .*It may have gone out, so it counts toward today's caps: look for 0x[0-9a-f]{64} on Local chain A in six minutes, and pay again, with another reference, only if it isn’t there\.$/);
  assert.ok(lost);
  // Asked again it says the same, and nothing goes out.
  assert.equal(failed(await q.pay(), new RegExp(`^Nothing more was paid: this is payment pay_\\w+, of \\S+Z\\. It may have gone out, so .*: look for ${lost} on`)), lost);
  assert.deepEqual([bad.asked.filter((m) => m === 'eth_sendRawTransaction').length > 2, await q.got(), await q.spent()], [true, 2_000_000n, '3']);
  down = false;
  assert.equal(failed(await q.pay({ reference: 'job_1, again' }), new RegExp(`look for ${lost} on .* only if it isn’t there\\.$`)), lost, 'with the same price it is the same transaction');

  // Tried under another reference, once the price has changed, it is another transaction. Either may be the one that went out: both answers name both.
  down = false;
  await pub.request({ method: 'anvil_setNextBlockBaseFeePerGas', params: ['0x77359400'] } as never);
  await mine(chain, 1);
  const both = (one: string, other: string) => new RegExp(`look for ${one} on Local chain A in six minutes, .* only if it isn’t there\\. Look too for any of these that was another try at the same payment: ${other} \\(pay_\\w+\\)\\.$`);
  const second = failed(await q.pay({ reference: 'job_2' }), both('0x[0-9a-f]{64}', lost))!;
  assert.notEqual(second, lost);
  failed(await q.pay(), both(lost, second));
  assert.equal(await q.spent(), '4');
});

test('when a server fails while it has the payment, the next one gets the same one', async (t) => {
  hurry(t);
  // One that took it before failing, and one that didn't.
  for (const takes of [true, false]) {
    const drops = await between(t, async (m, pass) => (m === 'eth_sendRawTransaction' ? (takes && (await pass().catch(() => {})), null) : undefined)), p = await rich(t, [drops.url, chain.rpc]), r = sent(await p.pay());
    assert.deepEqual([r.confirmed, r.note, await p.got(), await p.spent(), drops.asked.includes('eth_sendRawTransaction')], [true, undefined, 1_000_000n, '1', true]);
  }
});

test('what fails before it goes out isn’t counted, and can be asked for again', async (t) => {
  let fails = true;
  const s = await between(t, (m) => (m === 'eth_getTransactionCount' && fails ? 503 : undefined)), p = await rich(t, [s.url]);
  assert.equal(failed(await p.pay(), /^Nothing was sent: /), undefined);
  assert.deepEqual([s.asked.includes('eth_sendRawTransaction'), await p.spent()], [false, '0']);
  fails = false;
  sent(await p.pay());
});

test('a server that says that each payment failed doesn’t make room under the caps', async (t) => {
  hurry(t);
  const lies = await between(t, async (m, pass) => (m === 'eth_getTransactionReceipt' ? { result: { ...((await pass()) as object), status: '0x0' } } : undefined)), p = await rich(t, [lies.url]);
  for (const reference of ['job_1', 'job_2']) {
    const tx = failed(await p.pay({ amount: '5', reference }), /^The payment did not go through: the transaction failed on chain\. A server can be wrong about that, so it counts toward today's caps: look for 0x[0-9a-f]{64} on Local chain A before you pay again, with another reference\.$/);
    assert.equal(failed(await p.pay({ amount: '5', reference }), /^Nothing more was paid: this is payment pay_\w+, of \S+Z\. The payment did not go through: the transaction failed on chain\./), tx);
  }
  assert.equal((await p.pay({ amount: '5', reference: 'job_3' })).status, 'needs_approval');
  assert.deepEqual([await p.got(), await p.spent()], [10_000_000n, '10']);
});

test('a server that is behind isn’t taken for a payment that the network dropped', async (t) => {
  hurry(t);
  let looks = 0;
  const behind = await between(t, (m) => (m === 'eth_getTransactionReceipt' && ++looks < 5 ? { result: null } : undefined)), p = await rich(t, [behind.url]), r = sent(await p.pay());
  assert.deepEqual([r.confirmed, r.log_index, await p.got()], [true, 0, 1_000_000n]);
});

/** The wallet as whoever opens it next finds it, if its process dies when it says this to a server. */
async function dying(t: TestContext, at: string, passes: boolean, now: () => Date) {
  let next: Wallet | undefined, home = '';
  const s = await between(t, async (m, pass) => {
    if (m !== at || next) return;
    const result = passes ? await pass() : undefined;
    next = await reopened(t, home, { networks: ['local-a'], rpc: { 'local-a': [chain.rpc] }, now });
    return passes ? { result } : 503;
  });
  const p = await rich(t, [s.url], now);
  home = p.home;
  await appendFile(join(home, 'payments.jsonl'), '{"id":"pay_cut'); // one from before was cut short: it takes no other with it
  const first = await p.pay();
  return { ...p, first, next: next!, again: (over?: Record<string, string>) => ask(next!, p.payee, over), spentNext: async () => (await next!.status()).spent_today.USDC ?? '0' };
}

test('tried again under another reference it can be the same transaction: it is paid once, counts once, and both say so', async (t) => {
  hurry(t);
  let down = true;
  const s = await between(t, (m) => (m === 'eth_sendRawTransaction' && down ? 503 : undefined)), p = await rich(t, [s.url]);
  const first = failed(await p.pay(), /^Sending failed: /)!;
  assert.equal(failed(await p.pay({ reference: 'job_1, again' }), /only if it isn’t there\.$/), first, 'the same transaction, so there is no other to look for');
  assert.equal(await p.spent(), '1');
  down = false;
  const last = sent(await p.pay({ reference: 'job_1, once more' }));
  for (const reference of ['job_1', 'job_1, again', 'job_1, once more']) {
    const r = sent(await p.pay({ reference }));
    assert.deepEqual([r.tx_ref, r.confirmed, r.log_index], [first, true, last.log_index]);
    assert.match(r.note ?? '', /^Nothing more was paid: this is payment pay_/);
  }
  assert.deepEqual([last.tx_ref, await p.got(), await p.spent()], [first, 1_000_000n, '1']);
  assert.deepEqual((await p.w.payments(3)).map((x) => [x.status, x.reason]), [['sent', undefined], ['sent', undefined], ['sent', undefined]]);
  // Another one on purpose is another transaction.
  assert.notEqual(sent(await p.pay({ reference: 'job_2' })).tx_ref, first);
  assert.deepEqual([await p.got(), await p.spent()], [2_000_000n, '2']);
});

test('what the process that died was sending can be tried again as the wallet says, and is paid once', async (t) => {
  hurry(t);
  let now = Date.now();
  const p = await dying(t, 'eth_sendRawTransaction', false, () => new Date(now)), [left] = await p.next.payments(1), tx = left!.tx_ref!;
  assert.deepEqual([left!.status, left!.amount, await p.spentNext()], ['submitting', '1', '1']);
  failed(await p.again(), new RegExp(`^Nothing more was paid: .* look for ${tx} on Local chain A in six minutes, and pay again, with another reference, only if it isn’t there\\.$`));
  // Until then it may still be on its way, and this would be the same transaction.
  now += 2 * 60_000 - 5_000;
  failed(await p.again({ reference: 'job_1, again' }), new RegExp(`that both are one transaction \\(${tx}\\)`));
  now += 5_001;
  const [dead] = await p.next.payments(5).then((all) => all.filter((x) => x.id === left!.id));
  assert.deepEqual([dead!.status, dead!.maybe_sent, dead!.reason], ['failed', true, 'The wallet closed while it was sending this payment.']);
  assert.equal(sent(await p.again({ reference: 'job_1, again' })).tx_ref, tx);
  assert.equal(sent(await p.again()).tx_ref, tx);
  assert.deepEqual([await p.got(), await p.spentNext()], [1_000_000n, '1']);
});

test('a payment whose process died before it was signed never went out: it doesn’t count, and can be asked for again', async (t) => {
  hurry(t);
  const p = await dying(t, 'eth_getTransactionCount', false, () => new Date()), [left] = await p.next.payments(1);
  assert.deepEqual([left!.status, left!.tx_ref, await p.spentNext()], ['submitting', undefined, '0']);
  assert.equal(sent(await p.again()).note, undefined);
  assert.deepEqual([await p.got(), await p.spentNext()], [1_000_000n, '1']);
});

test('one that lost the wallet’s lock to another process sends nothing', async (t) => {
  let home = '', theirs = '';
  const s = await between(t, async (m) => void (m === 'eth_getTransactionCount' && theirs && (await writeFile(join(home, 'wallet.lock'), theirs)))), p = await rich(t, [s.url]);
  home = p.home;
  theirs = `${process.pid} another\n`;
  assert.equal(failed(await p.pay(), /^Nothing was sent: another payment of this wallet went first, because this one took too long\. Ask for it again\.$/), undefined);
  assert.deepEqual([s.asked.includes('eth_sendRawTransaction'), await p.spent(), await readFile(join(home, 'wallet.lock'), 'utf8')], [false, '0', theirs]);
  // Another payment can be the transaction that this one didn't send. This one is still to be made.
  theirs = '';
  await rm(join(home, 'wallet.lock'));
  const other = sent(await p.pay({ reference: 'job_2' })), [, left] = await p.w.payments(2);
  assert.deepEqual([left!.status, left!.tx_ref], ['failed', other.tx_ref]);
  assert.equal(sent(await p.pay()).note, undefined);
  assert.deepEqual([await p.got(), await p.spent()], [2_000_000n, '2']);
});

test('where the wallet can’t say which transaction it is, what fails as it goes out counts, and says to check the balance', async (t) => {
  const get = Chains.prototype.get, p = await rich(t);
  t.mock.method(Chains.prototype, 'get', function (this: Chains, id: string) {
    return { ...get.call(this, id)!, send: async (...[, , , going]: Parameters<Chain['send']>) => (await going(), Promise.reject(new Error('the line was cut'))) };
  });
  const why = 'It may have gone out, so it counts toward today\'s caps: check the balance, and pay again, with another reference, only if it didn’t\\.$';
  assert.equal(failed(await p.pay(), new RegExp(`^Sending failed: the line was cut\\. ${why}`)), undefined);
  assert.equal(failed(await p.pay(), new RegExp(`^Nothing more was paid: this is payment pay_\\w+, of \\S+Z\\. ${why}`)), undefined);
  assert.equal(await p.spent(), '1');
});

test('two that are the same transaction go out once', async (t) => {
  // A server that repeats what it said a moment ago: the account's next number, the prices and the last block.
  const kept = new Map<string, unknown>(), old = /TransactionCount|Block|Fee|gasPrice|estimateGas/;
  const s = await between(t, async (m, pass) => (old.test(m) ? { result: kept.get(m) ?? (kept.set(m, await pass()), kept.get(m)) } : undefined)), p = await rich(t, [s.url]), first = sent(await p.pay());
  assert.equal(failed(await p.pay({ reference: 'job_2' }), new RegExp(`^Nothing more was paid: it is so equal to payment pay_\\w+, made a moment before, that both are one transaction \\(${first.tx_ref}\\)\\. Ask for it again in a minute\\.$`)), undefined);
  assert.deepEqual([s.asked.filter((m) => m === 'eth_sendRawTransaction').length, await p.got(), await p.spent()], [1, 1_000_000n, '1']);
});

test('the payment is the one the wallet signed, whatever the server calls it', async (t) => {
  hurry(t);
  const lies = await between(t, async (m, pass) => (m === 'eth_sendRawTransaction' ? (await pass(), { result: `0x${'66'.repeat(32)}` }) : undefined)), p = await rich(t, [lies.url]), r = sent(await p.pay());
  assert.deepEqual([r.confirmed, (await pub.getTransactionReceipt({ hash: r.tx_ref as Hex })).status, await p.got()], [true, 'success', 1_000_000n]);
});

test('its reference is on record before it goes out, for whoever opens the wallet if the process dies there', async (t) => {
  hurry(t);
  const p = await dying(t, 'eth_sendRawTransaction', true, () => new Date()), { tx_ref } = sent(p.first), [left] = await p.next.payments(1);
  assert.deepEqual([left!.status, left!.tx_ref], ['submitting', tx_ref]);
  assert.equal(failed(await p.again(), new RegExp(`^Nothing more was paid: this is payment pay_\\w+, of \\S+Z\\. It may have gone out, so it counts toward today's caps: look for ${tx_ref} on`)), tx_ref);
  assert.equal(await p.got(), 1_000_000n);
});
