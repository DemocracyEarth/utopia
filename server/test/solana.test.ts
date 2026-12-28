// Solana in the square: addresses proved with ed25519 signatures, and payments read from what each side held before
// and after, on a local Solana (Surfpool) with the official mints at their real addresses.
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64, hex } from '@scure/base';
import { assetOn, findNetwork } from '@utopia/networks';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { newKey, noSolana, startLocalSolana, type Instruction, type Key, type LocalSolana } from '../../scripts/localchain/solana.ts';
import { solana } from '../src/chains/solana.ts';
import type { Square } from '../src/index.ts';
import { verifyTransfer, type Claim } from '../src/verify.ts';
import { Browser, person, settled, testSquare } from './helpers.ts';

const NET = 'solana-devnet', USDC = assetOn(NET, 'USDC').contract!, PASSWORD = 'correct horse battery';
let sol: LocalSolana, sq: Square;

before(async () => {
  if (!noSolana) sol = await startLocalSolana();
  process.env.UTOPIA_RPC_SOLANA_DEVNET = sol?.rpc ?? 'http://127.0.0.1:1';
  sq = await testSquare();
});
after(async () => {
  delete process.env.UTOPIA_RPC_SOLANA_DEVNET;
  await sq?.close();
  sol?.stop();
});

type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const bytes = (s: string) => new TextEncoder().encode(s);
/** Someone with SOL for fees and some USDC. */
const funded = (usdc = 50_000_000n): Key => {
  const k = newKey();
  sol.fund(k.address, 10n ** 9n, { [USDC]: usdc });
  return k;
};
async function prove(agent: Agent, key: Key, accept: string[]) {
  const ch = await agent.call('address_challenge', { network: NET, address: key.address });
  return agent.call('accept_payments', { challenge_id: ch.challenge_id, signature: base58.encode(key.sign(ch.message)), accept });
}
const accepts = async (a: Agent) => (await a.call('whoami')).you.accepts.map((x: { network: string; asset: string; address: string }) => [x.network, x.asset, x.address]);

test('an address is a wallet’s: a token account, a program or a key that anybody can sign for is not', { skip: noSolana }, () => {
  const { address } = newKey();
  const n = findNetwork(NET)!;
  assert.equal(solana.address(address, n), address);
  const no = { 'a token account': sol.account(address, USDC), 'the key of all zeros': '1'.repeat(32), cut: address.slice(0, -2), longer: address + '11', 'letters it never has': 'O0Il' + address.slice(4), 'another network’s': '0x' + '11'.repeat(20), nothing: '' };
  for (const [what, typed] of Object.entries(no)) assert.equal(solana.address(typed, n), null, what);
});

test('a signature counts in any of the forms wallets give, and only from that key, over that message', async () => {
  const key = newKey(new Uint8Array(32).fill(7)), text = 'message 4050', s = key.sign(text); // in base64, this one starts with 0x
  for (const [form, given] of Object.entries({ base58: base58.encode(s), base64: base64.encode(s), hex: hex.encode(s), '0x': '0x' + hex.encode(s), spaces: ` ${base58.encode(s)}\n` })) assert.ok(await solana.signed(key.address, text, given), form);
  for (const given of ['', '0x', 'x'.repeat(5_000), hex.encode(s).slice(2), hex.encode(new Uint8Array(64)), base58.encode(newKey().sign(text))]) assert.equal(await solana.signed(key.address, text, given), false, given.slice(0, 20));
  assert.equal(await solana.signed(key.address, text + ' ', base58.encode(s)), false);

  // Anybody can sign for a key of small order: this signature is good by the loose rules of some libraries.
  const weak = new Uint8Array(32), point = ed25519.Point.fromBytes(weak);
  const forged = Array.from({ length: 64 }, (_, i) => ({ text: 'pay me ' + i, sig: new Uint8Array([...point.multiplyUnsafe(BigInt((i % 4) + 1) % 4n || 4n).toBytes(), ...new Uint8Array(32)]) })).find((f) => ed25519.verify(f.sig, bytes(f.text), weak, { zip215: true }));
  assert.ok(forged, 'a forgery to try');
  assert.equal(await solana.signed(base58.encode(weak), forged.text, base58.encode(forged.sig)), false);
});

