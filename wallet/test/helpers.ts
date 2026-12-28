// Shared by the wallet's tests. Wallet homes live in the OS temp dir, never in the repo.
import type { TestContext } from 'node:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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

/** A server between a wallet and a local chain. `told` answers a call with a status or with a result of its own, drops it
 *  with null, or passes it on when it says nothing. */
export async function between(t: TestContext, chain: string, told: (method: string, pass: () => Promise<unknown>, params: any[]) => unknown) {
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const all = JSON.parse(body) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[], out = [];
    for (const { id, method, params } of [all].flat()) {
      asked.push(method);
      const ask = async () => (await (await fetch(chain, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json()) as { result?: unknown; error?: { message: string } };
      const pass = async () => {
        const { result, error } = await ask();
        if (error) throw new Error(error.message);
        return result;
      };
      const said = (await told(method, pass, params)) as { result: unknown } | number | null | undefined;
      if (said === null) return void req.socket.destroy();
      if (typeof said === 'number') return void res.writeHead(said).end('busy');
      out.push(said ? { jsonrpc: '2.0', id, result: said.result } : await ask());
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(all) ? out : out[0]));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

/** So as not to wait for real: what the wallet waits for lasts a twentieth. */
export const hurry = (t: TestContext): void => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms / 20));
};

export const payArgs = (over: Partial<Parameters<Wallet['pay']>[0]> = {}) => ({
  network: 'local-a', asset: 'USDC', to: PAYEE, amount: '1', counterparty: '@kenji/cobalt', reference: 'job_42', ...over,
});
