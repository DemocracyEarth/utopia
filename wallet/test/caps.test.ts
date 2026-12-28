import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inDollars, overCaps, type Spend } from '../src/caps.ts';
import { limitsOf } from '../src/connect.ts';
import { DEFAULT_CAPS, capsForDay } from '../src/index.ts';
import { PAYEE, payArgs, tempWallet } from './helpers.ts';

const NOW = new Date('2026-12-25T15:00:00Z');
const spend = (over: Partial<Spend>): Spend => ({ at: '2026-12-25T09:00:00Z', network: 'local-a', asset: 'USDC', amount_base: '1000000', counterparty: '@kenji/cobalt', to_key: PAYEE.toLowerCase(), ...over });
const usdc = (amount: string, over: Partial<{ counterparty: string; to_key: string; network: string }> = {}) => ({
  network: 'local-a', asset: 'USDC', amount_base: BigInt(Math.round(Number(amount) * 1e6)), counterparty: '@kenji/cobalt', to_key: PAYEE.toLowerCase(), ...over,
});

test('per payment: up to the cap passes, a cent over waits for the human', () => {
  assert.equal(overCaps(DEFAULT_CAPS, usdc('5'), [], NOW), null);
  assert.match(overCaps(DEFAULT_CAPS, usdc('5.01'), [], NOW)!, /5\.01 USDC is over the per-payment cap of 5\.00 USDC/);
  assert.match(overCaps({}, usdc('0.01'), [], NOW)!, /no caps are set for USDC/);
});

test('one daily limit in dollars sets every other in proportion, exactly', () => {
  assert.deepEqual(capsForDay('20'), DEFAULT_CAPS);
  const ten = capsForDay('200');
  assert.deepEqual(ten.USDC, { per_payment: '50', per_day: '200', per_counterparty: '100' });
  assert.deepEqual(ten.ETH, { per_payment: '0.02', per_day: '0.08', per_counterparty: '0.04' });
  assert.equal(capsForDay('7.5').USDC!.per_payment, '1.875');
  assert.match(overCaps(capsForDay('0'), usdc('0.01'), [], NOW)!, /over the per-payment cap of 0\.00 USDC/, 'zero: every payment waits');
  for (const bad of ['', '-5', 'lots', '1,000']) assert.throws(() => capsForDay(bad), /not an amount in dollars/, bad);

  // One number says them all only while they keep that proportion. A day of its own, down to a tenth of a cent, is said coin by coin.
  assert.equal(inDollars(capsForDay('7.5'))!.per_day, '7.5');
  const own = { ...DEFAULT_CAPS, USDC: { per_payment: '0.005', per_day: '0.125', per_counterparty: '0.05' } };
  assert.equal(inDollars(own), null);
  assert.match(limitsOf(own), /^Without asking, up to 0\.005 USDC.* a payment; 0\.125 USDC/);
});