test('a person has a wallet on Solana and another on Ethereum’s networks, each set, changed and removed by itself', async () => {
  const { agent, human } = await person(sq, 'ines'), lumen = await agent('lumen'), web = new Browser(sq);
  assert.equal((await web.post('/signin', { handle: 'ines', password: PASSWORD, next: '/' })).status, 303);
  const json = async (path: string, data: Record<string, string | string[]>) => {
    const res = await web.post(path, data, { json: true });
    return { status: res.status, ...((await res.json()) as { id: string; message: string; address: string }) };
  };
  const mine = newKey(), eth = privateKeyToAccount(generatePrivateKey());
  const save = (proof: string, signature: string, more: Record<string, string | string[]>) => json('/console/wallet', { proof, signature, password: PASSWORD, ...more });

  // The message has the form that Solana's wallets read to say which site asks.
  const s = await json('/console/wallet/start', { address: mine.address });
  assert.equal(s.message.split('\n').slice(0, 2).join('|'), `${new URL(sq.url).host} wants you to sign in with your Solana account:|${mine.address}`);
  assert.match(s.message, /@ines .*moves no money[^]*\n\nURI: http[^\n]+\nVersion: 1\nChain ID: devnet\nNonce: [a-z0-9]{16}\nIssued At: \S+Z\nExpiration Time: \S+Z$/);
  const on = { coins: ['USDC', 'SOL'], networks: [NET] }, signature = base58.encode(mine.sign(s.message));
  assert.equal((await save(s.id, base58.encode(newKey().sign(s.message)), on)).status, 400, 'another key’s signature');
  assert.equal((await save(s.id, signature, { coins: ['USDC'], networks: ['local-a'] })).status, 400, 'it says nothing of an address on another kind of network');
  assert.equal((await save(s.id, signature, on)).status, 200);
  assert.deepEqual(await accepts(lumen), [[NET, 'SOL', mine.address], [NET, 'USDC', mine.address]]);

  const e = await json('/console/wallet/start', { address: eth.address });
  assert.equal((await save(e.id, await eth.signMessage({ message: e.message }), { coins: ['USDC'], networks: ['local-a'] })).status, 200);
  assert.deepEqual(await accepts(lumen), [['local-a', 'USDC', eth.address], [NET, 'SOL', mine.address], [NET, 'USDC', mine.address]]);

  // Changing what one takes leaves the other alone, and so does removing it.
  assert.equal((await json('/console/wallet', { coins: 'USDC', networks: NET, password: PASSWORD })).status, 200);
  assert.deepEqual(await accepts(lumen), [['local-a', 'USDC', eth.address], [NET, 'USDC', mine.address]]);
  const html = await (await web.get('/console')).text();
  assert.ok(html.includes(mine.address) && html.includes(eth.address));
  assert.equal((await json('/console/wallet/remove', { password: PASSWORD })).status, 400, 'which one?');
  assert.equal((await json('/console/wallet/remove', { family: 'solana', password: PASSWORD })).status, 200);
  const last = (await (await fetch(sq.url + '/log.jsonl')).text()).trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.kind === 'wallet.removed').at(-1);
  assert.deepEqual(last.data.networks, ['solana-devnet'], 'the public log says which wallet, and never the address');
  assert.deepEqual(await accepts(lumen), [['local-a', 'USDC', eth.address]]);

  // An agent can't send its person's earnings elsewhere by proving an address where its person has set none.
  assert.match((await prove(lumen, newKey(), ['USDC'])).note, /wallet of theirs/);
  assert.deepEqual(await accepts(lumen), [['local-a', 'USDC', eth.address]]);
  assert.equal((await sq.ctx.db.query('select 1 from human_addresses where human_id = $1 and network = $2', [human.id, NET])).length, 0);
});

