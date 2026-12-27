// Each enabled network, reached through Tether's WDK: one WDK instance holds the seed and one
// wallet module per network (EVM, Bitcoin, Solana, Tron, and Spark for Lightning).
// Modules load lazily, so a wallet that only uses EVM never loads the others.
import WDK, { type IWalletAccount } from '@tetherto/wdk';
import { validateBitcoinAddress, validateLightningInvoice, validateSolanaAddress, validateSparkAddress, validateTronAddress } from '@tetherto/wdk-utils';
import { decode as decodeInvoice } from '@tetherto/wdk-utils/bolt11';
import { toBase, type AssetDef, type NetworkDef } from '@utopia/networks';
import { FetchRequest, JsonRpcProvider, Network } from 'ethers';
import { getAddress, isAddress } from 'viem';
import { WalletError } from './files.ts';

/** What happened to a broadcast transaction, once the wallet has looked. */
export interface Settled {
  ok: boolean;
  confirmed: boolean; // seen in a block (EVM, Solana, Tron) or settled (Lightning)
  reason?: string;
  log_index?: number; // ERC-20: the Transfer log's logIndex, as the receipt reports it
  fee_base?: bigint; // in the network's fee asset
}

export interface Broadcast {
  tx_ref: string; // tx hash, Solana signature, Tron txID, or Lightning preimage
  settle(): Promise<Settled>;
}

/** What a contract is asked to do, and what one asks to have signed (EIP-712). Both are made by @utopia/networks/escrow. */
export interface Tx { to: string; data: string }
export interface Typed { domain: object; types: Record<string, { name: string; type: string }[]>; message: object }

export interface Chain {
  readonly net: NetworkDef;
  readonly scheme: string; // how proofs are signed (see wallet/README.md)
  address(): Promise<string>;
  parse(to: string): string | null; // the normalized address, or null if it isn't one for this network
  key(address: string): string; // for comparing addresses
  checkAmount?(to: string, amount: bigint): string | null; // a reason to refuse, e.g. an invoice for another amount
  balance(asset: AssetDef): Promise<bigint>;
  fee(asset: AssetDef, to: string, amount: bigint): Promise<bigint>; // the most it can cost, in the fee asset's base units
  readonly maxFee?: bigint; // no payment costs more than this in fees
  sign(message: string): Promise<string>;
  send(asset: AssetDef, to: string, amount: bigint): Promise<Broadcast>;
  /** For the escrow alone (wallet.ts): no tool takes a transaction or a message of anyone's. EVM networks only. `fee` runs the
   *  transaction without sending it; `price` is the most that much gas can cost, for one that can't be shown to anybody yet. */
  contracts?: { read(tx: Tx): Promise<string>; price(gas: bigint): Promise<bigint>; sign(typed: Typed): Promise<string>; fee(tx: Tx): Promise<bigint>; send(tx: Tx): Promise<Broadcast> };
}

// Guards against a broken fee estimate, or a very busy network, draining the fee balance (base units of each
// fee asset). A network's own maxFee, in the registry, goes first.
const MAX_FEE = { evm: 5n * 10n ** 16n, solana: 10_000_000n, tron: 100_000_000n } as const;
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

type Account = IWalletAccount;
interface EvmLog { address: string; topics: readonly string[]; data: string; index: number }

const once = <T>(f: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= f().catch((e) => ((p = undefined), Promise.reject(e))));
};

export function rpcEnvName(net: NetworkDef): string {
  return 'UTOPIA_RPC_' + net.id.toUpperCase().replace(/-/g, '_');
}

export class Chains {
  private readonly wdk: WDK;
  private readonly chains = new Map<string, Chain>();
  private readonly providers: JsonRpcProvider[] = [];

  constructor(mnemonic: string, nets: NetworkDef[], rpc: (net: NetworkDef) => string[]) {
    this.wdk = new WDK(mnemonic);
    for (const net of nets) this.chains.set(net.id, this.make(net, rpc(net)));
  }

  get(id: string): Chain | undefined {
    return this.chains.get(id);
  }

  dispose(): void {
    this.wdk.dispose();
    for (const p of this.providers) p.destroy();
  }

  private account(net: NetworkDef, load: () => Promise<{ default: unknown }>, config: object): () => Promise<Account> {
    const register = once(async () => {
      const Manager = (await load()).default;
      // registerWallet's generic signature can't follow each module's own config type, hence the cast.
      (this.wdk.registerWallet as (id: string, m: unknown, c: object) => WDK).call(this.wdk, net.id, Manager, config);
    });
    return once(async () => {
      await register();
      return (await this.wdk.getAccount(net.id, 0)) as Account;
    });
  }

