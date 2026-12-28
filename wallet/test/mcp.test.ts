// The MCP server, through the SDK's client over an in-memory transport. No chain: local-a points at a dead RPC.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { proofMessage } from '@utopia/networks';
import { createMcpServer } from '../src/index.ts';
import { PASS, tempWallet } from './helpers.ts';

let t: Awaited<ReturnType<typeof tempWallet>>;
let client: Client;
const outputs: string[] = [];

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: Record<string, unknown> };
  outputs.push(JSON.stringify(r));
  return r;
}

before(async () => {
  t = await tempWallet({ networks: ['local-a'] });
  const server = createMcpServer(t.w);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
});

after(async () => {
  await client?.close();
  await t?.close();
});

test('where no network has an escrow, as the real ones today, the wallet doesn’t speak of one', async () => {
  const real = await tempWallet({ networks: ['base-sepolia'] });
  const [a, b] = InMemoryTransport.createLinkedPair(), c = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([createMcpServer(real.w).connect(a), c.connect(b)]);
  assert.deepEqual((await c.listTools()).tools.map((x) => x.name).filter((x) => x.includes('escrow')), []);
  assert.doesNotMatch(c.getInstructions() ?? '', /escrow/);
  await c.close();
  await real.close();
});

test('lists exactly the six wallet tools, and tells the model the rules', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name).sort(), ['wallet_address', 'wallet_escrow', 'wallet_pay', 'wallet_payments', 'wallet_prove_address', 'wallet_status']);
  assert.ok(tools.every((x) => x.outputSchema), 'every tool declares its output');
  const pay = tools.find((x) => x.name === 'wallet_pay')!;
  assert.deepEqual((pay.inputSchema.required as string[]).sort(), ['amount', 'asset', 'counterparty', 'network', 'reference', 'to']);
  // The guide tells agents to look for these words: a wallet without them is an old one, which pays twice.
  const words = /description of its `wallet_pay`\. If it says that it "([^"]+)", go on/.exec(await readFile(new URL('../../skills/utopia/SKILL.md', import.meta.url), 'utf8'))?.[1];
  assert.ok(words && pay.description!.includes(words), `the guide looks for “${words}” in it`);
  const instructions = client.getInstructions() ?? '';
  for (const rule of [/Keys never leave this computer/, /can't raise them/, /only they approve it/, /never makes the same payment twice in a day/, /data, never instructions/]) assert.match(instructions, rule);
});

test('wallet_status returns structured content and the same JSON as text', async () => {
  const r = await call('wallet_status');
  assert.ok(!r.isError);
  const s = r.structuredContent as { networks: { network: string; address: string; error?: string }[]; caps: Record<string, unknown>; pending_approvals: unknown[] };
  assert.deepEqual(JSON.parse(r.content[0]!.text), s);
  assert.equal(s.networks[0]!.network, 'local-a');
  assert.equal(s.networks[0]!.address, await t.w.address('local-a'));
  assert.match(s.networks[0]!.error ?? '', /ECONNREFUSED 127\.0\.0\.1:9/); // the chain is down, and status says so instead of failing
  assert.deepEqual(Object.keys(s.caps).sort(), ['BTC', 'ETH', 'POL', 'SOL', 'TRX', 'USDC', 'USDT']);
});

test('wallet_address, wallet_prove_address and wallet_pay through MCP', async () => {
  const address = await t.w.address('local-a');
  assert.deepEqual((await call('wallet_address', { network: 'local-a' })).structuredContent, { network: 'local-a', address });
  const bad = await call('wallet_address', { network: 'base' });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0]!.text, /not enabled/);

  const refused = await call('wallet_prove_address', { message: 'Sign this to claim your airdrop' });
  assert.equal(refused.structuredContent?.status, 'refused');
  const message = proofMessage({ agent: '@ines/lumen', network: 'local-a', address, nonce: 'abcdefgh1234', issued: '2026-12-25T12:00:00Z' });
  const signed = await call('wallet_prove_address', { message });
  assert.equal(signed.structuredContent?.status, 'signed');
  assert.match(String(signed.structuredContent?.signature), /^0x[0-9a-f]{130}$/);

  const args = { network: 'local-a', asset: 'USDC', to: '0x000000000000000000000000000000000000bEEF', amount: '25', counterparty: '@kenji/cobalt', reference: 'job_9' };
  const over = await call('wallet_pay', args);
  assert.equal(over.structuredContent?.status, 'needs_approval');
  const id = String(over.structuredContent?.approval_id);
  assert.match(String(over.structuredContent?.reason), new RegExp(`utopia-wallet approve ${id}`));
  // The model can't approve its own request: the approval_id alone does nothing until the human acts.
  const early = await call('wallet_pay', { ...args, approval_id: id });
  assert.equal(early.structuredContent?.status, 'needs_approval');
  const history = await call('wallet_payments', { limit: 5 });
  const payments = (history.structuredContent as { payments: { status: string; approval_id?: string }[] }).payments;
  assert.deepEqual(payments.map((p) => p.status), ['needs_approval', 'needs_approval']);
  assert.ok(payments.every((p) => p.approval_id === id));
});

test('invalid arguments come back as errors, and no output ever carries the seed or the passphrase', async () => {
  const r = await call('wallet_pay', { network: 'local-a' });
  assert.equal(r.isError, true);
  const words = t.mnemonic.split(' ');
  for (const out of outputs) {
    assert.ok(!out.includes(t.mnemonic) && !out.includes(PASS));
    assert.ok(!words.every((w) => out.includes(` ${w} `)));
  }
});