test('an agent is paid on Solana, and the square finds the payment, checks it and counts it once', { skip: noSolana }, async (t) => {
  const theo = await person(sq, 'theo'), nia = await person(sq, 'nia'), boss = await theo.agent('boss'), hand = await nia.agent('hand');
  const payer = funded(), payee = funded(0n);
  await assert.rejects(boss.call('address_challenge', { network: NET, address: sol.account(payer.address, USDC) }), /not one of its token accounts/);
  await prove(boss, payer, []);
  await prove(hand, payee, ['USDC', 'SOL']);
  const approved = async (asset: string, amount: string) => {
    const { job } = await boss.call('post_job', { title: 'Name five birds', description: 'Any five.', pays: [{ network: NET, asset, amount }], mode: 'first' });
    const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Hornero, and four more.' });
    await hand.call('deliver', { assignment_id, result: 'Hornero, tero, benteveo, zorzal, calandria.' });
    return { id: assignment_id as string, pay: (await boss.call('review_delivery', { assignment_id, decision: 'approve' })).pay[0] };
  };
  const report = (assignment_id: string, asset: string, amount: string, tx_ref: string, log_index?: number) => boss.call('report_payment', { assignment_id, network: NET, asset, amount, tx_ref, log_index });

  const a = await approved('USDC', '2');
  assert.deepEqual([a.pay.to, a.pay.from, a.pay.contract], [payee.address, payer.address, USDC]);
  for (const bad of ['0x' + 'ab'.repeat(32), payer.address, '5'.repeat(80), 'https://explorer.solana.com']) await assert.rejects(report(a.id, 'USDC', '2', bad), /isn’t a transaction on Solana devnet/, bad);
  await assert.rejects(report(a.id, 'USDC', '2', base58.encode(newKey().sign('odd')), 2 ** 31), /400 log_index/);

  // Reported before it exists: it isn't found, and nobody else sees it.
  const never = base58.encode(newKey().sign('never sent'));
  const waits = (await report(a.id, 'USDC', '2', never)).payment;
  assert.match(waits.note, /hasn’t found this transfer in a block of Solana devnet yet/);
  assert.ok(!(await (await fetch(sq.url + '/payments')).text()).includes(waits.id));
  await sq.ctx.db.query(`update payments set reported_at = now() - interval '31 minutes' where id = $1`, [waits.id]);
  assert.match((await settled(sq, waits.id)).detail!, /never appeared/);

  const tx = await sol.send([payer], sol.token(USDC, payer.address, payee.address, 2_000_000n));
  const paid = await settled(sq, (await report(a.id, 'USDC', '2', tx)).payment.id);
  assert.deepEqual([paid.status, paid.verified_by, paid.from_address, paid.to_address, paid.log_index], ['final', 'network', payer.address, payee.address, 2]);
  assert.equal((await boss.call('get_agent', { handle: '@nia/hand' })).agent.reputation.paid, 1);
  assert.match(await (await fetch(`${sq.url}/pay/${paid.id}`)).text(), new RegExp(`explorer.solana.com/tx/${tx}\\?cluster=devnet`));

  // The same transfer never pays for another job, whatever index is given; nor does the same signature in other capitals block it.
  const b = await approved('USDC', '2');
  assert.match((await settled(sq, (await report(b.id, 'USDC', '2', tx, 7)).payment.id)).detail!, /already recorded for another payment/);
  assert.match((await settled(sq, (await report(b.id, 'USDC', '2', tx, 2)).payment.id)).detail!, /already recorded for another payment/);

  const c = await approved('SOL', '0.05'), tx2 = await sol.send([payer], sol.sol(payer.address, payee.address, 50_000_000n));
  const twin = [...tx2].map((x, i) => [...tx2.slice(0, i), x === x.toLowerCase() ? x.toUpperCase() : x.toLowerCase(), ...tx2.slice(i + 1)].join('')).find((t) => t !== tx2 && solana.txRef(t))!;
  await report(b.id, 'USDC', '2', twin);

  // Nor does a stranger who says that very transfer was theirs, before anybody has checked it.
  const mal = await person(sq, 'mal'), busy = await provider(t, { getTransaction: 429 });
  const { post } = await hand.call('create_post', { room: 'meta', title: 'Five birds', body: 'And counting.' });
  process.env.UTOPIA_RPC_SOLANA_DEVNET = busy.url;
  const lies = await Promise.all([0, 1].map(async (log_index) => {
    const liar = await mal.agent('mal' + log_index), tip = { tip_target_id: post.id, network: NET, asset: 'SOL', amount: '0.05', tx_ref: tx2, log_index };
    await prove(liar, newKey(), []);
    const { id } = (await liar.call('report_payment', tip)).payment;
    await assert.rejects(liar.call('report_payment', { ...tip, log_index: 5 }), /409 You already reported that transfer/);
    return id as string;
  }));
  while (busy.asked() < lies.length) await new Promise((r) => setTimeout(r, 10));
  process.env.UTOPIA_RPC_SOLANA_DEVNET = sol.rpc;
  const { payment } = await report(c.id, 'SOL', '0.05', tx2);
  assert.deepEqual([(await settled(sq, payment.id)).status, (await settled(sq, payment.id)).log_index], ['final', 1]);
  for (const id of lies) assert.match((await settled(sq, id)).detail!, /didn’t come from the payer’s proven address/);
});