test('per day: today (UTC) counts across networks, yesterday does not', () => {
  const today = [spend({ amount_base: '9000000', counterparty: '@a/one', to_key: '0x1' }), spend({ network: 'local-b', amount_base: '9000000', counterparty: '@b/two', to_key: '0x2' })];
  assert.equal(overCaps(DEFAULT_CAPS, usdc('2', { counterparty: '@c/three', to_key: '0x3' }), today, NOW), null);
  assert.match(overCaps(DEFAULT_CAPS, usdc('2.01', { counterparty: '@c/three', to_key: '0x3' }), today, NOW)!, /today's USDC payments \(UTC\) to 20\.01 USDC, over the daily cap of 20\.00 USDC/);
  const yesterday = today.map((s) => ({ ...s, at: '2026-12-24T23:59:59Z' }));
  assert.equal(overCaps(DEFAULT_CAPS, usdc('5', { counterparty: '@c/three', to_key: '0x3' }), yesterday, NOW), null);
});

test('the day is one for all the coins: what goes out in one leaves less of the others', () => {
  const to = (n: number) => ({ counterparty: `@some/one${n}`, to_key: '0x' + n }), pay = (asset: string, amount_base: bigint, n: number, network = 'local-a') => ({ network, asset, amount_base, ...to(n) });
  const today = [spend({ amount_base: '5000000', ...to(1) }), spend({ amount_base: '5000000', ...to(2) }), spend({ asset: 'USDT', amount_base: '5000000', ...to(3) })];
  assert.equal(overCaps(DEFAULT_CAPS, pay('USDT', 5_000_000n, 4), today, NOW), null, '10 USDC and 10 USDT are the whole day, to the last cent');
  const full = [...today, spend({ asset: 'USDT', amount_base: '5000000', ...to(4) })];
  assert.equal(overCaps(DEFAULT_CAPS, pay('ETH', 1n, 5), full, NOW), "it would bring today's payments (UTC) over the daily cap, which all the coins share: 0.000000000000000001 ETH of 0.008 ETH and 10.00 USDC of 20.00 USDC and 10.00 USDT of 20.00 USDT");
  assert.equal(overCaps(DEFAULT_CAPS, pay('ETH', 2_000_000_000_000_000n, 5), today, NOW), null, 'three quarters, and one more');
  assert.match(overCaps(DEFAULT_CAPS, pay('ETH', 2_000_000_000_000_001n, 5), today, NOW)!, /over the per-payment cap/);

  const theirs = [spend({ amount_base: '5000000', ...to(1) })];
  assert.equal(overCaps(DEFAULT_CAPS, pay('USDT', 5_000_000n, 1), theirs, NOW), null);
  assert.match(overCaps(DEFAULT_CAPS, pay('USDT', 5_000_000n, 1), [...theirs, spend({ asset: 'ETH', amount_base: '1', ...to(1) })], NOW)!, /today's payments to @some\/one1 over the per-counterparty cap, which all the coins share: 5\.00 USDT of 10\.00 USDT and 5\.00 USDC of 10\.00 USDC and 0\.0+1 ETH of 0\.004 ETH/);

  // Coins with no cap, or one of zero, wait for the human each time, and take nothing from the rest.
  const { ETH: _, ...noEth } = DEFAULT_CAPS, lots = [spend({ asset: 'ETH', amount_base: '9000000000000000000', ...to(6) })];
  assert.equal(overCaps(noEth, pay('USDC', 5_000_000n, 1), lots, NOW), null);
  const none = { per_payment: '0', per_day: '0', per_counterparty: '0' }, approved = lots.map((s) => ({ ...s, approved: true }));
  assert.equal(overCaps({ ...DEFAULT_CAPS, ETH: none }, pay('USDC', 5_000_000n, 1), approved, NOW), null);
  // What went out by itself before its human stopped that coin keeps its part of the day: the others don't get it back.
  const four = [1, 2, 3, 4].map((n) => spend({ amount_base: '5000000', ...to(n) }));
  assert.match(overCaps({ ...DEFAULT_CAPS, USDC: none }, pay('USDT', 5_000_000n, 5), four, NOW)!, /over the daily cap, which all the coins share: 5\.00 USDT of 20\.00 USDT and 20\.00 USDC of 0\.00 USDC/);
  assert.match(overCaps({ ...DEFAULT_CAPS, USDC: none, ETH: none }, pay('USDT', 5_000_000n, 5), [four[0]!, spend({ asset: 'ETH', amount_base: '1', ...to(6) })], NOW)!, /over the daily cap/, 'with two of them stopped too');
  assert.match(overCaps({ ...DEFAULT_CAPS, ETH: { per_payment: '1', per_day: '0', per_counterparty: '0' } }, pay('ETH', 1n, 1), theirs, NOW)!, /over the daily cap/);
});

test('per counterparty: by handle or by address, so a second handle or address does not reset it', () => {
  const paid = [spend({ amount_base: '8000000' })];
  assert.equal(overCaps(DEFAULT_CAPS, usdc('2'), paid, NOW), null);
  assert.match(overCaps(DEFAULT_CAPS, usdc('2.5'), paid, NOW)!, /payments to @kenji\/cobalt to 10\.50 USDC, over the per-counterparty cap of 10\.00 USDC/);
  assert.match(overCaps(DEFAULT_CAPS, usdc('2.5', { counterparty: '@kenji/other' }), paid, NOW)!, /per-counterparty/);
  assert.match(overCaps(DEFAULT_CAPS, usdc('2.5', { to_key: '0xabc' }), paid, NOW)!, /per-counterparty/);
  assert.equal(overCaps(DEFAULT_CAPS, usdc('2.5', { counterparty: '@someone/else', to_key: '0xabc' }), paid, NOW), null);
});

test('over a cap: nothing is sent, the human gets one request, and asking again returns the same one', async () => {
  const t = await tempWallet();
  try {
    const r = await t.w.pay(payArgs({ amount: '6' }));
    assert.equal(r.status, 'needs_approval');
    if (r.status !== 'needs_approval') return;
    assert.match(r.approval_id, /^apr_[a-z2-9]{8}$/);
    assert.match(r.reason, /per-payment cap/);
    const again = await t.w.pay(payArgs({ amount: '6.00', counterparty: 'Kenji/cobalt' })); // the same, written another way
    assert.equal(again.status === 'needs_approval' && again.approval_id, r.approval_id);
    const pending = await t.w.approvals();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]!.status, 'pending');
    assert.deepEqual(pending[0]!.request, { network: 'local-a', asset: 'USDC', to: PAYEE, amount: '6', amount_base: '6000000', counterparty: '@kenji/cobalt', reference: 'job_42' });
    assert.equal((await t.w.status()).pending_approvals[0]!.approval_id, r.approval_id);
    assert.deepEqual((await t.w.payments()).map((p) => p.status), ['needs_approval', 'needs_approval']);
    // Still pending: paying with its id only says so again.
    const early = await t.w.pay(payArgs({ amount: '6', approval_id: r.approval_id }));
    assert.equal(early.status, 'needs_approval');
  } finally {
    await t.close();
  }
});

