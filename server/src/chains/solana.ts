// Solana. An address is an ed25519 public key; a token sits in accounts that belong to it, one per token. A payment is
// read from what each side holds before and after the transaction, which the network itself records. Its instructions
// can't be trusted for it: a transfer doesn't always name its token, programs move money on another's behalf, and an
// account can be closed and opened again as another token's within one transaction.
import { createHash } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64, hex } from '@scure/base';
import type { AssetDef, NetworkDef } from '@utopia/networks';
import { failed, MISSING, tooOld, type Claim, type Kind, type Verdict } from './kind.ts';

/** The bytes of a base58 text, if there are exactly as many as it should have. */
function bytes(text: string, length: number): Uint8Array | null {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,88}$/.test(text)) return null;
  const b = base58.decode(text);
  return b.length === length ? b : null;
}

/** Only a key's own address: a token account or a program's has no key, so nobody can prove it. */
function address(typed: string): string | null {
  const b = bytes(typed, 32);
  if (!b) return null;
  try {
    // Anybody can sign for the few keys of small order, such as the one of all zeros.
    return ed25519.Point.fromBytes(b).isSmallOrder() ? null : typed;
  } catch {
    return null; // not a point of the curve
  }
}

/** Wallets give a signature's 64 bytes in base58, base64 or hex. */
function signed(address: string, message: string, signature: string): boolean {
  const key = bytes(address, 32), text = signature.trim();
  if (!key || text.length > 130) return false;
  return [() => base58.decode(text), () => base64.decode(text), () => hex.decode(text.replace(/^0x/, ''))].some((read) => {
    try {
      const s = read();
      return s.length === 64 && ed25519.verify(s, new TextEncoder().encode(message), key, { zip215: false });
    } catch {
      return false;
    }
  });
}

class NoAnswer extends Error {
  constructor(why: string) {
    super(why);
    this.name = why; // what the log says of it
  }
}

async function call(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new NoAnswer(`HTTP ${res.status}`);
  // Integers past what a number holds exactly stay as the text they came in.
  const body = JSON.parse(await res.text(), (_key, v, c?: { source?: string }) => (typeof v === 'number' && !Number.isSafeInteger(v) ? c?.source : v)) as { result?: unknown; error?: { code: number } };
  if (body.error || body.result === undefined) throw new NoAnswer(`error ${body.error?.code ?? 'without a code'}`);
  return body.result;
}

interface Held { accountIndex: number; mint: string; owner: string; uiTokenAmount: { amount: string } }
interface Tx {
  slot: number;
  blockTime?: number | null;
  transaction: { signatures: string[]; message: { accountKeys: { pubkey: string }[] } };
  meta: { err: unknown; fee: number; preBalances: (number | string)[]; postBalances: (number | string)[]; preTokenBalances: Held[]; postTokenBalances: Held[] };
}

const [TOKENS, ACCOUNTS] = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'].map((a) => base58.decode(a)) as [Uint8Array, Uint8Array];
/** The account where an address keeps a token, which is the one that wallets pay into. It has no key: it is the first
 *  of these hashes that isn't a point of the curve. */
export function usual(owner: string, mint: string): string {
  for (let bump = 255; ; bump--) {
    const hash = createHash('sha256');
    for (const part of [base58.decode(owner), TOKENS, base58.decode(mint), Uint8Array.of(bump), ACCOUNTS, 'ProgramDerivedAddress']) hash.update(part);
    const at = hash.digest();
    try {
      ed25519.Point.fromBytes(at);
    } catch {
      return base58.encode(at);
    }
  }
}

/** What a transaction changed in how much of a coin each owner holds, account by account. The payee's is what arrives
 *  where wallets pay them, whoever that account belongs to now: a payee can give it away and say they weren't paid.
 *  Nothing else is theirs, not even another account in their name, which their wallet may not show. */
