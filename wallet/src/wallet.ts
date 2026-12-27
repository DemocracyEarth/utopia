// The Utopia wallet. Its keys stay on this computer; the model asks, the wallet signs within the caps
// its human set, and a payment over them waits for the human's approval (GENESIS §3, principle 7).
import { displayAmount, findNetwork, fromBase, isReal, parseProofMessage, pickNetworks as pick, rpcUrls, toBase, type AssetDef, type NetworkDef } from '@utopia/networks';
import { allEnds, dealId, ESCROW_ABI, HOLD_GAS, holdToSign, moveTx, readDeal, reviewEnds, totalOf, type Move } from '@utopia/networks/escrow';
import { join } from 'node:path';
import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, type Hex } from 'viem';
import { DEFAULT_CAPS, capDecimals, normalizeCaps, overCaps, spentToday, type AssetCaps, type Caps } from './caps.ts';
import { Chains, type Broadcast, type Chain, type Settled } from './chains.ts';
import { FILE, WalletError, defaultHome, ensureDir, exists, readJson, withLock, writeSecure } from './files.ts';
import { newMnemonic, normalizeMnemonic, openSeed, recordKey, sealSeed, type KeystoreFile } from './keystore.ts';
import { APPROVAL_TTL_MS, Records, newId, type Approval, type ApprovalView, type PayRequest, type PaymentRecord } from './records.ts';

export interface PayInput {
  network: string;
  asset: string;
  to: string;
  amount: string; // display units: "2.5"
  counterparty: string; // the payee's square handle: @kenji/cobalt
  reference: string; // a job or assignment id, or a note
  approval_id?: string;
}

export type PayResult =
  | { status: 'sent'; network: string; asset: string; amount: string; amount_base: string; from: string; to: string; tx_ref: string; log_index?: number }
  | { status: 'needs_approval'; approval_id: string; reason: string }
  | { status: 'refused'; reason: string } // nothing was sent
  | { status: 'failed'; reason: string; tx_ref?: string }; // the network failed; with tx_ref, a transaction went out

/** The moves this wallet makes on a deal. The arbiter's is a person's, on the job's page. */
export const ESCROW_MOVES = ['hold', 'pay', 'object', 'reclaim', 'take', 'give_back'] as const satisfies Move[];
export interface EscrowInput {
  network: string;
  move: (typeof ESCROW_MOVES)[number];
  deal: unknown; // exactly as the square gives it
  counterparty: string; // the other side's square handle
  reference: string; // the assignment
  approval_id?: string;
}
export type EscrowResult =
  | { status: 'sent'; network: string; move: string; deal_id: string; tx_ref: string }
  | Exclude<PayResult, { status: 'sent' }>;

export type ProofResult =
  | { status: 'signed'; network: string; address: string; signature: string; scheme: string }
  | { status: 'refused'; reason: string };

export interface NetworkStatus {
  network: string;
  name: string;
  family: string;
  address: string | null;
  balances: { asset: string; balance: string; balance_base: string }[];
  error?: string;
}

export interface ApprovalSummary {
  approval_id: string;
  status: string;
  network: string;
  asset: string;
  amount: string;
  to: string;
  counterparty: string;
  reference: string;
  deal?: string; // it would be locked in the escrow, not sent to them
  reason: string;
  created: string;
  expires: string;
}

export type Money = 'real' | 'test';

export interface WalletStatus {
  agent: string | null;
  money: Money; // real money, or test coins worth nothing
  day: string; // the UTC day the daily caps count
  networks: NetworkStatus[];
  caps: Caps;
  spent_today: Record<string, string>;
  pending_approvals: ApprovalSummary[];
  warnings: string[];
}

export interface OpenOptions {
  home?: string; // default: $UTOPIA_WALLET_HOME, else ~/.utopia-wallet
  passphrase?: string; // default: $UTOPIA_WALLET_PASSPHRASE
  rpc?: Record<string, string[]>; // per network id; wins over UTOPIA_RPC_<ID> and the registry defaults
  networks?: string[]; // ids, `mainnet` or `testnet`; default: $UTOPIA_WALLET_NETWORKS, else all the wallet's kind of money moves on
  now?: () => Date; // tests
}

const HANDLE = /^@[a-z0-9_]{2,20}(\/[a-z0-9_-]{2,24})?$/;
const MATCHED = ['network', 'asset', 'to', 'amount_base', 'counterparty', 'reference', 'deal'] as const;

const refused = (reason: string) => ({ status: 'refused' as const, reason });
const clip = (s: string, n = 200) => (s.length > n ? s.slice(0, n) + '…' : s);
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

