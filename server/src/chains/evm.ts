// Ethereum and the networks that work like it. A token's transfers are the logs of its official contract.
import {
  createPublicClient, erc20Abi, getAddress, http, isAddress, parseEventLogs, TransactionReceiptNotFoundError, verifyMessage, type Hex, type PublicClient, type TransactionReceipt,
} from 'viem';
import type { NetworkDef } from '@utopia/networks';
import { failed, MISSING, tooOld, type Claim, type Kind, type Match, type Verdict } from './kind.ts';

const clients = new Map<string, PublicClient>();
export function client(url: string): PublicClient {
  let c = clients.get(url);
  if (!c) clients.set(url, (c = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 1 }) })));
  return c;
}

/** The network as a wallet asks for it, to move to it or to add it (EIP-3085, EIP-3326). */
export function walletChain(n: NetworkDef) {
  const native = n.assets.find((a) => a.kind === 'native')!;
  return {
    chainId: '0x' + n.chainId!.toString(16), chainName: n.name, rpcUrls: n.rpc, nativeCurrency: { name: native.asset, symbol: native.asset, decimals: native.decimals },
    ...(n.explorer && { blockExplorerUrls: [new URL(n.explorer.tx).origin] }),
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const among = (list: string[], a: string | null) => (a ? list.find((x) => same(x, a)) : undefined);

async function read(n: NetworkDef, url: string, claim: Claim): Promise<Verdict> {
  const c = client(url), hash = claim.txRef as Hex;
  let receipt: TransactionReceipt;
  try {
    receipt = await c.getTransactionReceipt({ hash });
  } catch (e) {
    // Only an answer saying there is no such transaction counts as missing. Anything else means the
    // provider didn't answer, and verifyTransfer reads that as unknown.
    if (e instanceof TransactionReceiptNotFoundError) return MISSING;
    throw e;
  }
  if (receipt.status !== 'success') return failed('The transaction reverted.');
  const def = n.assets.find((a) => a.asset === claim.asset);
  if (!def) return failed(`${claim.asset} is not on ${n.id}.`);
  let found: Match;
  if (def.kind === 'native') {
    const tx = await c.getTransaction({ hash });
    // A transaction moves the network's own coin once and logs nothing, so its index is 0 whatever the report says.
    found = { logIndex: 0, from: among(claim.from, tx.from), to: among(claim.to, tx.to) };
    if (!found.from) return failed('It was sent from another address than the payer’s proven one.');
    if (!found.to) return failed('It was sent to another address than the payee’s proven one.');
    if (tx.value !== claim.amount) return failed(`It moved ${tx.value} base units, not ${claim.amount}.`);
  } else {
    const logs = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs }).filter((l) => same(l.address, getAddress(def.contract!)));
    const match = logs.find((l) => among(claim.from, l.args.from) && among(claim.to, l.args.to) && l.args.value === claim.amount && (claim.logIndex === 0 || l.logIndex === claim.logIndex));
    if (!match) {
      const any = logs.length ? 'none of its transfers of the official contract matches the payer, payee and exact amount' : `it has no transfer of the official ${claim.asset} contract`;
      return failed(`The transaction exists, but ${any}.`);
    }
    found = { logIndex: match.logIndex, from: among(claim.from, match.args.from), to: among(claim.to, match.args.to) };
  }
  if (same(found.from!, found.to!)) return failed('Both sides have the same wallet, so it moved nothing.');
  const old = tooOld(claim, Number((await c.getBlock({ blockNumber: receipt.blockNumber })).timestamp) * 1000);
  if (old) return old;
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

export const evm: Kind = {
  account: 'Ethereum',
  chainId: (n) => String(n.chainId),
  address: (typed) => (isAddress(typed) ? getAddress(typed) : null),
  looks: '0x and 40 letters and numbers',
  txRef: (typed) => (/^0x[0-9a-fA-F]{64}$/.test(typed) ? typed : null),
  txLooks: '0x followed by 64 hex digits',
  signed: (address, message, signature) => verifyMessage({ address: address as Hex, message, signature: signature as Hex }).catch(() => false),
  read,
};
