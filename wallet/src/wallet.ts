// The Utopia wallet. Its keys stay on this computer; the model asks, the wallet signs within the caps
// its human set, and a payment over them waits for the human's approval (GENESIS §3, principle 7).
import { displayAmount, findNetwork, fromBase, isReal, parseProofMessage, pickNetworks as pick, rpcUrls, toBase, type AssetDef, type NetworkDef } from '@utopia/networks';
import { allEnds, dealId, ESCROW_ABI, HOLD_GAS, holdToSign, moveTx, readDeal, reviewEnds, totalOf, type Move } from '@utopia/networks/escrow';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, type Hex } from 'viem';
import { DEFAULT_CAPS, capDecimals, normalizeCaps, overCaps, spentToday, within, type AssetCaps, type Caps } from './caps.ts';
import { Chains, type Broadcast, type Chain, type Going, type Settled } from './chains.ts';
import { CLI, FILE, WalletError, defaultHome, ensureDir, exists, readJson, withLock, writeSecure } from './files.ts';
import { boxFor, knownPassphrase, newMnemonic, newPassphrase, normalizeMnemonic, opens, openSeed, recordKey, sealSeed, type KeystoreFile } from './keystore.ts';
import { APPROVAL_TTL_MS, Records, newId, wentOut, type Approval, type ApprovalView, type Meta, type PayRequest, type PaymentRecord } from './records.ts';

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
  | { status: 'sent'; network: string; asset: string; amount: string; amount_base: string; from: string; to: string; tx_ref: string; log_index?: number; confirmed: boolean; note?: string } // confirmed: in a block already; note: it was paid before
  | { status: 'needs_approval'; approval_id: string; reason: string }
  | { status: 'refused'; reason: string } // nothing was sent
  | { status: 'failed'; reason: string; tx_ref?: string }; // the network failed; with tx_ref, a transaction went out, or may have

/** The moves this wallet makes on a deal. The arbiter's is a person's, on the job's page. */
export const ESCROW_MOVES = ['hold', 'pay', 'object', 'reclaim', 'take', 'give_back'] as const satisfies Move[];
export interface EscrowInput {
  network: string;
  move: (typeof ESCROW_MOVES)[number];
  deal: unknown; // exactly as the square gives it
  deal_id: string; // its hash, which the square gives too: if either was copied wrong, they don't match
  counterparty: string; // the other side's square handle
  reference: string; // the assignment
  approval_id?: string;
}
export type EscrowResult =
  | { status: 'sent'; network: string; move: string; deal_id: string; tx_ref: string; confirmed: boolean; note?: string }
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
  home?: string; // default: defaultHome
  passphrase?: string; // default: $UTOPIA_WALLET_PASSPHRASE, else the one kept beside the wallet, if its agent made it
  rpc?: Record<string, string[]>; // per network id; wins over UTOPIA_RPC_<ID> and the registry defaults
  networks?: string[]; // ids, `mainnet` or `testnet`; default: $UTOPIA_WALLET_NETWORKS, else its square's, else all the wallet's kind of money moves on
  now?: () => Date; // tests
}

const HANDLE = /^@[a-z0-9_]{2,20}(\/[a-z0-9_-]{2,24})?$/;
/** A square handle as it was given, or with the @ it was missing: the same payee is always written the same way. */
const handleFrom = (v: unknown): string => {
  const h = str(v).trim().toLowerCase();
  return HANDLE.test('@' + h) ? '@' + h : h;
};
const MATCHED = ['network', 'asset', 'to', 'amount_base', 'counterparty', 'reference', 'deal'] as const;
/** For how long two payments that match in all of that are one. */
const SAME_MS = 24 * 3600_000;

const CHANGED = `meta.json is missing or was changed outside the CLI: the human can fix it with \`${CLI} agent --reset\`.`;
const refused = (reason: string) => ({ status: 'refused' as const, reason });
const clip = (s: string, n = 200) => (s.length > n ? s.slice(0, n) + '…' : s);
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

function needed(passphrase: string | undefined): string {
  if (!passphrase) throw new WalletError('A passphrase is needed: set UTOPIA_WALLET_PASSPHRASE.');
  return passphrase;
}

