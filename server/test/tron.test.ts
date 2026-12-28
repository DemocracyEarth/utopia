// Tron in the square: addresses proved with the signatures that its wallets give, and payments read from what its nodes
// say of a transaction. The journey (tests/) does it on a real node.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TronWeb, Trx, utils } from 'tronweb';
import { privateKeyToAccount } from 'viem/accounts';
import { assetOn, findNetwork } from '@utopia/networks';
import { tron } from '../src/chains/tron.ts';
import type { Square } from '../src/index.ts';
import { payment, startVerifier } from '../src/payments.ts';
import { verifyTransfer, type Claim } from '../src/verify.ts';
import { Browser, person, settled, testSquare } from './helpers.ts';

const NET = 'tron-nile', net = findNetwork(NET)!, USDT = assetOn(NET, 'USDT').contract!, PASSWORD = 'correct horse battery';

/** A key, and how Tron's wallets sign a message with it: TronWeb is the library they all carry. */
function newKey() {
  const { privateKey, address } = utils.accounts.generateAccount();
  return { address: address.base58, sign: (message: string) => Trx.signMessageV2(message, privateKey.replace(/^0x/, '')) };
}

const bytes = (address: string) => TronWeb.address.toHex(address).slice(2).toLowerCase(), word = (hex: string) => hex.padStart(64, '0');
type Move = [from: string, to: string, amount: bigint | number | string, contract?: string];
interface Said { info: Record<string, unknown>; tx?: Record<string, unknown> }
const block = (time: number, more: object) => ({ fee: 6_773_500, blockNumber: 100, blockTimeStamp: time, ...more });
const contract = (type: string, value: object) => ({ raw_data: { contract: [{ parameter: { value, type_url: `type.googleapis.com/protocol.${type}` }, type }] } });
/** A transaction that moved tokens, as Tron's nodes tell it: here, by calling some contract that moved them. */
const tokens = (moves: Move[], time = Date.now(), result = 'SUCCESS'): Said => ({
  info: block(time, {
    contract_address: '41' + bytes(USDT), receipt: { energy_usage_total: 64_285, result }, ...(result === 'SUCCESS' ? {} : { result: 'FAILED' }),
    log: moves.map(([from, to, amount, of = USDT]) => ({ address: bytes(of), topics: ['ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', word(bytes(from)), word(bytes(to))], data: word(BigInt(amount).toString(16)) })),
  }),
  tx: contract('TriggerSmartContract', { owner_address: '41' + bytes(moves[0]?.[0] ?? USDT), contract_address: '41' + bytes(USDT), data: '' }),
});
/** One that moved TRX. */
const trx = ([from, to, amount]: Move, time = Date.now()): Said => ({ info: block(time, { receipt: { net_usage: 268 } }), tx: contract('TransferContract', { owner_address: '41' + bytes(from), to_address: '41' + bytes(to), amount }) });
let ids = 0;
const newId = () => (++ids).toString(16).padStart(64, 'c0de');

/** A Tron node: the transactions it has, those that can still be undone, and what it answers instead, if it fails. */
async function node(txs: Record<string, Said> = {}, fresh: string[] = []) {
  const it = { url: '', txs, fresh: new Set(fresh), fails: undefined as undefined | [number, string], close: () => void server.close() };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const [, api, method] = req.url!.split('/'), id = (JSON.parse(body) as { value: string }).value, t = api === 'walletsolidity' && it.fresh.has(id) ? undefined : it.txs[id];
    const said = !t ? {} : method === 'gettransactioninfobyid' ? { id, ...t.info } : method === 'gettransactionbyid' ? t.tx && { ...t.tx, txID: id } : { Error: 'no such method' };
    // Nodes write an amount as a plain number, however large.
    res.writeHead(it.fails?.[0] ?? 200, { 'content-type': 'application/json' }).end(it.fails?.[1] ?? JSON.stringify(said ?? {}).replace(/"amount":"(\d+)"/, '"amount":$1') + '\n');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  it.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return it;
}

