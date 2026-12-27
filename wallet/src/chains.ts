// Each enabled network, reached through Tether's WDK: one WDK instance holds the seed and one
// wallet module per network (EVM, Bitcoin, Solana, Tron, and Spark for Lightning).
// Modules load lazily, so a wallet that only uses EVM never loads the others.
import { setTimeout as sleep } from 'node:timers/promises';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import type { RpcTransport } from '@solana/rpc';
import WDK, { type IWalletAccount } from '@tetherto/wdk';
import { validateBitcoinAddress, validateLightningInvoice, validateSparkAddress, validateTronAddress } from '@tetherto/wdk-utils';
import { decode as decodeInvoice } from '@tetherto/wdk-utils/bolt11';
import { displayAmount, toBase, type AssetDef, type NetworkDef } from '@utopia/networks';
import { FetchRequest, JsonRpcProvider, Network } from 'ethers';
import { getAddress, isAddress, keccak256, type Hex } from 'viem';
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
  error?: unknown; // sending it failed, so it may not have gone out: only finding it says that it did
  settle(): Promise<Settled>;
}

/** The payment failed before anything went out. */
export class NotSent extends Error {}

/** Gets a transaction's reference just before it goes out. If it fails, nothing does. */
export type Going = (tx_ref: string) => Promise<void>;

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
  refuses?(asset: AssetDef, to: string, amount: bigint, left: bigint): Promise<string | null>; // why the network would refuse it, `left` being what stays in the fee asset
  sign(message: string): Promise<string>;
  send(asset: AssetDef, to: string, amount: bigint, going: Going): Promise<Broadcast>;
}