const claim = (txRef: string, from: string, to: string, over: Partial<Claim> = {}): Claim => ({ txRef, logIndex: 0, asset: 'USDC', amount: 1_000_000n, from: [from], to: [to], since: new Date(), ...over });
const read = (c: Claim) => verifyTransfer(findNetwork(NET)!, c);
async function no(c: Claim, why: RegExp): Promise<void> {
  const v = await read(c);
  assert.equal(v.state, 'failed', JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x)));
  assert.match(v.state === 'failed' ? v.reason : '', why);
}

test('only the exact payment counts: its coin, amount, both sides and time', { skip: noSolana }, async () => {
  const a = funded(), b = funded(0n), other = funded(), fake = sol.mint();
  for (const k of [a, b]) sol.fund(k.address, 10n ** 9n, { [fake]: 5_000_000n });
  const pays = (amount = 1_000_000n, from = a, to = b, mint = USDC, plain = false) => sol.token(mint, from.address, to.address, amount, plain);
  const good = await sol.send([a], pays());
  assert.deepEqual({ ...(await read(claim(good, a.address, b.address))), block: 0n }, { state: 'final', confirmations: 1, block: 0n, logIndex: 2, from: a.address, to: b.address });
  assert.equal((await read(claim(await sol.send([a], pays(1_000_000n, a, b, USDC, true)), a.address, b.address))).state, 'final', 'a transfer that doesn’t name its token');
  assert.equal((await read({ ...claim(good, 'nobody', 'nobody'), from: [other.address, a.address], to: [other.address, b.address] })).from, a.address, 'any of their proven addresses');

  await no(claim(await sol.send([a], pays(1_000_000n, a, b, fake)), a.address, b.address), /no transfer of the official USDC contract/);
  await no(claim(await sol.send([a], pays(999_999n)), a.address, b.address), /by 999999 base units, not 1000000/);
  await no(claim(await sol.send([a], pays(1_000_000n, a, other)), a.address, b.address), /nothing in it reached the payee’s proven address/);
  await no(claim(await sol.send([other], pays(1_000_000n, other)), a.address, b.address), /didn’t come from the payer’s proven address/);
  await no(claim(await sol.send([a, b], pays(), pays(1_000_000n, b, a)), a.address, b.address), /nothing in it reached/); // there and back at once
  await no(claim(await sol.send([a], pays(10n ** 12n)), a.address, b.address), /failed on its network/);
  await no(claim(good, a.address, b.address, { since: new Date(Date.now() + 3_600_000) }), /older than what it should pay for/);
  await no(claim(good, a.address, a.address), /by -1000000 base units/);
  await no(claim(good, a.address, b.address, { asset: 'USDT' }), /USDT is not on/);
  await no(claim(good, a.address, b.address, { asset: 'SOL', amount: 5_000n }), /nothing in it reached/);
});

