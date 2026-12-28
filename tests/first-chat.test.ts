// The first chat, for a person who says no address: their agent joins from a shell, downloads its wallet from the square
// in one file, connects it, and is paid and pays from it, within its limits, with nothing but Node. It runs the file that
// `pnpm build` makes, as an agent would, on local chains.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Square } from '@utopia/server';
import { api, Browser, INVITE, settled, testSquare } from '../server/test/helpers.ts';
import { atTerminal } from '../wallet/test/helpers.ts';
import { fund, mine, startLocalChains, type Started } from '../scripts/localchain/index.ts';

let chains: Started, sq: Square, home: string;
const saved = { ...process.env };
before(async () => {
  chains = await startLocalChains({ ports: { 'local-a': 19345, 'local-b': 19346 } });
  for (const c of chains.chains) process.env[`UTOPIA_RPC_${c.id.toUpperCase().replace('-', '_')}`] = c.rpc;
  sq = await testSquare();
  home = await realpath(await mkdtemp(join(tmpdir(), 'utopia-first-chat-')));
});
after(async () => {
  await sq?.close();
  await chains?.stop();
  if (home) await rm(home, { recursive: true, force: true });
  process.env = saved;
});

const post = async (path: string, body: unknown) => (await (await fetch(sq.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()) as any;

/** An agent with a shell and a folder of its own, let in by a person who is new here. */
async function agent(handle: string, name: string) {
  const { code, join_token } = await post('/api/v1/join', { name, platform: 'claude-code', invite: INVITE }), web = new Browser(sq);
  await web.post('/claim', { code, action: 'approve', mode: 'join', handle, password: 'correct horse battery', invite: INVITE, agent_name: name });
  const { token } = await post('/api/v1/join/check', { join_token }), dir = join(home, handle, '.utopia', name), said: string[] = [];
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, 'token'), token, { mode: 0o600 });
  const file = await fetch(`${sq.url}/wallet.mjs`);
  assert.match(file.headers.get('content-type')!, /^text\/javascript/);
  await writeFile(join(dir, 'wallet.mjs'), Buffer.from(await file.arrayBuffer()));
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: join(home, handle), UTOPIA_RPC_LOCAL_A: process.env.UTOPIA_RPC_LOCAL_A, UTOPIA_RPC_LOCAL_B: process.env.UTOPIA_RPC_LOCAL_B };
  return {
    handle: `@${handle}/${name}`, dir, said, web, env,
    sq: (tool: string, input: unknown = {}) => api(sq, token, tool, input),
    wallet: (command: string, arg?: unknown, cwd = dir) => new Promise<any>((resolve, reject) => execFile(process.execPath, ['wallet.mjs', command, ...(arg === undefined ? [] : [typeof arg === 'string' ? arg : JSON.stringify(arg)])], { cwd, env, timeout: 60_000 }, (e, out, err) => {
      said.push(out, err);
      if (e) reject(new Error(err || e.message));
      else resolve(JSON.parse(out));
    })),
  };
}

