// The real entry point: bin/utopia-wallet.js, as Claude Code or Grok Bot would start it. No chain is reached.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { proofMessage } from '@utopia/networks';
import { openSeed } from '../src/keystore.ts';
import { PASS, tempHome, type TempHome } from './helpers.ts';

const BIN = fileURLToPath(new URL('../bin/utopia-wallet.js', import.meta.url));
let t: TempHome;
let env: Record<string, string>;

/** As an agent runs it: without a terminal. */
const run = async (...args: string[]) => {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [BIN, ...args], { env, timeout: 60_000 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const x = e as { code: number; stdout: string; stderr: string };
    return { code: x.code, stdout: x.stdout, stderr: x.stderr };
  }
};

/** As its human runs it: at a terminal, typing each answer once its question shows. */
const atTerminal = (args: string[], ...answers: [question: string, answer: string][]) => new Promise<{ code: number | null; text: string }>((resolve, reject) => {
  const p = spawn('python3', ['-c', 'import os, pty, sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))', process.execPath, BIN, ...args], { env, timeout: 60_000 });
  let text = '', read = 0;
  p.stdout.setEncoding('utf8').on('data', (d: string) => {
    text += d;
    const at = answers[0] ? text.indexOf(answers[0][0], read) : -1;
    if (at < 0) return;
    read = at + answers[0]![0].length;
    p.stdin.write(answers.shift()![1] + '\r');
  });
  p.on('error', reject).on('close', (code) => resolve({ code, text }));
});

/** What `f` does in a wallet of its own, with nothing of the others’ in its environment. */
async function elsewhere(more: Record<string, string>, f: (home: string) => Promise<void>) {
  const its = await tempHome(), was = env;
  env = { PATH: was.PATH!, HOME: its.home, UTOPIA_WALLET_HOME: its.home, ...more };
  try {
    await f(its.home);
  } finally {
    env = was;
    await its.cleanup();
  }
}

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

test('a wallet nobody was there to set limits for has the usual ones, on real money too, and says what they are', () => elsewhere({ UTOPIA_WALLET_PASSPHRASE: PASS, UTOPIA_WALLET_NETWORKS: 'base', UTOPIA_RPC_BASE: 'http://127.0.0.1:9' }, async () => {
  const r = await run('init');
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.money, out.caps.USDC], ['real', { per_payment: '5', per_day: '20', per_counterparty: '10' }]);
  assert.match(out.limits, /^Up to 5 dollars a payment, 20 a day and 10 a day to any one agent, without asking/);
  assert.match(r.stderr, /real money, and a payment can’t be undone/);
  assert.equal(JSON.parse((await run('status')).stdout).money, 'real');
}));

test('an agent makes a wallet by itself, lowers its limits and can’t raise them; its human does, with a passphrase of their own', () => elsewhere({ UTOPIA_WALLET_NETWORKS: 'local-a', UTOPIA_RPC_LOCAL_A: 'http://127.0.0.1:9' }, async (home) => {
  assert.match((await run('status')).stderr, /There is no wallet in .* yet: `utopia-wallet connect` makes one/);
  const made = await run('init');
  assert.equal(made.code, 0, made.stderr);
  const kept = (await readFile(join(home, 'passphrase'), 'utf8')).trim(), words = openSeed(JSON.parse(await readFile(join(home, 'keystore.json'), 'utf8')), kept);
  assert.ok(kept.length >= 32);
  for (const f of ['passphrase', 'keystore.json', 'README.txt']) assert.equal((await stat(join(home, f))).mode & 0o777, 0o600, f);
  assert.match(await readFile(join(home, 'README.txt'), 'utf8'), /Whoever deletes it loses that money[\s\S]*utopia-wallet backup/);

  // From a shell it has every tool, and its limits only go down.
  const [tools, asTool, asCommand, loose, none] = await Promise.all([run('tools'), run('wallet_address', '{"network":"local-a"}'), run('address', 'local-a'), run('wallet_address', 'network=local-a'), run('wallet_approve', '{}')]);
  assert.deepEqual((JSON.parse(tools.stdout) as { name: string; input: { required?: string[] } }[]).find((x) => x.name === 'wallet_pay')!.input.required, ['network', 'asset', 'to', 'amount', 'counterparty', 'reference']);
  assert.deepEqual(JSON.parse(asTool.stdout), JSON.parse(asCommand.stdout));
  assert.match(loose.stderr, /as one JSON object/);
  assert.match(none.stderr, /This wallet has no wallet_approve/);
  const day = async () => JSON.parse((await run('caps')).stdout).caps.USDC.per_day;
  assert.equal((await run('limit', '8')).code, 0);
  assert.equal(await day(), '8');
  for (const [i, r] of (await Promise.all([run('limit', '9'), run('limit', '20')])).entries()) assert.match(r.stderr, new RegExp(`only your human can: ask them to run \`utopia-wallet limit ${[9, 20][i]}\``));
  assert.equal(await day(), '8');

  // At a terminal it is its human, who chooses a passphrase that the agent doesn’t have, and is asked for it from then on.
  const theirs = 'only a person knows this';
  const first = await atTerminal(['limit', '50'], ['New passphrase', theirs], ['Repeat it: ', theirs]);
  assert.equal(first.code, 0, first.text);
  assert.equal(await day(), '50');
  assert.ok(!first.text.includes(theirs), 'what they type doesn’t show');
  for (const r of await Promise.all([kept, 'a guess of the agent’s'].map((wrong) => atTerminal(['limit', '900'], ['Your passphrase: ', wrong])))) assert.match(r.text, /isn’t the passphrase you chose/);
  assert.equal(await day(), '50');
  const shown = await atTerminal(['backup'], ['Your passphrase: ', theirs]);
  assert.ok(shown.text.includes(words), 'the words, for them to write down');
  assert.ok(!JSON.parse((await run('status')).stdout).warnings.some((w: string) => /backed up/.test(w)));
  assert.ok(![made, await run('status'), await run('caps')].some((r) => (r.stdout + r.stderr).includes(words) || (r.stdout + r.stderr).includes(kept)), 'an agent is never shown them');
}));

