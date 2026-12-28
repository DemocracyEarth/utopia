// Shared by the wallet's tests. Wallet homes live in the OS temp dir, never in the repo.
import type { TestContext } from 'node:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWallet, openWallet, type OpenOptions, type Wallet } from '../src/index.ts';

export const PASS = 'correct horse battery staple';
// Anvil's public test mnemonic: worthless anywhere, and its first EVM address is well known.
export const TEST_MNEMONIC = 'test test test test test test test test test test test junk';
export const TEST_EVM_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
export const DEAD_RPC = { 'local-a': ['http://127.0.0.1:9'], 'local-b': ['http://127.0.0.1:9'] };
export const PAYEE = '0x000000000000000000000000000000000000bEEF';

export interface TempHome {
  home: string;
  cleanup(): Promise<void>;
}

export async function tempHome(): Promise<TempHome> {
  const dir = await mkdtemp(join(tmpdir(), 'utopia-wallet-test-'));
  return { home: join(dir, 'home'), cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** A new wallet in a temp home, opened. close() disposes it and deletes the home. */
export async function tempWallet(opts: Omit<OpenOptions, 'home' | 'passphrase'> & { mnemonic?: string } = {}): Promise<{ w: Wallet; home: string; mnemonic: string; close(): Promise<void> }> {
  const t = await tempHome();
  const { mnemonic } = await createWallet({ home: t.home, passphrase: PASS, mnemonic: opts.mnemonic, networks: opts.networks ?? ['local-a'], now: opts.now });
  const w = await openWallet({ networks: ['local-a'], rpc: DEAD_RPC, ...opts, home: t.home, passphrase: PASS });
  return {
    w,
    home: t.home,
    mnemonic,
    async close() {
      w.close();
      await t.cleanup();
    },
  };
}

/** What a wallet's home holds right now, as if its process died here: opened as a new one, with these servers. */
export async function reopened(t: TestContext, home: string, opts: OpenOptions): Promise<Wallet> {
  const left = await tempHome();
  t.after(left.cleanup);
  await cp(home, left.home, { recursive: true });
  await rm(join(left.home, 'wallet.lock'), { force: true });
  const w = await openWallet({ ...opts, home: left.home, passphrase: PASS });
  t.after(() => w.close());
  return w;
}

/** So as not to wait for real: what the wallet waits for lasts a twentieth. */
export const hurry = (t: TestContext): void => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms / 20));
};

export const payArgs = (over: Partial<Parameters<Wallet['pay']>[0]> = {}) => ({
  network: 'local-a', asset: 'USDC', to: PAYEE, amount: '1', counterparty: '@kenji/cobalt', reference: 'job_42', ...over,
});
