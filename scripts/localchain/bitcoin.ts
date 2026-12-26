// A local Bitcoin for tests: Bitcoin Core in regtest mode, where a block comes when it is asked for and coins are worth
// nothing. In front of it, the part of Esplora's API that the square and the wallet use. It writes addresses as the
// network under test does, so both work on it with that network's own definition.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { hex } from '@scure/base';
import { Address, NETWORK, OutScript, TEST_NETWORK } from '@scure/btc-signer';
import { network } from '@utopia/networks';

const bitcoind = process.env.BITCOIND ?? (process.env.PATH ?? '').split(delimiter).map((d) => join(d, 'bitcoind')).find((f) => existsSync(f));

/** Why tests on Bitcoin can't run here, or false. In CI they never go missing in silence. */
export const noBitcoin: string | false = bitcoind || process.env.CI ? false : 'Bitcoin Core isn’t installed: put bitcoind on the PATH or in $BITCOIND';

export interface Tx {
  txid: string;
  vin: { txid: string; vout: number; is_coinbase: boolean; prevout: Out | null }[];
  vout: Out[];
  status: { confirmed: boolean; block_height?: number; block_time?: number };
}
interface Out { scriptpubkey_address?: string; value: number }
interface CoreTx { txid: string; blockhash?: string; vin: { txid: string; vout: number; coinbase?: string }[]; vout: { value: number; scriptPubKey: { hex: string } }[] }

export interface LocalBitcoin {
  url: string;
  /** Pays an address, in satoshis. Its transaction waits for a block if `waiting`. */
  fund(address: string, sats: number, waiting?: boolean): Promise<string>;
  mine(blocks?: number): Promise<void>;
  tx(id: string): Promise<Tx | null>;
  /** What the next block takes, in satoshis for each byte. */
  rate: number;
  stop(): Promise<void>;
}

const sats = (btc: number) => Math.round(btc * 1e8);

