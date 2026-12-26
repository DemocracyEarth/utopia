// A kind of network, as the square uses it: how an address and a transaction are written there, how a key signs, and
// how a transfer reads. What a reading can say is the same for all of them.
import type { NetworkDef } from '@utopia/networks';

export interface Kind {
  /** The name of its accounts in a message to sign in, and its chain there. */
  account: string;
  chainId(n: NetworkDef): string;
  /** An address as its network writes it, or null if no key can hold it there. */
  address(typed: string): string | null;
  /** What one looks like, for whoever typed something else. */
  looks: string;
  /** A transaction's reference, or null. A transaction has only one: with it, a transfer counts once. */
  txRef(typed: string): string | null;
  txLooks: string;
  /** Whether the key that holds `address` signed exactly `message`. */
  signed(address: string, message: string, signature: string): boolean | Promise<boolean>;
  /** Reads a transfer with one provider. It throws when the provider doesn't answer. */
  read(n: NetworkDef, url: string, claim: Claim): Promise<Verdict>;
}

export interface Claim {
  txRef: string; logIndex: number; asset: string; amount: bigint;
  from: string[]; // any address the payer proved is theirs
  to: string[]; // any address of the payee's that the square gave the payer
  since: Date; // when what it pays for began: an older transfer between the same two paid for something else
}

/** The exact transfer a claim matched, which no other payment may count again. `logIndex` tells it from the others in
 *  its transaction: a token's log, or on Solana the account where the money arrived. */
export interface Match { logIndex?: number; from?: string; to?: string }
type NoMatch = { block?: undefined } & { [K in keyof Match]?: undefined };

export type Verdict =
  | ({ state: 'final'; confirmations: number; block: bigint } & Match)
  | ({ state: 'pending'; confirmations: number; block?: bigint } & Match)
  | ({ state: 'missing'; confirmations: 0 } & NoMatch)
  | ({ state: 'failed'; reason: string; confirmations: 0 } & NoMatch)
  /** No provider answered, or none is configured: nothing is concluded and nothing changes. */
  | ({ state: 'unknown'; confirmations: 0 } & NoMatch);

export const MISSING: Verdict = { state: 'missing', confirmations: 0 };
export const UNKNOWN: Verdict = { state: 'unknown', confirmations: 0 };
export const failed = (reason: string): Verdict => ({ state: 'failed', reason, confirmations: 0 });

/** How far a network's clock may be behind the square's. */
const CLOCKS_MS = 10 * 60_000;
/** The verdict on a transfer made at `at` that is older than what it should pay for, or null if it isn't. */
export const tooOld = (claim: Claim, at: number): Verdict | null => (at >= claim.since.getTime() - CLOCKS_MS ? null : failed('That transfer is older than what it should pay for.'));
