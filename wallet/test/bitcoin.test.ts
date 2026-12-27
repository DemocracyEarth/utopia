// Payments on a local Bitcoin (Bitcoin Core in regtest): what arrives, what it costs and where the change goes. And,
// with servers that answer as told, what the wallet refuses before anything goes out and how it takes their failures.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hex } from '@scure/base';
import { Address, NETWORK, OutScript, RawTx, TEST_NETWORK } from '@scure/btc-signer';
import { sha256x2 } from '@scure/btc-signer/utils.js';
import { noBitcoin, startLocalBitcoin, type LocalBitcoin, type Tx } from '../../scripts/localchain/bitcoin.ts';
import { openWallet, type PayResult, type Wallet } from '../src/index.ts';
import { PASS, reopened, tempWallet } from './helpers.ts';

const NET = 'bitcoin-testnet4', format = Address(TEST_NETWORK), hash = (n: number, size = 20) => new Uint8Array(size).fill(n);
/** An address of each kind that a payee can have. The taproot key is the first of BIP-340's test vectors. */
const TO = {
  P2WPKH: format.encode({ type: 'wpkh', hash: hash(1) }), P2WSH: format.encode({ type: 'wsh', hash: hash(2, 32) }), P2PKH: format.encode({ type: 'pkh', hash: hash(3) }), P2SH: format.encode({ type: 'sh', hash: hash(4) }),
  P2TR: format.encode({ type: 'tr', pubkey: Uint8Array.from(Buffer.from('f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9', 'hex')) }),
};

type Payer = Awaited<ReturnType<typeof tempWallet>>;
const opened: Payer[] = [];
let jobs = 0;
const order = (to: string, amount: string, reference = `job_${++jobs}`) => ({ network: NET, asset: 'BTC', to, amount, counterparty: '@kenji/cobalt', reference });
async function wallet(servers: string[], now?: () => Date) {
  const t = await tempWallet({ networks: [NET], rpc: { [NET]: servers }, now });
  opened.push(t);
  await t.w.setCaps('BTC', { per_payment: '1', per_day: '9', per_counterparty: '9' });
  return {
    w: t.w, home: t.home, at: await t.w.address(NET),
    pay: (to: string, amount: string, reference?: string) => t.w.pay(order(to, amount, reference)),
    status: async () => (await t.w.status()).networks[0]!.balances[0]?.balance,
    spent: async () => (await t.w.status()).spent_today.BTC,
  };
}
const sent = (r: PayResult) => (assert.equal(r.status, 'sent', JSON.stringify(r)), (r as Extract<PayResult, { status: 'sent' }>).tx_ref);
const failed = (r: PayResult, why: RegExp) => (assert.equal(r.status, 'failed', JSON.stringify(r)), assert.match('reason' in r ? r.reason : '', why), 'tx_ref' in r ? r.tx_ref : undefined);
const refused = (r: PayResult, why: RegExp) => (assert.equal(r.status, 'refused', JSON.stringify(r)), assert.match('reason' in r ? r.reason : '', why));
const outs = (t: Tx) => t.vout.map((o) => [o.scriptpubkey_address, o.value]);

let btc: LocalBitcoin;
before(async () => {
  if (!noBitcoin) btc = await startLocalBitcoin(NET, 28645);
});
after(async () => {
  for (const t of opened) await t.close();
  await btc?.stop();
});

test('pays every kind of address the exact amount, and the change comes back to its own', { skip: noBitcoin }, async () => {
  const { w, at, pay, status } = await wallet([btc.url]);
  await btc.fund(at, 100_000);
  let left = 100_000;
  // One right after another: each spends the change of the one before, which no block has yet.
  for (const [kind, to] of Object.entries(TO)) {
    const tx = (await btc.tx(sent(await pay(to, '0.00001'))))!, [p] = await w.payments(1);
    assert.deepEqual([p!.tx_ref, p!.status, p!.maybe_sent], [tx.txid, 'sent', undefined], kind);
    const fee = Number(p!.fee_base);
    assert.ok(fee >= 141 && fee <= 2 * 160, `${kind} cost ${fee} satoshis`);
    left -= 1_000 + fee;
    assert.deepEqual(outs(tx), [[to, 1_000], [at, left]], kind);
  }
  assert.equal(await status(), (left / 1e8).toFixed(8).replace(/0+$/, ''));
  await btc.mine();
  assert.ok((await btc.tx((await w.payments(1))[0]!.tx_ref!))!.status.confirmed);
});

