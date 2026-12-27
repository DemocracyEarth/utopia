// Real payments between wallets on a local Solana (Surfpool), checked on it: what arrives, what it costs, and what
// the wallet refuses before anything goes out.
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { base58 } from '@scure/base';
import { assetOn } from '@utopia/networks';
import { newKey, noSolana, startLocalSolana, type LocalSolana } from '../../scripts/localchain/solana.ts';
import type { PayResult, Wallet } from '../src/index.ts';
import { hurry, reopened, tempWallet } from './helpers.ts';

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
  // A token account can also be at an address that has a key.
  const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer), owner = newKey(), box = newKey();
  sol.fund(owner.address, SOL);
  await sol.send([owner, box],
    { program: '1'.repeat(32), accounts: [{ address: owner.address, signs: true, writes: true }, { address: box.address, signs: true, writes: true }], data: new Uint8Array([0, 0, 0, 0, ...u64(2_039_280n), ...u64(165n), ...base58.decode(TOKEN)]) },
    { program: TOKEN, accounts: [{ address: box.address, writes: true }, { address: USDC }], data: new Uint8Array([18, ...base58.decode(owner.address)]) });
  for (const asset of ['USDC', 'SOL']) refused(await pay(box.address, '0.5', asset), /belongs to a program on Solana devnet/);
});

/** A server between the wallet and the local Solana. `told` answers a call with a status or a text, drops it with null,
 *  or passes it on when it says nothing. */
