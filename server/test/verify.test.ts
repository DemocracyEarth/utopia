// Reading transfers when providers fail: a provider that doesn't answer is no evidence either way, so a
// payment waits instead of failing, and is final only when every provider that answered says so.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { findNetwork, LOCAL_TOKENS } from '@utopia/networks';
import { startLocalChains, type Started } from '../../scripts/localchain/index.ts';
import { combine, verifyTransfer, type Verdict } from '../src/verify.ts';

let chains: Started, rpc: string, broken: Server, brokenUrl: string;

before(async () => {
  chains = await startLocalChains({ ports: { 'local-a': 18745, 'local-b': 18746 } });
  rpc = chains.chains.find((c) => c.id === 'local-a')!.rpc;
  // A provider that is up but answers every call with a server error.
  broken = createServer((_req, res) => res.writeHead(503).end('down'));
  await new Promise<void>((r) => broken.listen(0, '127.0.0.1', r));
  brokenUrl = `http://127.0.0.1:${(broken.address() as AddressInfo).port}`;
});
after(async () => {
  delete process.env.UTOPIA_RPC_LOCAL_A;
  await new Promise((r) => broken?.close(r));
  await chains?.stop();
});

const n = () => findNetwork('local-a')!;
const claim = { txRef: '0x' + 'ab'.repeat(32), logIndex: 0, asset: 'USDC', amount: 1_000_000n, from: '0x' + '11'.repeat(20), to: LOCAL_TOKENS.USDC };

const final: Verdict = { state: 'final', confirmations: 12, block: 100n, logIndex: 3 };
const pending: Verdict = { state: 'pending', confirmations: 2, block: 100n, logIndex: 3 };
const missing: Verdict = { state: 'missing', confirmations: 0 };
const failed: Verdict = { state: 'failed', reason: 'The transaction reverted.', confirmations: 0 };
const unknown: Verdict = { state: 'unknown', confirmations: 0 };

test('two providers: final only if both say so, failed only if both see it', () => {
  assert.deepEqual(combine(final, final), final);
  assert.equal(combine(final, pending).state, 'pending');
  assert.equal(combine(failed, final).state, 'pending');
  assert.equal(combine(failed, failed).state, 'failed');
  assert.equal(combine(missing, missing).state, 'missing');
});

test('a provider that does not answer proves nothing: the other shows progress, never more', () => {
  assert.deepEqual(combine(unknown, final), { state: 'pending', confirmations: 12, block: 100n, logIndex: 3 });
  assert.equal(combine(pending, unknown).state, 'pending');
  for (const v of [missing, failed, unknown]) {
    assert.equal(combine(v, unknown).state, 'unknown', `${v.state} with a silent provider`);
    assert.equal(combine(unknown, v).state, 'unknown', `a silent provider with ${v.state}`);
  }
});

test('a provider that says there is no such transaction reads as missing', async () => {
  process.env.UTOPIA_RPC_LOCAL_A = rpc;
  assert.equal((await verifyTransfer(n(), claim)).state, 'missing');
});

test('a provider that is down or erroring reads as unknown, never as missing or failed', async () => {
  process.env.UTOPIA_RPC_LOCAL_A = brokenUrl;
  assert.equal((await verifyTransfer(n(), claim)).state, 'unknown');
  process.env.UTOPIA_RPC_LOCAL_A = 'http://127.0.0.1:1';
  assert.equal((await verifyTransfer(n(), claim)).state, 'unknown');
  // One provider answers "missing", the other errors: still no conclusion, so the 30-minute clock that
  // fails a never-seen transaction can't run on half the evidence.
  process.env.UTOPIA_RPC_LOCAL_A = `${rpc},${brokenUrl}`;
  assert.equal((await verifyTransfer(n(), claim)).state, 'unknown');
});
