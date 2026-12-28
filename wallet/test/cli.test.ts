// The real entry point: bin/utopia-wallet.js, as Claude Code or Grok Bot would start it. No chain is reached.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { openSeed } from '../src/keystore.ts';
import { PASS, tempHome, type TempHome } from './helpers.ts';

const BIN = fileURLToPath(new URL('../bin/utopia-wallet.js', import.meta.url));
let t: TempHome;
let env: Record<string, string>;

const run = async (...args: string[]) => {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [BIN, ...args], { env, timeout: 60_000 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const x = e as { code: number; stdout: string; stderr: string };
    return { code: x.code, stdout: x.stdout, stderr: x.stderr };
  }
};

before(async () => {
  t = await tempHome();
  env = {
    PATH: process.env.PATH ?? '', HOME: t.home, UTOPIA_WALLET_HOME: t.home, UTOPIA_WALLET_PASSPHRASE: PASS,
    UTOPIA_WALLET_NETWORKS: 'local-a', UTOPIA_RPC_LOCAL_A: 'http://127.0.0.1:9',
  };
});

after(() => t?.cleanup());

test('init without a terminal creates the wallet but never prints the seed', async () => {
  const r = await run('init');
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout) as { home: string; addresses: { network: string; address: string }[] };
  assert.equal(out.home, t.home);
  assert.match(out.addresses[0]!.address, /^0x[0-9a-fA-F]{40}$/);
  assert.match(r.stderr, /utopia-wallet backup/);
  const mnemonic = openSeed(JSON.parse(await readFile(join(t.home, 'keystore.json'), 'utf8')), PASS);
  assert.ok(!(r.stdout + r.stderr).includes(mnemonic.split(' ').slice(0, 2).join(' ')));
  assert.equal((await run('init')).code, 1, 'a second init refuses');
});

test('address, status, caps and approvals print JSON', async () => {
  const a = await run('address', 'local-a');
  assert.equal(a.code, 0, a.stderr);
  assert.equal(JSON.parse(a.stdout).network, 'local-a');
  const s = JSON.parse((await run('status')).stdout);
  assert.equal(s.caps.USDC.per_payment, '5');
  assert.deepEqual(JSON.parse((await run('caps')).stdout).caps.USDC, { per_payment: '5', per_day: '20', per_counterparty: '10' });
  assert.deepEqual(JSON.parse((await run('approvals')).stdout), []);
});

test('a wallet nobody was there to set limits for, on real money, asks before every payment and says how to set them', async () => {
  const real = await tempHome(), was = env;
  env = { PATH: was.PATH!, HOME: real.home, UTOPIA_WALLET_HOME: real.home, UTOPIA_WALLET_PASSPHRASE: PASS, UTOPIA_WALLET_NETWORKS: 'base', UTOPIA_RPC_BASE: 'http://127.0.0.1:9' };
  try {
    const r = await run('init');
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual([out.money, out.caps], ['real', {}]);
    assert.match(r.stderr, /asks you before every payment[\s\S]*real money, and a payment can’t be undone/);
    const s = JSON.parse((await run('status')).stdout);
    assert.equal(s.money, 'real');
    assert.ok(s.warnings.some((x: string) => /no limits yet.*caps set --asset USDC/.test(x)));
  } finally {
    env = was;
    await real.cleanup();
  }
});

test("the human's commands need the human's terminal: none work from a pipe", async () => {
  for (const args of [['approve', 'apr_whatever'], ['deny', 'apr_whatever'], ['caps', 'set', '--asset', 'USDC', '--per-payment', '500'], ['backup'], ['agent', '--reset']]) {
    const r = await run(...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /for the human, at an interactive terminal/);
  }
  assert.equal(JSON.parse((await run('caps')).stdout).caps.USDC.per_payment, '5', 'caps unchanged');
});

test('mcp serves the wallet’s tools over stdio, with nothing but protocol on stdout, on both protocol eras', async () => {
  for (const [versionNegotiation, era] of [[undefined, 'legacy'], [{ mode: { pin: '2026-07-28' } }, 'modern']] as const) {
    const transport = new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp'], env, stderr: 'pipe' });
    const client = new Client({ name: 'test', version: '0.0.0' }, versionNegotiation ? { versionNegotiation } : {});
    await client.connect(transport);
    try {
      assert.equal(client.getProtocolEra(), era);
      const { tools } = await client.listTools();
      assert.equal(tools.length, 6);
      const r = (await client.callTool({ name: 'wallet_address', arguments: { network: 'local-a' } })) as { structuredContent?: { address?: string } };
      assert.match(r.structuredContent?.address ?? '', /^0x[0-9a-fA-F]{40}$/);
    } finally {
      await client.close();
    }
  }
});
