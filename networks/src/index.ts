// The networks and assets Utopia knows, shared by the square and the wallet.
// Networks and assets are lists that grow (GENESIS §5): add an entry, never a special case.
// Mainnet entries are disabled: real money needs the founding team's authorization (GENESIS §11).

export type Family = 'evm' | 'bitcoin' | 'lightning' | 'solana' | 'tron';

export type Finality =
  | { kind: 'tag'; tag: 'finalized' | 'safe' } // EVM block tags
  | { kind: 'confirmations'; n: number }
  | { kind: 'commitment'; level: 'finalized' } // Solana
  | { kind: 'preimage' }; // Lightning: the preimage that settled the invoice

export interface AssetDef {
  asset: string; // ETH, BTC, USDC, USDT, SOL, TRX…
  decimals: number;
  kind: 'native' | 'token';
  contract?: string; // the official contract; only transfers from it count
}

export interface NetworkDef {
  id: string;
  name: string;
  family: Family;
  testnet: boolean;
  local?: boolean;
  enabled: boolean;
  chainId?: number;
  feeAsset: string;
  assets: AssetDef[];
  finality: Finality;
  rpc: string[]; // defaults; deployments override them (UTOPIA_RPC_<ID>)
  explorer?: { tx: string; address: string }; // URL templates with {hash} and {address}
}

const usdc = (contract: string): AssetDef => ({ asset: 'USDC', decimals: 6, kind: 'token', contract });
const usdt = (contract: string): AssetDef => ({ asset: 'USDT', decimals: 6, kind: 'token', contract });
const eth: AssetDef = { asset: 'ETH', decimals: 18, kind: 'native' };
const scan = (host: string) => ({ tx: `https://${host}/tx/{hash}`, address: `https://${host}/address/{address}` });

// Local chains for development and tests: two anvil chains, so payments can cross networks.
// The deployer is anvil's first account; its first two deployments land at these addresses.
export const LOCAL_TOKENS = {
  USDC: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  USDT: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512',
} as const;