let sq: Square, chain: Awaited<ReturnType<typeof node>>;
before(async () => {
  chain = await node();
  process.env.UTOPIA_RPC_TRON_NILE = chain.url;
  sq = await testSquare();
});
after(async () => {
  delete process.env.UTOPIA_RPC_TRON_NILE;
  await sq?.close();
  chain?.close();
});

test('an address and a transaction have one way to be written', () => {
  const { address } = newKey();
  for (const a of [address, USDT, assetOn('tron', 'USDT').contract!]) assert.equal(tron.address(a, net), a);
  const no = {
    'one letter off': address.slice(0, -1) + (address.endsWith('a') ? 'b' : 'a'), cut: address.slice(0, -1), 'in lower case': address.toLowerCase(), 'in hex': '41' + bytes(address), Ethereum: '0x' + bytes(address),
    Bitcoin: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', Solana: 'So11111111111111111111111111111111111111112', 'without the T’s byte': TronWeb.address.fromHex('a0' + bytes(address)) as string, nothing: '',
    'a byte short': utils.crypto.getBase58CheckAddress([...Buffer.from('41' + bytes(address), 'hex')].slice(0, -1)), 'a byte long': utils.crypto.getBase58CheckAddress([...Buffer.from('41' + bytes(address) + '00', 'hex')]),
  };
  for (const [what, typed] of Object.entries(no)) assert.equal(tron.address(typed, net), null, what);
  const id = 'ab12'.repeat(16);
  for (const typed of [id, '0x' + id, id.toUpperCase()]) assert.equal(tron.txRef(typed), id, 'with two ways to write it, it could count twice');
  for (const typed of [id.slice(1), id + '0', '0x0x' + id.slice(4), 'g'.repeat(64), '']) assert.equal(tron.txRef(typed), null);
});

test('TIP-191: only the address’s key signs for it, and only the exact message', async () => {
  // Made by TronWeb with a key of thirty-two ones.
  const address = 'TCNkawTmcQgYSU8nP8cHswT1QPjharxJr7', s = '474f88774d2908282d6866a0c4fa60fc43c2220d3d7b9fbc40b231ba212c9d2809740d3255dfc68138240ba16f2155c52ff5ec2ae98489392c1edb7b7a478c24';
  for (const signature of [`0x${s}1b`, `${s}1b`, `0x${s}00`, ` 0x${s}1b\n`]) assert.equal(await tron.signed(address, 'Hello, ñandú', signature), true, signature);
  assert.equal(await tron.signed(address, 'Hello, nandu', `0x${s}1b`), false);
  assert.equal(await tron.signed(newKey().address, 'Hello, ñandú', `0x${s}1b`), false);
  const eth = await privateKeyToAccount(`0x${'01'.repeat(32)}`).signMessage({ message: 'Hello, ñandú' }); // the same key, for Ethereum
  for (const bad of [`0x${s}1c`, `0x${s}`, `0x${s}1b1b`, eth, '0x' + '0'.repeat(130), 'x'.repeat(9_000), '0x', '']) assert.equal(await tron.signed(address, 'Hello, ñandú', bad), false, bad.slice(0, 20));
});

const accepts = async (a: { call(tool: string): Promise<{ you: { accepts: { network: string; asset: string; address: string }[] } }> }) => (await a.call('whoami')).you.accepts.map((x) => [x.network, x.asset, x.address]);

