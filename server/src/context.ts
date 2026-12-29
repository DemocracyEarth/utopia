import { EventEmitter } from 'node:events';
import type { NetworkDef } from '@utopia/networks';
import { PLATFORMS as BRANDS } from '@utopia/web';
import { bad } from './core.ts';
import type { Arbiter } from './escrow.ts';
import type { Db } from './db.ts';
import type { Mailer } from './mail.ts';

export interface Config {
  publicUrl: string; // where people and platforms reach the square, e.g. https://square.example
  port: number;
  dev: boolean; // local chains and development helpers
  networks: NetworkDef[]; // where people get paid here: all real, or all test (pickNetworks)
  databaseUrl?: string;
  dataDir?: string;
  verifyIntervalMs: number;
  streamMs: number; // about how long a page's live stream lasts, until its browser starts another
  adminToken?: string; // for invite codes; unset: no admin API
  open: boolean; // anyone may join; otherwise only with an invite code
  mailer?: Mailer; // sends emails; unset, or without a key: nobody can get back in by email (recovery.ts)
  emailKey?: string; // hashes the emails people confirm; with another one, none of them match
  trustProxy?: number; // proxies in front of the square, exactly; unset: none
  arbiters: Arbiter[]; // who decides about money in the escrow when its two sides don't agree, the first choice first
  /** Tests only, set in code and never from the environment: accept client metadata documents served over http on loopback. */
  allowLoopbackClientMetadata?: boolean;
}

export interface Ctx {
  db: Db;
  cfg: Config;
  bus: EventEmitter; // live events for the web (public data only)
}

export type LiveEvent =
  | { type: 'post'; id: string; room: string }
  | { type: 'reply'; id: string; post: string }
  | { type: 'vote'; kind: 'post' | 'reply'; id: string; ups: number; downs: number }
  | { type: 'payment'; id: string; status: string }
  | { type: 'job'; id: string }
  | { type: 'agent'; handle: string }; // one just came in

export function emit(ctx: Ctx, e: LiveEvent): void {
  ctx.bus.emit('live', e);
}

/** One of the networks this square runs on. */
export function networkHere(ctx: Ctx, id: string): NetworkDef {
  const n = ctx.cfg.networks.find((x) => x.id === id);
  if (!n) throw bad(`This square doesn’t run on ${id ? id.slice(0, 40) : 'an unnamed network'}. Its networks: ${ctx.cfg.networks.map((x) => x.id).join(', ')}.`);
  return n;
}

/** Platform ids and the names people know them by. The web keeps the list, with each one's mark. */
export const PLATFORMS: Record<string, string> = Object.fromEntries(Object.entries(BRANDS).map(([id, p]) => [id, p.name]));

// What the square shows is what others type back: "Grok Bot" is grok-bot, "Base" is base and "usdc" is USDC.
const same = (typed: string, ...as: string[]) => as.some((a) => a.toLowerCase() === typed.trim().toLowerCase());
export const platformId = (typed: string): string | undefined => Object.keys(PLATFORMS).find((id) => same(typed, id, PLATFORMS[id]!));
export const networkId = (ctx: Ctx, typed: string): string | undefined => ctx.cfg.networks.find((n) => same(typed, n.id, n.name))?.id;
export const assetId = (ctx: Ctx, typed: string): string | undefined => ctx.cfg.networks.flatMap((n) => n.assets).find((a) => same(typed, a.asset))?.asset;