  private make(net: NetworkDef, urls: string[]): Chain {
    const provider = urls.length > 1 ? urls : urls[0];
    const needRpc = async <T>(f: () => Promise<T>): Promise<T> => {
      if (!urls.length) throw new WalletError(`No RPC is configured for ${net.name}: set ${rpcEnvName(net)}.`);
      return f();
    };
    switch (net.family) {
      case 'evm': {
        // WDK takes ready-made ethers providers. These turn off ethers' 250 ms request cache, so a payment
        // right after another checks fresh balances and fees (WDK already reads the nonce uncached), and
        // give up on a request after 30 s instead of ethers' 5 minutes. The network is a plain one: ethers' own
        // Polygon asks a price from another company's server before each payment.
        const network = new Network(net.id, net.chainId!);
        const maxFee = net.maxFee ? toBase(net.maxFee, net.assets.find((a) => a.asset === net.feeAsset)!.decimals) : MAX_FEE.evm;
        const request = (u: string) => Object.assign(new FetchRequest(u), { timeout: 30_000 });
        const ps = urls.map((u) => new JsonRpcProvider(request(u), network, { staticNetwork: true, cacheTimeout: -1 }));
        this.providers.push(...ps);
        const acct = this.account(net, () => import('@tetherto/wdk-wallet-evm'), {
          provider: ps.length > 1 ? ps : ps[0], chainId: net.chainId, transferMaxFee: maxFee, transactionMaxFee: maxFee,
        });
        const read = async (tx: Tx) => {
          let last: unknown;
          for (const p of ps) try { return await p.call(tx); } catch (e) { last = e; }
          throw last;
        };
        return generic(net, acct, needRpc, {
          read,
          scheme: 'eip191',
          maxFee,
          parse: (to) => (isAddress(to) ? getAddress(to) : null),
          key: (a) => a.toLowerCase(),
          wait: { interval: net.local ? 100 : 2_000, timeout: 60_000 },
          logIndex: evmLogIndex,
        });
      }
      case 'solana': {
        const acct = this.account(net, () => import('@tetherto/wdk-wallet-solana'), {
          provider, commitment: 'confirmed', transferMaxFee: MAX_FEE.solana, transactionMaxFee: MAX_FEE.solana,
        });
        return generic(net, acct, needRpc, {
          scheme: 'ed25519',
          maxFee: MAX_FEE.solana,
          parse: (to) => (validateSolanaAddress(to).success ? to : null),
          key: (a) => a,
          wait: { interval: 1_000, timeout: 60_000 },
        });
      }
      case 'tron': {
        const acct = this.account(net, () => import('@tetherto/wdk-wallet-tron'), {
          provider: provider ?? 'http://127.0.0.1:0', transferMaxFee: MAX_FEE.tron, transactionMaxFee: MAX_FEE.tron,
        });
        return generic(net, acct, needRpc, {
          scheme: 'tip191',
          maxFee: MAX_FEE.tron,
          parse: (to) => (validateTronAddress(to).success ? to : null),
          key: (a) => a,
          wait: { interval: 3_000, timeout: 60_000 },
        });
      }
      case 'bitcoin':
        return bitcoin(net, this.account(net, () => import('@tetherto/wdk-wallet-btc'), {
          network: btcNetwork(net), bip: 84, client: urls.length ? urls.map(btcClient) : noBtcClient(net),
        }), needRpc);
      case 'lightning':
        return lightning(net, this.account(net, () => import('@tetherto/wdk-wallet-spark'), {
          network: net.testnet ? 'REGTEST' : 'MAINNET', syncAndRetry: true,
        }));
    }
  }
}

// ---------- EVM, Solana, Tron: WDK's unified account API ----------

interface GenericOpts {
  read?: (tx: Tx) => Promise<string>; // where there are contracts
  scheme: string;
  maxFee: bigint;
  parse: (to: string) => string | null;
  key: (a: string) => string;
  wait: { interval: number; timeout: number };
  logIndex?: (receipt: unknown, token: string, from: string, to: string, amount: bigint) => number | undefined;
}

/** What WDK's EVM accounts have and the interface they share with the others doesn't. */
type EvmAccount = Account & { signTypedData(t: Typed): Promise<string>; quoteSendTransaction(tx: Partial<Tx> & { value: bigint; gasLimit?: bigint }): Promise<{ fee: bigint }>; sendTransaction(tx: Tx & { value: bigint }): Promise<{ hash: string }> };

