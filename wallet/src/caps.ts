// Spending caps the human sets, per asset in display units: per payment, per UTC day, and per
// counterparty per UTC day. A payment over any of them is not sent; it waits for the human.
import { NETWORKS, displayAmount, findNetwork, fromBase, toBase } from '@utopia/networks';
import { WalletError } from './files.ts';

export interface AssetCaps {
  per_payment: string;
  per_day: string;
  per_counterparty: string; // per counterparty per UTC day
}
export type Caps = Record<string, AssetCaps>;
export const CAP_FIELDS = ['per_payment', 'per_day', 'per_counterparty'] as const;

// Where a new wallet starts: about 5 USD a payment, 20 a day and 10 a day to any one counterparty, at
// late-2026 prices. Assets without caps (e.g. a newly added one) always need the human.
export const DEFAULT_CAPS: Caps = {
  USDC: { per_payment: '5', per_day: '20', per_counterparty: '10' },
  USDT: { per_payment: '5', per_day: '20', per_counterparty: '10' },
  ETH: { per_payment: '0.002', per_day: '0.008', per_counterparty: '0.004' },
  BTC: { per_payment: '0.00005', per_day: '0.0002', per_counterparty: '0.0001' },
  SOL: { per_payment: '0.03', per_day: '0.12', per_counterparty: '0.06' },
  TRX: { per_payment: '20', per_day: '80', per_counterparty: '40' },
  POL: { per_payment: '10', per_day: '40', per_counterparty: '20' },
};

/** The defaults in proportion to a daily limit in dollars: "100" is five times each. "0" asks for every payment. */
export function capsForDay(dollars: string): Caps {
  let day: bigint;
  try {
    day = toBase(dollars, 2);
  } catch {
    throw new WalletError(`"${dollars}" is not an amount in dollars, like 20 or 50.`);
  }
  const scale = (asset: string, v: string) => {
    const d = capDecimals(asset);
    return fromBase((toBase(v, d) * day) / toBase(DEFAULT_CAPS.USDC!.per_day, 2), d);
  };
  return Object.fromEntries(Object.entries(DEFAULT_CAPS).map(([asset, c]) => [asset, { per_payment: scale(asset, c.per_payment), per_day: scale(asset, c.per_day), per_counterparty: scale(asset, c.per_counterparty) }]));
}

/** Whether none of these caps is over those. */
export function within(caps: Caps, those: Caps): boolean {
  return Object.entries(caps).every(([asset, c]) => {
    const d = capDecimals(asset), its = those[asset];
    return its && CAP_FIELDS.every((f) => toBase(c[f], d) <= toBase(its[f], d));
  });
}

/** The precision caps are compared at: the most decimals any network uses for the asset. */
export function capDecimals(asset: string): number {
  const ds = NETWORKS.flatMap((n) => n.assets.filter((a) => a.asset === asset).map((a) => a.decimals));
  if (!ds.length) throw new WalletError(`Unknown asset: ${asset}`);
  return Math.max(...ds);
}

export function normalizeCaps(asset: string, c: AssetCaps): AssetCaps {
  const d = capDecimals(asset);
  const out = {} as AssetCaps;
  for (const f of CAP_FIELDS) {
    try {
      out[f] = fromBase(toBase(String(c[f]), d), d);
    } catch (e) {
      throw new WalletError(`${asset} ${f}: ${(e as Error).message}`);
    }
  }
  return out;
}

/** A payment as the caps see it: counted when sent, or when its outcome is unknown. */
export interface Spend {
  at: string;
  network: string;
  asset: string;
  amount_base: string;
  counterparty: string;
  to_key: string;
  deal?: string; // locked in the escrow, for this deal
}

function scale(network: string, asset: string, base: bigint, d: number): bigint {
  const own = findNetwork(network)?.assets.find((a) => a.asset === asset)?.decimals ?? d;
  return base * 10n ** BigInt(d - own);
}

const utcDay = (iso: string) => iso.slice(0, 10);

/** Why a payment needs the human's approval, or null if it fits within every cap. */
export function overCaps(caps: Caps, p: Omit<Spend, 'at' | 'amount_base'> & { amount_base: bigint }, spent: Spend[], now: Date): string | null {
  const c = caps[p.asset];
  if (!c) return `no caps are set for ${p.asset}, so every ${p.asset} payment needs the human's approval`;
  const d = capDecimals(p.asset);
  const show = (v: bigint) => displayAmount(v, { asset: p.asset, decimals: d, kind: 'native' });
  const cap = (f: (typeof CAP_FIELDS)[number]) => toBase(c[f], d);
  const total = (xs: Spend[]) => xs.reduce((sum, s) => sum + scale(s.network, s.asset, BigInt(s.amount_base), d), 0n);
  const amount = scale(p.network, p.asset, p.amount_base, d);
  if (amount > cap('per_payment')) return `${show(amount)} is over the per-payment cap of ${show(cap('per_payment'))}`;
  // Trying again to lock the money of the same deal is the same money.
  const today = spent.filter((s) => s.asset === p.asset && utcDay(s.at) === utcDay(now.toISOString()) && !(p.deal && s.deal === p.deal && s.network === p.network));
  const daily = total(today) + amount;
  if (daily > cap('per_day')) return `it would bring today's ${p.asset} payments (UTC) to ${show(daily)}, over the daily cap of ${show(cap('per_day'))}`;
  // The same payee may hide behind several handles, or one handle behind several addresses: count both.
  const theirs = total(today.filter((s) => s.counterparty === p.counterparty || s.to_key === p.to_key)) + amount;
  if (theirs > cap('per_counterparty'))
    return `it would bring today's ${p.asset} payments to ${p.counterparty} to ${show(theirs)}, over the per-counterparty cap of ${show(cap('per_counterparty'))}`;
  return null;
}

/** Today's (UTC) spending per asset, in display units. */
export function spentToday(spent: Spend[], now: Date): Record<string, string> {
  const out: Record<string, string> = {};
  const day = utcDay(now.toISOString());
  for (const asset of new Set(spent.filter((s) => utcDay(s.at) === day).map((s) => s.asset))) {
    const d = capDecimals(asset);
    const sum = spent.filter((s) => s.asset === asset && utcDay(s.at) === day).reduce((t, s) => t + scale(s.network, asset, BigInt(s.amount_base), d), 0n);
    out[asset] = fromBase(sum, d);
  }
  return out;
}