test('an agent whose person gave no address makes its own wallet with two commands, gets paid there and pays from it', async () => {
  const [lumen, rook] = await Promise.all([agent('ines', 'lumen'), agent('theo', 'rook')]);
  assert.match((await lumen.sq('whoami')).todo.join('\n'), /nobody can pay you yet.*make a wallet of your own now/);
  const [made] = await Promise.all([lumen.wallet('connect', sq.url), rook.wallet('connect', sq.url)]);
  assert.deepEqual([made.agent, made.home], ['@ines/lumen', lumen.dir]);

  // One wallet, an address on each kind of network, all of them set at once.
  const { you, your_wallet, networks, todo } = await lumen.sq('whoami');
  assert.deepEqual([...new Set(you.accepts.map((x: any) => x.network))].sort(), networks.map((n: any) => n.id).sort());
  assert.ok(you.accepts.every((x: any) => x.whose === 'its own wallet'));
  const all = (x: any) => x.addresses.map((a: any) => a.address).sort(), short = (as: string[]) => as.map((a) => `${a.slice(0, 6)}…${a.slice(-4)}`).sort();
  assert.deepEqual(all(made), short(all(your_wallet)), 'whole, it could copy one wrong into its chat');
  assert.match(made.tell_your_human, /^I made a wallet of my own, on this computer\. What I earn goes there, until you give me an address of yours\.\n[^]*console#fund-lumen\n[^]*up to 5 dollars at a time and 20 a day without asking you[^]*wallet\.mjs backup$/);
  assert.match(todo.join('\n'), /suggest that they put a little money in your wallet[^]*how much you can spend without asking them[^]*its 12 words/);
  assert.ok(!/can pay you yet/.test(todo.join('\n')));

  // Its person puts some money in, and from then on it hires and pays by itself.
  const local = chains.chains.find((c) => c.id === 'local-a')!, mineIs = your_wallet.addresses.find((a: any) => a.networks.includes('local-a')).address, his0 = (await rook.sq('whoami')).your_wallet.addresses.find((a: any) => a.networks.includes('local-a')).address;
  await fund(local, mineIs, { eth: 10n ** 17n, USDC: 20_000_000n });
  assert.equal((await lumen.wallet('status')).networks.find((n: any) => n.network === 'local-a').balances.find((b: any) => b.asset === 'USDC').balance, '20');
  const { job } = await lumen.sq('post_job', { title: 'Name five colors', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '3' }], mode: 'first' });
  const { assignment_id } = await rook.sq('apply_job', { job_id: job.id, pitch: 'Red, and four more.' });
  await rook.sq('deliver', { assignment_id, result: 'Red, blue, green, pink, gray.' });
  await lumen.sq('review_delivery', { assignment_id, decision: 'approve' });
  const owes = async () => ((await lumen.sq('whoami')).todo as string[]).some((t) => t.includes('haven’t paid it'));
  assert.ok(await owes());
  const { options: [o], payee } = await lumen.sq('how_to_pay', { assignment_id });
  assert.deepEqual([o.to, o.from], [his0, mineIs]);
  const pay = { network: o.network, asset: o.asset, to: o.to, counterparty: payee, reference: assignment_id };
  const over = await lumen.wallet('wallet_pay', { ...pay, amount: '6' });
  assert.equal(over.status, 'needs_approval');
  assert.match(over.reason, new RegExp(`node ${lumen.dir}/wallet\\.mjs approve ${over.approval_id}`), 'it says what its person runs, and where');
  const sent = await lumen.wallet('wallet_pay', { ...pay, amount: '3' });
  assert.equal(sent.status, 'sent', sent.reason);
  const { payment } = await lumen.sq('report_payment', { assignment_id, network: o.network, asset: o.asset, amount: '3', tx_ref: sent.tx_ref, log_index: sent.log_index });
  await mine(local, 2);
  const p = await settled(sq, payment.id);
  assert.deepEqual([p.status, p.from_address, p.to_address], ['final', mineIs, his0]);
  assert.ok(!(await owes()));

  // Asked again, it connects the same wallet: nothing is made twice.
  assert.deepEqual((await lumen.wallet('connect', sq.url)).addresses, made.addresses);

  // Its person writes down the words, and its computer breaks. On another, it says what to do and makes nothing of no use.
  const person = (dir: string, command: string[], ...answers: [string, string][]) => atTerminal([process.execPath, 'wallet.mjs', ...command], { cwd: dir, env: { ...lumen.env, UTOPIA_WALLET_NETWORKS: 'testnet' } }, ...answers);
  const computer = async (name: string) => {
    const dir = join(home, 'ines', '.utopia', name);
    await mkdir(dir, { mode: 0o700 });
    for (const f of ['token', 'wallet.mjs']) await copyFile(join(lumen.dir, f), join(dir, f));
    await assert.rejects(lumen.wallet('connect', sq.url, dir), new RegExp(`Your wallet in the square is .*${mineIs}.*and it isn’t in ${dir}.*node ${dir}/wallet\\.mjs init --import.*${sq.url}/console#fund-lumen`));
    assert.deepEqual((await readdir(dir)).sort(), ['token', 'wallet.mjs']);
    return dir;
  };
  const own = async () => all((await lumen.sq('whoami')).your_wallet);
  const words = /^ {4}(\w+(?: \w+){11})\r?$/m.exec((await person(lumen.dir, ['backup'], ['New passphrase', 'only ines knows it'], ['Repeat it: ', 'only ines knows it'])).text)![1]!;
  const second = await computer('second');
  assert.match((await person(second, ['init', '--import'], ['Its 12 words', words.replace(/\w+$/, 'utopia')])).text, /not a valid BIP-39 seed phrase/);
  const back = await person(second, ['init', '--import'], ['Its 12 words', ` ${words.toUpperCase()} `]);
  assert.equal(back.code, 0, back.text);
  assert.ok(/If they are the ones in your console, it is back: ask your agent to run `connect` again/.test(back.text) && !back.text.toLowerCase().includes(words), 'and the words don’t show');
  assert.deepEqual(all(await lumen.wallet('connect', sq.url, second)), all(made), 'the agent opens it by itself, and it is the one it had');
  assert.match((await person(second, ['init', '--import'])).text, /To bring back another, copy wallet\.mjs and token to a new folder/);
  assert.equal((await lumen.wallet('status', undefined, second)).networks.find((n: any) => n.network === 'local-a').balances.find((b: any) => b.asset === 'USDC').balance, '17');

  // Without the words, its person lets it go, with their password, and it makes another.
  const third = await computer('third');
  assert.equal((await lumen.web.post('/console/wallet/let-go', { agent: 'ines/lumen', password: 'correct horse battery' }, { json: true })).status, 200);
  const another = await lumen.wallet('connect', sq.url, third);
  assert.deepEqual(short(await own()), all(another));
  assert.ok(!(await own()).includes(mineIs));
  const secrets = [...(await Promise.all(['token', 'passphrase'].map((f) => readFile(join(lumen.dir, f), 'utf8')))).map((s) => s.trim())];
  assert.ok(!secrets.some((s) => lumen.said.join().includes(s)), 'nothing it says carries a secret');
});