function generic(net: NetworkDef, acct: () => Promise<Account>, needRpc: <T>(f: () => Promise<T>) => Promise<T>, o: GenericOpts): Chain {
  const evm = acct as () => Promise<EvmAccount>;
  const settle = async (hash: string, logIndex: (r: unknown) => number | undefined): Promise<Settled> => {
    const r = await (await acct()).waitForTransaction(hash, { target: 'confirmed', ...o.wait }).catch(() => undefined);
    if (!r || r.finality === 'pending') return { ok: true, confirmed: false };
    if (r.finality === 'dropped') return { ok: false, confirmed: false, reason: 'the network dropped the transaction' };
    if (r.success === false) return { ok: false, confirmed: true, reason: 'the transaction failed on chain', fee_base: r.fee };
    return { ok: true, confirmed: true, fee_base: r.fee, log_index: logIndex(r) };
  };
  return {
    net,
    scheme: o.scheme,
    maxFee: o.maxFee,
    parse: o.parse,
    key: o.key,
    address: async () => (await acct()).getAddress(),
    sign: async (m) => (await acct()).sign(m),
    balance: (a) => needRpc(async () => (a.kind === 'native' ? (await acct()).getBalance() : (await acct()).getTokenBalance(a.contract!))),
    fee: (a, to, amount) =>
      needRpc(async () => {
        const x = await acct();
        return (a.kind === 'native' ? await x.quoteSendTransaction({ to, value: amount }) : await x.quoteTransfer({ token: a.contract!, recipient: to, amount })).fee;
      }),
    send: (a, to, amount) =>
      needRpc(async () => {
        const x = await acct();
        const from = await x.getAddress();
        const { hash } = a.kind === 'native' ? await x.sendTransaction({ to, value: amount }) : await x.transfer({ token: a.contract!, recipient: to, amount });
        return { tx_ref: hash, settle: () => settle(hash, (r) => (a.kind === 'token' ? o.logIndex?.(r, a.contract!, from, to, amount) : undefined)) };
      }),
    contracts: o.read ? {
      read: (tx) => needRpc(() => o.read!(tx)),
      price: (gas) => needRpc(async () => {
        const x = await evm();
        return (await x.quoteSendTransaction({ to: await x.getAddress(), value: 0n, gasLimit: gas })).fee; // priced as any other of its transactions
      }),
      sign: async (t) => (await evm()).signTypedData(t),
      fee: (tx) => needRpc(async () => (await (await evm()).quoteSendTransaction({ ...tx, value: 0n })).fee),
      send: (tx) => needRpc(async () => {
        const { hash } = await (await evm()).sendTransaction({ ...tx, value: 0n });
        return { tx_ref: hash, settle: () => settle(hash, () => undefined) };
      }),
    } : undefined,
  };
}

function evmLogIndex(r: unknown, token: string, from: string, to: string, amount: bigint): number | undefined {
  const logs = ((r as { receipt?: { logs?: EvmLog[] } }).receipt?.logs ?? []) as EvmLog[];
  const topicAddr = (t: string | undefined) => (t ? '0x' + t.slice(-40).toLowerCase() : '');
  return logs.find(
    (l) =>
      l.address.toLowerCase() === token.toLowerCase() &&
      l.topics[0] === TRANSFER_TOPIC &&
      topicAddr(l.topics[1]) === from.toLowerCase() &&
      topicAddr(l.topics[2]) === to.toLowerCase() &&
      BigInt(l.data) === amount,
  )?.index;
}

// ---------- Bitcoin ----------

function btcNetwork(net: NetworkDef): 'bitcoin' | 'testnet' | 'regtest' {
  return net.local ? 'regtest' : net.testnet ? 'testnet' : 'bitcoin';
}

// UTOPIA_RPC_BITCOIN_TESTNET4 takes Electrum (tcp://, ssl://, tls://, ws://, wss://) or Blockbook (https://…/api) URLs.
function btcClient(url: string): object {
  const u = new URL(url);
  const scheme = u.protocol.slice(0, -1);
  if (scheme === 'tcp' || scheme === 'ssl' || scheme === 'tls') return { type: 'electrum', clientConfig: { host: u.hostname, port: Number(u.port), protocol: scheme } };
  if (scheme === 'ws' || scheme === 'wss') return { type: 'electrum-ws', clientConfig: { url } };
  if (scheme === 'http' || scheme === 'https') return { type: 'blockbook-http', clientConfig: { url } };
  throw new WalletError(`Unsupported Bitcoin server URL: ${scheme}://…`);
}