function changes(tx: Tx, coin: AssetDef, payee: string[]): { owner: string; account: number; change: bigint }[] {
  const { preBalances, postBalances, preTokenBalances, postTokenBalances } = tx.meta, keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  if (coin.kind === 'native') return keys.map((owner, i) => ({ owner, account: i, change: BigInt(postBalances[i]!) - BigInt(preBalances[i]!) }));
  const theirs = new Map(payee.flatMap((a) => [[usual(a, coin.contract!), a], [a, a]]));
  const whose = (h: Held) => theirs.get(keys[h.accountIndex]!) ?? (payee.includes(h.owner) ? 'another account of the payee’s' : h.owner);
  const held = (list: Held[], sign: bigint) => list.filter((h) => h.mint === coin.contract).map((h) => ({ owner: whose(h), account: h.accountIndex, change: sign * BigInt(h.uiTokenAmount.amount) }));
  return [...held(preTokenBalances, -1n), ...held(postTokenBalances, 1n)];
}

async function read(n: NetworkDef, url: string, claim: Claim): Promise<Verdict> {
  // Version 1 transactions exist since September 2026: a reader that doesn't ask for them gets an error instead.
  const tx = (await call(url, 'getTransaction', [claim.txRef, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }])) as Tx | null;
  if (!tx) {
    const { value } = (await call(url, 'getSignatureStatuses', [[claim.txRef], { searchTransactionHistory: true }])) as { value: unknown[] };
    return value[0] ? { state: 'pending', confirmations: 0 } : MISSING; // it takes about a second to be final, and is read then
  }
  // A transaction can carry several signatures. Only the first names it: with another, it could count twice.
  if (tx.transaction.signatures[0] !== claim.txRef) return failed('That is another signature of the transaction. Report its first one.');
  if (tx.meta.err !== null) return failed('The transaction failed on its network.');
  const coin = n.assets.find((a) => a.asset === claim.asset);
  if (!coin) return failed(`${claim.asset} is not on ${n.id}.`);
  const moved = changes(tx, coin, claim.to);
  if (!moved.length) return failed(`The transaction exists, but it has no transfer of the official ${claim.asset} contract.`);
  const gained = (owner: string, account?: number) => moved.reduce((sum, m) => (m.owner === owner && (account ?? m.account) === m.account ? sum + m.change : sum), 0n);
  const to = claim.to.find((a) => gained(a) === claim.amount);
  if (!to) {
    const got = claim.to.map((a) => gained(a)).find((x) => x !== 0n);
    return failed(`The transaction exists, but ${got === undefined ? 'nothing in it reached the payee’s proven address' : `it changed what the payee holds by ${got} base units, not ${claim.amount}`}.`);
  }
  // It may have paid others too, and the network's fee.
  const from = claim.from.find((a) => gained(a) <= -claim.amount);
  if (!from) return failed('The transaction exists, but the money didn’t come from the payer’s proven address.');
  // The network records what each one holds, not who paid whom: if somebody else's went out too, it may have been theirs.
  const others = [...new Set(moved.map((m) => m.owner))].filter((o) => o !== from).reduce((sum, o) => (gained(o) < 0n ? sum - gained(o) : sum), 0n);
  if (others > (coin.kind === 'native' ? BigInt(tx.meta.fee) : 0n)) return failed('Somebody else’s money moved in that transaction too, so it doesn’t say who paid. Each payment goes in one of its own.');
  if (tx.blockTime == null) throw new NoAnswer('no block time');
  const old = tooOld(claim, tx.blockTime * 1000);
  if (old) return old;
  // The account it arrived in is what makes the transfer one of a kind in its transaction.
  const logIndex = Math.min(...moved.filter((m) => m.owner === to && gained(to, m.account) > 0n).map((m) => m.account));
  return { state: 'final', confirmations: 1, block: BigInt(tx.slot), logIndex, from, to };
}

export const solana: Kind = {
  account: 'Solana',
  chainId: (n) => (n.testnet ? 'devnet' : 'mainnet'),
  address,
  looks: '32 to 44 letters and numbers: the wallet’s own, not one of its token accounts',
  txRef: (typed) => (bytes(typed, 64) ? typed : null),
  txLooks: 'its signature: 64 to 88 letters and numbers',
  signed,
  read,
};
