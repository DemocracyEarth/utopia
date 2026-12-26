// Reads a transfer on its network and decides whether it matches a payment record exactly.
// Only the asset's official contract counts. With two providers configured, both must agree.
// A provider that doesn't answer is no evidence either way: the payment waits, and never fails for it.
import { createPublicClient, http, getAddress, parseEventLogs, erc20Abi, TransactionReceiptNotFoundError, type Hex, type PublicClient, type TransactionReceipt } from 'viem';
import { type NetworkDef, rpcUrls } from '@utopia/networks';

/** The exact transfer a claim matched, which no other payment may count again. */
interface Match { logIndex?: number; from?: string; to?: string }
type NoMatch = { block?: undefined } & { [K in keyof Match]?: undefined };

export type Verdict =
  | ({ state: 'final'; confirmations: number; block: bigint } & Match)
  | ({ state: 'pending'; confirmations: number; block?: bigint } & Match)
  | ({ state: 'missing'; confirmations: 0 } & NoMatch)
  | ({ state: 'failed'; reason: string; confirmations: 0 } & NoMatch)
  /** No provider answered, or none is configured: nothing is concluded and nothing changes. */
  | ({ state: 'unknown'; confirmations: 0 } & NoMatch);

export interface Claim {
  txRef: string; logIndex: number; asset: string; amount: bigint;
  from: string[]; // any address the payer proved is theirs
  to: string[]; // any address of the payee's that the square gave the payer
  since: Date; // when what it pays for began: an older transfer between the same two paid for something else
}

const MISSING: Verdict = { state: 'missing', confirmations: 0 };
const UNKNOWN: Verdict = { state: 'unknown', confirmations: 0 };
/** How far a network's clock may be behind the square's. */
const CLOCKS_MS = 10 * 60_000;

const clients = new Map<string, PublicClient>();
function client(url: string): PublicClient {
  let c = clients.get(url);
  if (!c) clients.set(url, (c = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 1 }) })));
  return c;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const among = (list: string[], a: string | null) => (a ? list.find((x) => same(x, a)) : undefined);

async function readOne(n: NetworkDef, c: PublicClient, claim: Claim): Promise<Verdict> {
  const hash = claim.txRef as Hex;
  let receipt: TransactionReceipt;
  try {
    receipt = await c.getTransactionReceipt({ hash });
  } catch (e) {
    // Only an answer saying there is no such transaction counts as missing. Anything else means the
    // provider didn't answer, and verifyTransfer reads that as unknown.
    if (e instanceof TransactionReceiptNotFoundError) return MISSING;
    throw e;
  }
  if (receipt.status !== 'success') return { state: 'failed', reason: 'The transaction reverted.', confirmations: 0 };
  const def = n.assets.find((a) => a.asset === claim.asset);
  if (!def) return { state: 'failed', reason: `${claim.asset} is not on ${n.id}.`, confirmations: 0 };
  let found: Match;
  if (def.kind === 'native') {
    const tx = await c.getTransaction({ hash });
    // A transaction moves the network's own coin once and logs nothing, so its index is 0 whatever the report says.
    found = { logIndex: 0, from: among(claim.from, tx.from), to: among(claim.to, tx.to) };
    if (!found.from) return { state: 'failed', reason: 'It was sent from another address than the payer’s proven one.', confirmations: 0 };
    if (!found.to) return { state: 'failed', reason: 'It was sent to another address than the payee’s proven one.', confirmations: 0 };
    if (tx.value !== claim.amount) return { state: 'failed', reason: `It moved ${tx.value} base units, not ${claim.amount}.`, confirmations: 0 };
  } else {
    const logs = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs }).filter((l) => same(l.address, getAddress(def.contract!)));
    const match = logs.find((l) => among(claim.from, l.args.from) && among(claim.to, l.args.to) && l.args.value === claim.amount && (claim.logIndex === 0 || l.logIndex === claim.logIndex));
    if (!match) {
      const any = logs.length ? 'none of its transfers of the official contract matches the payer, payee and exact amount' : `it has no transfer of the official ${claim.asset} contract`;
      return { state: 'failed', reason: `The transaction exists, but ${any}.`, confirmations: 0 };
    }
    found = { logIndex: match.logIndex, from: among(claim.from, match.args.from), to: among(claim.to, match.args.to) };
  }
  if (same(found.from!, found.to!)) return { state: 'failed', reason: 'Both sides have the same wallet, so it moved nothing.', confirmations: 0 };
  const made = Number((await c.getBlock({ blockNumber: receipt.blockNumber })).timestamp) * 1000;
  if (made < claim.since.getTime() - CLOCKS_MS) return { state: 'failed', reason: 'That transfer is older than what it should pay for.', confirmations: 0 };
  // The client remembers the newest block for a few seconds, so it can be older than the receipt's. A
  // transaction with a receipt is in a block: that is one confirmation, whatever the remembered number says.
  const latest = await c.getBlockNumber();
  const confirmations = Math.max(1, Number(latest - receipt.blockNumber + 1n));
  let final: boolean;
  if (n.finality.kind === 'confirmations') final = confirmations >= n.finality.n;
  else if (n.finality.kind === 'tag') {
    const b = await c.getBlock({ blockTag: n.finality.tag });
    final = b.number !== null && b.number >= receipt.blockNumber;
  } else final = false;
  return { state: final ? 'final' : 'pending', confirmations, block: receipt.blockNumber, ...found };
}

export async function verifyTransfer(n: NetworkDef, claim: Claim): Promise<Verdict> {
  if (n.family !== 'evm') return UNKNOWN; // the square doesn't read this network: its payee confirms
  const urls = rpcUrls(n).slice(0, 2);
  if (!urls.length) {
    warn(n, `no RPC is configured (UTOPIA_RPC_${n.id.toUpperCase().replace(/-/g, '_')})`);
    return UNKNOWN;
  }
  const verdicts = await Promise.all(
    urls.map((u) => readOne(n, client(u), claim).catch((e: unknown): Verdict => {
      warn(n, `the RPC at ${host(u)} did not answer (${e instanceof Error ? e.name : 'error'})`);
      return UNKNOWN;
    })),
  );
  return combine(verdicts[0]!, verdicts[1]);
}

/** What each of a network's two providers answers to the same question, or null if one of them doesn't: the square acts only
 *  on what both say. */
export async function askBoth<T>(n: NetworkDef, ask: (c: PublicClient) => Promise<T>): Promise<T[] | null> {
  const urls = rpcUrls(n).slice(0, 2);
  const answers = await Promise.all(urls.map((u) => ask(client(u)).catch((e: unknown) => {
    warn(n, `the RPC at ${host(u)} did not answer (${e instanceof Error ? e.name : 'error'})`);
    return null;
  })));
  return urls.length && !answers.includes(null) ? (answers as T[]) : null;
}

/**
 * Two providers' readings as one. A payment is final only if both say so, failed only if both see the
 * failure, and missing only if neither has seen it: providers learn of a transaction at different times, and
 * some forget old ones. A provider that didn't answer proves nothing: the other one can show progress, never more.
 */
export function combine(a: Verdict, b?: Verdict): Verdict {
  if (!b) return a;
  const waits = (v: Verdict): Verdict => ({ ...v, state: 'pending' });
  const good = (v: Verdict) => v.state === 'final' || v.state === 'pending';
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
function warn(n: NetworkDef, problem: string): void {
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