export async function startLocalBitcoin(networkId: string, port: number): Promise<LocalBitcoin> {
  if (!bitcoind) throw new Error('Bitcoin Core is needed: put bitcoind on the PATH or in $BITCOIND.');
  const format = Address(network(networkId).testnet ? TEST_NETWORK : NETWORK), regtest = Address({ ...TEST_NETWORK, bech32: 'bcrt' });
  const dir = await mkdtemp(join(tmpdir(), 'utopia-bitcoin-'));
  const core = spawn(bitcoind, ['-regtest', `-datadir=${dir}`, `-rpcport=${port}`, '-server=1', '-listen=0', '-txindex=1', '-fallbackfee=0.00002', '-printtoconsole=0'], { stdio: 'ignore' });
  const call = async <T = unknown>(method: string, ...params: unknown[]): Promise<T> => {
    const cookie = await readFile(join(dir, 'regtest', '.cookie'), 'utf8');
    const res = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(cookie).toString('base64')}` }, body: JSON.stringify({ id: 1, method, params }) });
    const { result, error } = (await res.json()) as { result: T; error: { code: number; message: string } | null };
    if (error) throw Object.assign(new Error(`${method} RPC error: ${JSON.stringify(error)}`), { code: error.code });
    return result;
  };
  const stop = async () => {
    server.close();
    if (core.exitCode === null && core.kill('SIGKILL')) await once(core, 'exit');
    await rm(dir, { recursive: true, force: true });
  };

  const paid = (o: CoreTx['vout'][number]): Out => {
    try {
      return { scriptpubkey_address: format.encode(OutScript.decode(hex.decode(o.scriptPubKey.hex)) as Parameters<typeof format.encode>[0]), value: sats(o.value) };
    } catch {
      return { value: sats(o.value) }; // it has no address, like a note
    }
  };
  const core_ = (id: string) => call<CoreTx>('getrawtransaction', id, true);
  const tx = async (id: string): Promise<Tx | null> => {
    const t = await core_(id).catch((e: { code?: number }) => (e.code === -5 ? null : Promise.reject(e)));
    if (!t) return null;
    const vin = await Promise.all(t.vin.map(async (i) => ({ txid: i.txid, vout: i.vout, is_coinbase: !!i.coinbase, prevout: i.coinbase ? null : paid((await core_(i.txid)).vout[i.vout]!) })));
    const block = t.blockhash ? await call<{ height: number; time: number }>('getblockheader', t.blockhash) : null;
    return { txid: t.txid, vin, vout: t.vout.map(paid), status: block ? { confirmed: true, block_height: block.height, block_time: block.time } : { confirmed: false } };
  };
  const waiting = async () => (await Promise.all((await call<string[]>('getrawmempool')).map(tx))) as Tx[];
  const coins = async (address: string) => {
    const { unspents } = await call<{ unspents: { txid: string; vout: number; amount: number; height: number }[] }>('scantxoutset', 'start', [`raw(${hex.encode(OutScript.encode(format.decode(address)))})`]);
    const pool = await waiting(), spent = new Set(pool.flatMap((t) => t.vin.map((i) => `${i.txid}:${i.vout}`)));
    return [
      ...unspents.map((u) => ({ txid: u.txid, vout: u.vout, value: sats(u.amount), status: { confirmed: true, block_height: u.height } })),
      ...pool.flatMap((t) => t.vout.map((o, i) => ({ txid: t.txid, vout: i, value: o.value, status: { confirmed: false }, to: o.scriptpubkey_address })).filter((c) => c.to === address)),
    ].filter((c) => !spent.has(`${c.txid}:${c.vout}`));
  };

  const answer = async (path: string, body: string): Promise<[number, unknown]> => {
    const [, what, id = '', more = ''] = path.match(/^\/([^/]+)\/?([^/]*)\/?(.*)$/) ?? [];
    if (path === '/blocks/tip/height') return [200, await call('getblockcount')];
    if (path === '/fee-estimates') return [200, { 1: local.rate }];
    if (path === '/tx' && body) return call('sendrawtransaction', body).then((r) => [200, r], (e: Error) => [400, e.message]);
    if (what === 'tx') return tx(id).then((t) => (t ? [200, t] : [404, 'Transaction not found']));
    if (what === 'address' && more === 'utxo') return [200, await coins(id)];
    if (what === 'address' && more === 'txs/mempool') return [200, (await waiting()).filter((t) => [...t.vin.map((i) => i.prevout), ...t.vout].some((o) => o?.scriptpubkey_address === id))];
    return [404, 'Not Found'];
  };
  let turn: Promise<unknown> = Promise.resolve(); // Core looks for one address's coins at a time
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    turn = turn.then(() => answer(req.url!, body)).then(([status, said]) => res.writeHead(status as number).end(typeof said === 'string' ? said : JSON.stringify(said)), (e: Error) => res.writeHead(500).end(e.message));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));

  let miner = '';
  const local: LocalBitcoin = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async fund(address, amount, waits) {
      const id = await call<string>('sendtoaddress', regtest.encode(format.decode(address)), (amount / 1e8).toFixed(8));
      if (!waits) await local.mine();
      return id;
    },
    mine: async (blocks = 1) => void (await call('generatetoaddress', blocks, miner)),
    tx,
    rate: 2,
    stop,
  };
  try {
    for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 100))) {
      if (core.exitCode !== null) throw new Error(`Bitcoin Core stopped before answering on port ${port}: is it taken?`);
      if (await call('getblockcount').then(() => true, () => false)) break;
      if (Date.now() > until) throw new Error(`Bitcoin Core doesn’t answer on port ${port}`);
    }
    await call('createwallet', 'miner');
    miner = await call('getnewaddress');
    await local.mine(101); // a block's reward can be spent a hundred blocks later
    return local;
  } catch (e) {
    await stop();
    throw e;
  }
}
