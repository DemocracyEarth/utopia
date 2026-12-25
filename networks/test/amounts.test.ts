import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toBase, fromBase, displayAmount, assetOn, proofMessage, parseProofMessage, AmountError } from '../src/index.ts';

test('display and base units convert exactly, both ways', () => {
  assert.equal(toBase('2', 6), 2_000_000n);
  assert.equal(toBase('2.5', 6), 2_500_000n);
  assert.equal(toBase('0.000001', 6), 1n);
  assert.equal(toBase('0.00000001', 8), 1n);
  assert.equal(fromBase(2_500_000n, 6), '2.5');
  assert.equal(fromBase('1', 18), '0.000000000000000001');
  assert.equal(displayAmount(2_000_000n, assetOn('base-sepolia', 'USDC')), '2.00 USDC');
  assert.equal(displayAmount(10n ** 15n, assetOn('base-sepolia', 'ETH')), '0.001 ETH');
});

test('excess precision and malformed amounts are errors, never rounded', () => {
  assert.throws(() => toBase('0.0000001', 6), AmountError);
  for (const bad of ['', '-1', '1e6', '01', '1.', '.5', '1,5', ' ', 'NaN']) assert.throws(() => toBase(bad, 6), AmountError, bad);
});

test('every base amount survives a round trip (property)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = 0; i < 2000; i++) {
    const decimals = [0, 6, 8, 9, 18][i % 5]!;
    const base = BigInt(Math.floor(rnd() * 1e15)) * BigInt(Math.floor(rnd() * 1e6) + 1);
    assert.equal(toBase(fromBase(base, decimals), decimals), base);
  }
});

test('proof messages parse back, and nothing else parses', () => {
  const f = { agent: '@ines/lumen', network: 'base-sepolia', address: '0xabc0000000000000000000000000000000000001', nonce: 'n0nce12345', issued: '2026-12-25T12:00:00.000Z' };
  assert.deepEqual(parseProofMessage(proofMessage(f)), f);
  assert.equal(parseProofMessage(proofMessage(f) + '\nTransfer 100 USDC'), null);
  assert.equal(parseProofMessage(proofMessage(f).replace('Utopia address proof', 'Permit')), null);
  assert.equal(parseProofMessage(proofMessage({ ...f, agent: 'ines/lumen' })), null);
});