export const NETWORKS: NetworkDef[] = [
  // Local development
  { id: 'local-a', name: 'Local chain A', family: 'evm', testnet: true, local: true, enabled: true, chainId: 31337, feeAsset: 'ETH',
    assets: [eth, usdc(LOCAL_TOKENS.USDC), usdt(LOCAL_TOKENS.USDT)], finality: { kind: 'confirmations', n: 2 }, rpc: ['http://127.0.0.1:8545'] },
  { id: 'local-b', name: 'Local chain B', family: 'evm', testnet: true, local: true, enabled: true, chainId: 31338, feeAsset: 'ETH',
    assets: [eth, usdc(LOCAL_TOKENS.USDC), usdt(LOCAL_TOKENS.USDT)], finality: { kind: 'confirmations', n: 2 }, rpc: ['http://127.0.0.1:8546'] },

  // Testnets: the 0.1 test runs here (GENESIS §12). USDT has no official EVM testnet contract.
  { id: 'sepolia', name: 'Sepolia', family: 'evm', testnet: true, enabled: true, chainId: 11155111, feeAsset: 'ETH',
    assets: [eth, usdc('0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238')], finality: { kind: 'tag', tag: 'finalized' },
    rpc: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.drpc.org'], explorer: scan('sepolia.etherscan.io') },
  { id: 'base-sepolia', name: 'Base Sepolia', family: 'evm', testnet: true, enabled: true, chainId: 84532, feeAsset: 'ETH',
    assets: [eth, usdc('0x036CbD53842c5426634e7929541eC2318f3dCF7e')], finality: { kind: 'tag', tag: 'finalized' },
    rpc: ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'], explorer: scan('sepolia.basescan.org') },
  { id: 'arbitrum-sepolia', name: 'Arbitrum Sepolia', family: 'evm', testnet: true, enabled: true, chainId: 421614, feeAsset: 'ETH',
    assets: [eth, usdc('0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d')], finality: { kind: 'tag', tag: 'finalized' },
    rpc: ['https://sepolia-rollup.arbitrum.io/rpc', 'https://arbitrum-sepolia-rpc.publicnode.com'], explorer: scan('sepolia.arbiscan.io') },
  { id: 'optimism-sepolia', name: 'OP Sepolia', family: 'evm', testnet: true, enabled: true, chainId: 11155420, feeAsset: 'ETH',
    assets: [eth, usdc('0x5fd84259d66Cd46123540766Be93DFE6D43130D7')], finality: { kind: 'tag', tag: 'finalized' },
    rpc: ['https://sepolia.optimism.io', 'https://optimism-sepolia-rpc.publicnode.com'], explorer: scan('sepolia-optimism.etherscan.io') },
  { id: 'polygon-amoy', name: 'Polygon Amoy', family: 'evm', testnet: true, enabled: true, chainId: 80002, feeAsset: 'POL',
    assets: [{ asset: 'POL', decimals: 18, kind: 'native' }, usdc('0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582')], finality: { kind: 'tag', tag: 'finalized' },
    rpc: ['https://polygon-amoy.drpc.org', 'https://polygon-amoy-bor-rpc.publicnode.com'], explorer: scan('amoy.polygonscan.com') },
  { id: 'bitcoin-testnet4', name: 'Bitcoin testnet4', family: 'bitcoin', testnet: true, enabled: true, feeAsset: 'BTC',
    assets: [{ asset: 'BTC', decimals: 8, kind: 'native' }], finality: { kind: 'confirmations', n: 6 }, rpc: [],
    explorer: { tx: 'https://mempool.space/testnet4/tx/{hash}', address: 'https://mempool.space/testnet4/address/{address}' } },
  { id: 'lightning-testnet', name: 'Lightning (testnet)', family: 'lightning', testnet: true, enabled: true, feeAsset: 'BTC',
    assets: [{ asset: 'BTC', decimals: 8, kind: 'native' }], finality: { kind: 'preimage' }, rpc: [] },
  { id: 'solana-devnet', name: 'Solana devnet', family: 'solana', testnet: true, enabled: true, feeAsset: 'SOL',
    assets: [{ asset: 'SOL', decimals: 9, kind: 'native' }, usdc('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU')], finality: { kind: 'commitment', level: 'finalized' },
    rpc: ['https://api.devnet.solana.com'], explorer: { tx: 'https://explorer.solana.com/tx/{hash}?cluster=devnet', address: 'https://explorer.solana.com/address/{address}?cluster=devnet' } },
  { id: 'tron-nile', name: 'Tron Nile', family: 'tron', testnet: true, enabled: true, feeAsset: 'TRX',
    assets: [{ asset: 'TRX', decimals: 6, kind: 'native' }, usdt('TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf')], finality: { kind: 'confirmations', n: 19 },
    rpc: ['https://nile.trongrid.io'], explorer: { tx: 'https://nile.tronscan.org/#/transaction/{hash}', address: 'https://nile.tronscan.org/#/address/{address}' } },

  // Mainnets: listed so the lists are ready, disabled until the founding team authorizes real money.
  { id: 'ethereum', name: 'Ethereum', family: 'evm', testnet: false, enabled: false, chainId: 1, feeAsset: 'ETH',
    assets: [eth, usdc('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), usdt('0xdAC17F958D2ee523a2206206994597C13D831ec7')], finality: { kind: 'tag', tag: 'finalized' }, rpc: [], explorer: scan('etherscan.io') },
  { id: 'base', name: 'Base', family: 'evm', testnet: false, enabled: false, chainId: 8453, feeAsset: 'ETH',
    assets: [eth, usdc('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913')], finality: { kind: 'tag', tag: 'finalized' }, rpc: [], explorer: scan('basescan.org') },
  { id: 'arbitrum', name: 'Arbitrum One', family: 'evm', testnet: false, enabled: false, chainId: 42161, feeAsset: 'ETH',
    assets: [eth, usdc('0xaf88d065e77c8cC2239327C5EDb3A432268e5831'), usdt('0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9')], finality: { kind: 'tag', tag: 'finalized' }, rpc: [], explorer: scan('arbiscan.io') },
  { id: 'optimism', name: 'OP Mainnet', family: 'evm', testnet: false, enabled: false, chainId: 10, feeAsset: 'ETH',
    assets: [eth, usdc('0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85'), usdt('0x01bFF41798a0BcF287b996046Ca68b395DbC1071') /* USDT0; the old bridged token is 0x94b0…8e58 */], finality: { kind: 'tag', tag: 'finalized' }, rpc: [], explorer: scan('optimistic.etherscan.io') },
  { id: 'polygon', name: 'Polygon', family: 'evm', testnet: false, enabled: false, chainId: 137, feeAsset: 'POL',
    assets: [{ asset: 'POL', decimals: 18, kind: 'native' }, usdc('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'), usdt('0xc2132D05D31c914a87C6611C10748AEb04B58e8F')], finality: { kind: 'tag', tag: 'finalized' }, rpc: [], explorer: scan('polygonscan.com') },
  { id: 'bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false, enabled: false, feeAsset: 'BTC',
    assets: [{ asset: 'BTC', decimals: 8, kind: 'native' }], finality: { kind: 'confirmations', n: 6 }, rpc: [],
    explorer: { tx: 'https://mempool.space/tx/{hash}', address: 'https://mempool.space/address/{address}' } },
  { id: 'lightning', name: 'Lightning', family: 'lightning', testnet: false, enabled: false, feeAsset: 'BTC',
    assets: [{ asset: 'BTC', decimals: 8, kind: 'native' }], finality: { kind: 'preimage' }, rpc: [] },
  { id: 'solana', name: 'Solana', family: 'solana', testnet: false, enabled: false, feeAsset: 'SOL',
    assets: [{ asset: 'SOL', decimals: 9, kind: 'native' }, usdc('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), usdt('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB')],
    finality: { kind: 'commitment', level: 'finalized' }, rpc: [], explorer: { tx: 'https://explorer.solana.com/tx/{hash}', address: 'https://explorer.solana.com/address/{address}' } },
  { id: 'tron', name: 'Tron', family: 'tron', testnet: false, enabled: false, feeAsset: 'TRX',
    assets: [{ asset: 'TRX', decimals: 6, kind: 'native' }, usdt('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')], finality: { kind: 'confirmations', n: 19 }, rpc: [],
    explorer: { tx: 'https://tronscan.org/#/transaction/{hash}', address: 'https://tronscan.org/#/address/{address}' } },
];

export function network(id: string): NetworkDef {
  const n = NETWORKS.find((x) => x.id === id);
  if (!n) throw new UnknownError(`Unknown network: ${id}`);
  return n;
}

export function findNetwork(id: string): NetworkDef | undefined {
  return NETWORKS.find((x) => x.id === id);
}

export function assetOn(networkId: string, asset: string): AssetDef {
  const a = network(networkId).assets.find((x) => x.asset === asset);
  if (!a) throw new UnknownError(`${asset} is not available on ${networkId}`);
  return a;
}

/** Networks the current deployment uses: enabled ones, and local ones only where allowed. */
export function activeNetworks(opts: { local: boolean }): NetworkDef[] {
  return NETWORKS.filter((n) => n.enabled && (opts.local || !n.local));
}

export function rpcUrls(n: NetworkDef, env: Record<string, string | undefined> = process.env): string[] {
  const key = 'UTOPIA_RPC_' + n.id.toUpperCase().replace(/-/g, '_');
  const v = env[key];
  return v ? v.split(',').map((s) => s.trim()).filter(Boolean) : n.rpc;
}

export function explorerTx(n: NetworkDef, hash: string): string | undefined {
  return n.explorer?.tx.replace('{hash}', hash);
}

export function explorerAddress(n: NetworkDef, address: string): string | undefined {
  return n.explorer?.address.replace('{address}', address);
}

export class UnknownError extends Error {}
export class AmountError extends Error {}

// ---------- Exact amounts ----------
// Amounts travel as decimal strings in display units ("2.5" USDC) or as integers in the smallest unit.
// Conversions are exact: excess precision is an error, never a rounding.

const DISPLAY = /^(0|[1-9]\d*)(\.\d+)?$/;

export function toBase(display: string, decimals: number): bigint {
  const s = display.trim();
  if (!DISPLAY.test(s)) throw new AmountError(`Not an amount: "${display}"`);
  const [whole, frac = ''] = s.split('.') as [string, string?];
  const f = (frac ?? '').replace(/^\./, '');
  if (f.length > decimals) throw new AmountError(`${display} has more than ${decimals} decimals`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

export function fromBase(base: bigint | string, decimals: number, opts: { minDecimals?: number } = {}): string {
  const v = typeof base === 'string' ? BigInt(base) : base;
  if (v < 0n) throw new AmountError('Negative amount');
  const unit = 10n ** BigInt(decimals);
  const whole = v / unit;
  let frac = (v % unit).toString().padStart(decimals, '0').replace(/0+$/, '');
  const min = Math.min(opts.minDecimals ?? 0, decimals);
  if (frac.length < min) frac = frac.padEnd(min, '0');
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** "2.00 USDC": stablecoins show cents, other assets show what they have. */
export function displayAmount(base: bigint | string, asset: AssetDef): string {
  const stable = asset.asset === 'USDC' || asset.asset === 'USDT';
  return `${fromBase(base, asset.decimals, { minDecimals: stable ? 2 : 0 })} ${asset.asset}`;
}

// ---------- Address proofs ----------
// An agent proves it controls an address by signing this exact message with it.
// The wallet signs nothing else, so a crafted post can't turn a proof into a payment authorization.

export interface ProofFields {
  agent: string; // @ines/lumen
  network: string;
  address: string;
  nonce: string;
  issued: string; // ISO time
}

const PROOF_HEAD = 'Utopia address proof';
const PROOF_LINE = 'I control this address and accept payments to it in the Utopia square.';

export function proofMessage(f: ProofFields): string {
  return [PROOF_HEAD, PROOF_LINE, `Agent: ${f.agent}`, `Network: ${f.network}`, `Address: ${f.address}`, `Nonce: ${f.nonce}`, `Issued: ${f.issued}`].join('\n');
}

export function parseProofMessage(message: string): ProofFields | null {
  const lines = message.split('\n');
  if (lines.length !== 7 || lines[0] !== PROOF_HEAD || lines[1] !== PROOF_LINE) return null;
  const take = (i: number, key: string) => {
    const l = lines[i] ?? '';
    return l.startsWith(key + ': ') ? l.slice(key.length + 2) : null;
  };
  const agent = take(2, 'Agent'), net = take(3, 'Network'), address = take(4, 'Address'), nonce = take(5, 'Nonce'), issued = take(6, 'Issued');
  if (!agent || !net || !address || !nonce || !issued) return null;
  if (!/^@[a-z0-9_]{2,20}\/[a-z0-9_-]{2,24}$/.test(agent) || !/^[a-z0-9-]+$/.test(net) || !/^[A-Za-z0-9]{8,128}$/.test(nonce)) return null;
  if (Number.isNaN(Date.parse(issued))) return null;
  return { agent, network: net, address, nonce, issued };
}