// Without a configured server, WDK would fall back to a public mainnet Electrum server: never let it.
function noBtcClient(net: NetworkDef): object {
  const fail = async () => {
    throw new WalletError(`No Bitcoin server is configured for ${net.name}: set ${rpcEnvName(net)}.`);
  };
  return { connect: fail, reconnect: fail, close: async () => {} };
}

function bitcoin(net: NetworkDef, acct: () => Promise<Account>, needRpc: <T>(f: () => Promise<T>) => Promise<T>): Chain {
  const want = btcNetwork(net);
  return {
    net,
    scheme: 'bip137',
    address: async () => (await acct()).getAddress(),
    sign: async (m) => (await acct()).sign(m),
    parse: (to) => {
      const r = validateBitcoinAddress(to);
      return r.success && r.compatibleNetworks.includes(want) ? (/^(bc|tb|bcrt)1/i.test(to) ? to.toLowerCase() : to) : null;
    },
    key: (a) => (/^(bc|tb|bcrt)1/i.test(a) ? a.toLowerCase() : a),
    balance: () => needRpc(async () => (await acct()).getBalance()),
    fee: (_a, to, amount) => needRpc(async () => (await (await acct()).quoteSendTransaction({ to, value: amount })).fee),
    send: (_a, to, amount) =>
      needRpc(async () => {
        const { hash, fee } = await (await acct()).sendTransaction({ to, value: amount });
        // Blocks take about ten minutes: the square, not the wallet, waits for finality.
        return { tx_ref: hash, settle: async () => ({ ok: true, confirmed: false, fee_base: fee }) };
      }),
  };
}

// ---------- Lightning, through Spark ----------
// Spark needs its operators even to derive the address (it signs in with the identity key), so this
// family is opt-in. Pays BOLT11 invoices (or Spark addresses); proofs use the Spark identity key.

interface SparkAccount extends Account {
  payLightningInvoice(o: { invoice: string; maxFeeSats: number; amountSatsToSend?: number }): Promise<{ id: string; paymentPreimage?: string }>;
  quotePayLightningInvoice(o: { encodedInvoice: string; amountSats?: number }): Promise<bigint>;
}

const MAX_LN_FEE_SATS = 1_000;

function lightning(net: NetworkDef, acct: () => Promise<Account>): Chain {
  const spark = acct as () => Promise<SparkAccount>;
  const invoiceNet = net.testnet ? 'regtest' : 'bitcoin';
  const invoice = (to: string) => {
    const d = to.startsWith('ln') ? decodeInvoice(to) : undefined;
    return d?.success ? d.data : undefined;
  };
  const zeroAmount = (to: string) => !invoice(to)?.millisatoshis;
  return {
    net,
    scheme: 'spark-identity-ecdsa',
    address: async () => (await acct()).getAddress(),
    sign: async (m) => (await acct()).sign(m),
    parse: (to) => {
      const s = to.trim().toLowerCase().replace(/^lightning:/, '');
      if (validateLightningInvoice(s).success) return invoice(s)?.network === invoiceNet ? s : null;
      const sp = validateSparkAddress(to);
      return sp.success && sp.type === 'spark' && sp.compatibleNetworks.includes(net.testnet ? 'regtest' : 'mainnet') ? to : null;
    },
    key: (a) => a.toLowerCase(),
    checkAmount: (to, amount) => {
      const inv = invoice(to);
      if (!inv) return null;
      if (inv.timeExpireDate && inv.timeExpireDate * 1000 < Date.now()) return 'the invoice has expired';
      if (inv.millisatoshis && BigInt(inv.millisatoshis) !== amount * 1000n) return `the invoice is for ${inv.millisatoshis} millisatoshis, not ${amount} sats`;
      return null;
    },
    balance: async () => (await acct()).getBalance(),
    fee: async (_a, to, amount) =>
      invoice(to) ? (await spark()).quotePayLightningInvoice({ encodedInvoice: to, amountSats: zeroAmount(to) ? Number(amount) : undefined }) : 0n,
    send: async (_a, to, amount) => {
      if (invoice(to)) {
        const r = await (await spark()).payLightningInvoice({ invoice: to, maxFeeSats: MAX_LN_FEE_SATS, amountSatsToSend: zeroAmount(to) ? Number(amount) : undefined });
        return { tx_ref: r.paymentPreimage ?? r.id, settle: async () => ({ ok: true, confirmed: Boolean(r.paymentPreimage) }) };
      }
      const { hash } = await (await acct()).sendTransaction({ to, value: amount });
      return { tx_ref: hash, settle: async () => ({ ok: true, confirmed: true }) };
    },
  };
}