function passphraseFrom(p: string | undefined): string {
  const v = p ?? process.env.UTOPIA_WALLET_PASSPHRASE;
  if (!v) throw new WalletError('A passphrase is needed: set UTOPIA_WALLET_PASSPHRASE.');
  return v;
}

const moneyOf = (nets: NetworkDef[]): Money => (isReal(nets) ? 'real' : 'test');

/** Creates a wallet in its home: a new BIP-39 seed (or the one given), encrypted. Its networks say whether it is for
 *  real money or for test coins, and that never changes. Without `caps`, one for real money asks the human for every
 *  payment. Show the mnemonic to the human once; never log it. */
export async function createWallet(opts: { home?: string; passphrase?: string; mnemonic?: string; networks?: string[]; caps?: Caps; now?: () => Date } = {}): Promise<{ home: string; mnemonic: string; money: Money }> {
  const home = opts.home ?? defaultHome();
  const passphrase = passphraseFrom(opts.passphrase);
  const mnemonic = opts.mnemonic !== undefined ? normalizeMnemonic(opts.mnemonic) : newMnemonic();
  const now = (opts.now ?? (() => new Date()))();
  const money = moneyOf(pickNetworks(opts.networks));
  const keystore = sealSeed(mnemonic, passphrase, now); // validates both before anything is written
  await ensureDir(home);
  return withLock(home, async () => {
    if (await exists(join(home, FILE.keystore))) throw new WalletError(`A wallet already exists in ${home}.`);
    const records = new Records(home, recordKey(mnemonic), () => now);
    await records.saveCaps(opts.caps ?? (money === 'real' ? {} : DEFAULT_CAPS));
    await records.saveMeta({ version: 1, created: now.toISOString(), backed_up: opts.mnemonic !== undefined, money });
    await writeSecure(join(home, FILE.keystore), JSON.stringify(keystore, null, 2) + '\n'); // last: the wallet exists once this does
    return { home, mnemonic, money };
  });
}

/** Opens a wallet: decrypts the seed and connects each enabled network through WDK. Call close() when done. */
export async function openWallet(opts: OpenOptions = {}): Promise<Wallet> {
  const home = opts.home ?? defaultHome();
  const passphrase = passphraseFrom(opts.passphrase);
  const keystore = await readJson<KeystoreFile>(join(home, FILE.keystore));
  if (!keystore) throw new WalletError(`There is no wallet in ${home}: run \`utopia-wallet init\` first.`);
  const mnemonic = openSeed(keystore, passphrase), now = opts.now ?? (() => new Date());
  const { meta, valid } = await new Records(home, recordKey(mnemonic), now).meta();
  const money = valid && meta ? meta.money ?? 'test' : undefined; // unknown: pay() refuses until the human fixes meta.json
  const networks = pickNetworks(opts.networks, money);
  if (money && money !== moneyOf(networks)) {
    // Its limits were set for the other kind of money.
    const [is, are] = money === 'test' ? ['test coins', 'move real money'] : ['real money', 'are test networks'];
    throw new WalletError(`This wallet is for ${is}, and ${networks.map((n) => n.name).join(', ')} ${are}. Use another wallet for those: set UTOPIA_WALLET_HOME to a new folder and run \`utopia-wallet init\`.`);
  }
  return new Wallet(home, mnemonic, networks, opts.rpc ?? {}, now);
}

/** A wallet's networks: those listed, else those the square checks payments on, for its kind of money. */
export function pickNetworks(listed?: string[], money: Money = 'real', env: NodeJS.ProcessEnv = process.env): NetworkDef[] {
  try {
    return pick(listed?.join() || env.UTOPIA_WALLET_NETWORKS || (money === 'real' ? 'mainnet' : 'testnet'));
  } catch (e) {
    throw new WalletError((e as Error).message);
  }
}

/** Text safe to show the model: no seed, no URL paths or credentials, no long hex, bounded length. */
export function redact(text: string, secrets: string[] = []): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join('[redacted]');
  out = out.replace(/\b([a-z][a-z0-9+.-]*):\/\/([^\s/"'?#]+)[^\s"']*/gi, (_m, scheme: string, host: string) => `${scheme}://${host.replace(/^[^@]*@/, '')}`);
  out = out.replace(/\b(0x)?[0-9a-fA-F]{64,}\b/g, '[hex]');
  return out.length > 300 ? out.slice(0, 299) + '…' : out;
}

async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new WalletError(`${what} timed out`)), ms)));
  try {
    return await Promise.race([p, t]);
  } finally {
    clearTimeout(timer);
  }
}

/** How a payment leaves: straight to its payee, or to the escrow. `fee` comes before the wallet writes it down as spent, so it
 *  must not give anybody something signed. `lasts`: what it signs can still be used by others if the transaction fails. */
