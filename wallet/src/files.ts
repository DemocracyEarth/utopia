// The wallet home: owner-only files, atomic writes, and one lock per home so that two processes
// on the same wallet (an MCP server per session, plus the CLI) never interleave a payment.
import { appendFile, chmod, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** An error whose message is safe to show to the model: no secrets, no raw provider output. */
export class WalletError extends Error {}

export function defaultHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.UTOPIA_WALLET_HOME || join(homedir(), '.utopia-wallet');
}

export const FILE = {
  keystore: 'keystore.json',
  meta: 'meta.json',
  caps: 'caps.json',
  approvals: 'approvals.json',
  payments: 'payments.jsonl',
  lock: 'wallet.lock',
} as const;

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
}

/** Writes a file atomically, readable and writable by its owner only. */
export async function writeSecure(path: string, data: string): Promise<void> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, data, { mode: 0o600, flag: 'wx' });
  await rename(tmp, path);
}

export async function appendSecure(path: string, data: string): Promise<void> {
  await appendFile(path, data, { mode: 0o600 });
}

export async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

export async function readJson<T>(path: string): Promise<T | undefined> {
  const text = await readText(path);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new WalletError(`${path} is not valid JSON`);
  }
}

export async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined)) !== undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const queues = new Map<string, Promise<unknown>>();

/** Runs fn while holding the home's lock: first within this process, then across processes. */
export async function withLock<T>(home: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(home) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(() => withFileLock(join(home, FILE.lock), fn));
  queues.set(home, run.catch(() => {}));
  return run;
}

async function withFileLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const h = await open(path, 'wx', 0o600);
      await h.writeFile(`${process.pid}\n`);
      await h.close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      if (await isStale(path)) {
        await unlink(path).catch(() => {});
        continue;
      }
      if (Date.now() > deadline) throw new WalletError('The wallet is busy with another payment; try again in a moment.');
      await sleep(50 + Math.random() * 100);
    }
  }
  try {
    return await fn();
  } finally {
    await unlink(path).catch(() => {});
  }
}

// A lock is stale when the process that took it is gone, or after ten minutes.
async function isStale(path: string): Promise<boolean> {
  const [text, s] = await Promise.all([readText(path).catch(() => undefined), stat(path).catch(() => undefined)]);
  if (!s) return false;
  if (Date.now() - s.mtimeMs > 10 * 60_000) return true;
  const pid = Number(text?.trim());
  if (!Number.isInteger(pid) || pid <= 0) return Date.now() - s.mtimeMs > 5_000;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ESRCH';
  }
}
