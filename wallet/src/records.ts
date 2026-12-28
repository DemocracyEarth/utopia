// What the wallet remembers, in its home: every payment attempt (payments.jsonl, append-only),
// approval requests (approvals.json), the caps (caps.json) and its metadata (meta.json).
// The human's records are sealed with the seed's record key, so hand edits are detected, not obeyed.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Caps, Spend } from './caps.ts';
import { FILE, appendLine, readJson, readText, writeSecure } from './files.ts';
import { type boxFor, isSealed, seal } from './keystore.ts';

export interface PayRequest {
  network: string;
  asset: string;
  to: string;
  amount: string; // display units, normalized ("2.5")
  amount_base: string;
  counterparty: string;
  reference: string;
  deal?: string; // it isn't sent to them: it is locked in the escrow, for this deal
}

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'used' | 'expired';

export interface Approval {
  id: string;
  status: ApprovalStatus;
  created: string;
  expires: string;
  reason: string;
  request: PayRequest;
  decided?: string;
  used?: string;
  payment_id?: string;
  mac?: string;
}

/** An approval as it reads now: expiry applied, integrity checked. */
export type ApprovalView = Omit<Approval, 'mac'> & { valid: boolean };

export type PaymentStatus = 'refused' | 'needs_approval' | 'submitting' | 'sent' | 'failed';

export interface PaymentRecord {
  id: string;
  at: string;
  status: PaymentStatus;
  network: string;
  asset: string;
  to: string;
  amount: string;
  counterparty: string;
  reference: string;
  amount_base?: string;
  to_key?: string;
  from?: string;
  reason?: string;
  approval_id?: string;
  tx_ref?: string;
  log_index?: number;
  fee_base?: string;
  confirmed?: boolean;
  maybe_sent?: boolean; // it went out or may have, so it counts toward the caps: false until it is about to
  coins?: string[]; // Bitcoin: those it spends, as txid:output
  late?: boolean; // Bitcoin: it seemed to fail and did go out, and nobody who asked for one just like it was told yet
  deal?: string; // in the escrow: the deal, and what was done with it
  move?: string;
}

/** On Bitcoin, this wallet's own transactions on a network, and the coins that the last ones spend. */
export interface Own { made: Set<string>; spent: Set<string> }

/** Whether a payment went out, or may have. It counts toward the caps, and the same one isn't made again. */
export const wentOut = (p: PaymentRecord): boolean => p.status === 'sent' || (p.maybe_sent ?? p.status === 'submitting');

export interface Meta {
  version: 1;
  created: string;
  backed_up: boolean;
  money?: 'real' | 'test'; // what this wallet is for, for good; wallets from before real networks have none: test
  agent?: string; // the square handle this wallet proves addresses for, bound on first proof
  networks?: string[]; // those of its square, once connected
  human?: ReturnType<typeof boxFor>; // of the passphrase its human chose, where the wallet's own is in a file
  mac?: string;
}

export const APPROVAL_TTL_MS = 24 * 3600_000;
const KEEP_APPROVALS_MS = 30 * 24 * 3600_000;
const SENDING_MS = 2 * 60_000; // whoever is sending a payment says sooner how it went
const HOLD_COINS_MS = 10 * 60_000; // servers notice sooner that a coin is spent; if they still list it, the network dropped the payment

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // no 0/o, 1/l: ids are typed by humans
export function newId(prefix: string, bytes = 5): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of randomBytes(bytes)) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return `${prefix}_${out}`;
}

export class Records {
  constructor(
    readonly home: string,
    private readonly key: Buffer,
    private readonly now: () => Date,
  ) {}

  private file(name: string): string {
    return join(this.home, name);
  }

  // ---------- caps ----------

  async caps(): Promise<{ caps: Caps; valid: boolean }> {
    const f = await readJson<{ version: 1; updated: string; assets: Caps; mac?: string }>(this.file(FILE.caps));
    return { caps: f?.assets ?? {}, valid: isSealed(this.key, f) };
  }

  async saveCaps(caps: Caps): Promise<void> {
    await writeSecure(this.file(FILE.caps), JSON.stringify(seal(this.key, { version: 1, updated: this.now().toISOString(), assets: caps }), null, 2) + '\n');
  }

  // ---------- meta ----------

  async meta(): Promise<{ meta: Meta | undefined; valid: boolean }> {
    const m = await readJson<Meta>(this.file(FILE.meta));
    return { meta: m, valid: isSealed(this.key, m) };
  }