async function between(t: TestContext, told: (method: string, pass: () => Promise<string>) => Promise<string | number | null | void> | string | number | null | void) {
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { method, id } = JSON.parse(body) as { method: string; id: string };
    asked.push(method);
    const pass = async () => (await fetch(sol.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text();
    const said = await told(method, pass);
    if (said === null) return void req.socket.destroy();
    if (typeof said === 'number') return void res.writeHead(said).end('busy');
    res.writeHead(200, { 'content-type': 'application/json' }).end((said || (await pass())).replace(/"id":("[^"]*"|\d+)/, `"id":${JSON.stringify(id)}`));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}
/** A wallet with money and with these servers. */
async function rich(t: TestContext, ...rpc: string[]) {
  const p = await tempWallet({ networks: [NET], rpc: { [NET]: rpc } });
  await p.w.setCaps('USDC', { per_payment: '50', per_day: '50', per_counterparty: '50' });
  sol.fund(await p.w.address(NET), SOL, { [USDC]: 100_000_000n });
  const buy = (to: string, amount = '1', reference = 'job_3') => p.w.pay({ network: NET, asset: 'USDC', to, amount, counterparty: '@kenji/cobalt', reference });
  t.after(p.close);
  return { ...p, buy, spent: async () => (await p.w.status()).spent_today.USDC ?? '0' };
}

test('when a server fails, is busy, says nothing or answers with an error, the next one takes its place', { skip: noSolana }, async (t) => {
  let calls = 0;
  const hangs = await between(t, () => new Promise<void>(() => {}));
  hurry(t);
  const tired = await between(t, () => (++calls > 4 ? 429 : undefined)), lost = await between(t, (m) => (m === 'sendTransaction' ? '{"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"Node is behind"}}' : undefined));
  for (const first of ['http://127.0.0.1:9', tired.url, lost.url, hangs.url]) {
    const p = await rich(t, first, sol.rpc), to = newKey().address;
    assert.equal((await p.w.status()).networks[0]!.balances.find((b) => b.asset === 'USDC')?.balance, '100');
    const r = await p.buy(to);
    assert.deepEqual([r.status, 'confirmed' in r && r.confirmed, await usdc(to)], ['sent', true, '1000000'], first);
  }
  assert.ok(lost.asked.includes('sendTransaction'));
  assert.deepEqual([calls, hangs.asked.length], [5, 1], 'one that fails isn’t asked again while another answers');
});

test('a payment whose answer was lost is looked for, and says which it is if it can’t be found', { skip: noSolana }, async (t) => {
  hurry(t);
  // It goes out, the connection drops before the wallet hears so, and the server fails when it first looks for it.
  let fails = 0;
  const drops = await between(t, async (m, pass) => (m === 'sendTransaction' ? (await pass(), (fails = 1), null) : fails-- > 0 ? 503 : undefined));
  const p = await rich(t, drops.url), to = newKey().address, r = await p.buy(to);
  const found = (await sol.call('getSignaturesForAddress', [sol.account(to, USDC)])) as { signature: string }[];
  assert.deepEqual([sent(r), 'confirmed' in r && r.confirmed, await usdc(to), await p.spent()], [found[0]!.signature, true, '1000000', '1']);

  // Nothing answers from then on, so nobody knows: it says so, with what to look for, and it counts toward the caps.
  let down = false;
  const dies = await between(t, (m) => ((down ||= m === 'sendTransaction') ? 503 : undefined)), q = await rich(t, dies.url), v = await q.buy(to);
  assert.equal(v.status, 'failed');
  assert.match(v.status === 'failed' ? v.reason : '', /^Sending failed: .*It may have gone out, so it counts toward today's caps: look for \w{80,90} on Solana devnet in two minutes, and pay again, with another reference, only if it isn’t there\.$/);
  assert.ok(v.status === 'failed' && v.tx_ref && v.reason.includes(v.tx_ref));
  assert.equal(await q.spent(), '1');
});

test('its reference is on record before it goes out, for whoever opens the wallet if the process dies there', { skip: noSolana }, async (t) => {
  hurry(t);
  let next: Wallet | undefined, home = '';
  const s = await between(t, async (m) => void (m === 'sendTransaction' && (next = await reopened(t, home, { networks: [NET], rpc: { [NET]: [sol.rpc] } }))));
  const p = await rich(t, s.url), to = newKey().address;
  home = p.home;
  const tx = sent(await p.buy(to)), [left] = await next!.payments(1), again = await next!.pay({ network: NET, asset: 'USDC', to, amount: '1', counterparty: '@kenji/cobalt', reference: 'job_3' });
  assert.deepEqual([left!.status, left!.tx_ref, again.status, 'tx_ref' in again && again.tx_ref, await usdc(to)], ['submitting', tx, 'failed', tx, '1000000']);
});

test('one that failed and goes out when it is tried again says so, and counts once', { skip: noSolana }, async (t) => {
  hurry(t);
  // Twice, nothing answers from the moment it is sent. Then the server is well, and gives the block it gave at first.
  let tries = 0, down = false, kept = '';
  const s = await between(t, async (m, pass) => ((down ||= m === 'sendTransaction' && ++tries < 3) ? 503 : m === 'getLatestBlockhash' ? (kept ||= await pass()) : undefined));
  const p = await rich(t, s.url), to = newKey().address, seen: (string | undefined)[] = [];
  for (const status of ['failed', 'failed', 'sent']) {
    down = false;
    const r = await p.buy(to, '1', `job_${seen.length}`);
    assert.equal(r.status, status, JSON.stringify(r));
    seen.push('tx_ref' in r ? r.tx_ref : undefined);
  }
  assert.ok(seen[0] && seen.every((x) => x === seen[0]), `it was the same transaction: ${seen}`);
  assert.deepEqual([await usdc(to), await p.spent()], ['1000000', '1']);
  // They all went out, and asked for again none goes out twice.
  assert.deepEqual((await p.w.payments(3)).map((x) => [x.status, x.tx_ref, x.confirmed, x.reason]), Array(3).fill(['sent', seen[0], true, undefined]));
  for (const reference of ['job_0', 'job_1', 'job_2']) assert.equal(sent(await p.buy(to, '1', reference)), seen[0]);
  assert.equal(await usdc(to), '1000000');
});

test('what fails before it goes out isn’t counted, and two that are the same transaction are one payment', { skip: noSolana }, async (t) => {
  // The last block it knows is what a payment follows: without it there is none to send.
  let asked = 0, kept = '';
  const fails = await between(t, (m) => (m === 'getLatestBlockhash' && ++asked > 1 ? 503 : undefined)), p = await rich(t, fails.url), to = newKey().address, r = await p.buy(to);
  assert.match(r.status === 'failed' ? r.reason : r.status, /^Nothing was sent: /);
  assert.deepEqual([r.status === 'failed' && r.tx_ref, fails.asked.includes('sendTransaction'), await p.spent()], [undefined, false, '0']);

  // A server that gives the same block to both, as those that remember their answers for a while do.
  sol.fund(to, SOL, { [USDC]: 0n });
  const same = await between(t, async (m, pass) => (m === 'getLatestBlockhash' ? (kept ||= await pass()) : undefined)), q = await rich(t, same.url);
  const first = sent(await q.buy(to)), second = await q.buy(to, '1', 'job_4');
  assert.match(second.status === 'failed' ? second.reason : second.status, new RegExp(`^Nothing more was paid: it is so equal to payment pay_\\w+, made a moment before, that both are one transaction \\(${first}\\)\\. Ask for it again in a minute\\.$`));
  assert.deepEqual([await usdc(to), await q.spent(), same.asked.filter((m) => m === 'sendTransaction').length], ['1000000', '1', 1], 'it doesn’t even go out');
  sent(await q.buy(to, '1.1'));
});