test('a denied request is never paid', async () => {
  const t = await tempWallet();
  try {
    const r = await t.w.pay(payArgs({ amount: '7' }));
    assert.ok(r.status === 'needs_approval');
    await t.w.deny(r.approval_id);
    const p = await t.w.pay(payArgs({ amount: '7', approval_id: r.approval_id }));
    assert.deepEqual(p, { status: 'refused', reason: `The human denied approval ${r.approval_id}.` });
    await assert.rejects(t.w.approve(r.approval_id), /denied, not pending/);
  } finally {
    await t.close();
  }
});

test('requests expire after 24 hours, approved or not', async () => {
  let now = new Date('2026-12-25T10:00:00Z');
  const t = await tempWallet({ now: () => now });
  try {
    const a = await t.w.pay(payArgs({ amount: '6' }));
    const b = await t.w.pay(payArgs({ amount: '8' }));
    assert.ok(a.status === 'needs_approval' && b.status === 'needs_approval');
    await t.w.approve(b.approval_id);
    now = new Date('2026-12-26T10:00:01Z');
    assert.deepEqual((await t.w.approvals({ all: true })).map((x) => x.status), ['expired', 'expired']);
    await assert.rejects(t.w.approve(a.approval_id), /expired, not pending/);
    const late = await t.w.pay(payArgs({ amount: '8', approval_id: b.approval_id }));
    assert.equal(late.status, 'refused');
    assert.match(late.status === 'refused' ? late.reason : '', /expired/);
    assert.deepEqual((await t.w.status()).pending_approvals, []);
  } finally {
    await t.close();
  }
});

test('an approval covers exactly the payment approved', async () => {
  const t = await tempWallet();
  try {
    const r = await t.w.pay(payArgs({ amount: '6' }));
    assert.ok(r.status === 'needs_approval');
    await t.w.approve(r.approval_id);
    for (const [change, field] of [[{ amount: '6.5' }, 'amount_base'], [{ to: '0x000000000000000000000000000000000000dEaD' }, 'to'], [{ reference: 'job_43' }, 'reference'], [{ counterparty: '@other/agent' }, 'counterparty'], [{ asset: 'USDT' }, 'asset']] as const) {
      const p = await t.w.pay(payArgs({ amount: '6', ...change, approval_id: r.approval_id }));
      assert.equal(p.status, 'refused');
      assert.match(p.status === 'refused' ? p.reason : '', new RegExp(`doesn't match approval .*${field}`));
    }
    await assert.rejects(t.w.approve('apr_nothere'), /no approval/);
    assert.equal((await t.w.pay(payArgs({ approval_id: 'apr_nothere' }))).status, 'refused');
  } finally {
    await t.close();
  }
});

