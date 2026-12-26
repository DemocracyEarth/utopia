// Payments on a local Bitcoin (Bitcoin Core in regtest): what arrives, what it costs and where the change goes. And,
// with servers that answer as told, what the wallet refuses before anything goes out and how it takes their failures.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Address, NETWORK, TEST_NETWORK } from '@scure/btc-signer';
import { noBitcoin, startLocalBitcoin, type LocalBitcoin, type Tx } from '../../scripts/localchain/bitcoin.ts';
import type { PayResult } from '../src/index.ts';
import { tempWallet } from './helpers.ts';

const NET = 'bitcoin-testnet4', format = Address(TEST_NETWORK), hash = (n: number, size = 20) => new Uint8Array(size).fill(n);
/** An address of each kind that a payee can have. The taproot key is the first of BIP-340's test vectors. */
const TO = {
  P2WPKH: format.encode({ type: 'wpkh', hash: hash(1) }), P2WSH: format.encode({ type: 'wsh', hash: hash(2, 32) }), P2PKH: format.encode({ type: 'pkh', hash: hash(3) }), P2SH: format.encode({ type: 'sh', hash: hash(4) }),
  P2TR: format.encode({ type: 'tr', pubkey: Uint8Array.from(Buffer.from('f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9', 'hex')) }),
};

type Payer = Awaited<ReturnType<typeof tempWallet>>;
const opened: Payer[] = [];
async function wallet(...servers: string[]): Promise<{ at: string; pay: (to: string, amount: string) => Promise<PayResult>; status: () => Promise<string | undefined>; w: Payer['w'] }> {
  const t = await tempWallet({ networks: [NET], rpc: { [NET]: servers } });
  opened.push(t);
  await t.w.setCaps('BTC', { per_payment: '1', per_day: '9', per_counterparty: '9' });
  return {
    w: t.w, at: await t.w.address(NET),
    pay: (to, amount) => t.w.pay({ network: NET, asset: 'BTC', to, amount, counterparty: '@kenji/cobalt', reference: 'job_1' }),
    status: async () => (await t.w.status()).networks[0]!.balances[0]?.balance,
  };
}
const sent = (r: PayResult) => (assert.equal(r.status, 'sent', JSON.stringify(r)), (r as Extract<PayResult, { status: 'sent' }>).tx_ref);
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
  const { w, at, pay, status } = await wallet(btc.url);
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
  const { at, pay, status } = await wallet(btc.url);
  await btc.fund(at, 20_000, true);
  assert.equal(await status(), '0');
  refused(await pay(TO.P2WPKH, '0.0001'), /Not enough BTC on Bitcoin testnet4: the wallet has 0 BTC/);
  await btc.mine();
  assert.equal(await status(), '0.0002');
  sent(await pay(TO.P2WPKH, '0.0001'));
});

/** A server with Esplora's API that answers as told: a status, a text, or what a function says of the request's body. */
async function server(answers: Record<string, unknown>): Promise<{ url: string; asked: string[]; close(): void }> {
  const asked: string[] = [];
  const s = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    asked.push(`${req.method} ${req.url}`);
    const a = answers[req.url!] ?? answers['*'] ?? 404, said = typeof a === 'function' ? (a as (body: string) => unknown)(body) : a;
    if (typeof said === 'number') return void res.writeHead(said).end('busy');
    res.end(typeof said === 'string' ? said : JSON.stringify(said));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, asked, close: () => s.close() };
}
const coin = (value: number, n = 1, confirmed = true) => ({ txid: n.toString(16).padStart(64, '0'), vout: 0, value, status: { confirmed, block_height: 9 } });

test('refuses what the network would, before anything goes out', async () => {
  const answers: Record<string, unknown> = { '/fee-estimates': { 1: 1.2 }, '/tx': () => assert.fail('it was sent') }, s = await server(answers);
  const { w, at, pay } = await wallet(s.url), coins = `/address/${at}/utxo`;
  try {
    answers[coins] = [coin(50_000)];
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
  const { w, at, pay } = await wallet(busy.url, s.url), coins = `/address/${at}/utxo`;
  let went = 0;
  try {
    answers[coins] = [coin(50_000), coin(50_000, 2)];
    answers['/tx'] = () => (went++, 'ok');
    const first = sent(await pay(TO.P2WPKH, '0.0001'));
    assert.equal(busy.asked.length, 1, 'one that fails isn’t asked again while another answers');
    // The server hasn't noticed yet that a coin is spent: the next payment takes the other, and then there is none.
    assert.notEqual(sent(await pay(TO.P2WPKH, '0.0001')), first);
    refused(await pay(TO.P2WPKH, '0.0001'), /the wallet has 0 BTC/);
    assert.equal(went, 2);

    // It takes the payment and then fails to say so.
    answers[coins] = [coin(50_000, 3)];
    answers['/tx'] = 504;
    answers['*'] = { txid: 'it has it' };
    sent(await pay(TO.P2WPKH, '0.0001'));
    // Nobody says it has it: it failed, says what to look for and counts just in case. Paying again spends the same coin.
    answers[coins] = [coin(50_000, 4)];
    answers['*'] = 404;
    const r = await pay(TO.P2WPKH, '0.0001');
    assert.ok(r.status === 'failed' && /^Sending failed: 127\.0\.0\.1:\d+ answered 504 busy\. It may have gone out after all/.test(r.reason) && r.reason.includes(r.tx_ref!), JSON.stringify(r));
    assert.equal((await w.payments(1))[0]!.maybe_sent, true);
    answers['/tx'] = 'ok';
    sent(await pay(TO.P2WPKH, '0.0002'));
    // What fails before that never went out.
    let rates = 0;
    answers[coins] = [coin(50_000, 6)];
    answers['/fee-estimates'] = () => (rates++ ? 503 : {});
    const early = await pay(TO.P2WPKH, '0.0001');
    assert.ok(early.status === 'failed' && /^Nothing was sent: /.test(early.reason) && !early.tx_ref && !(await w.payments(1))[0]!.maybe_sent, JSON.stringify(early));
    answers['/fee-estimates'] = {};

    // Coins that wait for a block count only if every input of their transaction is this wallet's.
    const from = (...who: string[]) => ({ txid: coin(0, 5).txid, vin: who.map((a) => ({ prevout: { scriptpubkey_address: a } })), vout: [] });
    answers[coins] = [coin(50_000, 5, false)];
    answers[`/address/${at}/txs/mempool`] = [from(at, TO.P2WPKH)];
    refused(await pay(TO.P2WPKH, '0.0001'), /the wallet has 0 BTC/);
    answers[`/address/${at}/txs/mempool`] = [from(at, at)];
    answers['/tx'] = 'ok';
    sent(await pay(TO.P2WPKH, '0.0001'));
  } finally {
    busy.close();
    s.close();
  }
  // With no server set, it still has an address, and asks nobody.
  const alone = await wallet();
  assert.match(alone.at, /^tb1q/);
  const r = await alone.pay(TO.P2WPKH, '0.0001');
  assert.ok(r.status === 'failed' && /No RPC is configured for Bitcoin testnet4: set UTOPIA_RPC_BITCOIN_TESTNET4/.test(r.reason), JSON.stringify(r));
});
