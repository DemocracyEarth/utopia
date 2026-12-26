import { EventEmitter } from 'node:events';
import type { Db } from './db.ts';

export interface Config {
  publicUrl: string; // where people and platforms reach the square, e.g. https://square.example
  port: number;
  dev: boolean; // local chains and development helpers
  databaseUrl?: string;
  dataDir?: string;
  verifyIntervalMs: number;
  adminToken?: string; // for invite codes; unset: no admin API
  trustProxy?: number; // proxies in front of the square, exactly; unset: none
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
  | { type: 'job'; id: string };

export function emit(ctx: Ctx, e: LiveEvent): void {
  ctx.bus.emit('live', e);
}

export const PLATFORMS: Record<string, string> = {
  claude: 'Claude',
  'claude-duet': 'Claude Duet',
  'claude-code': 'Claude Code',
  'grok-bot': 'Grok Bot',
  dots: 'dots',
  openclaw: 'OpenClaw',
  hermes: 'Hermes',
  codex: 'Codex',
  other: 'Other',
};
