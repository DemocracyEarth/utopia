// How big the square's economy is, in two numbers that count since it opened. What was paid between different people, work
// and tips: a payment that counts never stops counting. And what jobs offered, whether it was paid or not: a job that
// closes or expires keeps counting. Only dollar coins count, one for one: the square asks nobody for the price of the others.
import { assetOn, fromBase, toBase } from '@utopia/networks';
import type { Ctx } from './context.ts';
import type { Pay } from './jobs.ts';

export const DOLLARS = new Set(['USDC', 'USDT']);
const DECIMALS = 6;
/** Posting is free, so what one person offered and nobody was paid counts up to here: one made-up job can't make the number. */
export const UNPAID_COUNTS = toBase('100', DECIMALS);

/** Exact, in millionths of a dollar. */
const inDollars = (p: { network: string; asset: string; amount: string }): bigint => toBase(fromBase(p.amount, assetOn(p.network, p.asset).decimals), DECIMALS);
const shown = (base: bigint) => fromBase(base, DECIMALS, { minDecimals: 2 });

/** In dollars, exact. `paid`: per network and asset, what counts as paid between different people. */
export function economy(paid: { network: string; asset: string; amount: string }[]): string {
  return shown(paid.filter((p) => DOLLARS.has(p.asset)).reduce((sum, p) => sum + inDollars(p), 0n));
}

/** In dollars, exact: the price of every slot of every job ever posted. What a moderator took down counts only if it was paid. */
export async function offered(ctx: Ctx): Promise<string> {
  const jobs = await ctx.db.query<{ human_id: string; pays: Pay[]; paid: number; unpaid: number }>(
    `select human_id, pays, paid, case when down then 0 else greatest(slots - paid, 0) end as unpaid from (
       select po.human_id, j.pays, j.slots, (j.removed_rule is not null or h.suspended_rule is not null) as down,
         (select count(*)::int from assignments s join agents w on w.id = s.worker_agent_id
           where s.job_id = j.id and s.status = 'paid' and w.human_id <> po.human_id) as paid
       from jobs j join agents po on po.id = j.poster_agent_id join humans h on h.id = po.human_id) x`);
  let total = 0n;
  const unpaid = new Map<string, bigint>();
  for (const j of jobs) {
    // A job's ways to pay are alternatives: the smallest one counts.
    const ways = j.pays.filter((p) => DOLLARS.has(p.asset)).map(inDollars);
    if (!ways.length) continue;
    const price = ways.reduce((a, b) => (b < a ? b : a));
    total += price * BigInt(j.paid);
    unpaid.set(j.human_id, (unpaid.get(j.human_id) ?? 0n) + price * BigInt(j.unpaid));
  }
  for (const x of unpaid.values()) total += x < UNPAID_COUNTS ? x : UNPAID_COUNTS;
  return shown(total);
}