const moneyOf = (nets: NetworkDef[]): Money => (isReal(nets) ? 'real' : 'test');

/** Creates a wallet in its home: a new BIP-39 seed (or the one given), encrypted. Its networks say whether it is for
 *  real money or for test coins, and that never changes. `alone`: an agent makes it by itself, with a passphrase nobody
 *  chose, which stays in a file beside it. `aside`: where it put a passphrase that was there without its wallet. Show the
 *  mnemonic to the human once; never log it. */
export async function createWallet(opts: { home?: string; passphrase?: string; alone?: boolean; mnemonic?: string; networks?: string[]; caps?: Caps; now?: () => Date } = {}): Promise<{ home: string; mnemonic: string; money: Money; aside?: string }> {
  const home = opts.home ?? defaultHome();
  const passphrase = opts.alone ? newPassphrase() : needed(opts.passphrase ?? process.env.UTOPIA_WALLET_PASSPHRASE); // never one left there, which goes aside
  const mnemonic = opts.mnemonic !== undefined ? normalizeMnemonic(opts.mnemonic) : newMnemonic();
  const now = (opts.now ?? (() => new Date()))();
  const money = moneyOf(pickNetworks(opts.networks));
  const keystore: KeystoreFile = { ...sealSeed(mnemonic, passphrase, now), ...(opts.alone && { human: null }) }; // validates both before anything is written
  await ensureDir(home);
  return withLock(home, async () => {
    if (await exists(join(home, FILE.keystore))) throw new WalletError(`A wallet already exists in ${home}.`);
    // One left without its keystore: of a wallet that was being made when this stopped, or of one whose file somebody moved.
    const left = join(home, FILE.passphrase), aside = (await exists(left)) ? `${left}.${now.toISOString().replace(/\D/g, '')}` : undefined;
    if (aside) await rename(left, aside);
    const records = new Records(home, recordKey(mnemonic), () => now);
    await records.saveCaps(opts.caps ?? DEFAULT_CAPS);
    await records.saveMeta({ version: 1, created: now.toISOString(), backed_up: opts.mnemonic !== undefined, money });
    if (opts.alone) await writeSecure(join(home, FILE.passphrase), passphrase + '\n');
    await writeSecure(join(home, FILE.keystore), JSON.stringify(keystore, null, 2) + '\n'); // last: the wallet exists once this does
    return { home, mnemonic, money, aside };
  });
}

