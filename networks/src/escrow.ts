// The money of a job, held while its work gets done: what the square, the wallet and the tests share about the contract in
// contracts/UtopiaEscrow.sol and Coinbase's escrow under it. A deal is all there is to agree on. Every signature and every
// call is made here from it and the registry's addresses: nobody has to trust calldata that came from somewhere else.
import { encodeAbiParameters, encodeFunctionData, getAddress, isAddress, keccak256, parseAbi, type Hex } from 'viem';
import { assetOn, toBase, type EscrowDef, type NetworkDef } from './index.ts';

/** Coinbase's contracts, at the same addresses on Base and Base Sepolia. https://github.com/base/commerce-payments */
export const VAULT = '0xf96815976523E00e65Be8f34cA5e64b4f41EB19c';
export const COLLECTOR = '0x8612dfdc421f80336cd14E8EF9cb1E765dB5ab88';

export const REVIEW_S = 3 * 86_400; // after the deadline, for the poster to pay or object
export const ARBITRATION_S = 14 * 86_400; // after that, for the arbiter to decide
export const HOLD_GAS = 300_000n; // more than locking a deal takes, the first time too (about 195,000 on Base)

export interface Deal {
  poster: string; // pays
  worker: string; // gets paid
  arbiter: string; // decides, if the poster objects
  token: string;
  price: string; // what the worker gets, in base units; the fee goes on top
  start: number; // the money is locked before this, or never, in seconds
  due: number; // the deadline, in seconds
  work: string; // the SHA-256 of what is to be done and when it counts as done
}

/** What each side can do. `reclaim` is Coinbase's own: the poster takes back what nobody settled in time. */
export const MOVES = ['hold', 'pay', 'take', 'object', 'decide', 'give_back', 'reclaim'] as const;
export type Move = (typeof MOVES)[number];

const DEAL = 'struct Deal { address poster; address worker; address arbiter; address token; uint120 price; uint48 start; uint48 due; bytes32 work; }';
const INFO = 'struct PaymentInfo { address operator; address payer; address receiver; address token; uint120 maxAmount; uint48 preApprovalExpiry; uint48 authorizationExpiry; uint48 refundExpiry; uint16 minFeeBps; uint16 maxFeeBps; address feeReceiver; uint256 salt; }';
export const ESCROW_ABI = parseAbi([
  DEAL, INFO, 'struct State { uint8 status; uint120 paid; uint64 changed; }',
  'function hold(Deal deal, bytes signature)', 'function pay(Deal deal)', 'function take(Deal deal)', 'function object(Deal deal)',
  'function decide(Deal deal, uint120 toWorker)', 'function giveBack(Deal deal)',
  'function states(bytes32[] ids) view returns (State[])', 'function idOf(Deal deal) view returns (bytes32)', 'function infoOf(Deal deal) view returns (PaymentInfo)',
  'function VAULT() view returns (address)', 'function COLLECTOR() view returns (address)', 'function PROJECT() view returns (address)', 'function FEE_BPS() view returns (uint16)',
  'event Held(bytes32 indexed id, bytes32 indexed work, Deal deal)', 'event Objected(bytes32 indexed id)', 'event Closed(bytes32 indexed id, uint256 paid, uint256 fee, address by)',
  'error NotYours()', 'error NotNow()', 'error BadDeal()',
]);
export const VAULT_ABI = parseAbi([
  INFO, 'function reclaim(PaymentInfo info)', 'function getHash(PaymentInfo info) view returns (bytes32)', 'function getTokenStore(address operator) view returns (address)',
  'function paymentState(bytes32 hash) view returns (bool hasCollectedPayment, uint120 capturableAmount, uint120 refundableAmount)',
]);
/** The states the contract keeps, by number. */
export const STATUS = ['none', 'held', 'objected', 'closed'] as const;

/** A deal someone hands over, read strictly: the exact fields, each of its kind, and in its usual spelling. Null if it isn't one,
 *  or if an address in it was copied wrong: the capitals of an address say so. */
export function readDeal(d: unknown): Deal | null {
  const x = d as Deal | null;
  if (!x || typeof x !== 'object') return null;
  if (![x.poster, x.worker, x.arbiter, x.token].every((a) => typeof a === 'string' && isAddress(a))) return null;
  if (typeof x.price !== 'string' || !/^[1-9]\d{0,35}$/.test(x.price)) return null;
  if (![x.start, x.due].every((t) => Number.isSafeInteger(t) && t > 0) || x.start > x.due) return null;
  if (typeof x.work !== 'string' || !/^0x[0-9a-f]{64}$/.test(x.work)) return null;
  const at = (a: string) => getAddress(a.toLowerCase());
  return { poster: at(x.poster), worker: at(x.worker), arbiter: at(x.arbiter), token: at(x.token), price: x.price, start: x.start, due: x.due, work: x.work };
}