test('spends what others sent only once a block has it', { skip: noBitcoin }, async () => {
  const { at, pay, status } = await wallet([btc.url]);
  await btc.fund(at, 20_000, true);
  assert.equal(await status(), '0');
  refused(await pay(TO.P2WPKH, '0.0001'), /Not enough BTC on Bitcoin testnet4: the wallet has 0 BTC/);
  await btc.mine();
  assert.equal(await status(), '0.0002');
  sent(await pay(TO.P2WPKH, '0.0001'));
});

/** A server with Esplora's API that answers as told: a status, a text, or what a function says of the request's body and path. */
async function server(answers: Record<string, unknown>): Promise<{ url: string; asked: string[]; close(): void }> {
  const asked: string[] = [];
  const s = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    asked.push(`${req.method} ${req.url}`);
    const a = answers[req.url!] ?? answers['*'] ?? 404, said = typeof a === 'function' ? await (a as (body: string, path: string) => unknown)(body, req.url!) : a;
    if (typeof said === 'number') return void res.writeHead(said).end('busy');
    res.end(typeof said === 'string' ? said : JSON.stringify(said));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, asked, close: () => s.close() };
}
let made = 0;
/** A coin of an address, as a server lists it, and the transaction that it comes from. */
function coin(to: string, value: number, confirmed = true) {
  const raw = RawTx.encode({ version: 2, segwitFlag: false, lockTime: ++made, inputs: [{ txid: hash(9, 32), index: 0, finalScriptSig: new Uint8Array(), sequence: 0 }], outputs: [{ amount: BigInt(value), script: OutScript.encode(format.decode(to)) }] });
  return { raw: hex.encode(raw), txid: hex.encode(sha256x2(raw).reverse()), vout: 0, value, status: { confirmed, block_height: 9 } };
}
/** Makes a server list these as the coins of an address. */
function list(answers: Record<string, unknown>, at: string, ...coins: ReturnType<typeof coin>[]) {
  answers[`/address/${at}/utxo`] = coins.map(({ raw: _, ...c }) => c);
  for (const c of coins) answers[`/tx/${c.txid}/hex`] = c.raw;
}

test('refuses what the network would, before anything goes out', async () => {
  const answers: Record<string, unknown> = { '/fee-estimates': { 1: 1.2 }, '/tx': () => assert.fail('it was sent') }, s = await server(answers);
  const { w, at, pay } = await wallet([s.url]);
  try {
    list(answers, at, coin(at, 50_000));
    // Less than what it would cost to spend: each kind of address has its own least.
    for (const [kind, least] of [['P2WPKH', 295], ['P2TR', 330], ['P2WSH', 330], ['P2SH', 540], ['P2PKH', 546]] as const) refused(await pay(TO[kind], `0.00000${least - 1}`), new RegExp(`no payment under ${least} satoshis`));
    refused(await pay(TO.P2WPKH, '0.0005'), /Not enough BTC on Bitcoin testnet4 for the payment plus about 0\.00000282 BTC in fees: the wallet has 0\.0005 BTC/);
    answers['/fee-estimates'] = { 1: 71 };
    refused(await pay(TO.P2WPKH, '0.0001'), /expensive right now: the fee could reach 0\.0001\d+ BTC, and this wallet pays at most 0\.0001 BTC/);
    const real = Address(NETWORK);
    for (const to of [real.encode({ type: 'wpkh', hash: hash(1) }), real.encode({ type: 'pkh', hash: hash(1) }), TO.P2WPKH.slice(0, -1), 'tb1pfees9rn5nz', '0x' + '1'.repeat(40), '']) refused(await pay(to, '0.0001'), /is not a valid Bitcoin testnet4 address/);
    refused(await pay(at.toUpperCase(), '0.0001'), /cannot pay itself/); // as QR codes write it
    assert.ok((await w.payments(50)).every((p) => p.status === 'refused' && !p.maybe_sent));
  } finally {
    s.close();
  }
});

