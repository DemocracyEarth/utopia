// A local Solana for tests: Surfpool, the Solana Foundation's runtime, inside the test's own process and cut off from
// every real network. The official mints of USDC and USDT stand at their real addresses, so the square and the wallet
// work on it as they do on Solana, with coins that are worth nothing. It can also copy a real network as it reads it.
import type { Surfnet } from '@solana/surfpool';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { NETWORKS } from '@utopia/networks';

/** Why tests on Solana can't run here, or false. Surfpool has builds for Macs and for Linux on x64, as CI is. */
export const noSolana: string | false = ['darwin-arm64', 'darwin-x64', 'linux-x64'].includes(`${process.platform}-${process.arch}`) ? false : 'Surfpool has no build for this computer';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', SYSTEM_PROGRAM = '1'.repeat(32);

export interface Key { address: string; sign(message: string | Uint8Array): Uint8Array }
export function newKey(secret = ed25519.utils.randomSecretKey()): Key {
  return { address: base58.encode(ed25519.getPublicKey(secret)), sign: (m) => ed25519.sign(typeof m === 'string' ? new TextEncoder().encode(m) : m, secret) };
}

export interface Instruction { program: string; accounts: { address: string; signs?: boolean; writes?: boolean }[]; data: Uint8Array }

export interface LocalSolana {
  rpc: string;
  call(method: string, params?: unknown[]): Promise<unknown>;
  /** Makes a token, or puts one at an address. All have 6 decimals. */
  mint(address?: string): string;
  /** Sets what an address holds. `tokens` maps mints to base units. */
  fund(address: string, sol: bigint, tokens?: Record<string, bigint>): void;
  /** The account where an address keeps a token. */
  account(owner: string, mint: string): string;
  sol(from: string, to: string, lamports: bigint): Instruction;
  /** A token transfer. A plain one doesn't say which token it moves. */
  token(mint: string, from: string, to: string, amount: bigint, plain?: boolean): Instruction;
  /** Sends one transaction and waits until it is final. The first key pays the fee. Returns its signature. */
  send(keys: Key[], ...instructions: Instruction[]): Promise<string>;
  stop(): void;
}

const u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);

/** The bytes that a transaction's keys sign: the accounts in the network's order, the block it follows and what to do. */
function message(payer: string, instructions: Instruction[], blockhash: string): { bytes: Uint8Array; signers: string[] } {
  const all = new Map([[payer, { signs: true, writes: true }]]);
  for (const a of instructions.flatMap((i) => [...i.accounts, { address: i.program, signs: false, writes: false }])) {
    const x = all.get(a.address);
    all.set(a.address, { signs: !!(x?.signs || a.signs), writes: !!(x?.writes || a.writes) });
  }
  const order = (x: { signs: boolean; writes: boolean }) => (x.signs ? 0 : 2) + (x.writes ? 0 : 1);
  const keys = [...all].sort(([, a], [, b]) => order(a) - order(b)).map(([address]) => address), count = (k: number) => [...all.values()].filter((x) => order(x) === k).length;
  const at = (address: string) => keys.indexOf(address);
  const bytes = [
    count(0) + count(1), count(1), count(3), keys.length, ...keys.flatMap((k) => [...base58.decode(k)]), ...base58.decode(blockhash),
    instructions.length, ...instructions.flatMap((i) => [at(i.program), i.accounts.length, ...i.accounts.map((a) => at(a.address)), i.data.length, ...i.data]),
  ];
  return { bytes: new Uint8Array(bytes), signers: keys.slice(0, count(0) + count(1)) };
}

export async function startLocalSolana(copyOf?: string): Promise<LocalSolana> {
  const net: Surfnet = (await import('@solana/surfpool')).Surfnet.startWithConfig(copyOf ? { offline: false, remoteRpcUrl: copyOf } : { offline: true });
  const call = async (method: string, params: unknown[] = []) => {
    const res = await fetch(net.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const { result, error } = (await res.json()) as { result: unknown; error?: { message: string } };
    if (error) throw new Error(`${method}: ${error.message}`);
    return result;
  };
  const mint = (address = newKey().address) => {
    const data = new Uint8Array(82); // no authorities, a supply, 6 decimals, initialized
    data.set(u64(10n ** 15n), 36);
    data.set([6, 1], 44);
    net.setAccount(address, 1_461_600, data, TOKEN_PROGRAM);
    return address;
  };
  if (!copyOf) for (const n of NETWORKS) if (n.family === 'solana') for (const a of n.assets) if (a.contract) mint(a.contract);
  const account = (owner: string, m: string) => net.getAta(owner, m);
  return {
    rpc: net.rpcUrl,
    call,
    mint,
    account,
    fund(address, sol, tokens = {}) {
      net.fundSol(address, Number(sol));
      for (const [m, amount] of Object.entries(tokens)) net.setTokenBalance(address, m, Number(amount));
    },
    sol: (from, to, lamports) => ({ program: SYSTEM_PROGRAM, accounts: [{ address: from, signs: true, writes: true }, { address: to, writes: true }], data: new Uint8Array([2, 0, 0, 0, ...u64(lamports)]) }),
    token: (m, from, to, amount, plain) => ({
      program: TOKEN_PROGRAM,
      accounts: [{ address: account(from, m), writes: true }, ...(plain ? [] : [{ address: m }]), { address: account(to, m), writes: true }, { address: from, signs: true }],
      data: new Uint8Array(plain ? [3, ...u64(amount)] : [12, ...u64(amount), 6]),
    }),
    async send(keys, ...instructions) {
      const { blockhash } = ((await call('getLatestBlockhash', [{ commitment: 'finalized' }])) as { value: { blockhash: string } }).value;
      const { bytes, signers } = message(keys[0]!.address, instructions, blockhash);
      const signatures = signers.map((s) => keys.find((k) => k.address === s)!.sign(bytes));
      const wire = base64.encode(new Uint8Array([signatures.length, ...signatures.flatMap((s) => [...s]), ...bytes]));
      const signature = (await call('sendTransaction', [wire, { encoding: 'base64', skipPreflight: true }])) as string;
      for (let i = 0; i < 200; i++) {
        if (await call('getTransaction', [signature, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 1 }])) return signature;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error('the local Solana didn’t take the transaction');
    },
    stop: () => net.stop(),
  };
}
