// The wallet home: owner-only files, atomic writes, and one lock per home so that two processes
// on the same wallet (an MCP server per session, plus the CLI) never interleave a payment.
import { chmod, mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** An error whose message is safe to show to the model: no secrets, no raw provider output. */
export class WalletError extends Error {}

/** Set where the whole wallet is built into one file (build.ts), which an agent downloads from its square. */
declare const ONE_FILE: boolean | undefined;
const file = typeof ONE_FILE === 'undefined' ? undefined : fileURLToPath(import.meta.url);
export const inOneFile = !!file;

/** How to run this wallet in a terminal, for what it tells people and agents to do. */
export const CLI = !file ? 'utopia-wallet' : `node ${/^[\w@%+=:,./\\-]+$/.test(file) ? file : `"${file}"`}`;

/** The one-file wallet lives beside its file, so that each agent on a computer has its own. */
export function defaultHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.UTOPIA_WALLET_HOME || (file ? dirname(file) : join(homedir(), '.utopia-wallet'));
}

/** Where a new wallet goes. A folder with other things in it is no place for one: somebody shares it, or cleans it. */
export function newHome(env: NodeJS.ProcessEnv = process.env): string {
  const home = defaultHome(env);
  if (file && !env.UTOPIA_WALLET_HOME && !/[\\/]\.utopia[\\/]/.test(home + '/')) throw new WalletError(`The wallet lives beside its file, so move ${file} to a folder of its own first, such as ~/.utopia/lumen/wallet.mjs, and run it there.`);
  return home;
}

export const FILE = {
  keystore: 'keystore.json',
  meta: 'meta.json',
  caps: 'caps.json',
  approvals: 'approvals.json',
  payments: 'payments.jsonl',
  passphrase: 'passphrase', // only of a wallet that an agent made by itself
  token: 'token', // the agent's, for the square
  lock: 'wallet.lock',
} as const;

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
}

/** Writes a file atomically, readable and writable by its owner only. The disk has all of it before it takes the old one's
 *  place, so a computer that loses its power keeps one or the other, whole. */
export async function writeSecure(path: string, data: string): Promise<void> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`, f = await open(tmp, 'wx', 0o600);
  try {
    await f.writeFile(data);
    await f.sync();
  } finally {
    await f.close();
  }
  await rename(tmp, path);
}

/** Adds a line to a file and waits until the disk has it. One that was cut short, by a full disk or a computer that lost
 *  its power, ends there: it takes no other with it. */
export async function appendLine(path: string, line: string): Promise<void> {
  const f = await open(path, 'a+', 0o600);
  try {
    const { size } = await f.stat(), last = Buffer.alloc(1);
    if (size) await f.read(last, 0, 1, size - 1);
    await f.appendFile(`${size && last.toString() !== '\n' ? '\n' : ''}${line}\n`);
    await f.sync();
  } finally {
    await f.close();
  }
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

/** Says whether this process still has the lock. */
type Held = () => Promise<boolean>;

/** Runs fn while holding the home's lock: first within this process, then across processes. One that takes ten minutes, as
 *  when the computer sleeps, loses it to the next: ask `held` before what can't be undone. */
export async function withLock<T>(home: string, fn: (held: Held) => Promise<T>): Promise<T> {
  const prev = queues.get(home) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(() => withFileLock(join(home, FILE.lock), fn));
  queues.set(home, run.catch(() => {}));
  return run;
}

async function withFileLock<T>(path: string, fn: (held: Held) => Promise<T>): Promise<T> {
  const mine = `${process.pid} ${randomBytes(8).toString('hex')}\n`, deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const h = await open(path, 'wx', 0o600);
      await h.writeFile(mine);
      await h.close();
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const old = await stale(path);
      if (old !== undefined && (await clear(path, old))) continue;
      if (Date.now() > deadline) throw new WalletError('The wallet is busy with another payment; try again in a moment.');
      await sleep(50 + Math.random() * 100);
    }
  }
  try {
    return await fn(async () => (await readText(path).catch(() => undefined)) === mine);
  } finally {
    if ((await readText(path).catch(() => mine)) === mine) await unlink(path).catch(() => {}); // another's isn't this one's to take
  }
}

/** What a stale lock says: the process that took it is gone, or took it more than ten minutes ago. */
async function stale(path: string): Promise<string | undefined> {
  const f = await open(path).catch(() => undefined);
  if (!f) return undefined; // it was let go just now
  try {
    const text = await f.readFile('utf8'), age = Date.now() - (await f.stat()).mtimeMs, pid = Number.parseInt(text);
    return age > 10 * 60_000 || (pid > 0 ? !isRunning(pid) : age > 5_000) ? text : undefined;
  } finally {
    await f.close();
  }
}

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** Takes a stale lock away, one process at a time: a second one, late, would take the lock of whoever came in between. */
async function clear(path: string, old: string): Promise<boolean> {
  const turn = `${path}.clearing`;
  try {
    await (await open(turn, 'wx', 0o600)).close();
  } catch {
    const s = await stat(turn).catch(() => undefined);
    if (s && Date.now() - s.mtimeMs > 5_000) await unlink(turn).catch(() => {}); // it takes a moment: that one died there
    return false;
  }
  try {
    if ((await readText(path)) === old) await unlink(path);
    return true;
  } finally {
    await unlink(turn).catch(() => {});
  }
}
