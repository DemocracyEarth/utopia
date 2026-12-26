// Real payments between wallets on a local Solana (Surfpool), checked on it: what arrives, what it costs, and what
// the wallet refuses before anything goes out.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { assetOn } from '@utopia/networks';
import { newKey, noSolana, startLocalSolana, type LocalSolana } from '../../scripts/localchain/solana.ts';
import type { PayResult } from '../src/index.ts';
import { tempWallet } from './helpers.ts';

const NET = 'solana-devnet', USDC = assetOn(NET, 'USDC').contract!, SOL = 10n ** 9n;
let sol: LocalSolana, payer: Awaited<ReturnType<typeof tempWallet>>, from: string;

before(async () => {
  if (noSolana) return;
  sol = await startLocalSolana();
  payer = await tempWallet({ networks: [NET], rpc: { [NET]: [sol.rpc] } });
  from = await payer.w.address(NET);
  await payer.w.setCaps('USDC', { per_payment: '50', per_day: '50', per_counterparty: '50' });
  await payer.w.setCaps('SOL', { per_payment: '2', per_day: '2', per_counterparty: '2' });
  sol.fund(from, SOL, { [USDC]: 100_000_000n });
});
after(async () => {
  await payer?.close();
  sol?.stop();
});

const pay = (to: string, amount: string, asset = 'USDC') => payer.w.pay({ network: NET, asset, to, amount, counterparty: '@kenji/cobalt', reference: 'job_1' });
const sent = (r: PayResult) => (assert.equal(r.status, 'sent', JSON.stringify(r)), (r as Extract<PayResult, { status: 'sent' }>).tx_ref);
const refused = (r: PayResult, why: RegExp) => (assert.equal(r.status, 'refused', JSON.stringify(r)), assert.match('reason' in r ? r.reason : '', why));
const holds = async (address: string) => ((await sol.call('getBalance', [address])) as { value: number }).value;
const usdc = async (address: string) => ((await sol.call('getTokenAccountBalance', [sol.account(address, USDC)])) as { value: { amount: string } }).value.amount;

test('pays USDC and SOL to someone new, and the first payment of a token opens their account for it', { skip: noSolana }, async () => {
  const to = newKey().address, before = await holds(from);
  const first = sent(await pay(to, '2.5'));
  assert.equal(await usdc(to), '2500000');
  const opened = before - (await holds(from));
  assert.ok(opened > 1_000_000, `it cost ${opened} lamports`);
  sent(await pay(to, '1.5'));
  assert.equal(await usdc(to), '4000000');
  assert.equal(before - opened - (await holds(from)), 5_000, 'from then on, only the fee');
  sent(await pay(to, '0.01', 'SOL'));
  assert.equal(await holds(to), 10_000_000);
  const [p] = (await payer.w.payments(3)).filter((x) => x.tx_ref === first);
  assert.deepEqual([p?.status, p?.confirmed, p?.to], ['sent', true, to]);
});

test('refuses what the network would, before anything goes out', { skip: noSolana }, async () => {
  const to = newKey().address, had = await holds(from);
  // Too little for an account that is empty, and enough for one that isn't.
  refused(await pay(to, '0.0001', 'SOL'), /takes no account under (0\.0\d+) SOL, and the payee’s has 0 SOL: pay at least \1 SOL/);
  sol.fund(to, SOL);
  sent(await pay(to, '0.0001', 'SOL'));
  assert.equal(await holds(to), 1_000_100_000);
  // A remainder too small to stay.
  const left = 1_000n, all = BigInt(await holds(from)) - 5_000n - left;
  refused(await pay(to, `0.${all.toString().padStart(9, '0')}`, 'SOL'), /leave 0\.000001 SOL in this wallet/);
  assert.equal(await holds(from), had - 105_000);
  assert.ok((await payer.w.payments(10)).every((p) => !p.maybe_sent), 'none counts as perhaps sent');
});

test('the account it opens counts as part of the fee, against what the wallet has and the most it pays', { skip: noSolana }, async () => {
  const poor = await tempWallet({ networks: [NET], rpc: { [NET]: [sol.rpc] } });
  try {
    const at = await poor.w.address(NET), to = newKey().address;
    const buy = () => poor.w.pay({ network: NET, asset: 'USDC', to, amount: '1', counterparty: '@kenji/cobalt', reference: 'job_2' });
    sol.fund(at, 0n, { [USDC]: 5_000_000n });
    refused(await buy(), /No SOL on Solana devnet/);
    sol.fund(at, 1_000_000n);
    refused(await buy(), /Not enough SOL on Solana devnet for the fee: the wallet has 0\.001 SOL and needs about 0\.0014\d+ SOL/);
    assert.equal(await usdc(at), '5000000');
  } finally {
    await poor.close();
  }
});

test('refuses an address that nobody has the key of: a token account, the system’s own, a token’s contract', { skip: noSolana }, async () => {
  for (const to of [sol.account(newKey().address, USDC), sol.account(from, USDC), '1'.repeat(32), from.slice(0, -2), 'nobody']) refused(await pay(to, '1'), /is not a valid Solana devnet address/);
  refused(await pay(USDC, '1'), /a token’s own contract on Solana devnet/);
});