test('one server that fails is not the end, and a payment that went out is never called a failure', async () => {
  const busy = await server({ '*': 429 }), answers: Record<string, unknown> = { '/fee-estimates': {} }, s = await server(answers);
  const { w, home, at, pay, spent } = await wallet([busy.url, s.url]), other = await openWallet({ home, passphrase: PASS, networks: [NET], rpc: { [NET]: [s.url] } });
  const went: string[] = [], takes = (raw: string) => (went.push(raw), 'ok');
  try {
    list(answers, at, coin(at, 50_000), coin(at, 50_000));
    answers['/tx'] = takes;
    const first = sent(await pay(TO.P2WPKH, '0.0001'));
    assert.deepEqual(busy.asked, [`GET /address/${at}/utxo`, 'POST /tx'], 'one that fails isn’t asked again while another answers, but a payment goes to all: none can keep it to itself');
    // The server hasn't noticed yet that a coin is spent: the next payment takes the other, even from another session, and then there is none.
    assert.notEqual(sent(await other.pay(order(TO.P2WPKH, '0.0001'))), first);
    refused(await pay(TO.P2WPKH, '0.0001'), /the wallet has 0 BTC/);
    assert.deepEqual([went.length, await spent()], [2, '0.0002']);

    // It takes the payment and then fails to say so.
    list(answers, at, coin(at, 50_000));
    answers['/tx'] = 504;
    answers['*'] = (_: string, path: string) => ({ txid: path.slice('/tx/'.length) });
    sent(await pay(TO.P2WPKH, '0.0001'));
    // Nobody says it has it: it failed, says what to look for and counts just in case. Tried again with the same coin, it is
    // the same transaction: once it goes out it says so, and it counts once.
    list(answers, at, coin(at, 50_000));
    answers['*'] = 'Welcome to the hotel’s network';
    const fails = async (amount: string, others = '') => {
      const r = await pay(TO.P2WPKH, amount);
      assert.ok(r.status === 'failed' && new RegExp(`^Sending failed: 127\\.0\\.0\\.1:\\d+ answered 504 busy\\. It may have gone out, so .*: look for ${r.tx_ref} on Bitcoin testnet4 in six minutes, .* only if it isn’t there\\.${others}$`).test(r.reason), JSON.stringify(r));
      return r.tx_ref;
    };
    const lost = [await fails('0.0001'), await fails('0.0001')];
    assert.deepEqual([(await w.payments(1))[0]!.maybe_sent, await spent()], [true, '0.0004']);
    // For another fee it is another transaction, and any of the two may be the one that went out. It names both, but neither the
    // ones like it that did go out nor one for another amount.
    answers['/fee-estimates'] = { 1: 3 };
    await fails('0.0002');
    assert.notEqual(await fails('0.0001', ` Look too for any of these that was another try at the same payment: ${lost[0]} \\(pay_\\w+\\)\\.`), lost[0]);
    answers['/fee-estimates'] = {};
    answers['/tx'] = takes;
    const late = sent(await pay(TO.P2WPKH, '0.0001'));
    assert.deepEqual([lost, await spent()], [[late, late], '0.0007']);
    // What fails before that never went out.
    let rates = 0;
    list(answers, at, coin(at, 50_000));
    answers['/fee-estimates'] = () => (rates++ ? 503 : {});
    const early = await pay(TO.P2WPKH, '0.0001');
    assert.ok(early.status === 'failed' && /^Nothing was sent: /.test(early.reason) && !early.tx_ref && !(await w.payments(1))[0]!.maybe_sent, JSON.stringify(early));
  } finally {
    other.close();
    busy.close();
    s.close();
  }
  // With no server set, it still has an address, and asks nobody.
  const alone = await wallet([]);
  assert.match(alone.at, /^tb1q/);
  const r = await alone.pay(TO.P2WPKH, '0.0001');
  assert.ok(r.status === 'failed' && /No RPC is configured for Bitcoin testnet4: set UTOPIA_RPC_BITCOIN_TESTNET4/.test(r.reason), JSON.stringify(r));
});

