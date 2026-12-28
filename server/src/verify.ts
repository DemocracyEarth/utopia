// Decides whether a transfer matches a payment record exactly. Each kind of network is read in its own way (chains/);
// the rules are the same on all. Only the asset's official contract counts. With two providers or more, two must agree.
// A provider that doesn't answer is no evidence either way: the payment waits, and never fails for it.
import { isDeepStrictEqual } from 'node:util';
import { type NetworkDef, rpcUrls } from '@utopia/networks';
import type { PublicClient } from 'viem';
import { client } from './chains/evm.ts';
import { kindOf } from './chains/index.ts';
import { UNKNOWN, type Claim, type Verdict } from './chains/kind.ts';

export type { Claim, Verdict };

export async function verifyTransfer(n: NetworkDef, claim: Claim): Promise<Verdict> {
  const kind = kindOf(n);
  if (!kind) return UNKNOWN; // the square doesn't read this network: its payee confirms
  const urls = rpcUrls(n);
  if (!urls.length) {
    warn(n, `no RPC is configured (UTOPIA_RPC_${n.id.toUpperCase().replace(/-/g, '_')})`);
    return UNKNOWN;
  }
  let silent = false;
  const read = (url: string) => kind.read(n, url, claim).catch((e: unknown): Verdict => {
    silent = true;
    warn(n, `the RPC at ${host(url)} did not answer (${e instanceof Error ? e.name : 'error'})`);
    return UNKNOWN;
  });
  let [a, b] = (await Promise.all(urls.slice(0, 2).map(read))) as [Verdict, Verdict?];
  // Any other stands in for one of them that doesn't answer, or doesn't have what the other found: some forget soon.
  for (const spare of urls.slice(2)) {
    if (!lacks(a, b!) && !lacks(b!, a)) break;
    [a, b] = [lacks(a, b!) ? b! : a, await read(spare)];
  }
  const v = combine(a, b);
  return silent && v.state === 'missing' ? UNKNOWN : v; // the one that didn't answer may be the only one that remembers it
}

const good = (v: Verdict) => v.state === 'final' || v.state === 'pending';
const lacks = (v: Verdict, other: Verdict) => v.state === 'unknown' || (v.state === 'missing' && (good(other) || other.state === 'failed'));

/** What two of these answers have the same, or the only one there can be. The square acts on nothing else. */
export const agreed = <T>(n: NetworkDef, said: T[]): T | undefined =>
  said.find((x) => said.filter((y) => isDeepStrictEqual(x, y)).length >= Math.min(2, rpcUrls(n).length));

/** What a network's providers answer to the same question: two of them, and then any other, one at a time, until it is
 *  `enough`. So one that doesn't answer, is stuck or lies can hide nothing where there are three. Those that don't answer are
 *  news only if there is nobody to stand in for them. */
export async function askAround<T>(n: NetworkDef, ask: (c: PublicClient) => Promise<T>, enough = (said: T[]) => agreed(n, said) !== undefined): Promise<T[]> {
  const urls = rpcUrls(n), said: T[] = [], silent: string[] = [];
  const one = (url: string) => ask(client(url)).then((x) => void said.push(x), (e: unknown) => void silent.push(`the RPC at ${host(url)} did not answer (${e instanceof Error ? e.name : 'error'})`));
  await Promise.all(urls.slice(0, 2).map(one));
  for (const url of urls.slice(2)) {
    if (enough(said)) break;
    await one(url);
  }
  if (!enough(said)) for (const problem of silent) warn(n, problem);
  return said;
}

/**
 * Two providers' readings as one. A payment is final only if both say so, failed only if both see the
 * failure, and missing only if neither has seen it: providers learn of a transaction at different times, and
 * some forget old ones. A provider that didn't answer proves nothing: the other one can show progress, never more.
 */
export function combine(a: Verdict, b?: Verdict): Verdict {
  if (!b) return a;
  const waits = (v: Verdict): Verdict => ({ ...v, state: 'pending' });
  // Two that matched different transfers haven't agreed on any: with one that lies, the same could count twice.
  if (good(a) && good(b) && (['logIndex', 'from', 'to'] as const).some((k) => a[k] !== undefined && b[k] !== undefined && a[k] !== b[k])) return { state: 'pending', confirmations: 0 };
  if (a.state === b.state) return a.confirmations <= b.confirmations ? a : b;
  if (a.state === 'unknown' || b.state === 'unknown') {
    const seen = a.state === 'unknown' ? b : a;
    return good(seen) ? waits(seen) : UNKNOWN;
  }
  if (a.state === 'failed' || b.state === 'failed') return { state: 'pending', confirmations: 0 };
  if (good(a) && good(b)) return a.state === 'final' ? b : a;
  return waits(good(a) ? a : b); // one of them hasn't seen it, or has forgotten it
}

// Says which provider failed by its host alone: RPC URLs often carry API keys, and viem's error
// messages repeat the whole URL. Once a minute per problem, so a long outage doesn't flood the logs.
const warned = new Map<string, number>();
export function warn(n: NetworkDef, problem: string): void {
  const key = `${n.id} ${problem}`, now = Date.now();
  if (now - (warned.get(key) ?? 0) < 60_000) return;
  warned.set(key, now);
  console.warn(`Payments on ${n.id} wait: ${problem}.`);
}

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'an address that is not a URL';
  }
}
