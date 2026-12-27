// The kinds of network where the square proves addresses and reads payments by itself. A new one is a file here, its
// line in KINDS and its name in the registry (CHECKED, networks/src/index.ts).
import type { Family, NetworkDef } from '@utopia/networks';
import { bitcoin } from './bitcoin.ts';
import { evm } from './evm.ts';
import type { Kind } from './kind.ts';
import { solana } from './solana.ts';
import { tron } from './tron.ts';

const KINDS: Partial<Record<Family, Kind>> = { evm, solana, bitcoin, tron };

/** What the square knows of a network, or undefined where it can't check anything. */
export const kindOf = (n: NetworkDef): Kind | undefined => KINDS[n.family];
