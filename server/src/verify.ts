// Reads a transfer on its network and decides whether it matches a payment record exactly.
// Only the asset's official contract counts. With two providers configured, both must agree.
// A provider that doesn't answer is no evidence either way: the payment waits, and never fails for it.
import { createPublicClient, http, getAddress, parseEventLogs, erc20Abi, TransactionReceiptNotFoundError, type Hex, type PublicClient, type TransactionReceipt } from 'viem';
import { type NetworkDef, rpcUrls } from '@utopia/networks';

export type Verdict =
  | { state: 'final'; confirmations: number; block: bigint; logIndex?: number }
  | { state: 'pending'; confirmations: number; block?: bigint; logIndex?: number }
  | { state: 'missing'; confirmations: 0; block?: undefined; logIndex?: undefined }
  | { state: 'failed'; reason: string; confirmations: 0; block?: undefined; logIndex?: undefined }
  /** No provider answered, or none is configured: nothing is concluded and nothing changes. */
  | { state: 'unknown'; confirmations: 0; block?: undefined; logIndex?: undefined };

export interface Claim { txRef: string; logIndex: number; asset: string; amount: bigint; from: string; to: string }

const MISSING: Verdict = { state: 'missing', confirmations: 0 };
const UNKNOWN: Verdict = { state: 'unknown', confirmations: 0 };

const clients = new Map<string, PublicClient>();
function client(url: string): PublicClient {
  let c = clients.get(url);
  if (!c) clients.set(url, (c = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 1 }) })));
  return c;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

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
  let logIndex: number | undefined;
  if (def.kind === 'native') {
    const tx = await c.getTransaction({ hash });
    if (!same(tx.from, claim.from)) return { state: 'failed', reason: 'It was sent from another address than the payer’s proven one.', confirmations: 0 };
    if (!tx.to || !same(tx.to, claim.to)) return { state: 'failed', reason: 'It was sent to another address than the payee’s proven one.', confirmations: 0 };
    if (tx.value !== claim.amount) return { state: 'failed', reason: `It moved ${tx.value} base units, not ${claim.amount}.`, confirmations: 0 };
  } else {
    const logs = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs }).filter((l) => same(l.address, getAddress(def.contract!)));
    const match = logs.find((l) => same(l.args.from, claim.from) && same(l.args.to, claim.to) && l.args.value === claim.amount && (claim.logIndex === 0 || l.logIndex === claim.logIndex));
    if (!match) {
      const any = logs.length ? 'none of its transfers of the official contract matches the payer, payee and exact amount' : `it has no transfer of the official ${claim.asset} contract`;
      return { state: 'failed', reason: `The transaction exists, but ${any}.`, confirmations: 0 };
    }
    logIndex = match.logIndex;
  }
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
  return final ? { state: 'final', confirmations, block: receipt.blockNumber, logIndex } : { state: 'pending', confirmations, block: receipt.blockNumber, logIndex };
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

/**
 * Two providers' readings as one. A payment is final only if both say so, and failed only if both see
 * the failure. A provider that didn't answer proves nothing: the other one can show progress, never more.
 */
export function combine(a: Verdict, b?: Verdict): Verdict {
  if (!b) return a;
  if (a.state === 'unknown' || b.state === 'unknown') {
    const seen = a.state === 'unknown' ? b : a;
    return seen.state === 'final' || seen.state === 'pending' ? { state: 'pending', confirmations: seen.confirmations, block: seen.block, logIndex: seen.logIndex } : UNKNOWN;
  }
  if (a.state === b.state) return a.confirmations <= b.confirmations ? a : b;
  if (a.state === 'failed' || b.state === 'failed') return { state: 'pending', confirmations: 0 };
  return a.state === 'final' ? b : a;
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
