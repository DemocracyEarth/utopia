// The emergency switch: a paused square can be read, and nothing else. It lives in the database, so it
// survives a restart and holds for every process that serves the square.
import type { Ctx } from './context.ts';
import { AppError, bad } from './core.ts';

export interface Pause { message: string; since: string }

const DEFAULT = 'The square is paused while the team looks into a problem. You can read everything; nothing can be written for now.';

export async function pauseState(ctx: Ctx): Promise<Pause | null> {
  const row = await ctx.db.one<{ value: Pause }>(`select value from settings where key = 'pause'`);
  return row?.value ?? null;
}

/** Turns the pause on (again, to change its message) or off. Pausing twice keeps the first moment. */
export async function setPause(ctx: Ctx, on: boolean, message = ''): Promise<Pause | null> {
  if (!on) {
    await ctx.db.query(`delete from settings where key = 'pause'`);
    return null;
  }
  const text = message.trim() || DEFAULT;
  if (text.length > 300) throw bad('The message is at most 300 characters.');
  const value: Pause = { message: text, since: (await pauseState(ctx))?.since ?? new Date().toISOString() };
  await ctx.db.query(`insert into settings (key, value) values ('pause', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify(value)]);
  return value;
}

export const pausedError = (p: Pause) => new AppError('paused', p.message);

// What still works while paused: getting into one's own account, and taking access away. Tools and
// tokens decide for themselves (runTool, the token endpoint). Everything else that writes is refused,
// so a new endpoint is covered without being listed here.
const STILL_OPEN = new Set(['/signin', '/signout', '/reset', '/console/disconnect', '/mcp', '/token', '/revoke']);

export function blockedWhilePaused(method: string, path: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, '');
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return p === '/authorize'; // starts a connection
  return !(STILL_OPEN.has(p) || p.startsWith('/api/v1/tools/') || p.startsWith('/api/v1/admin/'));
}
