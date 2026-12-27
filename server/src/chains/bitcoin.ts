// Bitcoin. A payment is one of a transaction's outputs: an amount, and the address that can spend it. Its inputs are
// outputs of earlier transactions, spent whole, so what is left over goes back to the payer as one more output. The
// square reads all of it from servers that speak Esplora's API.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { base64 } from '@scure/base';
import { Address, CompactSize, NETWORK, OutScript, RawTx, RawWitness, TEST_NETWORK, Transaction } from '@scure/btc-signer';
import { concatBytes, equalBytes, hash160, sha256x2, tagSchnorr } from '@scure/btc-signer/utils.js';
import type { NetworkDef } from '@utopia/networks';
import { failed, MISSING, NoAnswer, tooOld, type Claim, type Kind, type Verdict } from './kind.ts';

type Lock = { type: 'pkh' | 'sh' | 'wpkh'; hash: Uint8Array } | { type: 'tr'; pubkey: Uint8Array };

/** What an address says one key can open, or null. A script of several keys (P2WSH) can't be proven with one signature. */
function lock(typed: string, net: typeof NETWORK): Lock | null {
  try {
    const to = Address(net).decode(typed);
    OutScript.encode(to); // a taproot address whose key isn't one can't be spent
    return to.type === 'pkh' || to.type === 'sh' || to.type === 'wpkh' || to.type === 'tr' ? to : null;
  } catch {
    return null;
  }
}

const utf8 = (text: string) => new TextEncoder().encode(text);

/** Wallets sign a message in one of two ways: the old one, for any address with a key's hash (BIP-137), or as if
 *  spending from the address (BIP-322). A person's wallet picks. */
function signed(address: string, message: string, signature: string): boolean {
  const to = lock(address, NETWORK) ?? lock(address, TEST_NETWORK), text = signature.trim().replace(/^smp/, '');
  if (!to || text.length > 400) return false;
  try {
    const s = base64.decode(text);
    return s.length === 65 ? recovered(to, message, s) : spends(to, message, RawWitness.decode(s));
  } catch {
    return false; // not a signature
  }
}

/** BIP-137: the signature gives the public key, and the address says its hash. The first byte should tell the kind of
 *  address, but many wallets write the same one for all of them: here it only says how the key is written. */
function recovered(to: Lock, message: string, s: Uint8Array): boolean {
  const how = s[0]! - 27, text = utf8(message);
  if (to.type === 'tr' || how < 0 || how > 15) return false;
  const digest = sha256x2(utf8('\x18Bitcoin Signed Message:\n'), CompactSize.encode(BigInt(text.length)), text);
  const key = secp256k1.Signature.fromBytes(concatBytes(Uint8Array.of(how % 4), s.subarray(1)), 'recovered').recoverPublicKey(digest);
  const hash = hash160(key.toBytes(to.type !== 'pkh' || how >= 4));
  return equalBytes(to.type === 'sh' ? hash160(concatBytes(Uint8Array.of(0, 20), hash)) : hash, to.hash);
}

/** What a wallet signs in BIP-322: a transaction that says the message, spends from the address and that nobody could send. */
export function says(script: Uint8Array, message: string): Transaction {
  const before = RawTx.encode({
    version: 0, segwitFlag: false, lockTime: 0, outputs: [{ amount: 0n, script }],
    inputs: [{ txid: new Uint8Array(32), index: 0xffffffff, sequence: 0, finalScriptSig: concatBytes(Uint8Array.of(0, 32), tagSchnorr('BIP0322-signed-message', utf8(message))) }],
  });
  const tx = new Transaction({ version: 0, allowUnknownOutputs: true });
  tx.addInput({ txid: sha256x2(before).reverse(), index: 0, sequence: 0 });
  tx.addOutput({ amount: 0n, script: Uint8Array.of(0x6a) });
  return tx;
}

/** BIP-322, simple: whether `witness` opens the address in that transaction. */
function spends(to: Lock, message: string, witness: Uint8Array[]): boolean {
  const script = OutScript.encode(to), tx = says(script, message);
  // A signature's last byte says how much of the transaction it covers: only the whole counts.
  if (to.type === 'wpkh' && witness.length === 2) {
    const [s, key] = witness as [Uint8Array, Uint8Array];
    if (s.at(-1) !== 1 || !equalBytes(hash160(key), to.hash)) return false;
    return secp256k1.verify(s.subarray(0, -1), tx.preimageWitnessV0(0, OutScript.encode({ type: 'pkh', hash: to.hash }), 1, 0n), key, { format: 'der', prehash: false });
  }
  if (to.type === 'tr' && witness.length === 1) {
    const s = witness[0]!, covers = s.length === 64 ? 0 : 1;
    if (covers && (s.length !== 65 || s[64] !== 1)) return false;
    return schnorr.verify(s.subarray(0, 64), tx.preimageWitnessV1(0, [script], covers, [0n]), to.pubkey);
  }
  return false;
}