/** Opens a wallet: decrypts the seed and connects each enabled network through WDK. Call close() when done. */
export async function openWallet(opts: OpenOptions = {}): Promise<Wallet> {
  const home = opts.home ?? defaultHome();
  const passphrase = needed(opts.passphrase ?? (await knownPassphrase(home)));
  const keystore = await readJson<KeystoreFile>(join(home, FILE.keystore));
  if (!keystore) throw new WalletError(`There is no wallet in ${home}: run \`${CLI} init\` first.`);
  const mnemonic = openSeed(keystore, passphrase), now = opts.now ?? (() => new Date());
  const { meta, valid } = await new Records(home, recordKey(mnemonic), now).meta();
  const money = valid && meta ? meta.money ?? 'test' : undefined; // unknown: pay() refuses until the human fixes meta.json
  const its = valid && !process.env.UTOPIA_WALLET_NETWORKS ? meta?.networks?.filter(findNetwork) : undefined;
  const networks = pickNetworks(opts.networks ?? its, money);
  if (money && money !== moneyOf(networks)) {
    // Its limits were set for the other kind of money.
    const [is, are] = money === 'test' ? ['test coins', 'move real money'] : ['real money', 'are test networks'];
    throw new WalletError(`This wallet is for ${is}, and ${networks.map((n) => n.name).join(', ')} ${are}. Use another wallet for those: set UTOPIA_WALLET_HOME to a new folder and run \`${CLI} init\`.`);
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

/** How a payment leaves: straight to its payee, or to the escrow. */
interface Way {
  fee(): Promise<bigint>; // asked before the payment is on record, so it must not show anybody something signed
  send(going: Going, only?: string[]): Promise<Broadcast>;
  note?: string; // for the human, where it needs their approval
}

const notFor = (p: PaymentRecord, reference: string, counterparty: string) =>
  `That is the deal this wallet locked for ${p.reference}, with ${p.counterparty}, and not for ${clip(reference, 100)}, with ${clip(counterparty, 60)}. Ask get_escrow again.`;
/** What to do about a lock of a deal's money that may have gone out. */
const AGAIN = 'make the same call again in a minute. The money of a deal can be locked only once.';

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

/** What makes a payment another one than the one asked for. */
const differ = (p: Partial<PayRequest>, v: Valid) => MATCHED.filter((k) => (k === 'to' ? !p.to || v.chain.key(p.to) !== v.to_key : p[k] !== v.request[k]));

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
    this.#records = new Records(home, recordKey(mnemonic), now);
    this.#chains = new Chains(mnemonic, networks, (n) => rpc[n.id] ?? rpcUrls(n), (network) => this.#records.own(network));
  }

  close(): void {
    this.#chains.dispose();
  }

  safeError(e: unknown): string {
    const msg = e instanceof WalletError ? e.message : e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
    return redact(msg.replace(/\.$/, ''), [this.#mnemonic]);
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
    if (!caps.valid) warnings.push(`caps.json is missing or was changed outside the CLI, so payments are refused until the human runs \`${CLI} caps set\`.`);
    else if (!Object.keys(caps.caps).length) warnings.push(`The human has set no limits yet, so every payment waits for them. They set them on a terminal, for example: \`${CLI} caps set --asset USDC --per-payment 5 --per-day 20 --per-counterparty 10\`.`);
    if (!meta.valid) warnings.push(`meta.json is missing or was changed outside the CLI, so payments are refused until the human runs \`${CLI} agent --reset\`.`);
    if (!meta.meta?.backed_up) warnings.push(`The seed has not been backed up yet: ask the human to run \`${CLI} backup\` on a terminal.`);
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
      if (!meta || !valid) return refused(CHANGED);
      if (meta.agent && meta.agent !== f.agent) return refused(`This wallet proves addresses only for ${meta.agent}. The human can change that with \`${CLI} agent --reset\`.`);
      if (!meta.agent) await this.#records.saveMeta({ ...meta, agent: f.agent }); // one agent per wallet: bound on first proof
      return { status: 'signed' as const, network: f.network, address, signature: await chain.sign(message), scheme: chain.scheme };
    });
  }

  // ---------- payments ----------

  async pay(input: PayInput): Promise<PayResult> {
    const id = newId('pay', 8);
    const raw = {
      network: str(input?.network).trim(), asset: str(input?.asset).trim().toUpperCase(), to: str(input?.to).trim(), amount: str(input?.amount).trim(),
      counterparty: handleFrom(input?.counterparty), reference: str(input?.reference).trim(),
    };
    const approvalId = input?.approval_id === undefined ? undefined : str(input.approval_id).trim();
    const v = this.#validate(raw);
    if ('reason' in v) {
      const clipped = Object.fromEntries(Object.entries(raw).map(([k, x]) => [k, clip(x)])) as typeof raw;
      await this.#records.logPayment({ id, at: this.now().toISOString(), status: 'refused', ...clipped, reason: v.reason, approval_id: approvalId && clip(approvalId, 40) });
      return refused(v.reason);
    }
    return this.#spend(id, v, approvalId, {
      fee: () => v.chain.fee(v.asset, v.request.to, v.amount_base),
      send: (going, only) => v.chain.send(v.asset, v.request.to, v.amount_base, going, only),
    });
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
    const step = await withLock(this.home, async (held): Promise<{ done: PayResult } | { sent: Broadcast }> => {
      if (v.to_key === v.chain.key(from)) return { done: await finish(refused('The wallet cannot pay itself.')) };
      if (!(await this.#records.meta()).valid) return { done: await finish(refused(`meta.json is missing or was changed outside the CLI, so no payment is sent until the human runs \`${CLI} agent --reset\`.`)) };
      await this.#look(v);
      const other = await this.#otherDeal(v);
      if (other) return { done: await finish(refused(other)) };
      const paid = await this.#paid(v);
      if (paid) return { done: paid };
      const late = (await this.#alike(v)).find((p) => p.late);
      if (late) {
        await this.#records.logPayment({ id: late.id, late: false });
        return { done: await finish({ status: 'failed', reason: `Nothing more was paid: payment ${late.id}, just like this one, seemed to fail and did go out. It is ${late.tx_ref}. If this one is for something else, ask for it again.` }) };
      }
      let approval: Approval | undefined;
      if (approvalId !== undefined) {
        approval = await this.#records.rawApproval(approvalId);
        const usedBy = approval?.payment_id;
        const problem = this.#checkApproval(approval, approvalId, v, usedBy ? (await this.#records.payments()).find((p) => p.id === usedBy) : undefined);
        if (problem) return { done: await finish(problem) };
      } else {
        const caps = await this.#records.caps();
        if (!caps.valid) return { done: await finish(refused(`caps.json is missing or was changed outside the CLI, so no payment is sent until the human runs \`${CLI} caps set\`.`)) };
        const over = overCaps(caps.caps, { network: v.net.id, asset: v.asset.asset, amount_base: v.amount_base, counterparty: v.request.counterparty, to_key: v.to_key, deal: v.request.deal }, await this.#records.spends(), this.now());
        if (over) {
          const a = await this.#requestApproval(v.request, way.note ? `${over}. ${way.note}` : over);
          const reason = `Over the human's caps: ${over}. The human can approve it with \`${CLI} approve ${a.id}\`; then make the same call again with the same arguments and approval_id "${a.id}". It expires at ${a.expires}.`;
          return { done: await finish({ status: 'needs_approval', approval_id: a.id, reason }, { approval_id: a.id }) };
        }
      }
      const short = await withTimeout(this.#checkFunds(v, way), 30_000, `${v.net.name} balance and fee check`).catch(
        (e): PayResult => ({ status: 'failed', reason: `Couldn't check the balance and fee on ${v.net.name}: ${this.safeError(e)}` }),
      );
      if (short) return { done: await finish(short) };
      if (approval) await this.#records.putApproval({ ...approval, status: 'used', used: this.now().toISOString(), payment_id: id });
      await this.#records.logPayment({ ...record, at: this.now().toISOString(), status: 'submitting', maybe_sent: false });
      const again = await this.#again(v), out = this.#leaving(id, held);
      try {
        const sent = await way.send(out.going, again?.coins);
        await this.#records.logPayment({ id, tx_ref: sent.tx_ref }); // some networks say it only now
        return { sent };
      } catch (e) {
        if (out.made) return { done: await finish({ status: 'failed', reason: `Nothing more was paid: it is so equal to payment ${out.made.id}, made a moment before, that both are one transaction (${out.made.tx_ref}). Ask for it again in a minute.` }) };
        const other = again ? ` An earlier try at this payment can still go through, and this one spends the same coins so that only one of them does: look for ${again.tx_ref} on ${v.net.name}, and ask again later if it isn’t there.` : '';
        if (!out.gone) return { done: await finish({ status: 'failed', reason: `Nothing was sent: ${this.safeError(e)}.${other}` }, { maybe_sent: false }) };
        // Some errors come after the transaction went out (a timeout, a dropped connection): count it, to be safe.
        const reason = e instanceof NotAllowed ? `${e.message} It was signed already, so it counts toward today's caps.` : `Sending failed: ${this.safeError(e)}. ${await this.#unsure(v)}`;
        return { done: await finish({ status: 'failed', reason }, { maybe_sent: true }) };
      }
    });
    if ('done' in step) return step.done;

    const tx_ref = step.sent.tx_ref;
    const s: Settled = await step.sent.settle().catch(() => ({ ok: true, confirmed: false }));
    const extra = { tx_ref, confirmed: s.confirmed, log_index: s.log_index, fee_base: s.fee_base?.toString() };
    // What went out counts, whatever a server says of it: otherwise one that lied each time could empty the wallet.
    const failed = (reason: string) => finish({ status: 'failed', reason, tx_ref }, { ...extra, maybe_sent: true });
    if (!s.ok) return failed(`The payment did not go through: ${s.reason ?? 'unknown error'}. A server can be wrong about that, so it counts toward today's caps: ${v.request.deal ? AGAIN : `look for ${tx_ref} on ${v.net.name} before you pay again, with another reference.`}`);
    if (step.sent.error && !s.confirmed) return failed(`Sending failed: ${this.safeError(step.sent.error)}. ${await this.#unsure(v, tx_ref)}`);
    const { network, asset, amount, amount_base, to } = v.request;
    const sent: PayResult = { status: 'sent', network, asset, amount, amount_base, from, to, tx_ref, confirmed: s.confirmed };
    if (extra.log_index !== undefined) sent.log_index = extra.log_index;
    return finish(sent, extra);
  }

  /** What to call right before something leaves. It goes on record first, so that if this process dies then, whoever opens the
   *  wallet next knows what to look for. */
  #leaving(id: string, held: () => Promise<boolean>) {
    const out = {
      gone: false, // from then on, others may have it
      made: undefined as PaymentRecord | undefined, // a payment that is this same transaction
      going: async (tx_ref?: string, coins?: string[]) => {
        // On Solana and Tron, two equal payments made within a moment can be one and the same transaction. So can one that failed and is
        // tried again, on any network, and a move of a deal asked for twice: those go out again, and are still one.
        out.made = tx_ref ? (await this.#records.payments()).find((p) => p.tx_ref === tx_ref && p.id !== id && p.status !== 'failed' && !p.deal) : undefined;
        if (out.made) throw new WalletError('it already went out');
        await this.#records.logPayment({ id, tx_ref, coins, maybe_sent: true }); // it counts toward the caps from now on
        // Whoever takes the lock from this process finds this payment written down. If it took it before that, this one stops.
        if (!(await held())) throw new WalletError('another payment of this wallet went first, because this one took too long. Ask for it again');
        out.gone = true;
      },
    };
    return out;
  }

  /** Payments that went out in the last day, or may have. */
  async #recent(): Promise<PaymentRecord[]> {
    return (await this.#records.payments()).filter((p) => wentOut(p) && this.now().getTime() - Date.parse(p.at) < SAME_MS);
  }

  /** Those to the same address, for the same amount. */
  async #alike(v: Valid): Promise<PaymentRecord[]> {
    return (await this.#recent()).filter((p) => differ(p, v).every((k) => k === 'counterparty' || k === 'reference'));
  }

  /** On Bitcoin a payment never expires, so one that seemed to fail can go out later. Puts on record those that did. */
  async #look(v: Valid): Promise<void> {
    if (!v.chain.has) return;
    const lost = [...new Map((await this.#recent()).filter((p) => p.network === v.net.id && p.status !== 'sent' && p.tx_ref).map((p) => [p.tx_ref!, p])).values()];
    const has = await withTimeout(Promise.all(lost.map((p) => v.chain.has!(p.tx_ref!))), 20_000, `${v.net.name} payments`).catch(() => []);
    for (const [i, p] of lost.entries()) if (has[i]) await this.#records.logPayment({ id: p.id, status: 'sent', late: true });
  }

  /** The last try at this payment that can still go through, on Bitcoin: until another payment of this wallet spends its
   *  coins, it always can. The network takes only one of two that spend the same. */
  async #again(v: Valid): Promise<PaymentRecord | undefined> {
    const taken = new Set((await this.#records.payments()).flatMap((p) => (p.status === 'sent' && p.coins) || []));
    return (await this.#alike(v)).findLast((p) => p.status !== 'sent' && p.coins && !p.coins.some((c) => taken.has(c)));
  }

  /** What to do about a payment that nobody knows whether it went out. If it was tried before under another reference, that
   *  one may be the one that did: an agent that looked only for the last would pay again. */
  async #unsure(v: Valid, tx_ref?: string): Promise<string> {
    if (v.request.deal) return `It may have gone out, so it counts toward today's caps: ${AGAIN}`;
    const tries = (await this.#alike(v)).filter((p) => p.status !== 'sent' && !p.confirmed && p.tx_ref && p.tx_ref !== tx_ref);
    const others = [...new Map(tries.map((p) => [p.tx_ref, `${p.tx_ref} (${p.id})`])).values()];
    const look = tx_ref ? `look for ${tx_ref} on ${v.net.name} in six minutes, and pay again, with another reference, only if it isn’t there` : 'check the balance, and pay again, with another reference, only if it didn’t';
    return `It may have gone out, so it counts toward today's caps: ${look}.${others.length ? ` Look too for any of these that was another try at the same payment: ${others.join(', ')}.` : ''}`;
  }

  /** A piece of work has one deal, and a deal is for one piece of work. Why this isn't it, if this wallet locked money for the
   *  same work in another deal, or for other work in this one. */
  async #otherDeal({ net, request: { deal, reference, counterparty } }: Valid): Promise<string | undefined> {
    if (!deal) return undefined;
    const isIt = (p: PaymentRecord) => p.network === net.id && p.deal === deal;
    const p = (await this.#records.payments()).find((x) => x.move === 'hold' && wentOut(x) && isIt(x) !== (x.reference === reference && x.counterparty === counterparty));
    return p && (isIt(p) ? notFor(p, reference, counterparty) : `This wallet locked money for ${reference}, with ${counterparty}, in another deal (${p.deal}), and a piece of work has only one. Ask get_escrow again.`);
  }

  /** How this same payment went, if it went out in the last day, or may have. An agent that didn't get the answer asks again,
   *  and so may its next session, which remembers nothing: neither pays twice. */
  async #paid(v: Valid): Promise<PayResult | undefined> {
    const p = (await this.#alike(v)).findLast((x) => !differ(x, v).length);
    // The money of a deal can be locked only once: unless this wallet saw it locked, trying again is safe, and the network says.
    if (!p || (v.request.deal && !(p.status === 'sent' && p.confirmed))) return undefined;
    const { network, asset, amount, amount_base, to } = v.request, { tx_ref, log_index } = p, was = `Nothing more was paid: this is payment ${p.id}, of ${p.at}.`;
    if (p.status !== 'sent') return { status: 'failed', reason: `${was} ${p.confirmed && p.reason ? p.reason : await this.#unsure(v, tx_ref)}`, tx_ref };
    return { status: 'sent', network, asset, amount, amount_base, from: p.from!, to, tx_ref: tx_ref!, ...(log_index !== undefined && { log_index }), confirmed: p.confirmed === true, note: `${was} ${v.request.deal ? 'get_escrow says how it stands.' : 'To pay the same again, give it another reference.'}` };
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
    if (net.assets.some((a) => a.contract && chain.key(a.contract) === chain.key(to))) return { reason: `${to} is a token’s own contract on ${net.name}, not somebody’s address: what is sent there is lost.` };
    let amount_base: bigint;
    try {
      amount_base = toBase(raw.amount, asset.decimals);
    } catch (e) {
      return { reason: `amount: ${(e as Error).message}. Give it in display units, like "2.5".` };
    }
    if (amount_base <= 0n) return { reason: 'The amount must be more than zero.' };
    const no = chain.checkAmount?.(to, amount_base);
    if (no) return { reason: no };
    if (!HANDLE.test(raw.counterparty)) return { reason: 'counterparty must be the payee\'s square handle, like @kenji/cobalt.' };
    // No control or bidi characters: the human reads the reference when approving.
    if (!raw.reference || raw.reference.length > 200 || /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(raw.reference))
      return { reason: 'reference must be a job or assignment id, or a short note on one line (1 to 200 characters).' };
    const request: PayRequest = { ...raw, network: net.id, asset: asset.asset, to, amount: fromBase(amount_base, asset.decimals), amount_base: amount_base.toString() };
    return { net, chain, asset, amount_base, to_key: chain.key(to), request };
  }

  #checkApproval(a: Approval | undefined, id: string, v: Valid, usedBy?: PaymentRecord): PayResult | null {
    if (!a) return refused(`There is no approval ${clip(id, 40)}.`);
    const view = this.#records.view(a);
    if (!view.valid) return refused(`Approval ${id} failed its integrity check: approvals.json was changed outside the CLI.`);
    if (view.status === 'pending') return { status: 'needs_approval', approval_id: id, reason: `Approval ${id} is still waiting for the human (\`${CLI} approve ${id}\`). It expires at ${a.expires}.` };
    if (view.status === 'denied') return refused(`The human denied approval ${id}.`);
    // The money of a deal can be locked only once: an approval that was used to try it is good to try it again, until it expires.
    const again = view.status === 'used' && v.request.deal && usedBy?.move === 'hold' && usedBy.deal === v.request.deal;
    if (view.status === 'used' && !again) return refused(`Approval ${id} was already used, by payment ${a.payment_id}.`);
    if (view.status === 'expired' || Date.parse(a.expires) <= this.now().getTime()) return refused(`Approval ${id} expired at ${a.expires}.`);
    const other = differ(a.request, v);
    if (other.length) return refused(`This payment doesn't match approval ${id} (${other.join(', ')} differ). An approval covers exactly the payment the human approved.`);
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
      const fee = await way.fee(), dear = this.#tooDear(chain, fee);
      if (dear) return refused(dear);
      if (feeAsset === asset && have < amount + fee) return refused(`Not enough ${asset.asset} on ${net.name} for the payment plus about ${show(fee, asset)} in fees: the wallet has ${show(have, asset)}.`);
      if (feeAsset !== asset && feeHave < fee) return refused(`Not enough ${feeAsset.asset} on ${net.name} for the fee: the wallet has ${show(feeHave, feeAsset)} and needs about ${show(fee, feeAsset)}.`);
      const no = await chain.refuses?.(asset, v.request.to, amount, feeHave - fee - (feeAsset === asset ? amount : 0n));
      return no ? refused(no) : null;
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
    const id = dealId(deal);
    if (str(input.deal_id).trim().toLowerCase() !== id) return refused('This deal and its deal_id don’t match, so one of the two was copied wrong. Pass both exactly as get_escrow gives them.');
    const done = (r: PayResult): EscrowResult => (r.status === 'sent' ? { status: 'sent', network: net.id, move, deal_id: id, tx_ref: r.tx_ref, confirmed: r.confirmed, ...(r.note && { note: r.note }) } : r);
    const reference = str(input.reference).trim(), counterparty = handleFrom(input.counterparty);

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
        send: async (going) => {
          await going(); // whoever sees this signature can lock the money with it, so it counts from before it is made
          return this.#allowed(calls.send(moveTx(net, deal, 'hold', { signature: await calls.sign(holdToSign(net, deal)) }), going));
        },
        note: `It is locked for this work, with the fee of ${displayAmount(totalOf(e, deal) - BigInt(deal.price), asset)}. Approve it as you would approve paying them: from then on your agent can let it go without asking you again, and if nobody objects by ${minute(reviewEnds(deal))}, the worker can take it. If your agent objects, ${deal.arbiter} decides who gets it. What nobody settles by ${minute(allEnds(deal))} is yours again`,
      }));
    }

    // Letting money go, or fighting for it, is only for the work it was locked for: a deal passed for another's would pay somebody else.
    const lock = asPoster && move !== 'reclaim' ? await this.#records.lockOf(net.id, id) : undefined;
    if (move === 'pay' && !lock) return refused(`This wallet has no record of locking the money of this deal, so it doesn't let it go. If the work is done, its worker can take it from ${minute(reviewEnds(deal))} on.`);
    if (lock && (lock.reference !== reference || lock.counterparty !== counterparty)) return refused(notFor(lock, reference, counterparty));

    // The rest moves what already left the wallet, or brings some in: only the network's fee is spent.
    const tx = moveTx(net, deal, move), payment = newId('pay', 8);
    const record = { id: payment, at: this.now().toISOString(), network: net.id, asset: e.asset, to: deal.worker, amount: '0', counterparty: clip(counterparty, 60), reference: clip(reference), from: await chain.address(), deal: id, move };
    const finish = async (r: PayResult, extra: Partial<PaymentRecord> = {}): Promise<EscrowResult> => {
      await this.#records.logPayment({ ...record, status: r.status, reason: 'reason' in r ? r.reason : undefined, ...extra });
      return done(r);
    };
    const step = await withLock(this.home, async (held): Promise<{ done: EscrowResult } | { sent: Broadcast }> => {
      const out = this.#leaving(payment, held);
      try {
        const dear = this.#tooDear(chain, await withTimeout(this.#allowed(calls.fee(tx)), 30_000, `${net.name} fee check`));
        if (dear) return { done: await finish(refused(dear)) };
        await this.#records.logPayment({ ...record, status: 'submitting', maybe_sent: false });
        return { sent: await this.#allowed(calls.send(tx, out.going)) };
      } catch (x) {
        return { done: await finish(x instanceof NotAllowed ? refused(x.message) : { status: 'failed', reason: `Nothing was sent: ${this.safeError(x)}.` }, { maybe_sent: false }) };
      }
    });
    if ('done' in step) return step.done;
    const { tx_ref, error } = step.sent, s = await step.sent.settle().catch((): Settled => ({ ok: true, confirmed: false }));
    const extra = { tx_ref, confirmed: s.confirmed, fee_base: s.fee_base?.toString() };
    if (!s.ok || (error && !s.confirmed)) return finish({ status: 'failed', reason: `${s.ok ? `Sending failed: ${this.safeError(error)}. It may have gone out` : `It did not go through: ${s.reason ?? 'unknown error'}`}. get_escrow says how the deal stands, and doing it again is safe.`, tx_ref }, extra);
    return finish({ status: 'sent', network: net.id, asset: e.asset, amount: '0', amount_base: '0', from: record.from, to: deal.worker, tx_ref, confirmed: s.confirmed }, extra);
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

  async payments(limit = 20): Promise<Omit<PaymentRecord, 'to_key' | 'coins' | 'late'>[]> {
    const n = Math.max(1, Math.min(200, Math.floor(limit) || 20));
    return (await this.#records.payments()).slice(-n).reverse().map(({ to_key: _, coins: __, late: ___, ...p }) => p);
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

  /** Sets all the caps at once. `lower`: only if none goes up, for those who may not raise them. Whether it did. */
  async setAllCaps(caps: Caps, { lower = false } = {}): Promise<boolean> {
    return withLock(this.home, async () => {
      const now = await this.#records.caps();
      if (lower && !(now.valid && within(caps, now.caps))) return false;
      await this.#records.saveCaps(caps);
      return true;
    });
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

  /** Forgets its agent and its square, for its human to connect it anew. */
  resetAgent(): Promise<void> {
    return this.#updateMeta({ agent: undefined, square: undefined });
  }

  /** The square it was connected to, and stays with; null before that. */
  async square(): Promise<string | null> {
    const { meta, valid } = await this.#records.meta();
    if (!meta || !valid) throw new WalletError(CHANGED);
    return meta.square ?? null;
  }

  /** From now on it opens on its square's networks. */
  setSquare(square: string, networks: string[]): Promise<void> {
    return this.#updateMeta({ square, networks });
  }

  /** Tells the passphrase its human chose from any other; null while they have chosen none, in a wallet that an agent made;
   *  undefined in one of theirs, which that same passphrase opens. It is kept with the seed: were it in a file of its own,
   *  whoever took that one away for a while could choose again. */
  async human(): Promise<((passphrase: string) => boolean) | null | undefined> {
    const box = (await this.#keystore()).human;
    return box ? (p) => opens(box, p) : box;
  }

  setHuman(passphrase: string): Promise<void> {
    const human = boxFor(passphrase);
    return withLock(this.home, async () => {
      const keystore = await this.#keystore();
      if (keystore.human) throw new WalletError('Its human chose a passphrase already.');
      await writeSecure(join(this.home, FILE.keystore), JSON.stringify({ ...keystore, human }, null, 2) + '\n');
    });
  }

  async #keystore(): Promise<KeystoreFile> {
    const keystore = await readJson<KeystoreFile>(join(this.home, FILE.keystore));
    if (!keystore) throw new WalletError(`${FILE.keystore} isn’t in ${this.home} any more.`);
    return keystore;
  }

  markBackedUp(): Promise<void> {
    return this.#updateMeta({ backed_up: true });
  }

  #updateMeta(change: Partial<Meta>): Promise<void> {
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
