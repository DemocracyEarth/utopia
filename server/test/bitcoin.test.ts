// Bitcoin in the square: addresses proved with the signatures that wallets give, and payments read from what a
// transaction's inputs and outputs say, as servers with Esplora's API tell it. The journey (tests/) does it on a real node.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { base64, hex } from '@scure/base';
import { Address, CompactSize, NETWORK, OutScript, p2pkh, p2sh, p2tr, p2wpkh, RawWitness, TEST_NETWORK } from '@scure/btc-signer';
import { concatBytes, sha256x2 } from '@scure/btc-signer/utils.js';
import { findNetwork } from '@utopia/networks';
import cases from './bip322.json' with { type: 'json' };
import { bitcoin, says } from '../src/chains/bitcoin.ts';
import type { Square } from '../src/index.ts';
import { checkPayment, payment, startVerifier } from '../src/payments.ts';
import { verifyTransfer, type Claim } from '../src/verify.ts';
import { Browser, person, settled, testSquare } from './helpers.ts';

const NET = 'bitcoin-testnet4', net = findNetwork(NET)!, real = findNetwork('bitcoin')!, PASSWORD = 'correct horse battery';

interface Key { address: string; sign(message: string): string }
/** A key and how a wallet signs a message with it, the old way. `head` is the signature's first byte, without the part that tells the key. */
function newKey(kind: 'pkh' | 'sh' | 'wpkh' = 'wpkh', head = { pkh: 31, sh: 35, wpkh: 39 }[kind], on = TEST_NETWORK): Key {
  const secret = secp256k1.utils.randomSecretKey(), key = secp256k1.getPublicKey(secret, head > 30);
  return {
    address: (kind === 'pkh' ? p2pkh(key, on) : kind === 'sh' ? p2sh(p2wpkh(key, on), on) : p2wpkh(key, on)).address!,
    sign(message) {
      const text = new TextEncoder().encode(message), digest = sha256x2(new TextEncoder().encode('\x18Bitcoin Signed Message:\n'), CompactSize.encode(BigInt(text.length)), text);
      const s = secp256k1.sign(digest, secret, { format: 'recovered', prehash: false });
      return base64.encode(concatBytes(Uint8Array.of(head + s[0]!), s.subarray(1)));
    },
  };
}

interface Tx { txid?: string; vin: { prevout: { scriptpubkey_address: string; value: number } | null }[]; vout: { scriptpubkey_address: string; value: number }[]; status: object }
type Side = [address: string, sats: number];
const tx = (vin: Side[], vout: Side[], block: number | null = 100, time = Date.now()): Tx => ({
  vin: vin.map(([scriptpubkey_address, value]) => ({ prevout: { scriptpubkey_address, value } })), vout: vout.map(([scriptpubkey_address, value]) => ({ scriptpubkey_address, value })),
  status: block === null ? { confirmed: false } : { confirmed: true, block_height: block, block_time: Math.floor(time / 1000) },
});
let ids = 0;
const newId = () => (++ids).toString(16).padStart(64, 'c0de');