  async saveMeta(m: Meta): Promise<void> {
    const { mac: _, ...rest } = m;
    await writeSecure(this.file(FILE.meta), JSON.stringify(seal(this.key, rest), null, 2) + '\n');
  }

  // ---------- approvals ----------

  private async rawApprovals(): Promise<Approval[]> {
    return (await readJson<{ version: 1; approvals: Approval[] }>(this.file(FILE.approvals)))?.approvals ?? [];
  }

  view(a: Approval): ApprovalView {
    const { mac: _, ...rest } = a;
    const open = a.status === 'pending' || a.status === 'approved';
    const expired = open && Date.parse(a.expires) <= this.now().getTime();
    return { ...rest, status: expired ? 'expired' : a.status, valid: isSealed(this.key, a) };
  }

  async approvals(): Promise<ApprovalView[]> {
    return (await this.rawApprovals()).map((a) => this.view(a));
  }

  /** Adds or replaces one approval, sealing only that one: a tampered record is never re-sealed. Call under the lock. */
  async putApproval(a: Approval): Promise<ApprovalView> {
    const cutoff = this.now().getTime() - KEEP_APPROVALS_MS;
    const sealed = seal(this.key, { ...a, mac: undefined });
    const rest = (await this.rawApprovals()).filter((x) => x.id !== a.id && Date.parse(x.created) > cutoff);
    await writeSecure(this.file(FILE.approvals), JSON.stringify({ version: 1, approvals: [...rest, sealed] }, null, 2) + '\n');
    return this.view(sealed);
  }

  async rawApproval(id: string): Promise<Approval | undefined> {
    return (await this.rawApprovals()).find((a) => a.id === id);
  }

  // ---------- payments ----------

  /** Appends to the ledger; later lines for the same id complete earlier ones. */
  async logPayment(r: Partial<PaymentRecord> & { id: string }): Promise<void> {
    await appendLine(this.file(FILE.payments), JSON.stringify(r));
  }

  async payments(): Promise<PaymentRecord[]> {
    const text = (await readText(this.file(FILE.payments))) ?? '';
    const byId = new Map<string, PaymentRecord>();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as PaymentRecord;
        if (typeof r.id !== 'string') continue;
        byId.set(r.id, { ...byId.get(r.id), ...r, at: byId.get(r.id)?.at ?? r.at });
      } catch {
        // A line that was cut short is skipped, never fatal.
      }
    }
    const all = [...byId.values()], sent = new Map(all.flatMap((p) => (p.status === 'sent' && p.tx_ref ? [[p.tx_ref, p]] : [])));
    return all.map((p) => {
      // One that is tried again can be the same transaction: if one of the two went out, both did.
      const went = p.status === 'sent' ? p : p.tx_ref && wentOut(p) && sent.get(p.tx_ref);
      if (went) return { ...p, status: 'sent', confirmed: went.confirmed, log_index: went.log_index, fee_base: went.fee_base, reason: undefined, maybe_sent: undefined };
      if (p.status !== 'submitting' || this.now().getTime() - Date.parse(p.at) <= SENDING_MS) return p;
      return { ...p, status: 'failed', reason: 'The wallet closed while it was sending this payment.', maybe_sent: wentOut(p) };
    });
  }

  async own(network: string): Promise<Own> {
    const mine = (await this.payments()).filter((p) => p.network === network && p.tx_ref);
    // One that failed holds nothing: another payment can spend the same coins, and the network takes only one of the two.
    const last = mine.filter((p) => p.status !== 'failed' && this.now().getTime() - Date.parse(p.at) < HOLD_COINS_MS);
    return { made: new Set(mine.map((p) => p.tx_ref!)), spent: new Set(last.flatMap((p) => p.coins ?? [])) };
  }

  /** Payments that count toward the caps: each transaction, once. What locks a deal's money can take it only once, however
   *  many times it is tried, so of those only the last one counts. */
  async spends(): Promise<Spend[]> {
    const went = (await this.payments()).filter((p) => wentOut(p) && p.amount_base && p.to_key);
    return [...new Map(went.map((p) => [p.deal ? `${p.network} ${p.deal}` : p.tx_ref ?? p.id, p])).values()]
      .map((p) => ({ at: p.at, network: p.network, asset: p.asset, amount_base: p.amount_base!, counterparty: p.counterparty, to_key: p.to_key!, deal: p.deal }));
  }

  /** The record of this wallet locking a deal's money, if it did. */
  async lockOf(network: string, deal: string): Promise<PaymentRecord | undefined> {
    return (await this.payments()).findLast((p) => p.network === network && p.deal === deal && p.move === 'hold' && wentOut(p));
  }
}