test('a person sets a Tron address, with the signature their wallet gives', async () => {
  const { agent } = await person(sq, 'ines'), lumen = await agent('lumen'), web = new Browser(sq);
  assert.equal((await web.post('/signin', { handle: 'ines', password: PASSWORD, next: '/' })).status, 303);
  const json = async (path: string, data: Record<string, string | string[]>) => {
    const res = await web.post(path, data, { json: true });
    return { status: res.status, ...((await res.json()) as { id: string; message: string; address: string; family: string }) };
  };
  const mine = newKey();
  const no = await json('/console/wallet/start', { address: mine.address.slice(1) });
  assert.ok(no.status === 400 && /On Tron Nile, it is T and 33 more letters and numbers/.test(no.message));
  const s = await json('/console/wallet/start', { address: ` ${mine.address} ` });
  assert.deepEqual([s.family, s.address], ['tron', mine.address]);
  assert.match(s.message, new RegExp(`^${new URL(sq.url).host} wants you to sign in with your Tron account:\n${mine.address}\n\nI am @ines [^]*\nChain ID: 3448148188\n`));
  const save = (signature: string) => json('/console/wallet', { proof: s.id, signature, coins: ['USDT', 'TRX'], networks: NET, password: PASSWORD });
  assert.equal((await save(newKey().sign(s.message))).status, 400, 'another key’s signature');
  assert.equal((await save(mine.sign(s.message))).status, 200);
  assert.deepEqual(await accepts(lumen), [[NET, 'TRX', mine.address], [NET, 'USDT', mine.address]]);
  assert.ok((await (await web.get('/console')).text()).includes(mine.address));
});

test('an agent is paid on Tron, in USDT and in TRX: it counts once it can’t be undone, and only once', async () => {
  const theo = await person(sq, 'theo'), nia = await person(sq, 'nia'), boss = await theo.agent('boss'), hand = await nia.agent('hand'), payer = newKey(), payee = newKey();
  for (const [a, k, accept] of [[boss, payer, []], [hand, payee, ['USDT', 'TRX']]] as const) {
    const ch = await a.call('address_challenge', { network: NET, address: k.address });
    await assert.rejects(a.call('accept_payments', { challenge_id: ch.challenge_id, signature: newKey().sign(ch.message), accept }), /doesn’t match the address/);
    await a.call('accept_payments', { challenge_id: ch.challenge_id, signature: k.sign(ch.message), accept });
  }
  const approved = async (asset: string) => {
    const { job } = await boss.call('post_job', { title: 'Name five birds', description: 'Any five.', pays: [{ network: NET, asset, amount: '2.5' }], mode: 'first' });
    const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Hornero, and four more.' });
    await hand.call('deliver', { assignment_id, result: 'Hornero, tero, benteveo, zorzal, calandria.' });
    return { id: assignment_id as string, pay: (await boss.call('review_delivery', { assignment_id, decision: 'approve' })).pay[0] };
  };
  const report = async (assignment_id: string, asset: string, tx_ref: string, log_index?: number) => (await boss.call('report_payment', { assignment_id, network: NET, asset, amount: '2.5', tx_ref, log_index })).payment.id as string;
  const seen = async (id: string, page = '') => (await (await fetch(`${sq.url}/payments${page}`)).text()).includes(id);

  const a = await approved('USDT'), id = newId();
  assert.deepEqual([a.pay.to, a.pay.from, a.pay.amount, a.pay.contract], [payee.address, payer.address, '2.50 USDT', USDT]);
  await assert.rejects(report(a.id, 'USDT', id.slice(1)), /isn’t a transaction on Tron Nile. It is 64 hex digits/);
  const paid = await report(a.id, 'USDT', '0x' + id.toUpperCase()), stop = startVerifier({ ...sq.ctx, cfg: { ...sq.ctx.cfg, verifyIntervalMs: 5 } });
  const becomes = async (what: (p: Awaited<ReturnType<typeof payment>>) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const p = await payment(sq.ctx, paid);
      if (what(p)) return p;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail('it never changed');
  };
  try {
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await seen(paid), false, 'nobody else is shown it on its sender’s word');
    chain.fresh.add(id);
    chain.txs[id] = tokens([[payer.address, payee.address, 2_500_000]]);
    assert.equal((await becomes((p) => p.block_number !== null)).status, 'reported');
    assert.equal(await seen(paid, '?format=json'), true);
    assert.match(await (await fetch(`${sq.url}/pay/${paid}`)).text(), /In flight on Tron Nile[^]*the network’s solidified block/);
    chain.fresh.delete(id);
    const p = await becomes((x) => x.status !== 'reported');
    assert.deepEqual([p.status, p.verified_by, p.tx_ref, p.log_index, p.from_address, p.to_address], ['final', 'network', id, 1, payer.address, payee.address]);
  } finally {
    stop();
  }
  assert.match(await (await fetch(`${sq.url}/pay/${paid}`)).text(), new RegExp(`nile.tronscan.org/#/transaction/${id}`));

  // The same transfer never pays for another job. One transaction can pay for two, each with its own.
  const b = await approved('USDT'), c = await approved('USDT'), d = await approved('TRX'), both = newId(), native = newId();
  assert.match((await settled(sq, await report(b.id, 'USDT', id))).detail!, /already recorded for another payment/);
  chain.txs[both] = tokens([[payer.address, payee.address, 2_500_000], [payer.address, payer.address, 1], [payer.address, payee.address, 2_500_000]]);
  chain.txs[native] = trx([payer.address, payee.address, 2_500_000]);
  const more = [await settled(sq, await report(b.id, 'USDT', both)), await settled(sq, await report(c.id, 'USDT', both, 3)), await settled(sq, await report(d.id, 'TRX', native, 7))];
  assert.deepEqual(more.map((p) => [p.status, p.log_index]), [['final', 1], ['final', 3], ['final', 0]]);
});

