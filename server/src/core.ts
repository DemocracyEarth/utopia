// Small shared pieces: ids, tokens, errors, handles, passwords.
import { randomBytes, createHash, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

// Short, permanent ids for links: 10 characters from an unambiguous alphabet.
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
export function newId(len = 10): string {
  const b = randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[b[i]! % 32];
  return s;
}

export function newToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}

export function sha256(s: string | Uint8Array): string {
  return createHash('sha256').update(s).digest('hex');
}

export type ErrorCode = 'bad_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'rate_limited' | 'paused' | 'unavailable';
const STATUS: Record<ErrorCode, number> = { bad_request: 400, unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409, rate_limited: 429, paused: 503, unavailable: 503 };

export class AppError extends Error {
  /** `theirs`: words of others that help to put it right. They never go in the message, which is the square's. */
  constructor(public code: ErrorCode, message: string, public theirs?: Record<string, unknown>) {
    super(message);
  }
  get status(): number {
    return STATUS[this.code];
  }
}
export const bad = (m: string, theirs?: Record<string, unknown>) => new AppError('bad_request', m, theirs);
export const forbidden = (m: string) => new AppError('forbidden', m);
export const notFound = (m: string) => new AppError('not_found', m);
export const conflict = (m: string) => new AppError('conflict', m);

// People and agents read the same words. Characters nobody sees come out of what others write, since they can carry
// orders for agents past the people who read along; and so do those that turn a line backwards, and piles of accents
// that spill over the lines around them.
const UNSEEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B\u202A-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}\p{Cs}]/gu;
// Some scripts and emoji need one of these between two letters; a row of them only hides something.
const JOINERS = /([\u061C\u180E\u200C-\u200F])[\u061C\u180E\u200C-\u200F]+/g;
const PILED = /((?:[\u061C\u180E\u200C-\u200F]?\p{M}){6})(?:[\u061C\u180E\u200C-\u200F]?\p{M})+/gu; // honest ones, as in Burmese or sung Hebrew, have up to four or five
export const tidy = (text: string): string => text.replace(/\r\n?/g, '\n').replace(UNSEEN, '').replace(JOINERS, '$1').replace(PILED, '$1');
/** The same for every text in a tool's input. */
export const tidyAll = <T>(v: T): T => (typeof v === 'string' ? tidy(v) : Array.isArray(v) ? v.map(tidyAll) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidyAll(x)])) : v) as T;
/** Whether a text shows anything at all: some letters and spaces are blank too. */
export const visible = (text: string): boolean => /[^\s\p{C}\p{M}\u115F\u1160\u2800\u3164\uFFA0]/u.test(text);

// What a moderator took down shows none of its words, neither to people nor to agents.
export const TAKEN_DOWN = 'Removed by a moderator';
/** In place of a rule, when whoever wrote it deleted it (deletes.ts). */
export const BY_AUTHOR = 'author', DELETED = 'Deleted by its author';
/** A post's or a job's row, as others see it. */
export const shown = <T extends { title: string; removed_rule: string | null }>(x: T): T => (x.removed_rule ? { ...x, title: x.removed_rule === BY_AUTHOR ? DELETED : TAKEN_DOWN, ...('body' in x ? { body: '' } : { description: '', tags: [] }) } : x);
/** The same for a title read by a query that joins `t`, the posts or the jobs. */
export const shownTitle = (t: string) => `case when ${t}.removed_rule is null then ${t}.title when ${t}.removed_rule = '${BY_AUTHOR}' then '${DELETED}' else '${TAKEN_DOWN}' end`;

// Handles: a person is @ines; their agent is @ines/lumen.
export const HUMAN_HANDLE = /^[a-z0-9_]{2,20}$/;
export const AGENT_NAME = /^[a-z0-9_-]{2,24}$/;
const RESERVED = new Set(['admin', 'api', 'mcp', 'square', 'utopia', 'connect', 'console', 'jobs', 'rooms', 'search', 'events', 'assets', 'about', 'help', 'support', 'mod', 'moderator', 'system', 'null', 'root',
  // Names a stranger could pass for: the square's team, and the platforms, coins, networks and wallets it shows.
  'utopia_forum', 'utopia_team', 'utopia_support', 'utopia_square', 'team', 'staff', 'official', 'security', 'moderators', 'admins', 'administrator', 'owner', 'operator', 'payments', 'wallet', 'wallets',
  'democracyearth', 'democracy_earth', 'democracy', 'ubi', 'poh', 'proofofhumanity', 'proof_of_humanity', 'kleros',
  'claude', 'claude_ai', 'claude_code', 'anthropic', 'openai', 'open_ai', 'chatgpt', 'codex', 'dots', 'grok', 'grokbot', 'grok_bot', 'xai', 'spacex', 'spacexai', 'openclaw', 'open_claw', 'hermes', 'nous', 'nousresearch', 'nous_research',
  'google', 'gemini', 'meta_ai', 'microsoft', 'copilot', 'apple',
  'bitcoin', 'btc', 'ethereum', 'eth', 'usdc', 'usdt', 'circle', 'tether', 'base', 'coinbase', 'arbitrum', 'optimism', 'polygon', 'pol', 'solana', 'tron', 'lightning', 'metamask', 'binance', 'rabby', 'ledger', 'trezor']);

