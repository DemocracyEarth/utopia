// Bitcoin in the wallet. Tether's WDK holds the key, chooses which coins to spend and signs. This file brings it what it
// needs to know from servers that speak Esplora's API, and sends what it signed. A server can't change a payment, take the
// money or waste it in fees: at worst it hides coins, asks for a fee over the limit or says that it took what it didn't.
import { hex } from '@scure/base';
import { Address, NETWORK, RawTx, TEST_NETWORK, Transaction } from '@scure/btc-signer';
import { sha256x2 } from '@scure/btc-signer/utils.js';
import type { NetworkDef } from '@utopia/networks';
import type { Account, Chain } from './chains.ts';
import { WalletError } from './files.ts';
import type { Own } from './records.ts';

/** An output that nobody has spent: Bitcoin has no accounts, only these. */
interface Coin { tx_hash: string; tx_pos: number; value: number; height: number }
interface Utxo { txid: string; vout: number; value: number; status: { confirmed: boolean; block_height?: number } }

const at = (txid: string, output: number) => `${txid}:${output}`;

/** What a server answers, or why it doesn't. One that `refuses` works: it doesn't have that, or won't take it. */
async function answer(url: string, path: string, body?: string): Promise<{ text: string } | { error: unknown; refuses?: boolean }> {
  try {
    const res = await fetch(url.replace(/\/+$/, '') + path, { method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(10_000) }), text = await res.text();
    return res.ok ? { text } : { error: new WalletError(`${new URL(url).host} answered ${res.status} ${text}`), refuses: res.status < 429 };
  } catch (error) {
    return { error };
  }
}

/** A Bitcoin server as WDK asks for one, over several. `own` is what the wallet remembers of its own payments: servers can
 *  be slow to notice them. */
export class Esplora {
  private readonly urls: string[];

  constructor(urls: string[], private readonly own = async (): Promise<Own> => ({ made: new Set(), spent: new Set() })) {
    this.urls = [...urls];
  }

  connect = async () => {};
  reconnect = async () => {};
  close = async () => {};

  /** Asks one server after another. One that is down, busy or silent is asked last from then on. */
  private async ask(path: string): Promise<string> {
    let no: unknown, failure: unknown;
    for (const url of [...this.urls]) {
      const a = await answer(url, path);
      if ('text' in a) return a.text;
      if (a.refuses) no ??= a.error;
      else {
        failure ??= a.error;
        this.urls.push(...this.urls.splice(this.urls.indexOf(url), 1));
      }
    }
    throw no ?? failure;
  }

  /** The coins a payment can spend: those in a block, and the change of this wallet's own payments. Until a block has it,
   *  what others send can still be taken back, and with it any payment made from it. `only`: which of these, if not any. */
  async coins(address: string, only?: string[]): Promise<Coin[]> {
    const all = JSON.parse(await this.ask(`/address/${address}/utxo`)) as Utxo[], { made, spent } = await this.own();
    return all.filter((c) => (c.status.confirmed || made.has(c.txid)) && (only ? only.includes(at(c.txid, c.vout)) : !spent.has(at(c.txid, c.vout))))
      .map((c) => ({ tx_hash: c.txid, tx_pos: c.vout, value: c.value, height: c.status.block_height ?? 0 }));
  }

  /** The only coins that WDK gets to choose from, while a payment that is tried again is signed. */
  only?: string[];
  listUnspent = (address: string): Promise<Coin[]> => this.coins(address, this.only);

  /** What the next block takes, in satoshis for each byte: whole ones, as WDK counts them, and never none. */
  async feeRate(): Promise<number> {
    return Math.max(1, Math.ceil((JSON.parse(await this.ask('/fee-estimates')) as Record<string, number>)['1'] ?? 1));
  }

  /** What a signed payment leaves in fees, by the transactions that its coins come from: their IDs vouch for what they say.
   *  A signature vouches only for what its own coin is worth. A server that lied about one coin and then about another
   *  could join a good signature of each into a payment that leaves the difference. */
  async fee(tx: Transaction): Promise<bigint> {
    let fee = 0n;
    for (let i = 0; i < tx.inputsLength; i++) {
      const { txid, index } = tx.getInput(i), id = hex.encode(txid!), from = RawTx.decode(hex.decode((await this.ask(`/tx/${id}/hex`)).trim()));
      if (hex.encode(sha256x2(RawTx.encode({ ...from, segwitFlag: false, witnesses: undefined })).reverse()) !== id) throw new WalletError('a server gave the wrong transaction for one of this wallet’s coins');
      fee += from.outputs[index!]!.amount;
    }
    for (let i = 0; i < tx.outputsLength; i++) fee -= tx.getOutput(i).amount!;
    return fee;
  }

  /** Whether any server has it: a page that has nothing to do with it is no answer. */
  has = (id: string): Promise<boolean> => this.ask(`/tx/${id}`).then((text) => (JSON.parse(text) as { txid?: unknown }).txid === id).catch(() => false);

  /** Sends a signed payment to every server, so that none can keep it to itself. Says why, if none of them has it. */
  async send(raw: string, id: string): Promise<unknown> {
    const answers = await Promise.all(this.urls.map((url) => answer(url, '/tx', raw))), errors = answers.flatMap((a) => ('text' in a ? [] : [a]));
    if (errors.length < answers.length) return undefined;
    // One that failed to answer may have sent it all the same.
    return (await this.has(id)) ? undefined : (errors.find((e) => e.refuses) ?? errors[0]!).error;
  }
}

/** The least each kind of address can be paid, in satoshis: less than what it would cost to spend, the network doesn't
 *  carry. Any other kind belongs to nobody. */
const LEAST: Record<string, bigint> = { pkh: 546n, sh: 540n, wpkh: 295n, wsh: 330n, tr: 330n };

export function bitcoin(net: NetworkDef, acct: () => Promise<Account>, server: Esplora, maxFee: bigint, needRpc: <T>(f: () => Promise<T>) => Promise<T>): Chain {
  const format = Address(net.testnet ? TEST_NETWORK : NETWORK);
  const coins = async () => server.coins(await (await acct()).getAddress()), short = (e: unknown) => (e as { reason?: string }).reason === 'INSUFFICIENT_BALANCE';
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
          if (!short(e)) throw e;
          return BigInt(feeRate * (73 + 68 * (await coins()).length)); // it has the amount but not the fee: what it would be with every coin
        }
      }),
    has: server.has,
    send: (_a, to, amount, going, only) =>
      needRpc(async () => {
        const feeRate = await server.feeRate(), account = await wdk();
        let raw: string;
        try {
          server.only = only;
          raw = await account.signTransaction({ to, value: amount, feeRate });
        } catch (e) {
          throw only && short(e) ? new WalletError('the coins that it has to spend are taken, or don’t cover today’s fee') : e;
        } finally {
          server.only = undefined;
        }
        const tx = Transaction.fromRaw(hex.decode(raw), { allowUnknownOutputs: true }), fee = await server.fee(tx);
        if (fee < 0n || fee > maxFee) throw new WalletError(`a server is wrong about what this wallet’s coins are worth: the payment would leave ${fee} satoshis in fees`);
        await going(tx.id, Array.from({ length: tx.inputsLength }, (_, i) => at(hex.encode(tx.getInput(i).txid!), tx.getInput(i).index!)));
        const error = await server.send(raw, tx.id);
        return { tx_ref: tx.id, error, settle: async () => ({ ok: true, confirmed: false, fee_base: fee }) }; // the square, not the wallet, waits ten minutes for a block
      }),
  };
}