test('a payment and the coins it spends are on record before it goes out, for whoever opens the wallet if the process dies there', async (t) => {
  let next: Wallet | undefined, clock = Date.now();
  const answers: Record<string, unknown> = { '/fee-estimates': {} }, s = await server(answers), now = () => new Date(clock);
  t.after(s.close);
  const { home, at, pay } = await wallet([s.url], now);
  list(answers, at, coin(at, 50_000));
  answers['/tx'] = async () => ((next ??= await reopened(t, home, { networks: [NET], rpc: { [NET]: [s.url] }, now })), 'ok');
  const tx = sent(await pay(TO.P2WPKH, '0.0001', 'the last one')), [left] = await next!.payments(1);
  assert.deepEqual([left!.status, left!.tx_ref], ['submitting', tx]);
  const again = await next!.pay(order(TO.P2WPKH, '0.0001', 'the last one'));
  assert.ok(again.status === 'failed' && again.tx_ref === tx && /^Nothing more was paid: this is payment pay_\w+, of \S+Z\. It may have gone out/.test(again.reason), JSON.stringify(again));
  refused(await next!.pay(order(TO.P2WPKH, '0.0001')), /the wallet has 0 BTC/); // its coin is taken
  // Two minutes later it isn't, and the payment tried again, as the wallet says, is the same transaction.
  clock += 2 * 60_000 + 1;
  for (const reference of ['the last one, again', 'the last one']) assert.equal(sent(await next!.pay(order(TO.P2WPKH, '0.0001', reference))), tx);
  assert.equal((await next!.status()).spent_today.BTC, '0.0001');
});

test('a payment that seemed to fail and is tried again spends the same coins: only one of the two can go through', async (t) => {
  const answers: Record<string, unknown> = { '/fee-estimates': {} }, s = await server(answers), went: string[][] = [];
  t.after(s.close);
  const { at, pay, spent } = await wallet([s.url]), coins = [50_000, 60_000, 70_000, 10_430, 90_000, 100].map((v) => coin(at, v)), [a, b, , d, e] = coins.map((x) => x.txid);
  const has = (...i: number[]) => list(answers, at, ...i.map((x) => coins[x]!));
  const takes = (raw: string) => (went.push(RawTx.decode(hex.decode(raw)).inputs.map((i) => hex.encode(i.txid))), 'ok');
  has(0);
  answers['/tx'] = 504;
  const first = failed(await pay(TO.P2WPKH, '0.0001', 'job_a'), /^Sending failed: /);
  // Now another coin is worth more, and the fee is another.
  has(0, 1);
  answers['/fee-estimates'] = { 1: 3 };
  answers['/tx'] = takes;
  assert.notEqual(sent(await pay(TO.P2WPKH, '0.0001', 'job_a, again')), first);
  assert.deepEqual(went, [[a]]);
  // That one can't go through any more, so another payment like it spends what it likes.
  sent(await pay(TO.P2WPKH, '0.0001', 'job_b'));
  assert.deepEqual(went.splice(0), [[a], [b]]);

  // The coins are taken, and no server knows by whom: it may be the first one.
  has(2);
  answers['/tx'] = 504;
  const lost = failed(await pay(TO.P2TR, '0.0002', 'job_c'), /^Sending failed: /);
  failed(await pay(TO.P2SH, '0.0001', 'job_x'), /^Sending failed: /); // to somebody else, with the same coin
  has(4);
  answers['/tx'] = takes;
  const total = await spent();
  failed(await pay(TO.P2TR, '0.0002', 'job_c, again'), new RegExp(`^Nothing was sent: the coins that it has to spend are taken, or don’t cover today’s fee\\. An earlier try at this payment can still go through, and this one spends the same coins so that only one of them does: look for ${lost} on Bitcoin testnet4, and ask again later if it isn’t there\\.$`));
  assert.deepEqual([went, await spent()], [[], total]);
  // It was. So the one to somebody else can't go through any more, and is free to spend another coin, even one that is just
  // enough: the last one had to choose among its own, and this one doesn't.
  answers[`/tx/${lost}`] = { txid: lost };
  has(3, 5);
  sent(await pay(TO.P2SH, '0.0001', 'job_x, again'));
  assert.deepEqual(went.splice(0), [[d]]);
  // Whoever asks next for one like it hears of it once. After that, it is another payment.
  has(4);
  failed(await pay(TO.P2TR, '0.0002', 'job_d'), new RegExp(`^Nothing more was paid: payment pay_\\w+, just like this one, seemed to fail and did go out\\. It is ${lost}\\. If this one is for something else, ask for it again\\.$`));
  assert.deepEqual(went, []);
  const told = await pay(TO.P2TR, '0.0002', 'job_c');
  assert.ok(sent(told) === lost && 'note' in told && /^Nothing more was paid: this is payment pay_/.test(told.note!), JSON.stringify(told));
  sent(await pay(TO.P2TR, '0.0002', 'job_d'));
  assert.deepEqual(went, [[e]]);
});

