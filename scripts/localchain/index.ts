// Local EVM chains for development and tests: two anvil chains ("local-a", "local-b") with test
// USDC and USDT, so payments can cross networks with real transactions the square verifies, and the
// escrow over Coinbase's, whose code is the one that runs on Base.
// The keys here are anvil's public test keys: disposable, and worthless anywhere else.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, defineChain, getAddress, type Address, type Hex, type Chain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { LOCAL_TOKENS, network } from '@utopia/networks';
import { COLLECTOR, VAULT } from '@utopia/networks/escrow';
import coinbase from './coinbase-escrow.json' with { type: 'json' };
import token from './MockToken.json' with { type: 'json' };
import escrow from '../../contracts/UtopiaEscrow.json' with { type: 'json' };

// Anvil's first public test key, from the same public mnemonic as the wallet tests: worthless anywhere but a local chain.
export const DEPLOYER_KEY: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
export const TOKEN_ABI = token.abi;

export type LocalId = 'local-a' | 'local-b';

export interface LocalChain {
  id: LocalId;
  chainId: number;
  rpc: string;
  chain: Chain;
}

export function localChain(id: LocalId, rpc?: string): LocalChain {
  const n = network(id);
  const url = rpc ?? n.rpc[0]!;
  const chain = defineChain({ id: n.chainId!, name: n.name, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [url] } } });
  return { id, chainId: n.chainId!, rpc: url, chain };
}

export async function rpc(url: string, method: string, params: unknown[] = []): Promise<unknown> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

export async function waitForRpc(url: string, anvil: ChildProcess, ms = 15000): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    try {
      await rpc(url, 'eth_chainId');
      return;
    } catch {
      if (anvil.exitCode !== null) throw new Error(`anvil stopped before answering at ${url}: is the port taken?`);
      if (Date.now() > until) throw new Error(`No chain at ${url}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}

export interface Started {
  chains: LocalChain[];
  stop(): Promise<void>;
}

/**
 * Starts anvil for each local chain that isn't already running, and deploys the test tokens and the escrow.
 * blockTime: seconds between blocks (dev: 1, so payments are visibly in flight); omit for instant mining (tests).
 */
export async function startLocalChains(opts: { blockTime?: number; ports?: { 'local-a'?: number; 'local-b'?: number } } = {}): Promise<Started> {
  const procs: ChildProcess[] = [];
  const chains: LocalChain[] = [];
  const stop = async () => {
    for (const p of procs) p.kill('SIGTERM');
  };
  try {
    for (const id of ['local-a', 'local-b'] as const) {
      const port = opts.ports?.[id] ?? Number(new URL(network(id).rpc[0]!).port);
      const url = `http://127.0.0.1:${port}`;
      let running = false;
      try {
        running = Number(await rpc(url, 'eth_chainId')) === network(id).chainId;
      } catch {}
      if (!running) {
        const args = ['--port', String(port), '--chain-id', String(network(id).chainId), '--silent'];
        if (opts.blockTime) args.push('--block-time', String(opts.blockTime));
        const p = spawn(anvilBin(), args, { stdio: 'ignore' });
        procs.push(p);
        await waitForRpc(url, p);
      }
      const c = localChain(id, url);
      await deploy(c);
      chains.push(c);
    }
  } catch (e) {
    await stop(); // a chain left running would keep the process from ever ending
    throw e;
  }
  return { chains, stop };
}

/** anvil from Foundry: $ANVIL, then ~/.foundry/bin, then the PATH. */
export function anvilBin(): string {
  if (process.env.ANVIL) return process.env.ANVIL;
  const home = `${process.env.HOME ?? ''}/.foundry/bin/anvil`;
  return existsSync(home) ? home : 'anvil';
}

async function deploy(c: LocalChain): Promise<void> {
  const pub = createPublicClient({ chain: c.chain, transport: http(c.rpc) }), rules = network(c.id).escrow!;
  const code = await pub.getCode({ address: rules.contract as Address });
  if (code && code !== '0x') return;
  const account = privateKeyToAccount(DEPLOYER_KEY);
  const nonce = await pub.getTransactionCount({ address: account.address });
  if (nonce !== 0) throw new Error(`${c.id}: the deployer has already sent transactions; restart the chain to get the expected addresses`);
  const w = createWalletClient({ account, chain: c.chain, transport: http(c.rpc) });
  const put = async (what: string, at: string, hash: Hex) => {
    const r = await pub.waitForTransactionReceipt({ hash, pollingInterval: 100 });
    if (r.status !== 'success' || getAddress(r.contractAddress!) !== getAddress(at)) throw new Error(`${c.id}: ${what} deployed at ${r.contractAddress}`);
  };
  for (const [symbol, name] of [['USDC', 'USD Coin (local test)'], ['USDT', 'Tether USD (local test)']] as const)
    await put(symbol, LOCAL_TOKENS[symbol], await w.deployContract({ abi: TOKEN_ABI, bytecode: token.bytecode as Hex, args: [name, symbol, 6] }));
  for (const [address, bytes] of Object.entries(coinbase.code)) await rpc(c.rpc, 'anvil_setCode', [address, bytes]);
  await put('the escrow', rules.contract, await w.deployContract({ abi: escrow.abi, bytecode: escrow.bytecode as Hex, args: [VAULT, COLLECTOR, rules.project, rules.feeBps] }));
}

/** Gives an address test ETH and test tokens on a local chain. */
export async function fund(c: LocalChain, address: Address, amounts: { eth?: bigint; USDC?: bigint; USDT?: bigint }): Promise<void> {
  if (amounts.eth !== undefined) await rpc(c.rpc, 'anvil_setBalance', [address, '0x' + amounts.eth.toString(16)]);
  const pub = createPublicClient({ chain: c.chain, transport: http(c.rpc) });
  const w = createWalletClient({ account: privateKeyToAccount(DEPLOYER_KEY), chain: c.chain, transport: http(c.rpc) });
  for (const sym of ['USDC', 'USDT'] as const) {
    const v = amounts[sym];
    if (!v) continue;
    const hash = await w.writeContract({ address: LOCAL_TOKENS[sym], abi: TOKEN_ABI, functionName: 'mint', args: [address, v] });
    await pub.waitForTransactionReceipt({ hash, pollingInterval: 100 });
  }
}

/** Switches a running chain from instant mining to a block every `seconds`. */
export async function setBlockTime(c: LocalChain, seconds: number): Promise<void> {
  await rpc(c.rpc, 'evm_setIntervalMining', [seconds]);
}

/** Moves a local chain's clock forward, and mines a block there. */
export async function later(c: LocalChain, seconds: number): Promise<void> {
  await rpc(c.rpc, 'evm_increaseTime', [seconds]);
  await mine(c);
}

/** Mines blocks on a local chain (tests use instant mining, so finality needs explicit blocks). */
export async function mine(c: LocalChain, blocks = 1): Promise<void> {
  await rpc(c.rpc, 'anvil_mine', ['0x' + blocks.toString(16)]);
}
