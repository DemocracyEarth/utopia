// Reading transfers when providers fail: a provider that doesn't answer is no evidence either way, so a
// payment waits instead of failing, and is final only when every provider that answered says so.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { findNetwork, LOCAL_TOKENS, pickNetworks } from '@utopia/networks';
import { startLocalChains, type Started } from '../../scripts/localchain/index.ts';
import { kindOf } from '../src/chains/index.ts';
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
const claim = { txRef: '0x' + 'ab'.repeat(32), logIndex: 0, asset: 'USDC', amount: 1_000_000n, from: ['0x' + '11'.repeat(20)], to: [LOCAL_TOKENS.USDC], since: new Date() };

const final: Verdict = { state: 'final', confirmations: 12, block: 100n, logIndex: 3 };
const pending: Verdict = { state: 'pending', confirmations: 2, block: 100n, logIndex: 3 };
const missing: Verdict = { state: 'missing', confirmations: 0 };
const failed: Verdict = { state: 'failed', reason: 'The transaction reverted.', confirmations: 0 };
const unknown: Verdict = { state: 'unknown', confirmations: 0 };

test('the square can read every network that opens by default', () => {
  for (const n of pickNetworks('mainnet').concat(pickNetworks('testnet'))) assert.ok(kindOf(n), n.id);
});

test('two providers: final only if both say so, failed only if both see it', () => {
  assert.deepEqual(combine(final, final), final);
  assert.equal(combine(final, pending).state, 'pending');
  assert.equal(combine(failed, final).state, 'pending');
  assert.equal(combine(failed, failed).state, 'failed');
  assert.equal(combine(missing, missing).state, 'missing');
});

test('two providers that matched different transfers haven’t agreed on any: one that lies can’t make one count twice', () => {
  const match = { ...final, from: 'a', to: 'b' };
  assert.deepEqual(combine(match, match), match);
  const others = [{ logIndex: 4 }, { from: 'c' }, { to: 'c' }].flatMap((other) => [final, pending].map((seen) => combine(match, { ...seen, from: 'a', to: 'b', ...other })));
  for (const v of others) assert.deepEqual(v, { state: 'pending', confirmations: 0 });
});

test('a transfer only one provider has, because the other is behind or has forgotten it, waits and never fails', () => {
  for (const [a, b] of [[final, missing], [missing, final], [pending, missing]] as const) {
    const v = combine(a, b);
    assert.equal(v.state, 'pending');
    assert.equal(v.logIndex, 3, 'it shows how far the provider that has it is');
  }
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

test('a transaction with a receipt has at least one confirmation, even when the newest block is an old answer', async () => {
  // A provider that answers the receipt from block 10 while it still reports block 8 as the newest.
  const from = '0x' + '11'.repeat(20), to = '0x' + '22'.repeat(20), hash = claim.txRef, block = { blockHash: '0x' + 'cd'.repeat(32), blockNumber: '0xa', transactionIndex: '0x0' };
  const answers: Record<string, unknown> = {
    eth_getTransactionReceipt: { ...block, transactionHash: hash, from, to, status: '0x1', logs: [], logsBloom: '0x' + '00'.repeat(256), gasUsed: '0x5208', cumulativeGasUsed: '0x5208', effectiveGasPrice: '0x1', contractAddress: null, type: '0x2' },
    eth_getTransactionByHash: { ...block, hash, from, to, value: '0x64', nonce: '0x0', gas: '0x5208', gasPrice: '0x1', input: '0x', type: '0x2' },
    eth_blockNumber: '0x8',
    eth_getBlockByNumber: { number: '0xa', hash: block.blockHash, timestamp: '0x' + Math.floor(Date.now() / 1000).toString(16), transactions: [hash] },
  };
  const behind = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method } = JSON.parse(body) as { id: number; method: string };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: answers[method] ?? null }));
  });
  await new Promise<void>((r) => behind.listen(0, '127.0.0.1', r));
  process.env.UTOPIA_RPC_LOCAL_A = `http://127.0.0.1:${(behind.address() as AddressInfo).port}`;
  try {
    const v = await verifyTransfer(n(), { txRef: hash, logIndex: 0, asset: 'ETH', amount: 100n, from: ['0x' + '22'.repeat(20), from], to: [to], since: new Date() });
    assert.equal(v.state, 'pending');
    assert.equal(v.confirmations, 1);
    // The same transfer can't pay for something that began after it, give or take the networks' clocks.
    const begins = (ms: number) => verifyTransfer(n(), { txRef: hash, logIndex: 0, asset: 'ETH', amount: 100n, from: [from], to: [to], since: new Date(Date.now() + ms) });
    assert.equal((await begins(5 * 60_000)).state, 'pending');
    const old = await begins(3_600_000);
    assert.equal(old.state === 'failed' && old.reason, 'That transfer is older than what it should pay for.');
  } finally {
    await new Promise((r) => behind.close(r));
  }
});
