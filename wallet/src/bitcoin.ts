// Bitcoin in the wallet. Tether's WDK holds the key, chooses which coins to spend and signs. This file brings it what it
// needs to know from servers that speak Esplora's API, and sends what it signed. A server can't change a payment or
// take the money: at worst it hides coins, asks for a fee over the limit or keeps a payment to itself.
import { hex } from '@scure/base';
import { Address, NETWORK, TEST_NETWORK, Transaction } from '@scure/btc-signer';
import type { NetworkDef } from '@utopia/networks';
import { NotSent, type Account, type Chain } from './chains.ts';
import { WalletError } from './files.ts';

/** An output that nobody has spent: Bitcoin has no accounts, only these. */
interface Coin { tx_hash: string; tx_pos: number; value: number; height: number }
interface Utxo { txid: string; vout: number; value: number; status: { confirmed: boolean; block_height?: number } }
interface Tx { txid: string; vin: { prevout: { scriptpubkey_address?: string } | null }[] }

const at = (txid: string, output: number) => `${txid}:${output}`;

/** A Bitcoin server as WDK asks for one, over several. */
export class Esplora {
  private readonly urls: string[];
  private readonly spent = new Map<string, number>(); // by this wallet's payments, and when: servers can be slow to notice
  private readonly worth = new Map<string, number>();

  constructor(urls: string[]) {
    this.urls = [...urls];
  }

  connect = async () => {};
  reconnect = async () => {};
  close = async () => {};

  /** Asks one server after another. One that is down, busy or silent is asked last from then on. */
  private async ask(path: string, body?: string): Promise<string> {
    let no: unknown, failure: unknown;
    for (const url of [...this.urls]) {
      try {
        const res = await fetch(url.replace(/\/+$/, '') + path, { method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(10_000) }), text = await res.text();
        if (res.ok) return text;
        const said = new WalletError(`${new URL(url).host} answered ${res.status} ${text}`);
        if (res.status < 429) {
          no ??= said;
          continue;
        }
        failure ??= said;
      } catch (e) {
        failure ??= e;
      }
      this.urls.push(...this.urls.splice(this.urls.indexOf(url), 1));
    }
    throw no ?? failure;
  }

  /** The coins a payment can spend: those in a block, and the change of this wallet's own payments. Until a block has it,
   *  what others send can still be taken back, and with it any payment made from it. */
  async listUnspent(address: string): Promise<Coin[]> {
    const all = JSON.parse(await this.ask(`/address/${address}/utxo`)) as Utxo[];
    const waiting = all.some((c) => !c.status.confirmed) ? (JSON.parse(await this.ask(`/address/${address}/txs/mempool`)) as Tx[]) : [];
    const own = new Set(waiting.filter((t) => t.vin.every((i) => i.prevout?.scriptpubkey_address === address)).map((t) => t.txid));
    const free = (c: Utxo) => (c.status.confirmed || own.has(c.txid)) && Date.now() - (this.spent.get(at(c.txid, c.vout)) ?? 0) > 10 * 60_000;
    return all.filter(free).map((c) => {
      this.worth.set(at(c.txid, c.vout), c.value);
      return { tx_hash: c.txid, tx_pos: c.vout, value: c.value, height: c.status.block_height ?? 0 };
    });
  }

  /** What the next block takes, in satoshis for each byte: whole ones, as WDK counts them, and never none. */
  async feeRate(): Promise<number> {
    return Math.max(1, Math.ceil((JSON.parse(await this.ask('/fee-estimates')) as Record<string, number>)['1'] ?? 1));
  }

  /** Sends a signed payment: its transaction, what it paid in fees and, if no server says it has it, why. */
  async send(raw: string): Promise<{ id: string; fee: bigint; error?: unknown }> {
    const tx = Transaction.fromRaw(hex.decode(raw), { allowUnknownOutputs: true }), id = tx.id, spends: string[] = [];
    let fee = 0n;
    for (let i = 0; i < tx.inputsLength; i++) {
      const { txid, index } = tx.getInput(i);
      spends.push(at(hex.encode(txid!), index!));
      fee += BigInt(this.worth.get(spends[i]!)!);
    }
    for (let i = 0; i < tx.outputsLength; i++) fee -= tx.getOutput(i).amount!;
    // One that failed to answer may have sent it all the same.
    const error = await this.ask('/tx', raw).then(() => undefined, (e: unknown) => this.ask(`/tx/${id}`).then(() => undefined, () => e));
    // A payment that failed keeps its coins: another one spends the same, and the network takes only one of the two.
    if (!error) for (const coin of spends) this.spent.set(coin, Date.now());
    return { id, fee, error };
  }
}

/** The least each kind of address can be paid, in satoshis: less than what it would cost to spend, the network doesn't
 *  carry. Any other kind belongs to nobody. */
const LEAST: Record<string, bigint> = { pkh: 546n, sh: 540n, wpkh: 295n, wsh: 330n, tr: 330n };

export function bitcoin(net: NetworkDef, acct: () => Promise<Account>, server: Esplora, maxFee: bigint, needRpc: <T>(f: () => Promise<T>) => Promise<T>): Chain {
  const format = Address(net.testnet ? TEST_NETWORK : NETWORK);
  const coins = async () => server.listUnspent(await (await acct()).getAddress());
  type Pays = { to: string; value: bigint; feeRate: number };
  const wdk = async () => (await acct()) as unknown as { quoteSendTransaction(p: Pays): Promise<{ fee: bigint }>; signTransaction(p: Pays): Promise<string> };
  return {
    net,
    scheme: 'bip137',
    maxFee,
    address: async () => (await acct()).getAddress(),
    sign: async (m) => (await acct()).sign(m),
    parse: (to) => {
      try {
        const a = format.decode(to);
        return a.type in LEAST ? format.encode(a) : null; // QR codes write it in capitals
      } catch {
        return null;
      }
    },
    key: (a) => a,
    checkAmount: (to, amount) => {
      const least = LEAST[format.decode(to).type]!;
      return amount < least ? `${net.name} carries no payment under ${least} satoshis to that address.` : null;
    },
    balance: () => needRpc(async () => (await coins()).reduce((sum, c) => sum + BigInt(c.value), 0n)),
    fee: (_a, to, amount) =>
      needRpc(async () => {
        const feeRate = await server.feeRate();
        try {
          return (await (await wdk()).quoteSendTransaction({ to, value: amount, feeRate })).fee;
        } catch (e) {
          if ((e as { reason?: string }).reason !== 'INSUFFICIENT_BALANCE') throw e;
          return BigInt(feeRate * (73 + 68 * (await coins()).length)); // it has the amount but not the fee: what it would be with every coin
        }
      }),
    send: (_a, to, amount) =>
      needRpc(async () => {
        const sign = async () => (await wdk()).signTransaction({ to, value: amount, feeRate: await server.feeRate() });
        const { id, fee, error } = await server.send(await sign().catch((e: unknown) => Promise.reject(new NotSent('Nothing went out', { cause: e }))));
        // Blocks take about ten minutes: the square, not the wallet, waits for them.
        return { tx_ref: id, error, settle: async () => ({ ok: true, confirmed: false, fee_base: fee }) };
      }),
  };
}
