// Tron. An address is Ethereum's in other letters, and contracts log what they move in the same way. The square reads it
// from the API that Tron's nodes have over HTTP. What /walletsolidity says can't be undone anymore: enough of the
// network's 27 block producers have built on it, which takes about a minute. /wallet knows the newest blocks too.
import { createHash } from 'node:crypto';
import { createBase58check, hex } from '@scure/base';
import { concatHex, erc20Abi, keccak256, recoverAddress, size, stringToHex, toEventSelector } from 'viem';
import type { NetworkDef } from '@utopia/networks';
import { exact, failed, MISSING, NoAnswer, tooOld, type Claim, type Kind, type Verdict } from './kind.ts';

const base58 = createBase58check((bytes) => createHash('sha256').update(bytes).digest());

/** The 20 bytes an address stands for, in hex, or null if it isn't one. In what people write, a byte goes first: the T. */
function account(address: string): string | null {
  try {
    const all = hex.encode(base58.decode(address));
    return all.length === 42 && all.startsWith('41') ? all.slice(2) : null;
  } catch {
    return null;
  }
}

/** Tron's wallets sign a message as Ethereum's do, with the name of their network in it (TIP-191). */
async function signed(address: string, message: string, signature: string): Promise<boolean> {
  const text = stringToHex(message), hash = keccak256(concatHex([stringToHex(`\x19TRON Signed Message:\n${size(text)}`), text]));
  const key = await recoverAddress({ hash, signature: `0x${signature.trim().replace(/^0x/, '')}` }).catch(() => null);
  return key !== null && key.slice(2).toLowerCase() === account(address);
}

interface Log { address: string; topics: string[]; data: string }
interface Info { id: string; blockNumber: number; blockTimeStamp: number; result?: string; receipt?: { result?: string }; log?: Log[] }
interface Tx { txID: string; raw_data: { contract: { type: string; parameter: { value: { owner_address: string; to_address: string; amount: number | string } } }[] } }

/** What a node knows of a transaction, or null if it knows of none, which it says with an empty object. It says what
 *  goes wrong with status 200 too. */
async function ask<T extends Info | Tx>(url: string, path: string, id: string): Promise<T | null> {
  const res = await fetch(url.replace(/\/+$/, '') + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: id }), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new NoAnswer(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.trim() === '{}') return null;
  const said = exact(text) as Partial<Info & Tx>;
  if (said.id !== id && said.txID !== id) throw new NoAnswer('not about that transaction');
  return said as T;
}

const TRANSFER = toEventSelector(erc20Abi.find((x) => x.type === 'event' && x.name === 'Transfer')!).slice(2);

async function read(n: NetworkDef, url: string, claim: Claim): Promise<Verdict> {
  const solid = await ask<Info>(url, '/walletsolidity/gettransactioninfobyid', claim.txRef);
  if (solid) return judge(n, claim, solid, () => ask<Tx>(url, '/walletsolidity/gettransactionbyid', claim.txRef), 'final');
  const info = await ask<Info>(url, '/wallet/gettransactioninfobyid', claim.txRef);
  if (!info) return MISSING;
  const v = await judge(n, claim, info, () => ask<Tx>(url, '/wallet/gettransactionbyid', claim.txRef), 'pending');
  // A block this new can still be undone, and what failed in it can go well in the next.
  return v.state === 'failed' ? { state: 'pending', confirmations: 0 } : v;
}

async function judge(n: NetworkDef, claim: Claim, info: Info, whole: () => Promise<Tx | null>, state: 'final' | 'pending'): Promise<Verdict> {
  if (info.result === 'FAILED' || (info.receipt?.result ?? 'SUCCESS') !== 'SUCCESS') return failed('The transaction failed on its network.');
  const coin = n.assets.find((a) => a.asset === claim.asset);
  if (!coin) return failed(`${claim.asset} is not on ${n.id}.`);
  const who = (list: string[], bytes: string) => list.find((a) => account(a) === bytes);
  let moved: { logIndex: number; from?: string; to?: string; amount: bigint }[];
  if (coin.kind === 'native') {
    const tx = await whole();
    if (!tx) throw new NoAnswer('half a transaction');
    // A transaction does one thing. TRX that a contract moves on its own is not in what the payer signed.
    const { type, parameter: { value } } = tx.raw_data.contract[0]!;
    moved = type === 'TransferContract' ? [{ logIndex: 0, from: who(claim.from, value.owner_address.slice(2)), to: who(claim.to, value.to_address.slice(2)), amount: BigInt(value.amount) }] : [];
  } else {
    moved = (info.log ?? []).flatMap(({ address, topics, data }, i) => (address === account(coin.contract!) && topics[0] === TRANSFER
      ? [{ logIndex: i + 1, from: who(claim.from, topics[1]!.slice(24)), to: who(claim.to, topics[2]!.slice(24)), amount: BigInt(`0x${data}`) }] : []));
  }
  if (!moved.length) return failed(`The transaction exists, but it has no transfer of ${coin.kind === 'native' ? coin.asset : `the official ${coin.asset} contract`}.`);
  const paid = moved.filter((m) => m.from && m.to && m.amount === claim.amount);
  // One transaction can pay many, or one twice: the report may say which log it is.
  const found = paid.find((m) => m.logIndex === claim.logIndex) ?? paid[0];
  if (!found) return failed(`The transaction exists, but ${moved.length > 1 ? 'none of its transfers matches' : 'its transfer doesn’t match'} the payer’s proven address, the payee’s and the exact amount.`);
  const { logIndex, from, to } = found;
  if (from === to) return failed('Both sides have the same wallet, so it moved nothing.');
  if (!info.blockTimeStamp || !info.blockNumber) throw new NoAnswer('no block');
  return tooOld(claim, info.blockTimeStamp) ?? { state, confirmations: 1, block: BigInt(info.blockNumber), logIndex, from, to };
}

export const tron: Kind = {
  account: 'Tron',
  chainId: (n) => String(n.chainId),
  address: (typed) => (account(typed) ? typed : null),
  looks: 'T and 33 more letters and numbers',
  txRef: (typed) => typed.match(/^(?:0x)?([0-9a-f]{64})$/i)?.[1]!.toLowerCase() ?? null,
  txLooks: '64 hex digits',
  signed,
  read,
};