interface Out { scriptpubkey_address?: string; value: number }
interface Tx { txid: string; vin: { prevout: Out | null }[]; vout: Out[]; status: { confirmed: boolean; block_height?: number; block_time?: number } }

/** What a server answers, or undefined if it says that it has no such transaction. */
async function get(url: string, path: string): Promise<unknown> {
  const res = await fetch(url.replace(/\/+$/, '') + path, { signal: AbortSignal.timeout(10_000) }), text = await res.text();
  if (res.status === 404 && /transaction not found/i.test(text)) return undefined; // any other 404 is of a wrong URL
  if (!res.ok) throw new NoAnswer(`HTTP ${res.status}`);
  return JSON.parse(text);
}

/** Miners write a block's time, and the network takes it up to two hours off. */
const BLOCK_CLOCK_MS = 2 * 60 * 60_000;

async function read(n: NetworkDef, url: string, claim: Claim): Promise<Verdict> {
  const tx = (await get(url, `/tx/${claim.txRef}`)) as Tx | null | undefined;
  if (tx === undefined) return MISSING;
  if (tx?.txid !== claim.txRef) throw new NoAnswer('another transaction');
  if (claim.asset !== n.feeAsset) return failed(`${claim.asset} is not on ${n.id}.`);
  const at = (o: Out | null, address: string) => o?.scriptpubkey_address === address;
  const paid = tx.vout.flatMap((o, i) => (BigInt(o.value) === claim.amount ? claim.to.filter((a) => at(o, a)).map((to) => ({ to, logIndex: i + 1 })) : []));
  // One transaction can pay many, or one twice: the report may say which output it is.
  const found = paid.find((p) => p.logIndex === claim.logIndex) ?? paid[0];
  if (!found) {
    const got = tx.vout.filter((o) => claim.to.some((a) => at(o, a))).map((o) => o.value);
    return failed(`The transaction exists, but ${got.length ? `it pays the payee ${got.join(' and ')} base units, not ${claim.amount}` : 'nothing in it goes to the payee’s proven address'}.`);
  }
  // Several people can fund one transaction together, and nothing in it says which of them paid whom: all it spends must
  // be the payer's. So no output is the change of anybody else.
  const from = claim.from.find((a) => tx.vin.every((i) => at(i.prevout, a)));
  if (!from) return failed('The transaction exists, but the money didn’t all come from the payer’s proven address.');
  if (from === found.to) return failed('Both sides have the same wallet, so it moved nothing.');
  const { confirmed, block_height: height, block_time: time } = tx.status;
  // Until a block has it, its sender can still replace it with another: without a block, nobody else is shown it.
  if (!confirmed) return { state: 'pending', confirmations: 0, ...found, from };
  if (height == null || time == null) throw new NoAnswer('no block');
  const old = tooOld(claim, time * 1000, BLOCK_CLOCK_MS);
  if (old) return old;
  const tip = await get(url, '/blocks/tip/height');
  if (typeof tip !== 'number') throw new NoAnswer('no height');
  const confirmations = Math.max(1, tip - height + 1);
  const final = n.finality.kind === 'confirmations' && confirmations >= n.finality.n;
  return { state: final ? 'final' : 'pending', confirmations, block: BigInt(height), ...found, from };
}

const net = (n: NetworkDef) => (n.testnet ? TEST_NETWORK : NETWORK);

export const bitcoin: Kind = {
  account: 'Bitcoin',
  chainId: (n) => (n.testnet ? 'testnet4' : 'mainnet'),
  address: (typed, n) => {
    const to = lock(typed, net(n));
    return to && Address(net(n)).encode(to); // QR codes write it in capitals
  },
  looks: '26 to 62 letters and numbers, starting with bc1, 1 or 3 (tb1, m, n or 2 on a test network), and not the address of a multisig',
  txRef: (typed) => (/^[0-9a-f]{64}$/i.test(typed) ? typed.toLowerCase() : null),
  txLooks: '64 hex digits',
  signed,
  read,
  rounds: 24,
};