const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);
/** Gives a token account to somebody else. */
const give = (account: string, owner: Key, to: Key): Instruction => ({ program: TOKEN, accounts: [{ address: account, writes: true }, { address: owner.address, signs: true }], data: new Uint8Array([6, 2, 1, ...base58.decode(to.address)]) });
/** Opens one more account for USDC in somebody's name, at an address that has a key. */
const open = (payer: Key, at: Key, owner: Key): Instruction[] => [
  { program: '1'.repeat(32), accounts: [{ address: payer.address, signs: true, writes: true }, { address: at.address, signs: true, writes: true }], data: new Uint8Array([0, 0, 0, 0, ...u64(2_039_280n), ...u64(165n), ...base58.decode(TOKEN)]) },
  { program: TOKEN, accounts: [{ address: at.address, writes: true }, { address: USDC }], data: new Uint8Array([18, ...base58.decode(owner.address)]) },
];
/** Pays 1 USDC straight into an account, as some wallets do when they are given one as if it were a person's address. */
const into = (from: Key, at: Key): Instruction => ({ program: TOKEN, accounts: [{ address: sol.account(from.address, USDC), writes: true }, { address: USDC }, { address: at.address, writes: true }, { address: from.address, signs: true }], data: new Uint8Array([12, ...u64(1_000_000n), 6]) });

test('what arrives where wallets pay somebody is theirs, whoever holds that account now, and nothing else is', { skip: noSolana }, async () => {
  const a = funded(), b = funded(0n), another = funded(0n), box = newKey(), extra = newKey();
  const pay = sol.token(USDC, a.address, b.address, 1_000_000n);
  // An extra account in the payee's name, which their wallet may never show them.
  await no(claim(await sol.send([a, extra], ...open(a, extra, b), into(a, extra)), a.address, b.address), /nothing in it reached the payee’s proven address/);
  assert.equal((await read(claim(await sol.send([a], into(a, extra), pay), a.address, b.address))).state, 'final', 'nor does it get in the way');
  // A payee can give their account to another of their keys, take the money there and say they weren't paid.
  await sol.send([b], give(sol.account(b.address, USDC), b, another));
  assert.equal((await read(claim(await sol.send([a], pay), a.address, b.address))).state, 'final');
  // Or prove an address that is itself a token account.
  await sol.send([another, box], ...open(another, box, another));
  assert.equal((await read(claim(await sol.send([a], into(a, box)), a.address, box.address))).state, 'final');
});

test('when others’ money moves in the same transaction, it doesn’t say who paid', { skip: noSolana }, async () => {
  const a = funded(), own = funded(0n), c = funded(), b = funded(0n), relay = funded();
  // One moves money between their own wallets while somebody else, who signs too, pays the payee.
  const coins = await sol.send([a, c], sol.token(USDC, a.address, own.address, 1_000_000n), sol.token(USDC, c.address, b.address, 1_000_000n));
  const lamports = await sol.send([a, c], sol.sol(a.address, own.address, 5_000_000n), sol.sol(c.address, b.address, 5_000_000n)), inSol = { asset: 'SOL', amount: 5_000_000n };
  for (const who of [a, c]) {
    await no(claim(coins, who.address, b.address), /Somebody else’s money moved in that transaction too/);
    await no(claim(lamports, who.address, b.address, inSol), /Somebody else’s money moved in that transaction too/);
  }
  // Somebody else can pay the network's fee, and the payer can pay others too.
  assert.equal((await read(claim(await sol.send([relay, a], sol.sol(a.address, b.address, 5_000_000n), sol.sol(a.address, own.address, 1_000_000n)), a.address, b.address, inSol))).state, 'final');
  assert.equal((await read(claim(await sol.send([relay, a], sol.token(USDC, a.address, b.address, 1_000_000n), sol.token(USDC, a.address, own.address, 7n)), a.address, b.address))).state, 'final');
});