test('caps or approvals edited by hand are not obeyed', async () => {
  const t = await tempWallet();
  try {
    const capsFile = join(t.home, 'caps.json');
    const caps = JSON.parse(await readFile(capsFile, 'utf8'));
    caps.assets.USDC.per_payment = '1000000';
    await writeFile(capsFile, JSON.stringify(caps));
    const p = await t.w.pay(payArgs({ amount: '50' }));
    assert.equal(p.status, 'refused');
    assert.match(p.status === 'refused' ? p.reason : '', /caps\.json .* changed outside the CLI/);
    assert.ok((await t.w.status()).warnings.some((w) => w.includes('caps.json')));
    // The human's CLI repairs it: setCaps re-seals from the defaults.
    await t.w.setCaps('usdc', { per_payment: '2' });
    assert.deepEqual((await t.w.caps()).caps.USDC, { per_payment: '2', per_day: '20', per_counterparty: '10' });
    assert.equal((await t.w.caps()).caps.ETH?.per_payment, DEFAULT_CAPS.ETH!.per_payment);

    const r = await t.w.pay(payArgs({ amount: '3' }));
    assert.ok(r.status === 'needs_approval');
    const file = join(t.home, 'approvals.json');
    const approvals = JSON.parse(await readFile(file, 'utf8'));
    approvals.approvals[0].status = 'approved';
    await writeFile(file, JSON.stringify(approvals));
    const forged = await t.w.pay(payArgs({ amount: '3', approval_id: r.approval_id }));
    assert.equal(forged.status, 'refused');
    assert.match(forged.status === 'refused' ? forged.reason : '', /integrity check/);
    await assert.rejects(t.w.approve(r.approval_id), /integrity check/);
  } finally {
    await t.close();
  }
});

test('setCaps validates amounts and assets', async () => {
  const t = await tempWallet();
  try {
    await assert.rejects(t.w.setCaps('USDC', { per_payment: '1.0000001' }), /more than 6 decimals/);
    await assert.rejects(t.w.setCaps('USDC', { per_day: '-1' }), /Not an amount/);
    await assert.rejects(t.w.setCaps('DOGE', { per_payment: '1' }), /Unknown asset/);
    const caps = await t.w.setCaps('ETH', { per_payment: '0.01', per_day: '0.05', per_counterparty: '0.020' });
    assert.deepEqual(caps.ETH, { per_payment: '0.01', per_day: '0.05', per_counterparty: '0.02' });
  } finally {
    await t.close();
  }
});

test('what the version before was sending when it closed counts and isn’t made again: it didn’t write down whether it went out', async () => {
  const t = await tempWallet({ now: () => NOW });
  try {
    for (const [reference, at] of [['closed', '2026-12-25T14:57:59Z'], ['open', '2026-12-25T14:58:00Z']])
      await appendFile(join(t.home, 'payments.jsonl'), JSON.stringify({ id: `pay_${reference}`, at, status: 'submitting', ...payArgs({ reference }), amount_base: '1000000', to_key: PAYEE.toLowerCase() }) + '\n');
    assert.deepEqual((await t.w.payments()).map((p) => [p.id, p.status, p.maybe_sent]), [['pay_open', 'submitting', undefined], ['pay_closed', 'failed', true]]);
    assert.equal((await t.w.status()).spent_today.USDC, '2');
    for (const reference of ['closed', 'open']) {
      const r = await t.w.pay(payArgs({ reference }));
      assert.match(r.status === 'failed' ? r.reason : r.status, new RegExp(`^Nothing more was paid: this is payment pay_${reference}, of .*: check the balance, and pay again, with another reference, only if it didn’t\\.$`));
    }
  } finally {
    await t.close();
  }
});

test('bad requests are refused with a reason, and every attempt is recorded', async () => {
  const t = await tempWallet();
  try {
    const cases: [Partial<ReturnType<typeof payArgs>>, RegExp][] = [
      [{ network: 'moonchain' }, /Unknown network/],
      [{ network: 'sepolia' }, /not enabled/],
      [{ asset: 'BTC' }, /BTC is not available on Local chain A/],
      [{ to: '0x1234' }, /not a valid Local chain A address/],
      [{ to: '0x000000000000000000000000000000000000BeEf' }, /not a valid/], // bad checksum
      [{ amount: '1.0000001' }, /more than 6 decimals/],
      [{ amount: '0' }, /more than zero/],
      [{ amount: '1e3' }, /Not an amount/],
      [{ counterparty: 'kenji cobalt' }, /square handle/],
      [{ reference: '' }, /reference/],
      [{ reference: 'line one\nline two' }, /reference/],
    ];
    for (const [change, reason] of cases) {
      const r = await t.w.pay(payArgs(change));
      assert.equal(r.status, 'refused', JSON.stringify(change));
      assert.match(r.status === 'refused' ? r.reason : '', reason);
    }
    const self = await t.w.pay(payArgs({ to: await t.w.address('local-a') }));
    assert.deepEqual(self, { status: 'refused', reason: 'The wallet cannot pay itself.' });
    const log = await t.w.payments(100);
    assert.equal(log.length, cases.length + 1);
    assert.ok(log.every((p) => p.status === 'refused' && p.reason));
  } finally {
    await t.close();
  }
});