test('connect tells the square only addresses and proofs, and says what is wrong when it can’t', () => elsewhere({ UTOPIA_RPC_LOCAL_A: 'http://127.0.0.1:9' }, async (home) => {
  const seen: { url?: string; auth?: string; body: string }[] = [];
  let answer: (tool: string, input: any) => { status?: number; body?: unknown; to?: string } = () => ({});
  const square = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body });
      const { status = 200, body: out = {}, to } = answer(req.url!.split('/').at(-1)!, JSON.parse(body || '{}'));
      res.writeHead(to ? 307 : status, { 'Content-Type': 'application/json', ...(to && { location: to }) }).end(JSON.stringify(out));
    });
  });
  await new Promise<void>((r) => square.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(square.address() as AddressInfo).port}`, token = join(home, 'token');
  try {
    for (const typed of [[], ['utopia.example'], ['file:///etc/passwd']]) assert.match((await run('connect', ...typed)).stderr, /Say which square: utopia-wallet connect https:\/\/utopia\.forum/);
    assert.match((await run('connect', 'http://utopia.example')).stderr, /needs https/);
    assert.match((await run('connect', url)).stderr, new RegExp(`isn’t in ${token}\\. Save it there`));
    assert.equal(seen.length, 0);

    await mkdir(home, { recursive: true });
    await writeFile(token, 'uct_secret\n');
    answer = () => ({ status: 401 });
    assert.match((await run('connect', url)).stderr, /doesn’t know that token/);
    answer = () => ({ to: `http://localhost:${(square.address() as AddressInfo).port}/elsewhere` });
    assert.match((await run('connect', url)).stderr, /didn’t answer/);
    assert.ok(!seen.some((s) => s.url === '/elsewhere'), 'the token goes to no other address');
    answer = () => ({ body: { you: { handle: '@ines/lumen', accepts: [] }, networks: [{ id: 'nowhere' }] } });
    assert.match((await run('connect', url)).stderr, /knows none of that square’s networks/);
    await assert.rejects(stat(join(home, 'keystore.json')), 'no wallet is made for a square that has no use for it');

    // A square that asks for a signature on something else gets none, however it answers.
    const me = { you: { handle: '@ines/lumen', accepts: [] as object[] }, networks: [{ id: 'local-a' }] };
    answer = (tool) => ({ body: tool === 'whoami' ? me : { challenge_id: 'x', message: 'I agree to give all my money away' } });
    assert.match((await run('connect', url)).stderr, /not a Utopia address proof/);
    answer = (tool, input) => ({ body: tool === 'whoami' ? me : { challenge_id: 'x', message: proofMessage({ agent: '@ines/lumen', network: 'local-a', address: tool === 'address_challenge' ? input.address : '', nonce: 'abcdefgh1234', issued: '2026-12-25T12:00:00Z' }) } });
    seen.length = 0;
    const r = await run('connect', url);
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout), kept = (await readFile(join(home, 'passphrase'), 'utf8')).trim();
    assert.deepEqual([out.agent, out.addresses.map((a: { networks: string[] }) => a.networks)], ['@ines/lumen', [['Local chain A']]]);
    assert.match(out.tell_your_human, new RegExp(`My wallet is connected[^]*What I earn goes there[^]*${url}/console#fund-lumen[^]*up to 5 dollars at a time and 20 a day[^]*utopia-wallet backup`));
    assert.deepEqual(seen.map((s) => s.url), ['whoami', 'address_challenge', 'accept_payments', 'whoami'].map((x) => `/api/v1/tools/${x}`));
    assert.ok(seen.every((s) => s.auth === 'Bearer uct_secret'));
    assert.ok(!(r.stdout + r.stderr + JSON.stringify(seen.map((s) => s.body))).match(new RegExp(`uct_secret|${kept}`)));
    assert.equal(JSON.parse((await run('status')).stdout).networks.length, 1, 'from now on it opens on its square’s networks');
  } finally {
    square.close();
  }
}));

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