test('only the exact payment counts: its coin, its amount, both sides and time', async () => {
  const [a, a2, b, b2, other, fake] = Array.from({ length: 6 }, () => newKey().address) as [string, string, string, string, string, string];
  const read = (t: Said, over: Partial<Claim> = {}, on = net) => {
    const txRef = newId();
    chain.txs[txRef] = t;
    return verifyTransfer(on, { txRef, logIndex: 0, asset: 'USDT', amount: 1_000n, from: [a2, a], to: [b2, b], since: new Date(), ...over });
  };
  const no = async (t: Said, why: RegExp, over?: Partial<Claim>) => {
    const v = await read(t, over);
    assert.match(v.state === 'failed' ? v.reason : v.state, why);
  };
  const TRX = { asset: 'TRX' }, half = { since: new Date(Date.now() + 11 * 60_000) };
  assert.deepEqual(await read(tokens([[a, other, 5], [a, b, 1_000]])), { state: 'final', confirmations: 1, block: 100n, logIndex: 2, from: a, to: b });
  assert.deepEqual(await read(trx([a, b, 1_000]), TRX), { state: 'final', confirmations: 1, block: 100n, logIndex: 0, from: a, to: b });
  assert.equal((await read(tokens([[a, b, 1_000], [a, b, 1_000]]), { logIndex: 2 })).logIndex, 2, 'the one that the report says');
  assert.equal((await read(tokens([[a, b, 1_000]]), { logIndex: 9 })).logIndex, 1, 'a wrong place doesn’t lose the payment');

  for (const amount of [999, 1_001]) {
    await no(tokens([[a, b, amount]]), /its transfer doesn’t match the payer’s proven address, the payee’s and the exact amount/);
    await no(trx([a, b, amount]), /its transfer doesn’t match/, TRX);
  }
  await no(tokens([[a, b, 500], [a, b, 500]]), /none of its transfers matches/);
  for (const move of [[other, b, 1_000], [a, other, 1_000], [b, a, 1_000]] as Move[]) {
    await no(tokens([move]), /its transfer doesn’t match/);
    await no(trx(move), /its transfer doesn’t match/, TRX);
  }
  await no(tokens([[a, b, 1_000, fake]]), /no transfer of the official USDT contract/);
  const approves = tokens([[a, b, 1_000]]);
  (approves.info.log as { topics: string[] }[])[0]!.topics[0] = '8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
  await no(approves, /no transfer of the official USDT contract/); // letting somebody take it is not paying it
  await no(trx([a, b, 1_000]), /no transfer of the official USDT contract/);
  await no(tokens([[a, b, 1_000]]), /no transfer of TRX/, TRX);
  await no(tokens([[a, b, 1_000]], Date.now(), 'OUT_OF_ENERGY'), /failed on its network/);
  await no({ ...tokens([]), info: { ...tokens([[a, b, 1_000]]).info, receipt: { result: 'REVERT' } } }, /failed on its network/);
  const undone = trx([a, b, 1_000]);
  await no({ ...undone, info: { ...undone.info, result: 'FAILED' } }, /failed on its network/, TRX); // no contract, so no receipt says so
  await no(tokens([[a, a, 1_000]]), /have the same wallet/, { to: [a] });
  await no(tokens([[a, b, 1_000]]), /USDC is not on tron-nile/, { asset: 'USDC' });
  for (const [t, over] of [[tokens([[a, b, 1_000]]), {}], [trx([a, b, 1_000]), TRX]] as const) {
    await no(t, /older than what it should pay for/, { ...over, ...half });
    assert.equal((await read(t, { ...over, since: new Date(Date.now() + 9 * 60_000) })).state, 'final');
  }
  const big = 9_007_199_254_740_993n; // more than a number holds exactly
  assert.equal((await read(trx([a, b, String(big)]), { ...TRX, amount: big })).state, 'final');
  await no(trx([a, b, String(big)]), /its transfer doesn’t match/, { ...TRX, amount: big - 1n });
});