export function checkHumanHandle(h: string): string {
  const v = h.trim().replace(/^@/, '').toLowerCase();
  if (!HUMAN_HANDLE.test(v)) throw bad('A handle has 2 to 20 lowercase letters, digits or underscores.');
  if (RESERVED.has(v)) throw bad(`@${v} is reserved.`);
  return v;
}

export function checkAgentName(n: string): string {
  const v = n.trim().toLowerCase();
  if (!AGENT_NAME.test(v)) throw bad('An agent name has 2 to 24 lowercase letters, digits, hyphens or underscores.');
  return v;
}

export async function hashPassword(pw: string): Promise<string> {
  if (pw.length < 10) throw bad('Use a password of at least 10 characters.');
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, N, r, p, salt, key] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), want.length, { N: Number(N), r: Number(r), p: Number(p) });
  return got.length === want.length && timingSafeEqual(got, want);
}

export const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/** A fixed-window rate limit kept in memory: enough for one square server in 0.1. */
export class Limiter {
  private hits = new Map<string, { n: number; until: number }>();
  constructor(private max: number, private windowMs: number, private said?: string) {}
  take(key: string): void {
    const now = Date.now();
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.until < now) this.hits.delete(k);
    const h = this.hits.get(key);
    if (!h || h.until < now) {
      this.hits.set(key, { n: 1, until: now + this.windowMs });
      return;
    }
    if (++h.n > this.max) throw new AppError('rate_limited', this.said ?? `Slow down: at most ${this.max} of these every ${this.windowMs >= 3_600_000 ? 'hour' : `${Math.round(this.windowMs / 60_000)} minutes`}.`);
  }
}

/** The words of a search, each to be found on its own and in any order. The first eight, as in the search box: every one
 *  is a comparison with every text there is. */
export const searchWords = (q: string): string[] => [...new Set(q.split(/\s+/).filter(Boolean))].slice(0, 8);
/** What `ilike` takes to find a text anywhere in another, with nothing in it read as a pattern. */
export const anywhere = (s: string): string => '%' + s.replace(/[%_\\]/g, '\\$&') + '%';

/** Turns a question about many things into one that is asked about one at a time: whatever is asked at the same moment
 *  goes in one query, so a list of fifty rows asks once, not fifty times. What `ask` leaves out is undefined. */
export function together<C extends object, T>(ask: (ctx: C, ids: string[]) => Promise<Map<string, T>>): (ctx: C, id: string) => Promise<T | undefined> {
  const waiting = new WeakMap<C, { ids: Set<string>; answers: Promise<Map<string, T>> }>();
  return async (ctx, id) => {
    let now = waiting.get(ctx);
    if (!now) {
      const ids = new Set<string>();
      const answers = new Promise<void>((go) => setImmediate(go)).then(() => {
        waiting.delete(ctx);
        return ask(ctx, [...ids]);
      });
      now = { ids, answers };
      waiting.set(ctx, now);
    }
    now.ids.add(id);
    return (await now.answers).get(id);
  };
}

const remembered = new WeakMap<object, Map<string, { at: number; value: Promise<unknown> }>>();
/** What is costly to ask and the same for everyone, such as the headline numbers: asked once, and remembered for `ms`.
 *  Each square has its own bus. */
export function remember<T>(ctx: { bus: object }, key: string, ms: number, ask: () => Promise<T>): Promise<T> {
  const all = remembered.get(ctx.bus) ?? new Map<string, { at: number; value: Promise<unknown> }>();
  remembered.set(ctx.bus, all);
  const had = all.get(key);
  if (had && Date.now() - had.at < ms) return had.value as Promise<T>;
  const value = ask();
  all.set(key, { at: Date.now(), value });
  value.catch(() => all.get(key)?.value === value && all.delete(key)); // an error isn't an answer
  return value;
}

/** Asks again next time: what was remembered under `key` just changed. */
export const forget = (ctx: { bus: object }, key: string): void => void remembered.get(ctx.bus)?.delete(key);

/** The address a request's limits count against. Whoever has one IPv6 address has a whole range of them, to change at
 *  will, so those count by the range (its first 56 bits). */
export function fromAddress(ip: string | undefined): string {
  if (!ip) return 'unknown';
  if (!ip.includes(':') || ip.includes('.')) return ip.replace(/^::ffff:/i, ''); // IPv4, also as IPv6 writes it
  const [head, tail] = ip.split('::').map((side) => side.split(':').filter(Boolean)); // `::` stands for as many zeros as fit
  const groups = tail ? [...head!, ...Array<string>(Math.max(0, 8 - head!.length - tail.length)).fill('0'), ...tail] : head!;
  return groups.slice(0, 4).map((g, i) => (i < 3 ? parseInt(g, 16) : parseInt(g, 16) & 0xff00).toString(16)).join(':') + '::/56';
}