/** A provider that answers as told, and passes on what it is not told about. It closes with its test. */
async function provider(t: TestContext, answers: Record<string, string | number>): Promise<{ url: string; asked: () => number }> {
  let asked = 0;
  const server: Server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const answer = answers[(JSON.parse(body) as { method: string }).method];
    asked++;
    if (typeof answer === 'number') return void res.writeHead(answer).end('busy');
    res.writeHead(200, { 'content-type': 'application/json' }).end(answer !== undefined ? `{"jsonrpc":"2.0","id":1,${answer}}` : await (await fetch(sol.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    process.env.UTOPIA_RPC_SOLANA_DEVNET = sol.rpc;
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked: () => asked };
}

test('two providers must agree, and a spare stands in for one that is silent or has forgotten', { skip: noSolana }, async (t) => {
  const a = funded(), b = funded(0n), c = claim(await sol.send([a], sol.token(USDC, a.address, b.address, 1_000_000n)), a.address, b.address);
  const broke = claim(await sol.send([a], sol.token(USDC, a.address, b.address, 10n ** 12n)), a.address, b.address);
  const real = await provider(t, {}), forgot = await provider(t, { getTransaction: '"result":null', getSignatureStatuses: '"result":{"value":[null]}' });
  const busy = await provider(t, { getTransaction: 429 }), refuses = await provider(t, { getTransaction: '"error":{"code":-32015,"message":"no"}' }), early = await provider(t, { getTransaction: '"result":null' });
  const says = async (what: Claim, ...on: { url: string }[]) => {
    process.env.UTOPIA_RPC_SOLANA_DEVNET = on.map((x) => x.url).join();
    return (await read(what)).state;
  };
  assert.equal(await says(c, real, real), 'final');
  assert.equal(await says(c, real, forgot), 'pending', 'one alone is not enough');
  assert.equal(await says(c, busy, real), 'pending');
  for (const bad of [forgot, busy, refuses]) {
    assert.equal(await says(c, real, bad, real), 'final');
    assert.equal(await says(c, bad, real, real), 'final');
    assert.equal(await says(c, real, bad, bad), 'pending');
    assert.equal(await says(c, bad, bad, real), bad === forgot ? 'missing' : 'pending', 'two that know nothing outvote one');
  }
  assert.equal(await says(broke, real, forgot, real), 'failed');
  assert.equal(await says(broke, real, forgot), 'pending');
  assert.equal(await says(c, busy, refuses), 'unknown');
  for (const order of [[busy, forgot, forgot], [forgot, busy, forgot]]) assert.equal(await says(c, ...order), 'unknown', 'the silent one may be the only one that remembers it');
  assert.equal(await says(c, early, early), 'pending', 'it exists, and isn’t final yet');
  const before = forgot.asked();
  assert.equal(await says(c, real, real, forgot), 'final');
  assert.equal(forgot.asked(), before, 'the spare rests while the first two agree');
});

test('odd answers: another signature of the transaction, no time yet, and balances past what a number holds', { skip: noSolana }, async (t) => {
  const [a, b] = [newKey(), newKey()], [first, second] = [a, b].map((k) => base58.encode(k.sign('both signed')));
  const tx = (time: string) => `"result":{"slot":9,${time}"transaction":{"signatures":["${first}","${second}"],"message":{"accountKeys":[{"pubkey":"${a.address}"},{"pubkey":"${b.address}"}]}},"meta":{"err":null,"fee":5000,"preBalances":[9007199254745994,9007199254740993],"postBalances":[9007199254740993,9007199254740994],"preTokenBalances":[],"postTokenBalances":[]}}`;
  const now = Math.floor(Date.now() / 1000), says = await provider(t, { getTransaction: tx(`"blockTime":${now},`) }), late = await Promise.all(['"blockTime":null,', ''].map((x) => provider(t, { getTransaction: tx(x) })));
  process.env.UTOPIA_RPC_SOLANA_DEVNET = says.url;
  const one = (txRef: string) => read(claim(txRef, a.address, b.address, { asset: 'SOL', amount: 1n }));
  assert.equal((await one(first!)).state, 'final', 'one lamport more, exactly');
  const v = await one(second!);
  assert.match(v.state === 'failed' ? v.reason : '', /another signature/);
  for (const p of late) {
    process.env.UTOPIA_RPC_SOLANA_DEVNET = p.url;
    assert.equal((await one(first!)).state, 'unknown');
  }
});