const struct = (d: Deal) => ({ poster: d.poster as Hex, worker: d.worker as Hex, arbiter: d.arbiter as Hex, token: d.token as Hex, price: BigInt(d.price), start: d.start, due: d.due, work: d.work as Hex });

/** How the contract knows a deal: change anything in it and it is another. */
export function dealId(d: Deal): Hex {
  const s = struct(d);
  return keccak256(encodeAbiParameters(['address', 'address', 'address', 'address', 'uint120', 'uint48', 'uint48', 'bytes32'].map((type) => ({ type })), [s.poster, s.worker, s.arbiter, s.token, s.price, s.start, s.due, s.work]));
}

export const feeOn = (e: EscrowDef, amount: bigint): bigint => (amount * BigInt(e.feeBps)) / 10_000n;
/** What leaves the poster's wallet: the price and the fee. */
export const totalOf = (e: EscrowDef, d: Pick<Deal, 'price'>): bigint => BigInt(d.price) + feeOn(e, BigInt(d.price));
/** Until when the poster can object, and from when the worker can take the money. In seconds. */
export const reviewEnds = (d: Deal): number => d.due + REVIEW_S;
/** From when the poster can take back what nobody settled. In seconds. */
export const allEnds = (d: Deal): number => d.due + REVIEW_S + ARBITRATION_S;
export const maxPrice = (n: NetworkDef): bigint => toBase(n.escrow!.max, assetOn(n.id, n.escrow!.asset).decimals);

/** The deal as Coinbase's escrow has it. */
export function infoOf(n: NetworkDef, d: Deal) {
  const e = n.escrow!, end = allEnds(d);
  return {
    operator: e.contract as Hex, payer: d.poster as Hex, receiver: d.worker as Hex, token: d.token as Hex, maxAmount: totalOf(e, d),
    preApprovalExpiry: d.start, authorizationExpiry: end, refundExpiry: end, minFeeBps: 0, maxFeeBps: e.feeBps, feeReceiver: e.project as Hex, salt: BigInt(dealId(d)),
  };
}

const INFO_TYPE = keccak256(new TextEncoder().encode(
  'PaymentInfo(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)'));

/** The hash Coinbase's escrow gives a payment. */
export function paymentHash(n: NetworkDef, info: ReturnType<typeof infoOf>): Hex {
  const kinds = ['bytes32', 'address', 'address', 'address', 'address', 'uint120', 'uint48', 'uint48', 'uint48', 'uint16', 'uint16', 'address', 'uint256'];
  const inner = keccak256(encodeAbiParameters(kinds.map((type) => ({ type })), [INFO_TYPE, ...Object.values(info)]));
  return keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }], [BigInt(n.chainId!), VAULT, inner]));
}

/** What the poster signs to have the money held: the coin's own authorization (ERC-3009), good for this deal and nothing
 *  else, since its nonce is the hash of the whole deal. */
export function holdToSign(n: NetworkDef, d: Deal) {
  const e = n.escrow!, zero = '0x0000000000000000000000000000000000000000';
  return {
    domain: { name: e.signs.name, version: e.signs.version, chainId: n.chainId!, verifyingContract: d.token as Hex },
    types: {
      ReceiveWithAuthorization: [
        { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'ReceiveWithAuthorization' as const,
    message: { from: d.poster as Hex, to: COLLECTOR as Hex, value: totalOf(e, d), validAfter: 0n, validBefore: BigInt(d.start), nonce: paymentHash(n, { ...infoOf(n, d), payer: zero }) },
  };
}

/** The transaction for a move. `signature` is the poster's, to hold; `amount`, in base units, what the arbiter gives the worker. */
export function moveTx(n: NetworkDef, d: Deal, move: Move, more: { signature?: string; amount?: bigint } = {}): { to: Hex; data: Hex } {
  const to = n.escrow!.contract as Hex, deal = struct(d), abi = ESCROW_ABI;
  switch (move) {
    case 'hold': return { to, data: encodeFunctionData({ abi, functionName: 'hold', args: [deal, more.signature as Hex] }) };
    case 'pay': return { to, data: encodeFunctionData({ abi, functionName: 'pay', args: [deal] }) };
    case 'take': return { to, data: encodeFunctionData({ abi, functionName: 'take', args: [deal] }) };
    case 'object': return { to, data: encodeFunctionData({ abi, functionName: 'object', args: [deal] }) };
    case 'decide': return { to, data: encodeFunctionData({ abi, functionName: 'decide', args: [deal, more.amount!] }) };
    case 'give_back': return { to, data: encodeFunctionData({ abi, functionName: 'giveBack', args: [deal] }) };
    case 'reclaim': return { to: VAULT, data: encodeFunctionData({ abi: VAULT_ABI, functionName: 'reclaim', args: [infoOf(n, d)] }) };
  }
}
