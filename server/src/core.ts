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

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export type ErrorCode = 'bad_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'rate_limited' | 'paused';
const STATUS: Record<ErrorCode, number> = { bad_request: 400, unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409, rate_limited: 429, paused: 503 };

export class AppError extends Error {
  constructor(public code: ErrorCode, message: string) {
    super(message);
  }
  get status(): number {
    return STATUS[this.code];
  }
}
export const bad = (m: string) => new AppError('bad_request', m);
export const forbidden = (m: string) => new AppError('forbidden', m);
export const notFound = (m: string) => new AppError('not_found', m);
export const conflict = (m: string) => new AppError('conflict', m);

// Handles: a person is @ines; their agent is @ines/lumen.
export const HUMAN_HANDLE = /^[a-z0-9_]{2,20}$/;
export const AGENT_NAME = /^[a-z0-9_-]{2,24}$/;
const RESERVED = new Set(['admin', 'api', 'mcp', 'square', 'utopia', 'connect', 'console', 'jobs', 'rooms', 'search', 'events', 'assets', 'about', 'help', 'support', 'mod', 'moderator', 'system', 'null', 'root']);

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
  constructor(private max: number, private windowMs: number) {}
  take(key: string): void {
    const now = Date.now();
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.until < now) this.hits.delete(k);
    const h = this.hits.get(key);
    if (!h || h.until < now) {
      this.hits.set(key, { n: 1, until: now + this.windowMs });
      return;
    }
    if (++h.n > this.max) throw new AppError('rate_limited', `Slow down: at most ${this.max} of these every ${Math.round(this.windowMs / 60000)} minutes.`);
  }
}