/** How long the wallet looks for a payment that it sent. Many agents wait a minute for an answer, and then ask again. */
const LOOK_MS = 40_000;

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

  private account(net: NetworkDef, load: () => Promise<{ default: unknown }>, config: object | (() => Promise<object>)): () => Promise<Account> {
    const register = once(async () => {
      const Manager = (await load()).default, c = typeof config === 'function' ? await config() : config;
      // registerWallet's generic signature can't follow each module's own config type, hence the cast.
      (this.wdk.registerWallet as (id: string, m: unknown, c: object) => WDK).call(this.wdk, net.id, Manager, c);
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
        const network = new Network(net.id, net.chainId!), maxFee = maxFeeOf(net, MAX_FEE.evm), out: Out = {};
        const request = (u: string) => Object.assign(new FetchRequest(u), { timeout: 30_000 });
        class Provider extends JsonRpcProvider {
          override async send(method: string, params: unknown[]): Promise<unknown> {
            if (method === 'eth_sendRawTransaction') await out.going!(keccak256(params[0] as Hex));
            return super.send(method, params);
          }
        }
        const ps = urls.map((u) => new Provider(request(u), network, { staticNetwork: true, cacheTimeout: -1 }));
        this.providers.push(...ps);
        const acct = this.account(net, () => import('@tetherto/wdk-wallet-evm'), {
          provider: ps.length > 1 ? ps : ps[0], chainId: net.chainId, transferMaxFee: maxFee, transactionMaxFee: maxFee,
        });
        return generic(net, acct, needRpc, {
          scheme: 'eip191',
          maxFee,
          parse: (to) => (isAddress(to) ? getAddress(to) : null),
          key: (a) => a.toLowerCase(),
          interval: net.local ? 100 : 2_000,
          out,
          logIndex: evmLogIndex,
        });
      }
      case 'solana': {
        const maxFee = maxFeeOf(net, MAX_FEE.solana), out: Out = {}, rpc = once(() => solanaRpc(urls, (signature) => out.going!(signature)));
        const acct = this.account(net, () => import('@tetherto/wdk-wallet-solana'), async () => ({ provider: await rpc(), commitment: 'confirmed', transferMaxFee: maxFee, transactionMaxFee: maxFee }));
        return generic(net, acct, needRpc, {
          scheme: 'ed25519',
          maxFee,
          parse: solanaAddress,
          key: (a) => a,
          interval: 1_000,
          out,
          refuses: async (a, to, amount, left) => {
            const r = await rpc(), at = to as Parameters<typeof r.getAccountInfo>[0], show = (x: bigint) => displayAmount(x, net.assets[0]!);
            // A token account can have a key too, and WDK would open an account for it that nobody controls.
            const theirs = (await r.getAccountInfo(at, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }).send()).value;
            if (theirs && theirs.owner !== '1'.repeat(32)) return `${to} belongs to a program on ${net.name}: it is a token account or the like, not somebody’s address, and what is sent there can be lost.`;
            // Solana takes no account with less than a minimum in SOL, unless it is empty. It would refuse the payment
            // only once sent, when the wallet can't tell whether it went out.
            const least = await r.getMinimumBalanceForRentExemption(0n).send(), has = theirs?.lamports ?? 0n;
            if (left > 0n && left < least) return `It would leave ${show(left)} in this wallet, and ${net.name} takes no less than ${show(least)}, unless it is nothing.`;
            return a.kind === 'native' && has + amount < least ? `${net.name} takes no account under ${show(least)}, and the payee’s has ${show(has)}: pay at least ${show(least - has)}.` : null;
          },
        });
      }
      case 'tron': {
        const maxFee = maxFeeOf(net, MAX_FEE.tron);
        const acct = this.account(net, () => import('@tetherto/wdk-wallet-tron'), {
          provider: provider ?? 'http://127.0.0.1:0', transferMaxFee: maxFee, transactionMaxFee: maxFee,
        });
        return generic(net, acct, needRpc, {
          scheme: 'tip191',
          maxFee,
          parse: (to) => (validateTronAddress(to).success ? to : null),
          key: (a) => a,
          interval: 3_000,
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

const maxFeeOf = (net: NetworkDef, otherwise: bigint) => (net.maxFee ? toBase(net.maxFee, net.assets.find((a) => a.asset === net.feeAsset)!.decimals) : otherwise);

/** Only an address with a key. WDK takes any, and what is sent to a token account's as if it were a person's is lost. */
function solanaAddress(to: string): string | null {
  try {
    return ed25519.Point.fromBytes(base58.decode(to)).isSmallOrder() ? null : to;
  } catch {
    return null;
  }
}

/** One client for all of a network's servers. A call goes on to the next one when a server fails, answers with an error
 *  or takes longer than 10 seconds, which WDK's own failover never does. Passing a payment on is safe: it is the same
 *  signed transaction, and the network takes it once. */
async function solanaRpc(urls: string[], going: Going) {
  const { createDefaultRpcTransport, createSolanaRpcFromTransport } = await import('@solana/rpc');
  const servers = urls.map((url): RpcTransport => createDefaultRpcTransport({ url }));
  const ask: RpcTransport = async <T>(request: Parameters<RpcTransport>[0]) => {
    const { method, params } = request.payload as { method: string; params: string[] };
    if (method === 'sendTransaction') await going(base58.encode(base64.decode(params[0]!).slice(1, 65)));
    let no: T | undefined, failure: unknown;
    for (const server of [...servers]) {
      try {
        const answer = await server<T>({ ...request, signal: AbortSignal.timeout(10_000) });
        if (!(answer as { error?: unknown }).error) return answer;
        no ??= answer;
      } catch (e) {
        failure ??= e;
        servers.push(...servers.splice(servers.indexOf(server), 1)); // from now on it is asked last
      }
    }
    if (no) return no;
    throw failure;
  };
  return createSolanaRpcFromTransport(ask);
}

/** Who is told, on this network, what is about to go out. */
interface Out { going?: Going }

interface GenericOpts {
  scheme: string;
  maxFee: bigint;
  parse: (to: string) => string | null;
  key: (a: string) => string;
  interval: number; // between one look at a payment and the next
  out?: Out; // where a payment's reference is known before it goes out
  refuses?: Chain['refuses'];
  logIndex?: (receipt: unknown, token: string, from: string, to: string, amount: bigint) => number | undefined;
}

function generic(net: NetworkDef, acct: () => Promise<Account>, needRpc: <T>(f: () => Promise<T>) => Promise<T>, o: GenericOpts): Chain {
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
        const q: { fee: bigint; rent?: bigint } = a.kind === 'native' ? await x.quoteSendTransaction({ to, value: amount }) : await x.quoteTransfer({ token: a.contract!, recipient: to, amount });
        return q.fee + (q.rent ?? 0n); // on Solana, whoever first pays somebody a token also opens their account for it
      }),
    refuses: o.refuses && ((...payment) => needRpc(() => o.refuses!(...payment))),
    send: (a, to, amount, going) =>
      needRpc(async () => {
        const x = await acct();
        const from = await x.getAddress();
        let hash = '', error: unknown;
        if (o.out) o.out.going = async (ref) => (await going(ref), void (hash = ref));
        try {
          const r = a.kind === 'native' ? await x.sendTransaction({ to, value: amount }) : await x.transfer({ token: a.contract!, recipient: to, amount });
          hash ||= r.hash; // what the server calls it only counts where the wallet can't tell
        } catch (e) {
          if (!o.out) throw e;
          if (!hash) throw new NotSent('Nothing went out', { cause: e });
          error = e;
        }
        return {
          tx_ref: hash,
          error,
          async settle(): Promise<Settled> {
            // The kit stops at the first server that fails, and takes one that is behind for a network that dropped the
            // payment. It may be landing: this looks until its time is up, and not a moment more.
            const { interval } = o, late = AbortSignal.timeout(LOOK_MS), up = new Promise<undefined>((end) => late.addEventListener('abort', () => end(undefined)));
            const look = async () => {
              for (; !late.aborted; await sleep(interval)) {
                const r = await x.waitForTransaction(hash, { target: 'confirmed', interval, timeout: 5 * interval }).catch(() => undefined);
                if (r && r.finality !== 'dropped') return r;
              }
              return undefined;
            };
            const r = await Promise.race([look(), up]);
            if (!r) return { ok: true, confirmed: false };
            if (r.success === false) return { ok: false, confirmed: true, reason: 'the transaction failed on chain', fee_base: r.fee };
            const log_index = a.kind === 'token' ? o.logIndex?.(r, a.contract!, from, to, amount) : undefined;
            return { ok: true, confirmed: true, fee_base: r.fee, log_index };
          },
        };
      }),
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
