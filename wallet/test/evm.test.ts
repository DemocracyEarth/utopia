// Real payments between two wallets on local chain A (anvil, instant mining), checked on chain with viem.
// The only wallet test that starts chains: on ports 28545/28546, apart from the other packages' tests.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_TOKENS } from '@utopia/networks';
import { createPublicClient, decodeEventLog, formatEther, http, parseEther, parseUnits, type Address, type Hex, type PublicClient } from 'viem';
import { TOKEN_ABI, fund, mine, startLocalChains, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import type { PayResult } from '../src/index.ts';
import { tempWallet } from './helpers.ts';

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
  const again = await pay('6', { reference: 'job_5', approval_id: r.approval_id });
  assert.deepEqual(again, { status: 'refused', reason: `Approval ${r.approval_id} was already used, by payment ${(await payer.w.payments(5)).find((x) => x.tx_ref === p.tx_ref)?.id}.` });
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