test('no server can make a payment leave more than the limit in fees, by lying about what a coin is worth', async () => {
  // A signature vouches for what its own coin is worth, not for the others. A lie about one coin the first time, and about the
  // other the next, would leave somebody with a good signature of each: together, a payment that leaves the difference.
  const answers: Record<string, unknown> = { '/fee-estimates': {}, '/tx': () => assert.fail('it was sent') }, s = await server(answers);
  const { at, pay, spent } = await wallet([s.url]), a = coin(at, 500_000), b = coin(at, 300_000);
  const no = async (why: RegExp) => {
    const r = await pay(TO.P2WPKH, '0.0055');
    assert.ok(r.status === 'failed' && !r.tx_ref && why.test(r.reason), JSON.stringify(r));
  };
  try {
    for (const lie of [[a, { ...b, value: 100_000 }], [{ ...a, value: 300_000 }, b], [a, { ...b, value: 900_000 }]]) {
      list(answers, at, ...lie);
      await no(/^Nothing was sent: a server is wrong about what this wallet’s coins are worth: the payment would leave -?\d{6} satoshis in fees\.$/);
    }
    // Nor by giving another transaction for the one that a coin comes from.
    list(answers, at, a, { ...b, value: 100_000 });
    answers[`/tx/${b.txid}/hex`] = coin(at, 100_000).raw;
    await no(/^Nothing was sent: a server gave the wrong transaction for one of this wallet’s coins\.$/);
    assert.equal(await spent(), undefined);
    list(answers, at, a, b);
    answers['/tx'] = 'ok';
    sent(await pay(TO.P2WPKH, '0.0055'));
  } finally {
    s.close();
  }
});

test('a coin that waits for a block counts only if this wallet made it, and one that it spent is held for ten minutes', async () => {
  let clock = Date.now(), raw = '';
  const answers: Record<string, unknown> = { '/fee-estimates': {}, '/tx': (body: string) => ((raw = body), 'ok') }, s = await server(answers);
  const { at, pay, status } = await wallet([s.url], () => new Date(clock)), start = coin(at, 50_000);
  try {
    list(answers, at, start, coin(at, 90_000, false));
    assert.equal(await status(), '0.0005', 'without what somebody else sent');
    const txid = sent(await pay(TO.P2WPKH, '0.0001')), value = Number(RawTx.decode(hex.decode(raw)).outputs[1]!.amount);
    list(answers, at, start, { raw, txid, vout: 1, value, status: { confirmed: false, block_height: 0 } });
    assert.equal(await status(), (value / 1e8).toFixed(8).replace(/0+$/, ''), 'only the change: the server hasn’t noticed that the first coin is spent');
    assert.notEqual(sent(await pay(TO.P2WPKH, '0.0001')), txid);
    refused(await pay(TO.P2WPKH, '0.0001'), /the wallet has 0 BTC/);
    // The network can drop a payment that nobody mines. Its coins are the wallet's again.
    clock += 9 * 60_000;
    assert.equal(await status(), '0');
    clock += 2 * 60_000;
    assert.equal(await status(), ((50_000 + value) / 1e8).toFixed(8).replace(/0+$/, ''));
  } finally {
    s.close();
  }
});