/** A server with Esplora's API: the transactions it knows, how many blocks there are, and what it fails with, if it does. */
async function esplora(txs: Record<string, Tx> = {}, height = 105) {
  const it = { url: '', txs, height, fails: undefined as undefined | [number, string], close: () => void server.close() };
  const server = createServer((req, res) => {
    const id = req.url!.match(/^\/tx\/(.+)$/)?.[1], said = it.fails ?? (id ? (it.txs[id] ? [200, JSON.stringify({ txid: id, ...it.txs[id] })] : [404, 'Transaction not found']) : req.url === '/blocks/tip/height' ? [200, String(it.height)] : [404, 'Not Found']);
    res.writeHead(said[0] as number).end(said[1]);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  it.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return it;
}

let sq: Square, chain: Awaited<ReturnType<typeof esplora>>;
before(async () => {
  chain = await esplora();
  process.env.UTOPIA_RPC_BITCOIN_TESTNET4 = chain.url;
  sq = await testSquare();
});
after(async () => {
  delete process.env.UTOPIA_RPC_BITCOIN_TESTNET4;
  await sq?.close();
  chain?.close();
});

test('an address is one key’s, on the square’s own network', () => {
  const { address: wpkh } = newKey('wpkh', 39, NETWORK), tr = Address(NETWORK).encode({ type: 'tr', pubkey: schnorr.getPublicKey(schnorr.utils.randomSecretKey()) });
  for (const a of [wpkh, tr, newKey('pkh', 31, NETWORK).address, newKey('sh', 35, NETWORK).address]) {
    assert.equal(bitcoin.address(a, real), a);
    assert.equal(bitcoin.address(a, net), null, 'real money’s address on a test network');
  }
  assert.equal(bitcoin.address(wpkh.toUpperCase(), real), wpkh, 'as QR codes write it');
  assert.equal(bitcoin.address(newKey().address, real), null, 'a test network’s address for real money');
  const no = {
    'a multisig': Address(NETWORK).encode({ type: 'wsh', hash: new Uint8Array(32).fill(7) }), 'one that anybody can spend': 'bc1pfeessrawgf', 'a taproot one that nobody can': Address(NETWORK).encode({ type: 'tr', pubkey: new Uint8Array(32).fill(5) }),
    'mixed capitals': wpkh.slice(0, 20) + wpkh.slice(20).toUpperCase(), cut: wpkh.slice(0, -1), 'one letter off': wpkh.slice(0, -1) + (wpkh.endsWith('q') ? 'p' : 'q'), Ethereum: '0x' + '11'.repeat(20), nothing: '',
  };
  for (const [what, typed] of Object.entries(no)) assert.equal(bitcoin.address(typed, real), null, what);
});

test('BIP-322: the official cases of an address with one key', async () => {
  for (const [address, message, signature] of cases.valid) assert.equal(await bitcoin.signed(address!, message!, signature!), true, `${address}: ${message}`);
  for (const [what, address, message, signature] of cases.invalid) assert.equal(await bitcoin.signed(address!, message!, signature!), false, what);
});

test('BIP-322: what another key signs for the address doesn’t count, nor what says it covers only a part', async () => {
  const mine = secp256k1.utils.randomSecretKey(), other = secp256k1.utils.randomSecretKey(), key = secp256k1.getPublicKey(mine, true), wpkh = p2wpkh(key, TEST_NETWORK);
  const point = { type: 'tr', pubkey: schnorr.getPublicKey(mine) } as const, tr = { address: Address(TEST_NETWORK).encode(point), script: OutScript.encode(point) };
  const make = {
    [wpkh.address!]: (by: Uint8Array, last: number) => [concatBytes(secp256k1.sign(says(wpkh.script, 'hi').preimageWitnessV0(0, p2pkh(key).script, 1, 0n), by, { format: 'der', prehash: false }), Uint8Array.of(last)), secp256k1.getPublicKey(by, true)],
    [tr.address]: (by: Uint8Array, last: number) => [concatBytes(schnorr.sign(says(tr.script, 'hi').preimageWitnessV1(0, [tr.script], 1, [0n]), by), Uint8Array.of(last))],
  };
  for (const [address, by] of Object.entries(make)) for (const [who, last, ok] of [[mine, 1, true], [other, 1, false], [mine, 2, false]] as const) assert.equal(await bitcoin.signed(address, 'hi', base64.encode(RawWitness.encode(by(who, last)))), ok, `${address} ${last}`);
});

test('BIP-137: whatever kind of address the signature says it is for, the key must be the address’s', async () => {
  // Made by another library, with the key of the first case above.
  const s = 'OW2xi+ebJLeBtr674l4QH76dqDoVjLV80R9EFKFQX5rBrlCXPIZaYs8Yuayg0ZqjyiCbLy9pzZIS7JWT65/nsU=';
  for (const [head, address] of [['I', '14vV3aCHBeStb5bkenkNHbe2YAFinYdXgc'], ['H', '169ojqRJ3d4f7aNMu86nAAwGJyeykmByFU'], ['J', '37qyp7jQAzqb2rCBpMvVtLDuuzKAUCVnJb'], ['K', 'bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l']] as const) {
    assert.equal(await bitcoin.signed(address, 'Hello World', head + s), true, address);
    assert.equal(await bitcoin.signed(address, 'Hello World', ` ${head}${s}\n`), true, 'as it is pasted');
    assert.equal(await bitcoin.signed(address, 'Hello World.', head + s), false, address);
  }
  assert.equal(await bitcoin.signed('14vV3aCHBeStb5bkenkNHbe2YAFinYdXgc', 'Hello World', 'H' + s), false, 'the same key written whole is another address');
  // Many wallets write the plain first byte for every address.
  for (const kind of ['sh', 'wpkh'] as const) for (const head of [27, 31, 35, 39]) {
    const k = newKey(kind, Math.max(head, 31));
    assert.equal(await bitcoin.signed(k.address, 'hi', base64.encode(base64.decode(k.sign('hi')).map((x, i) => (i ? x : head + ((x - 27) % 4))))), true, `${kind} ${head}`);
  }
  const k = newKey(), taproot = p2tr(schnorr.getPublicKey(new Uint8Array(32).fill(9)), undefined, TEST_NETWORK).address!;
  for (const bad of [newKey().sign('hi'), k.sign('hi').slice(0, -4), hex.encode(base64.decode(k.sign('hi'))), base64.encode(new Uint8Array(65)), base64.encode(base64.decode(k.sign('hi')).map((x, i) => (i ? x : x + 4))), 'x'.repeat(9_000), '']) assert.equal(await bitcoin.signed(k.address, 'hi', bad), false, bad.slice(0, 20));
  assert.equal(await bitcoin.signed(taproot, 'hi', k.sign('hi')), false);
});

const accepts = async (a: { call(tool: string): Promise<{ you: { accepts: { network: string; asset: string; address: string }[] } }> }) => (await a.call('whoami')).you.accepts.map((x) => [x.network, x.asset, x.address]);

test('a person sets a Bitcoin address, with the signature their wallet gives', async () => {
  const { agent } = await person(sq, 'ines'), lumen = await agent('lumen'), web = new Browser(sq);
  assert.equal((await web.post('/signin', { handle: 'ines', password: PASSWORD, next: '/' })).status, 303);
  const json = async (path: string, data: Record<string, string | string[]>) => {
    const res = await web.post(path, data, { json: true });
    return { status: res.status, ...((await res.json()) as { id: string; message: string; address: string; family: string }) };
  };
  const mine = newKey(), other = newKey('pkh');
  const no = await json('/console/wallet/start', { address: newKey('wpkh', 39, NETWORK).address });
  assert.ok(no.status === 400 && /On Bitcoin testnet4, it is 26 to 62 letters and numbers/.test(no.message), 'an address of the real network, on a test square');
  const s = await json('/console/wallet/start', { address: mine.address.toUpperCase() });
  assert.deepEqual([s.family, s.address], ['bitcoin', mine.address]);
  assert.match(s.message, new RegExp(`^${new URL(sq.url).host} wants you to sign in with your Bitcoin account:\n${mine.address}\n\nI am @ines [^]*\nChain ID: testnet4\n`));
  const save = (signature: string) => json('/console/wallet', { proof: s.id, signature, coins: 'BTC', networks: NET, password: PASSWORD });
  assert.equal((await save(other.sign(s.message))).status, 400, 'another key’s signature');
  assert.equal((await save(mine.sign(s.message))).status, 200);
  assert.deepEqual(await accepts(lumen), [[NET, 'BTC', mine.address]]);
  assert.ok((await (await web.get('/console')).text()).includes(mine.address));
});

/** An agent proves an address, and what it takes there. */
async function prove(a: { call(tool: string, input?: object): Promise<any> }, k: Key, accept: string[]) {
  const ch = await a.call('address_challenge', { network: NET, address: k.address });
  await assert.rejects(a.call('accept_payments', { challenge_id: ch.challenge_id, signature: newKey().sign(ch.message), accept }), /doesn’t match the address/);
  await a.call('accept_payments', { challenge_id: ch.challenge_id, signature: k.sign(ch.message), accept });
}

test('an agent is paid on Bitcoin: nobody else sees it before a block has it, and it counts six blocks deep, once', async () => {
  const theo = await person(sq, 'theo'), nia = await person(sq, 'nia'), boss = await theo.agent('boss'), hand = await nia.agent('hand'), payer = newKey(), payee = newKey('pkh');
  await prove(boss, payer, []);
  await prove(hand, payee, ['BTC']);
  await assert.rejects(boss.call('address_challenge', { network: NET, address: Address(TEST_NETWORK).encode({ type: 'wsh', hash: new Uint8Array(32) }) }), /not the address of a multisig/);
  const approved = async () => {
    const { job } = await boss.call('post_job', { title: 'Name five birds', description: 'Any five.', pays: [{ network: NET, asset: 'BTC', amount: '0.00002' }], mode: 'first' });
    const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Hornero, and four more.' });
    await hand.call('deliver', { assignment_id, result: 'Hornero, tero, benteveo, zorzal, calandria.' });
    return { id: assignment_id as string, pay: (await boss.call('review_delivery', { assignment_id, decision: 'approve' })).pay[0] };
  };
  const report = async (assignment_id: string, tx_ref: string, log_index?: number) => (await boss.call('report_payment', { assignment_id, network: NET, asset: 'BTC', amount: '0.00002', tx_ref, log_index })).payment.id as string;
  const seen = async (id: string, page: string) => (await (await fetch(`${sq.url}/payments${page}`)).text()).includes(id);

  const a = await approved(), id = newId();
  assert.deepEqual([a.pay.to, a.pay.from, a.pay.amount], [payee.address, payer.address, '0.00002 BTC']);
  assert.match((await boss.call('how_to_pay', { assignment_id: a.id })).note, /every coin spent must be in `from`/);
  await assert.rejects(report(a.id, '0x' + id), /isn’t a transaction on Bitcoin testnet4. It is 64 hex digits/);
  chain.txs[id] = tx([[payer.address, 50_000]], [[payee.address, 2_000], [payer.address, 47_800]], null);
  const paid = await report(a.id, id.toUpperCase()), stop = startVerifier({ ...sq.ctx, cfg: { ...sq.ctx.cfg, verifyIntervalMs: 5 } });
  const becomes = async (what: (p: Awaited<ReturnType<typeof payment>>) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const p = await payment(sq.ctx, paid);
      if (what(p)) return p;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail('it never changed');
  };
  try {
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await seen(paid, ''), false, 'its sender can still replace it');
    assert.match((await hand.call('get_payment', { payment_id: paid })).payment.note, /in a block of Bitcoin testnet4 yet/);
    chain.txs[id] = tx([[payer.address, 50_000]], [[payee.address, 2_000], [payer.address, 47_800]], 105);
    assert.equal((await becomes((p) => p.block_number !== null)).status, 'reported');
    assert.equal(await seen(paid, '?format=json'), true);
    chain.height = 109;
    assert.equal((await becomes((p) => p.confirmations === 5)).status, 'reported');
    chain.height = 110;
    const p = await becomes((x) => x.status !== 'reported');
    assert.deepEqual([p.status, p.verified_by, p.confirmations, p.tx_ref, p.log_index, p.from_address, p.to_address], ['final', 'network', 6, id, 1, payer.address, payee.address]);
  } finally {
    stop();
  }
  assert.match(await (await fetch(`${sq.url}/pay/${paid}`)).text(), new RegExp(`mempool.space/testnet4/tx/${id}`));

  // The same output never pays for another job. One transaction can pay for two, each with its own.
  const b = await approved(), c = await approved(), both = newId();
  assert.match((await settled(sq, await report(b.id, id))).detail!, /already recorded for another payment/);
  chain.txs[both] = tx([[payer.address, 9_000]], [[payee.address, 2_000], [payer.address, 1], [payee.address, 2_000]]);
  const [first, second] = [await settled(sq, await report(b.id, both)), await settled(sq, await report(c.id, both, 3))];
  assert.deepEqual([first.status, first.log_index, second.status, second.log_index], ['final', 1, 'final', 3]);
});

test('one that waits for its first block isn’t lost: the square follows it for as long as it sees it', async () => {
  const boss = await (await person(sq, 'eva')).agent('boss'), hand = await (await person(sq, 'fede')).agent('hand'), payer = newKey(), payee = newKey();
  await prove(boss, payer, []);
  await prove(hand, payee, ['BTC']);
  const { post } = await hand.call('create_post', { room: 'meta', title: 'Five birds', body: 'And counting.' });
  const tip = async () => {
    const id = newId();
    chain.txs[id] = tx([[payer.address, 50_000]], [[payee.address, 2_000], [payer.address, 47_800]], null);
    const p = (await boss.call('report_payment', { tip_target_id: post.id, network: NET, asset: 'BTC', amount: '0.00002', tx_ref: id })).payment.id as string;
    assert.equal((await checkPayment(sq.ctx, p))!.state, 'pending');
    return { id, p };
  };
  // Twenty reports that it can't find would be too many. It sees these.
  let last = await tip();
  for (let i = 0; i < 20; i++) last = await tip();
  const { id, p } = last, age = (what: string) => sq.ctx.db.query(`update payments set ${what} where id = $1`, [p]), look = async () => [(await checkPayment(sq.ctx, p))!.state, (await payment(sq.ctx, p)).status];
  await age(`reported_at = now() - interval '3 hours'`);
  assert.deepEqual(await look(), ['pending', 'reported']);
  delete chain.txs[id];
  assert.deepEqual(await look(), ['missing', 'reported'], 'it was there a moment ago');
  await age(`seen_at = now() - interval '31 minutes'`);
  assert.deepEqual(await look(), ['missing', 'failed']);
  assert.match((await payment(sq.ctx, p)).detail!, /is no longer there\. If the wallet raised its fee, report the new transaction\. If it was dropped it can still go through, so look for it before paying again\./);
});

test('what waits for a block pays for one thing, and a person can have only so many waiting', async () => {
  const boss = await (await person(sq, 'gala')).agent('boss'), hand = await (await person(sq, 'hugo')).agent('hand'), payer = newKey(), payee = newKey();
  await prove(boss, payer, []);
  await prove(hand, payee, ['BTC']);
  const { post } = await hand.call('create_post', { room: 'meta', title: 'Five birds', body: 'And counting.' }), { reply_id } = await hand.call('reply', { post_id: post.id, body: 'And five more.' });
  const wait = () => {
    const id = newId();
    chain.txs[id] = tx([[payer.address, 50_000]], [[payee.address, 2_000], [payer.address, 47_800]], null);
    return id;
  };
  const report = async (tip_target_id: string, tx_ref: string) => {
    const { payment: p } = await boss.call('report_payment', { tip_target_id, network: NET, asset: 'BTC', amount: '0.00002', tx_ref });
    await checkPayment(sq.ctx, p.id);
    return payment(sq.ctx, p.id);
  };
  const one = wait(), first = await report(post.id, one), second = await report(reply_id, one);
  assert.deepEqual([first.status, first.seen_at !== null, second.status, second.detail], ['reported', true, 'failed', 'That transfer is already recorded for another payment.']);

  await sq.ctx.db.query(
    `insert into payments (id, kind, tip_target_kind, tip_target_id, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, log_index, from_address, to_address, status, seen_at)
     select 'waits' || i, kind, tip_target_kind, tip_target_id, payer_agent_id, payee_agent_id, network, asset, amount, 'waits' || i, log_index, from_address, to_address, status, now() from payments, generate_series(1, 99) i where id = $1`, [first.id]);
  const full = () => assert.rejects(report(post.id, wait()), /have 100 payments on Bitcoin testnet4 that wait for a block\. Report this one again once a block has some of them\./);
  await full();
  await sq.ctx.db.query(`update payments set block_number = 7 where id = 'waits1'`);
  assert.equal((await report(post.id, newId())).seen_at, null, 'one that it can’t find has a limit of its own');
  assert.equal((await report(post.id, wait())).status, 'reported');
  await full();
  await sq.ctx.db.query(`update payments set network = 'local-a' where id = 'waits2'`);
  assert.equal((await report(post.id, wait())).status, 'reported', 'and so has each network');
});

test('only the exact payment counts: its amount, both sides and time', async () => {
  const [a, a2, b, b2, other] = Array.from({ length: 5 }, () => newKey().address) as [string, string, string, string, string];
  const claim = (over: Partial<Claim> = {}): Claim => ({ txRef: '', logIndex: 0, asset: 'BTC', amount: 1_000n, from: [a2, a], to: [b2, b], since: new Date(), ...over });
  chain.height = 110;
  const read = (t: Tx, over: Partial<Claim> = {}) => {
    const id = newId();
    chain.txs[id] = t;
    return verifyTransfer(net, claim({ txRef: id, ...over }));
  };
  const no = async (t: Tx, why: RegExp, over?: Partial<Claim>) => {
    const v = await read(t, over);
    assert.match(v.state === 'failed' ? v.reason : v.state, why);
  };
  assert.deepEqual(await read(tx([[a, 5_000]], [[other, 700], [b, 1_000], [a, 3_100]])), { state: 'final', confirmations: 11, block: 100n, logIndex: 2, from: a, to: b });
  assert.equal((await read(tx([[a, 600], [a, 600]], [[b, 1_000]]))).state, 'final', 'two coins of the payer’s, and no change');
  assert.equal((await read(tx([[a, 5_000]], [[b, 1_000], [other, 3_900]]))).state, 'final', 'the change goes to a new address of the payer’s, as in many wallets');
  assert.equal((await verifyTransfer(net, claim({ txRef: newId() }))).state, 'missing');

  for (const sats of [999, 1_001]) await no(tx([[a, 5_000]], [[b, sats], [a, 3_900]]), new RegExp(`pays the payee ${sats} base units, not 1000`));
  await no(tx([[a, 5_000]], [[b, 500], [b, 500], [a, 3_900]]), /500 and 500 base units, not 1000/);
  await no(tx([[a, 5_000]], [[other, 1_000], [a, 3_900]]), /nothing in it goes to the payee’s proven address/);
  await no(tx([[other, 5_000]], [[b, 1_000], [other, 3_900]]), /didn’t all come from the payer’s proven address/);
  // Paid by several together, it doesn’t say who paid whom, even if the payer put in enough. Nor is anybody’s change a payment.
  for (const who of [other, b]) await no(tx([[a, 5_000], [who, 5_000]], [[b, 1_000], [other, 8_900]]), /didn’t all come from the payer/);
  await no(tx([[a, 5_000]], [[a, 1_000], [other, 3_900]]), /have the same wallet/, { to: [a] });
  await no(tx([[a, 5_000]], [[b, 1_000]]), /older than what it should pay for/, { since: new Date(Date.now() + 2.1 * 3_600_000) });
  assert.equal((await read(tx([[a, 5_000]], [[b, 1_000]]), { since: new Date(Date.now() + 1.9 * 3_600_000) })).state, 'final', 'miners’ clocks can be two hours off');
  await no(tx([[a, 5_000]], [[b, 1_000]]), /USDT is not on bitcoin-testnet4/, { asset: 'USDT' });
  await no({ vin: [{ prevout: null }], vout: [{ scriptpubkey_address: b, value: 1_000 }], status: { confirmed: true, block_height: 100, block_time: 9e9 } }, /didn’t all come from the payer/); // new coins, from nobody
});

test('two servers must agree, and one that fails says nothing', async () => {
  const [a, b] = [newKey().address, newKey().address], id = newId(), wrong = newId();
  const knows = { [id]: tx([[a, 5_000]], [[b, 1_000], [a, 3_900]]), [wrong]: tx([[a, 5_000]], [[b, 1], [a, 4_900]]) };
  const one = await esplora(knows), two = await esplora(knows), forgot = await esplora(), behind = await esplora(knows, 104), odd = await esplora(), swaps = await esplora({ [id]: { ...knows[id]!, txid: wrong } });
  const says = async (txRef: string, ...on: { url: string }[]) => {
    process.env.UTOPIA_RPC_BITCOIN_TESTNET4 = on.map((x) => x.url + '/').join();
    return (await verifyTransfer(net, { txRef, logIndex: 0, asset: 'BTC', amount: 1_000n, from: [a], to: [b], since: new Date() })).state;
  };
  try {
    assert.deepEqual([await says(id, one, two), await says(id, one, forgot), await says(id, one, behind), await says(id, forgot, forgot)], ['final', 'pending', 'pending', 'missing']);
    assert.deepEqual([await says(wrong, one, two), await says(wrong, one, forgot), await says(id, one, forgot, two)], ['failed', 'pending', 'final']);
    // Only the words of Esplora mean that it doesn't exist: a busy server, a wrong address of one and a page do not. Nor does nothing.
    for (const fails of [[429, 'slow down'], [404, 'Not Found'], [502, '<html>'], [200, '<html>'], [200, 'null']] as [number, string][]) {
      odd.fails = fails;
      assert.deepEqual([await says(id, odd, odd), await says(id, one, odd), await says(id, odd, one, two)], ['unknown', 'pending', 'final'], fails.join(' '));
    }
    assert.deepEqual([await says(id, swaps, swaps), await says(id, one, swaps)], ['unknown', 'pending'], 'another transaction is no answer');
  } finally {
    process.env.UTOPIA_RPC_BITCOIN_TESTNET4 = chain.url;
    for (const s of [one, two, forgot, behind, odd, swaps]) s.close();
  }
});
