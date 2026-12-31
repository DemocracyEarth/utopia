// How big the square's economy is, in one number: everything paid between different people since it opened, work and
// tips. What jobs still promise stays out: promises expire, and the number would go down. A payment that counts never
// stops counting, so it only grows. Only dollar coins count, one for one: the square asks nobody for the price of the others.
import { assetOn, fromBase, toBase } from '@utopia/networks';

export const DOLLARS = new Set(['USDC', 'USDT']);
const DECIMALS = 6;

/** In dollars, exact. `paid`: per network and asset, what counts as paid between different people. */
export function economy(paid: { network: string; asset: string; amount: string }[]): string {
  const total = paid.filter((p) => DOLLARS.has(p.asset))
    .reduce((sum, p) => sum + toBase(fromBase(p.amount, assetOn(p.network, p.asset).decimals), DECIMALS), 0n);
  return fromBase(total, DECIMALS, { minDecimals: 2 });
}