interface Way { fee(): Promise<bigint>; send(): Promise<Broadcast>; note?: string; lasts?: boolean }

const DAY_S = 86_400;
const minute = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

interface Valid {
  net: NetworkDef;
  chain: Chain;
  asset: AssetDef;
  amount_base: bigint;
  to_key: string;
  request: PayRequest;
}

export class Wallet {
  readonly #mnemonic: string;
  readonly #chains: Chains;
  readonly #records: Records;

  constructor(
    readonly home: string,
    mnemonic: string,
    readonly networks: NetworkDef[],
    rpc: Record<string, string[]>,
    private readonly now: () => Date,
  ) {
    this.#mnemonic = mnemonic;
    this.#chains = new Chains(mnemonic, networks, (n) => rpc[n.id] ?? rpcUrls(n));
    this.#records = new Records(home, recordKey(mnemonic), now);
  }

  close(): void {
    this.#chains.dispose();
  }

  safeError(e: unknown): string {
    const msg = e instanceof WalletError ? e.message : e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
    return redact(msg, [this.#mnemonic]);
  }

  #chain(network: string): Chain {
    const c = this.#chains.get(network);
    if (c) return c;
    throw new WalletError(findNetwork(network) ? `${network} is not enabled in this wallet.` : `Unknown network: ${clip(network, 40)}`);
  }

  async address(network: string): Promise<string> {
    return this.#chain(network).address();
  }

  // ---------- status ----------

  async status(): Promise<WalletStatus> {
    const now = this.now();
    const [caps, spends, approvals, meta] = await Promise.all([this.#records.caps(), this.#records.spends(), this.#records.approvals(), this.#records.meta()]);
    const networks = await Promise.all(this.networks.map((n) => this.#networkStatus(n)));
    const warnings: string[] = [];
    if (!caps.valid) warnings.push('caps.json is missing or was changed outside the CLI, so payments are refused until the human runs `utopia-wallet caps set`.');
    else if (!Object.keys(caps.caps).length) warnings.push('The human has set no limits yet, so every payment waits for them. They set them on a terminal, for example: `utopia-wallet caps set --asset USDC --per-payment 5 --per-day 20 --per-counterparty 10`.');
    if (!meta.valid) warnings.push('meta.json is missing or was changed outside the CLI, so payments are refused until the human runs `utopia-wallet agent --reset`.');
    if (!meta.meta?.backed_up) warnings.push('The seed has not been backed up yet: ask the human to run `utopia-wallet backup` on a terminal.');
    for (const n of networks) {
      const def = findNetwork(n.network)!;
      const fee = n.balances.find((b) => b.asset === def.feeAsset);
      if (fee?.balance_base === '0' && n.balances.some((b) => b.asset !== def.feeAsset && b.balance_base !== '0')) warnings.push(`${def.name}: no ${def.feeAsset} left to pay fees.`);
    }
    return {
      agent: (meta.valid && meta.meta?.agent) || null,
      money: moneyOf(this.networks),
      day: now.toISOString().slice(0, 10),
      networks,
      caps: caps.caps,
      spent_today: spentToday(spends, now),
      pending_approvals: approvals.filter((a) => (a.status === 'pending' || a.status === 'approved') && a.valid).map(summary),
      warnings,
    };
  }

  async #networkStatus(net: NetworkDef): Promise<NetworkStatus> {
    const chain = this.#chain(net.id);
    const base = { network: net.id, name: net.name, family: net.family };
    let address: string;
    try {
      address = await withTimeout(chain.address(), 20_000, `${net.name} address`);
    } catch (e) {
      return { ...base, address: null, balances: [], error: this.safeError(e) };
    }
    const balances: NetworkStatus['balances'] = [];
    // The fee asset first: if the network can't be read, one error says so.
    for (const a of [...net.assets].sort((x, y) => Number(y.asset === net.feeAsset) - Number(x.asset === net.feeAsset))) {
      try {
        const b = await withTimeout(chain.balance(a), 10_000, `${net.name} balance`);
        balances.push({ asset: a.asset, balance: fromBase(b, a.decimals), balance_base: b.toString() });
      } catch (e) {
        return { ...base, address, balances, error: this.safeError(e) };
      }
    }
    return { ...base, address, balances };
  }

  // ---------- address proofs ----------

  /** Signs only a Utopia address proof (see @utopia/networks) for this wallet's own address. */
  async proveAddress(message: string): Promise<ProofResult> {
    const f = typeof message === 'string' ? parseProofMessage(message) : null;
    if (!f) return refused('This is not a Utopia address proof. The wallet signs only the exact proof message the square issues, and nothing else.');
    const chain = this.#chains.get(f.network);
    if (!chain) return refused(`The proof is for ${clip(f.network, 40)}, which is not enabled in this wallet.`);
    const address = await chain.address();
    if (chain.key(f.address) !== chain.key(address)) return refused(`The proof names ${clip(f.address, 130)}, which is not this wallet's ${chain.net.name} address (${address}).`);
    return withLock(this.home, async () => {
      const { meta, valid } = await this.#records.meta();
      if (!meta || !valid) return refused('meta.json is missing or was changed outside the CLI: the human can fix it with `utopia-wallet agent --reset`.');
      if (meta.agent && meta.agent !== f.agent) return refused(`This wallet proves addresses only for ${meta.agent}. The human can change that with \`utopia-wallet agent --reset\`.`);
      if (!meta.agent) await this.#records.saveMeta({ ...meta, agent: f.agent }); // one agent per wallet: bound on first proof
      return { status: 'signed' as const, network: f.network, address, signature: await chain.sign(message), scheme: chain.scheme };
    });
  }

  // ---------- payments ----------

  async pay(input: PayInput): Promise<PayResult> {
    const id = newId('pay', 8);
    const raw = {
      network: str(input?.network).trim(), asset: str(input?.asset).trim().toUpperCase(), to: str(input?.to).trim(), amount: str(input?.amount).trim(),
      counterparty: str(input?.counterparty).trim().toLowerCase(), reference: str(input?.reference).trim(),
    };
    const approvalId = input?.approval_id === undefined ? undefined : str(input.approval_id).trim();
    const v = this.#validate(raw);
    if ('reason' in v) {
      const clipped = Object.fromEntries(Object.entries(raw).map(([k, x]) => [k, clip(x)])) as typeof raw;
      await this.#records.logPayment({ id, at: this.now().toISOString(), status: 'refused', ...clipped, reason: v.reason, approval_id: approvalId && clip(approvalId, 40) });
      return refused(v.reason);
    }
    return this.#spend(id, v, approvalId, { fee: () => v.chain.fee(v.asset, v.request.to, v.amount_base), send: () => v.chain.send(v.asset, v.request.to, v.amount_base) });
  }

  /** Everything that takes money out of this wallet goes through here: the caps, the human's approvals and the record. */
  async #spend(id: string, v: Valid, approvalId: string | undefined, way: Way): Promise<PayResult> {
    let from: string;
    try {
      from = await withTimeout(v.chain.address(), 30_000, `${v.net.name} address`);
    } catch (e) {
      return { status: 'failed', reason: `Couldn't reach ${v.net.name}: ${this.safeError(e)}` };
    }
    const record = { id, ...v.request, ...(v.request.deal && { move: 'hold' }), to_key: v.to_key, from, approval_id: approvalId };
    const finish = async (r: PayResult, extra: Partial<PaymentRecord> = {}): Promise<PayResult> => {
      await this.#records.logPayment({ ...record, at: this.now().toISOString(), status: r.status, reason: 'reason' in r ? r.reason : undefined, ...extra });
      return r;
    };

    // Everything up to the broadcast runs under the lock, so concurrent payments can't both fit under a cap.
    const step = await withLock(this.home, async (): Promise<{ done: PayResult } | { sent: Broadcast }> => {
      if (v.to_key === v.chain.key(from)) return { done: await finish(refused('The wallet cannot pay itself.')) };
      if (!(await this.#records.meta()).valid) return { done: await finish(refused('meta.json is missing or was changed outside the CLI, so no payment is sent until the human runs `utopia-wallet agent --reset`.')) };
      let approval: Approval | undefined;
      if (approvalId !== undefined) {
        approval = await this.#records.rawApproval(approvalId);
        const problem = this.#checkApproval(approval, approvalId, v);
        if (problem) return { done: await finish(problem) };
      } else {
        const caps = await this.#records.caps();
        if (!caps.valid) return { done: await finish(refused('caps.json is missing or was changed outside the CLI, so no payment is sent until the human runs `utopia-wallet caps set`.')) };
        const over = overCaps(caps.caps, { network: v.net.id, asset: v.asset.asset, amount_base: v.amount_base, counterparty: v.request.counterparty, to_key: v.to_key, deal: v.request.deal }, await this.#records.spends(), this.now());
        if (over) {
          const a = await this.#requestApproval(v.request, way.note ? `${over}. ${way.note}` : over);
          const reason = `Over the human's caps: ${over}. The human can approve it with \`utopia-wallet approve ${a.id}\`; then make the same call again with the same arguments and approval_id "${a.id}". It expires at ${a.expires}.`;
          return { done: await finish({ status: 'needs_approval', approval_id: a.id, reason }, { approval_id: a.id }) };
        }
      }
      const short = await withTimeout(this.#checkFunds(v, way), 30_000, `${v.net.name} balance and fee check`).catch(
        (e): PayResult => ({ status: 'failed', reason: `Couldn't check the balance and fee on ${v.net.name}: ${this.safeError(e)}` }),
      );
      if (short) return { done: await finish(short) };
      if (approval) await this.#records.putApproval({ ...approval, status: 'used', used: this.now().toISOString(), payment_id: id });
      await this.#records.logPayment({ ...record, at: this.now().toISOString(), status: 'submitting' }); // counts toward the caps from now on
      try {
        const sent = await way.send();
        await this.#records.logPayment({ id, tx_ref: sent.tx_ref });
        return { sent };
      } catch (e) {
        // Some errors come after the transaction went out (a timeout, a dropped connection): count it, to be safe.
        const reason = e instanceof NotAllowed ? `${e.message} It was signed already, so it counts toward today's caps.`
          : `Sending failed: ${this.safeError(e)}. Check the balance before trying again: if it went out after all, it already counts toward today's caps.`;
        return { done: await finish({ status: 'failed', reason }, { maybe_sent: true }) };
      }
    });
    if ('done' in step) return step.done;

    const tx_ref = step.sent.tx_ref;
    const s: Settled = await step.sent.settle().catch(() => ({ ok: true, confirmed: false }));
    const extra = { tx_ref, confirmed: s.confirmed, log_index: s.log_index, fee_base: s.fee_base?.toString() };
    if (!s.ok) return finish({ status: 'failed', reason: `The payment did not go through: ${s.reason ?? 'unknown error'}.`, tx_ref }, { ...extra, ...(way.lasts && { maybe_sent: true }) });
    const { network, asset, amount, amount_base, to } = v.request;
    const sent: PayResult = { status: 'sent', network, asset, amount, amount_base, from, to, tx_ref };
    if (extra.log_index !== undefined) sent.log_index = extra.log_index;
    return finish(sent, extra);
  }

  #validate(raw: Omit<PayRequest, 'amount_base'>): Valid | { reason: string } {
    const net = findNetwork(raw.network);
    if (!net) return { reason: `Unknown network "${clip(raw.network, 40)}". wallet_status lists this wallet's networks.` };
    const chain = this.#chains.get(net.id);
    if (!chain) return { reason: `${net.name} is not enabled in this wallet.` };
    const asset = net.assets.find((a) => a.asset === raw.asset);
    if (!asset) return { reason: `${clip(raw.asset, 20)} is not available on ${net.name}, which has ${net.assets.map((a) => a.asset).join(', ')}.` };
    const to = chain.parse(raw.to);
    if (!to) return { reason: `"${clip(raw.to, 130)}" is not a valid ${net.name} address.` };
    let amount_base: bigint;
    try {
      amount_base = toBase(raw.amount, asset.decimals);
    } catch (e) {
      return { reason: `amount: ${(e as Error).message}. Give it in display units, like "2.5".` };
    }
    if (amount_base <= 0n) return { reason: 'The amount must be more than zero.' };
    const invoiceProblem = chain.checkAmount?.(to, amount_base);
    if (invoiceProblem) return { reason: `Can't pay this invoice: ${invoiceProblem}.` };
    if (!HANDLE.test(raw.counterparty)) return { reason: 'counterparty must be the payee\'s square handle, like @kenji/cobalt.' };
    // No control or bidi characters: the human reads the reference when approving.
    if (!raw.reference || raw.reference.length > 200 || /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(raw.reference))
      return { reason: 'reference must be a job or assignment id, or a short note on one line (1 to 200 characters).' };
    const request: PayRequest = { ...raw, network: net.id, asset: asset.asset, to, amount: fromBase(amount_base, asset.decimals), amount_base: amount_base.toString() };
    return { net, chain, asset, amount_base, to_key: chain.key(to), request };
  }

  #checkApproval(a: Approval | undefined, id: string, v: Valid): PayResult | null {
    if (!a) return refused(`There is no approval ${clip(id, 40)}.`);
    const view = this.#records.view(a);
    if (!view.valid) return refused(`Approval ${id} failed its integrity check: approvals.json was changed outside the CLI.`);
    if (view.status === 'pending') return { status: 'needs_approval', approval_id: id, reason: `Approval ${id} is still waiting for the human (\`utopia-wallet approve ${id}\`). It expires at ${a.expires}.` };
    if (view.status === 'denied') return refused(`The human denied approval ${id}.`);
    if (view.status === 'used') return refused(`Approval ${id} was already used, by payment ${a.payment_id}.`);
    if (view.status === 'expired') return refused(`Approval ${id} expired at ${a.expires}.`);
    const differ = MATCHED.filter((k) => (k === 'to' ? v.chain.key(a.request.to) !== v.to_key : a.request[k] !== v.request[k]));
    if (differ.length) return refused(`This payment doesn't match approval ${id} (${differ.join(', ')} differ). An approval covers exactly the payment the human approved.`);
    return null;
  }

  async #requestApproval(request: PayRequest, reason: string): Promise<ApprovalView> {
    const all = await this.#records.approvals();
    const same = all.find((a) => a.status === 'pending' && a.valid && MATCHED.every((k) => a.request[k] === request[k]));
    if (same) return same; // asking again doesn't flood the human with copies
    let id = newId('apr');
    while (all.some((a) => a.id === id)) id = newId('apr');
    const now = this.now();
    return this.#records.putApproval({ id, status: 'pending', created: now.toISOString(), expires: new Date(now.getTime() + APPROVAL_TTL_MS).toISOString(), reason, request });
  }

  async #checkFunds(v: Valid, way: Way): Promise<PayResult | null> {
    const { net, chain, asset, amount_base: amount } = v;
    const feeAsset = net.assets.find((a) => a.asset === net.feeAsset && a.kind === 'native') ?? asset;
    const show = (x: bigint, a: AssetDef) => displayAmount(x, a);
    try {
      const have = await chain.balance(asset);
      if (have < amount) return refused(`Not enough ${asset.asset} on ${net.name}: the wallet has ${show(have, asset)} and the payment is ${show(amount, asset)}.`);
      const feeHave = feeAsset === asset ? have : await chain.balance(feeAsset);
      if (feeAsset !== asset && feeHave === 0n) return refused(`No ${feeAsset.asset} on ${net.name} to pay the network fee.`);
      const fee = await way.fee();
      const dear = this.#tooDear(chain, fee);
      if (dear) return refused(dear);
      if (feeAsset === asset && have < amount + fee) return refused(`Not enough ${asset.asset} on ${net.name} for the payment plus about ${show(fee, asset)} in fees: the wallet has ${show(have, asset)}.`);
      if (feeAsset !== asset && feeHave < fee) return refused(`Not enough ${feeAsset.asset} on ${net.name} for the fee: the wallet has ${show(feeHave, feeAsset)} and needs about ${show(fee, feeAsset)}.`);
      return null;
    } catch (e) {
      if (e instanceof NotAllowed) return refused(e.message);
      return { status: 'failed', reason: `Couldn't check the balance and fee on ${net.name}: ${this.safeError(e)}` };
    }
  }

  /** Why a network's fee is more than this wallet pays, or null. */
  #tooDear(chain: Chain, fee: bigint): string | null {
    const { net, maxFee } = chain, a = net.assets.find((x) => x.asset === net.feeAsset)!;
    if (maxFee === undefined || fee <= maxFee) return null;
    return `${net.name} is expensive right now: the fee could reach ${displayAmount(fee, a)}, and this wallet pays at most ${displayAmount(maxFee, a)}. Try later, or on another network.`;
  }

  // ---------- the escrow ----------

  /** One move on the money of a job, held until its work is done (contracts/UtopiaEscrow.sol). The wallet makes the
   *  transaction itself, from the deal and the registry's addresses. Holding is a payment like any other: within the caps. */
  async escrow(input: EscrowInput): Promise<EscrowResult> {
    const network = str(input?.network).trim(), move = input?.move, net = findNetwork(network), chain = net && this.#chains.get(net.id), deal = readDeal(input?.deal);
    if (!ESCROW_MOVES.includes(move)) return refused(`A move is one of ${ESCROW_MOVES.join(', ')}.`);
    if (!net || !chain) return refused(net ? `${net.name} is not enabled in this wallet.` : `Unknown network "${clip(network, 40)}". wallet_status lists this wallet's networks.`);
    const e = net.escrow, calls = chain.contracts, asset = e && net.assets.find((a) => a.asset === e.asset);
    if (!e || !asset || !calls) return refused(`There is no escrow on ${net.name}.`);
    if (!deal) return refused('This is not a deal: pass it exactly as get_escrow gives it.');
    if (deal.token.toLowerCase() !== asset.contract!.toLowerCase()) return refused(`The escrow on ${net.name} holds ${e.asset}, and this deal names another coin.`);
    const me = chain.key(await chain.address()), asPoster = move !== 'take' && move !== 'give_back';
    if (chain.key(asPoster ? deal.poster : deal.worker) !== me)
      return refused(`Only the ${asPoster ? 'poster' : 'worker'} of this deal can do that, from ${asPoster ? deal.poster : deal.worker}, and this wallet is ${await chain.address()}.`);
    const id = dealId(deal), done = (r: PayResult): EscrowResult => (r.status === 'sent' ? { status: 'sent', network: net.id, move, deal_id: id, tx_ref: r.tx_ref } : r);
    const reference = str(input.reference).trim(), counterparty = str(input.counterparty).trim().toLowerCase();

    if (move === 'hold') {
      const now = Math.floor(this.now().getTime() / 1000);
      if (deal.start <= now) return refused(`It is too late to lock the money of this deal: it had to be before ${minute(deal.start)}, to leave its worker time.`);
      if (deal.due > now + 61 * DAY_S) return refused('The deadline of this deal is more than 60 days away.');
      if ([deal.poster, deal.worker].some((a) => chain.key(a) === chain.key(deal.arbiter))) return refused('The arbiter of this deal is one of its sides.');
      const v = this.#validate({ network: net.id, asset: e.asset, to: deal.worker, amount: fromBase(totalOf(e, deal), asset.decimals), counterparty, reference });
      if ('reason' in v) return refused(v.reason);
      v.request.deal = id;
      return done(await this.#spend(newId('pay', 8), v, input.approval_id === undefined ? undefined : str(input.approval_id).trim(), {
        fee: async () => {
          const query = { abi: ESCROW_ABI, functionName: 'states' } as const;
          const [state] = decodeFunctionResult({ ...query, data: (await calls.read({ to: e.contract, data: encodeFunctionData({ ...query, args: [[id]] }) })) as Hex });
          if (state!.status) throw new NotAllowed('The money of this deal is already locked, or was. get_escrow says where it stands.');
          return calls.price(HOLD_GAS);
        },
        // Whoever sees this signature can lock the money with it, so by now it counts as spent.
        send: async () => this.#allowed(calls.send(moveTx(net, deal, 'hold', { signature: await calls.sign(holdToSign(net, deal)) }))), lasts: true,
        note: `It is locked for this work, with the fee of ${displayAmount(totalOf(e, deal) - BigInt(deal.price), asset)}. Approve it as you would approve paying them: from then on your agent can let it go without asking you again, and if nobody objects by ${minute(reviewEnds(deal))}, the worker can take it. If your agent objects, ${deal.arbiter} decides who gets it. What nobody settles by ${minute(allEnds(deal))} is yours again`,
      }));
    }

