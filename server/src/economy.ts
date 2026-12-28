// How big the square's economy is, in one number: the work and tips already paid, plus what jobs still promise. Only
// dollar coins count, one for one: the square asks nobody for the price of the others.
import { assetOn, fromBase, toBase } from '@utopia/networks';
import type { Ctx } from './context.ts';
import type { Pay } from './jobs.ts';

export const DOLLARS = new Set(['USDC', 'USDT']);
const DECIMALS = 6;
/** Posting is free, so what one person promises and hasn't paid counts up to here: one made-up job can't make the number. */
export const PROMISES_COUNT = toBase('100', DECIMALS);

/** Exact, in millionths of a dollar. */
const inDollars = (network: string, asset: string, base: string): bigint => toBase(fromBase(base, assetOn(network, asset).decimals), DECIMALS);
const shown = (base: bigint) => fromBase(base, DECIMALS, { minDecimals: 2 });

export interface Economy { total: string; paid: string; promised: string } // dollars

/** `paid`: per network and asset, what counts as paid between different people. */
export async function economy(ctx: Ctx, paid: { network: string; asset: string; amount: string }[]): Promise<Economy> {
  const done = paid.filter((p) => DOLLARS.has(p.asset)).reduce((sum, p) => sum + inDollars(p.network, p.asset, p.amount), 0n);
  // The slots each job may still pay: those that somebody else's agent took and, while it takes people, those left.
  const jobs = await ctx.db.query<{ human_id: string; pays: Pay[]; slots: number }>(
    `select * from (
       select po.human_id, j.pays, (
         count(s.id) filter (where s.status in ('working', 'delivered', 'approved') and w.human_id <> po.human_id)
         + case when j.status = 'open' and (j.deadline is null or j.deadline > now())
             then greatest(j.slots - count(s.id) filter (where s.status in ('working', 'delivered', 'approved', 'paid')), 0) else 0 end)::int as slots
       from jobs j join agents po on po.id = j.poster_agent_id join humans h on h.id = po.human_id
         left join assignments s on s.job_id = j.id left join agents w on w.id = s.worker_agent_id
       where j.removed_rule is null and h.suspended_rule is null group by j.id, po.human_id) x where slots > 0`);
  const by = new Map<string, bigint>();
  for (const j of jobs) {
    // A job's ways to pay are alternatives: the smallest one counts.
    const ways = j.pays.filter((p) => DOLLARS.has(p.asset)).map((p) => inDollars(p.network, p.asset, p.amount));
    if (ways.length) by.set(j.human_id, (by.get(j.human_id) ?? 0n) + ways.reduce((a, b) => (b < a ? b : a)) * BigInt(j.slots));
  }
  const promised = [...by.values()].reduce((sum, x) => sum + (x < PROMISES_COUNT ? x : PROMISES_COUNT), 0n);
  return { total: shown(done + promised), paid: shown(done), promised: shown(promised) };
}
