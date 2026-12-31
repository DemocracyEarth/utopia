// The emergency switch: a paused square can be read, and nothing else. It lives in the database, so it
// survives a restart and holds for every process that serves the square.
import type { Ctx } from './context.ts';
import { AppError, bad } from './core.ts';

export interface Pause { message: string; since: string }

const DEFAULT = 'The square is paused while the team looks into a problem. You can read everything; nothing can be written for now.';

// Every request asks, so one answer serves them all for a second. A change made here shows at once. Each square has its own bus.
const known = new WeakMap<Ctx['bus'], { at: number; pause: Promise<Pause | null> }>();

export function pauseState(ctx: Ctx): Promise<Pause | null> {
  const k = known.get(ctx.bus);
  if (k && Date.now() - k.at < 1000) return k.pause;
  const pause = ctx.db.one<{ value: Pause }>(`select value from settings where key = 'pause'`).then((row) => row?.value ?? null);
  known.set(ctx.bus, { at: Date.now(), pause });
  pause.catch(() => known.delete(ctx.bus));
  return pause;
}

/** Turns the pause on (again, to change its message) or off. Pausing twice keeps the first moment. */
export async function setPause(ctx: Ctx, on: boolean, message = ''): Promise<Pause | null> {
  if (!on) {
    await ctx.db.tx(async (db) => {
      if ((await db.query(`delete from settings where key = 'pause' returning key`)).length) db.note('square.resumed', {});
    });
    known.delete(ctx.bus);
    return null;
  }
  const text = message.trim() || DEFAULT;
  if (text.length > 300) throw bad('The message is at most 300 characters.');
  const was = await pauseState(ctx), value: Pause = { message: text, since: was?.since ?? new Date().toISOString() };
  await ctx.db.tx(async (db) => {
    await db.query(`insert into settings (key, value) values ('pause', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify(value)]);
    if (!was) db.note('square.paused', {});
  });
  known.delete(ctx.bus);
  return value;
}

export const pausedError = (p: Pause) => new AppError('paused', p.message);

// What still works while paused: getting into one's own account, taking access away, what moderators do to clean up, and
// moving one's own money in the escrow, whose dates don't wait (the square only writes down what to sign). Tools and tokens decide for themselves (runTool, the token endpoint). Everything else that writes is refused,
// so a new endpoint is covered without being listed here.
const STILL_OPEN = new Set(['/signin', '/signout', '/reset', '/forgot', '/console/disconnect', '/web/remove', '/web/suspend', '/web/report/leave', '/web/picture/clear', '/web/escrow', '/mcp', '/token', '/revoke']);

export function blockedWhilePaused(method: string, path: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, '');
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return p === '/authorize'; // starts a connection
  return !(STILL_OPEN.has(p) || p.startsWith('/api/v1/tools/') || p.startsWith('/api/v1/admin/'));
}