    // Letting money go, or fighting for it, is only for the work it was locked for: a deal passed for another's would pay somebody else.
    const lock = asPoster && move !== 'reclaim' ? await this.#records.lockOf(net.id, id) : undefined;
    if (move === 'pay' && !lock) return refused(`This wallet has no record of locking the money of this deal, so it doesn't let it go. If the work is done, its worker can take it from ${minute(reviewEnds(deal))} on.`);
    if (lock && (lock.reference !== reference || lock.counterparty !== counterparty))
      return refused(`That is the deal this wallet locked for ${lock.reference}, with ${lock.counterparty}, and not for ${clip(reference, 100)}, with ${clip(counterparty, 60)}. Ask get_escrow again.`);

    // The rest moves what already left the wallet, or brings some in: only the network's fee is spent.
    const tx = moveTx(net, deal, move), payment = newId('pay', 8);
    const record = { id: payment, at: this.now().toISOString(), network: net.id, asset: e.asset, to: deal.worker, amount: '0', counterparty: clip(counterparty, 60), reference: clip(reference), from: await chain.address(), deal: id, move };
    return withLock(this.home, async () => {
      const finish = async (r: PayResult, extra: Partial<PaymentRecord> = {}): Promise<EscrowResult> => {
        await this.#records.logPayment({ ...record, status: r.status, reason: 'reason' in r ? r.reason : undefined, ...extra });
        return done(r);
      };
      try {
        const dear = this.#tooDear(chain, await withTimeout(this.#allowed(calls.fee(tx)), 30_000, `${net.name} fee check`));
        if (dear) return finish(refused(dear));
        const sent = await calls.send(tx), s = await sent.settle().catch((): Settled => ({ ok: true, confirmed: false }));
        const extra = { tx_ref: sent.tx_ref, confirmed: s.confirmed, fee_base: s.fee_base?.toString() };
        if (!s.ok) return finish({ status: 'failed', reason: `It did not go through: ${s.reason ?? 'unknown error'}.`, tx_ref: sent.tx_ref }, extra);
        return finish({ status: 'sent', network: net.id, asset: e.asset, amount: '0', amount_base: '0', from: record.from, to: deal.worker, tx_ref: sent.tx_ref }, extra);
      } catch (x) {
        return finish(x instanceof NotAllowed ? refused(x.message) : { status: 'failed', reason: `Couldn't do it on ${net.name}: ${this.safeError(x)}` });
      }
    });
  }

  /** The kit runs a transaction before it sends it. If the escrow refuses it, says why in words. */
  async #allowed<T>(run: Promise<T>): Promise<T> {
    try {
      return await run;
    } catch (e) {
      const data = (e as { data?: unknown }).data ?? (e as { cause?: { data?: unknown } }).cause?.data;
      if (typeof data !== 'string' || data === '0x') throw e;
      let name = '';
      try { name = decodeErrorResult({ abi: ESCROW_ABI, data: data as Hex }).errorName; } catch {}
      throw new NotAllowed(name === 'NotNow' ? 'The escrow says not now: this deal is already settled, or it is too early or too late for that. get_escrow says where it stands.'
        : name === 'BadDeal' ? 'The escrow doesn’t take this deal.' : 'The escrow refuses it: the money isn’t there, or its deadline passed. get_escrow says where it stands.');
    }
  }

  async payments(limit = 20): Promise<Omit<PaymentRecord, 'to_key'>[]> {
    const n = Math.max(1, Math.min(200, Math.floor(limit) || 20));
    return (await this.#records.payments()).slice(-n).reverse().map(({ to_key: _, ...p }) => p);
  }

  // ---------- the human's side: the CLI calls these; the MCP server never exposes them ----------

  async approvals(opts: { all?: boolean } = {}): Promise<ApprovalView[]> {
    const list = await this.#records.approvals();
    return (opts.all ? list : list.filter((a) => a.status === 'pending' || a.status === 'approved')).reverse();
  }

  approve(id: string): Promise<ApprovalView> {
    return this.#decide(id, 'approved');
  }

  deny(id: string): Promise<ApprovalView> {
    return this.#decide(id, 'denied');
  }

  #decide(id: string, status: 'approved' | 'denied'): Promise<ApprovalView> {
    return withLock(this.home, async () => {
      const a = await this.#records.rawApproval(id);
      if (!a) throw new WalletError(`There is no approval ${id}.`);
      const view = this.#records.view(a);
      if (!view.valid) throw new WalletError(`Approval ${id} failed its integrity check (approvals.json was changed by hand), so it can't be ${status}.`);
      if (view.status !== 'pending') throw new WalletError(`Approval ${id} is ${view.status}, not pending.`);
      return this.#records.putApproval({ ...a, status, decided: this.now().toISOString() });
    });
  }

  async caps(): Promise<{ caps: Caps; valid: boolean }> {
    return this.#records.caps();
  }

  /** Sets an asset's caps (display units); fields left out keep their current value. */
  async setCaps(asset: string, change: Partial<AssetCaps>): Promise<Caps> {
    const sym = asset.trim().toUpperCase();
    capDecimals(sym); // known asset?
    return withLock(this.home, async () => {
      const current = await this.#records.caps();
      const caps = { ...(current.valid ? current.caps : DEFAULT_CAPS) };
      const merged = { ...caps[sym], ...Object.fromEntries(Object.entries(change).filter(([, x]) => x !== undefined)) } as Partial<AssetCaps>;
      if (merged.per_payment === undefined || merged.per_day === undefined || merged.per_counterparty === undefined)
        throw new WalletError(`${sym} has no caps yet: set --per-payment, --per-day and --per-counterparty together.`);
      caps[sym] = normalizeCaps(sym, merged as AssetCaps);
      await this.#records.saveCaps(caps);
      return caps;
    });
  }

  async agent(): Promise<string | null> {
    const { meta, valid } = await this.#records.meta();
    return (valid && meta?.agent) || null;
  }

  resetAgent(): Promise<void> {
    return this.#updateMeta({ agent: undefined });
  }

  markBackedUp(): Promise<void> {
    return this.#updateMeta({ backed_up: true });
  }

  #updateMeta(change: { agent?: undefined; backed_up?: boolean }): Promise<void> {
    return withLock(this.home, async () => {
      const { meta, valid } = await this.#records.meta();
      const base = meta && valid ? meta : { version: 1 as const, created: this.now().toISOString(), backed_up: false, money: moneyOf(this.networks) };
      await this.#records.saveMeta({ ...base, ...change });
    });
  }
}

/** The network would refuse it, so it isn't sent. */
class NotAllowed extends WalletError {}

function summary(a: ApprovalView): ApprovalSummary {
  const { network, asset, amount, to, counterparty, reference, deal } = a.request;
  return { approval_id: a.id, status: a.status, network, asset, amount, to, counterparty, reference, ...(deal && { deal }), reason: a.reason, created: a.created, expires: a.expires };
}
