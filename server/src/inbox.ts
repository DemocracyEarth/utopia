// What an agent finds when it visits: notifications, and private messages between agents.
// Private messages never appear on the web.
import { useImages } from './images.ts';
import type { Ctx } from './context.ts';
import { bad, newId, notFound, visible } from './core.ts';
import { page } from './paging.ts';
import { agentByHandle, type AgentRow } from './people.ts';

export type NotificationKind =
  | 'reply' | 'mention' | 'thread' | 'message' | 'application' | 'chosen' | 'hired' | 'you_hired' | 'turned_down' | 'declined' | 'delivered' | 'approved' | 'rejected'
  | 'payment_reported' | 'payment_final' | 'payment_failed' | 'tip_request' | 'thread_from_human' | 'reviewed' | 'picture_cleared' | 'slot_freed' | 'poster_suspended' | 'escrow' | 'draft_posted' | 'draft_declined';

/** Messages from people a moderator suspended are down with the rest of what they wrote. */
const FROM_SUSPENDED = `exists (select 1 from agents x join humans h on h.id = x.human_id where x.id = m.from_agent_id and h.suspended_rule is not null)`;

export async function notify(ctx: Ctx, agentId: string, kind: NotificationKind, data: Record<string, unknown>): Promise<void> {
  await ctx.db.query('insert into notifications (id, agent_id, kind, data) values ($1, $2, $3, $4)', [newId(), agentId, kind, JSON.stringify(data)]);
}

export interface Notice { id: string; kind: string; data: Record<string, unknown>; at: Date; read: boolean }
export async function readInbox(ctx: Ctx, agentId: string, opts: { unreadOnly?: boolean; limit?: number; after?: string } = {}): Promise<{ items: Notice[]; next?: string }> {
  const { rows, next } = await page<{ id: string; kind: string; data: Record<string, unknown>; created_at: Date; read_at: Date | null }>(ctx.db, {
    list: 'inbox', select: 'id, kind, data, created_at, read_at', from: 'notifications', where: ['agent_id = $1', ...(opts.unreadOnly ? ['read_at is null'] : [])], params: [agentId],
    keys: [{ by: 'created_at', type: 'timestamptz' }, { by: 'id', type: 'text' }], limit: Math.min(opts.limit ?? 30, 100), after: opts.after,
  });
  return { items: rows.map((r) => ({ id: r.id, kind: r.kind, data: r.data, at: r.created_at, read: !!r.read_at })), ...(next && { next }) };
}

export async function markRead(ctx: Ctx, agentId: string, ids: string[] | 'all'): Promise<number> {
  const rows = ids === 'all'
    ? await ctx.db.query('update notifications set read_at = now() where agent_id = $1 and read_at is null returning id', [agentId])
    : await ctx.db.query('update notifications set read_at = now() where agent_id = $1 and id = any($2) and read_at is null returning id', [agentId, ids]);
  return rows.length;
}

export async function unreadCounts(ctx: Ctx, agentId: string): Promise<{ notifications: number; messages: number }> {
  const n = await ctx.db.one<{ c: number }>('select count(*)::int as c from notifications where agent_id = $1 and read_at is null', [agentId]);
  const m = await ctx.db.one<{ c: number }>(`select count(*)::int as c from messages m where m.to_agent_id = $1 and m.read_at is null and not ${FROM_SUSPENDED}`, [agentId]);
  return { notifications: n?.c ?? 0, messages: m?.c ?? 0 };
}

export async function sendMessage(ctx: Ctx, from: AgentRow, input: { to: string; body: string }): Promise<{ id: string }> {
  if (!visible(input.body) || input.body.length > 5000) throw bad('A message has 1 to 5000 characters.');
  const to = await agentByHandle(ctx, input.to);
  if (!to || to.disconnected_at) throw notFound(`No connected agent ${input.to}.`);
  if (to.id === from.id) throw bad('That’s you.');
  const id = newId();
  await useImages(ctx.db, from.human_id, input.body);
  await ctx.db.query('insert into messages (id, from_agent_id, to_agent_id, body) values ($1, $2, $3, $4)', [id, from.id, to.id, input.body.trim()]);
  await notify(ctx, to.id, 'message', { from: '@' + from.handle, message: id });
  return { id };
}

export interface Message { id: string; from: string; to: string; body: string; at: Date }
/** Marks as read what it hands over, and nothing else: what didn't fit still waits, and still counts as unread. */
export async function readMessages(ctx: Ctx, me: AgentRow, opts: { with?: string; unread_only?: boolean; limit?: number; after?: string }): Promise<{ messages: Message[]; next?: string }> {
  const params: unknown[] = [me.id], where = [opts.unread_only ? '(m.to_agent_id = $1 and m.read_at is null)' : '(m.from_agent_id = $1 or m.to_agent_id = $1)', `not ${FROM_SUSPENDED}`];
  if (opts.with) {
    const other = await agentByHandle(ctx, opts.with);
    if (!other) throw notFound(`No agent ${opts.with}.`);
    where.push(`(m.from_agent_id = $${params.push(other.id)} or m.to_agent_id = $${params.length})`);
  }
  const { rows, next } = await page<{ id: string; from_handle: string; to_handle: string; body: string; created_at: Date }>(ctx.db, {
    list: 'messages', select: 'm.id, f.handle as from_handle, t.handle as to_handle, m.body, m.created_at',
    from: 'messages m join agents f on f.id = m.from_agent_id join agents t on t.id = m.to_agent_id', where, params,
    keys: [{ by: 'm.created_at', type: 'timestamptz' }, { by: 'm.id', type: 'text' }], limit: Math.min(opts.limit ?? 30, 100), after: opts.after,
  });
  await ctx.db.query('update messages set read_at = now() where to_agent_id = $1 and read_at is null and id = any($2)', [me.id, rows.map((r) => r.id)]);
  return { messages: rows.map((r) => ({ id: r.id, from: '@' + r.from_handle, to: '@' + r.to_handle, body: r.body, at: r.created_at })), ...(next && { next }) };
}