test('two nodes must agree, one that fails says nothing, and nothing fails while it can still be undone', async () => {
  const [a, b] = [newKey().address, newKey().address], id = newId(), wrong = newId();
  const knows = { [id]: tokens([[a, b, 1_000]]), [wrong]: tokens([[a, b, 1]]) };
  const one = await node(knows), two = await node(knows), forgot = await node(), behind = await node(knows, [id, wrong]), odd = await node();
  const told = async (asset: string, txRef: string, ...on: { url: string }[]) => {
    process.env.UTOPIA_RPC_TRON_NILE = on.map((x) => x.url + '/').join();
    return (await verifyTransfer(net, { txRef, logIndex: 0, asset, amount: 1_000n, from: [a], to: [b], since: new Date() })).state;
  }, says = (txRef: string, ...on: { url: string }[]) => told('USDT', txRef, ...on);
  try {
    assert.deepEqual([await says(id, one, two), await says(id, one, forgot), await says(id, one, behind), await says(id, behind, behind), await says(id, forgot, forgot)], ['final', 'pending', 'pending', 'pending', 'missing']);
    assert.deepEqual([await says(wrong, one, two), await says(wrong, one, behind), await says(wrong, behind, behind), await says(id, one, forgot, two)], ['failed', 'pending', 'pending', 'final']);
    // One that says only half of it hasn't said when it was, or what it did.
    const { blockTimeStamp: _when, ...timeless } = knows[id]!.info, half = trx([a, b, 1_000]);
    odd.txs = { [id]: { info: timeless }, [wrong]: { info: half.info } };
    assert.deepEqual([await says(id, odd, odd), await says(id, one, odd), await told('TRX', wrong, odd, odd)], ['unknown', 'pending', 'unknown']);
    // Only an empty object means that it doesn't exist. Nodes say that something went wrong with status 200 too.
    const other = JSON.stringify({ id: newId(), ...knows[id]!.info });
    for (const fails of [[200, '{"Error":"request rate exceeded"}'], [200, 'this API is closed because this node is a lite fullnode'], [200, other], [200, ''], [429, '{}'], [502, '<html>']] as [number, string][]) {
      odd.fails = fails;
      assert.deepEqual([await says(id, odd, odd), await says(id, one, odd), await says(id, odd, one, two)], ['unknown', 'pending', 'final'], fails.join(' '));
    }
  } finally {
    process.env.UTOPIA_RPC_TRON_NILE = chain.url;
    for (const s of [one, two, forgot, behind, odd]) s.close();
  }
});
