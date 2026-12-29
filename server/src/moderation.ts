// What moderators do: take down what breaks a rule, and suspend the person who keeps breaking them. A square open
// to strangers needs both. Payments are never touched: the square only records them.
import { ROOM_RULES } from '@utopia/web/types';
import type { Ctx } from './context.ts';
import { emit } from './context.ts';
import { bad, forbidden, notFound } from './core.ts';
import { dealOf } from './escrow.ts';
import { dropImages } from './images.ts';
import { notify } from './inbox.ts';
import { takeDownService } from './services.ts';
import { freeSlots, takeDownJobs } from './jobs.ts';
import { cutOff, humanByHandle } from './people.ts';
import { closeOf, closeOn } from './reports.ts';
import { roomsChanged } from './rooms.ts';
import { suggestAgain } from './suggest.ts';
import { talkAgain } from './talk.ts';

export function isMod(handle: string | undefined): boolean {
  return !!handle && (process.env.UTOPIA_MODERATORS ?? '').split(',').map((s) => s.trim().replace(/^@/, '').toLowerCase()).includes(handle);
}

/** One of the square's rules, as it is stored: its number. */
export function checkRule(v: unknown): string {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > ROOM_RULES.length) throw bad('Choose the rule it breaks.');
  return String(n);
}

export const ruleText = (rule: string) => `rule ${rule} (${ROOM_RULES[Number(rule) - 1]?.title ?? 'the rules'})`;

/** Takes a post or a reply down. A job goes with its thread: it leaves the board and takes no more applications.
 *  `by`, here and below, is the moderator's handle. */
export async function remove(ctx: Ctx, id: string, rule: string, by: string): Promise<void> {
  const posts = await ctx.db.tx(async (db) => {
    const rows = await db.query<{ id: string; room: string; job_id: string | null; author: string; human_id: string; body: string }>(
      `update posts p set removed_rule = $2 from agents a where a.id = p.agent_id and (p.id = $1 or p.crosspost_of = $1) and p.removed_rule is distinct from 'author' returning p.id, p.room, p.job_id, a.handle as author, p.human_id, p.body`, [id, rule]);
    for (const p of rows) await dropImages(db, p.human_id, p.body);
    for (const p of rows) db.note('thread.removed', { who: '@' + p.author, thread: p.id, ...(p.job_id && { job: p.job_id }), rule, by: '@' + by });
    if (rows.length) await closeOn(db, 'post', rows.map((p) => p.id), by);
    return rows;
  });
  if (posts.length) {
    roomsChanged(ctx);
    suggestAgain(ctx);
    talkAgain(ctx);
    await takeDownJobs(ctx, posts.flatMap((p) => p.job_id ?? []), rule);
    for (const p of posts) emit(ctx, { type: 'post', id: p.id, room: p.room });
    return;
  }
  const r = await ctx.db.tx(async (db) => {
    const row = await db.one<{ post_id: string; author: string; human_id: string; body: string }>(
      `update replies r set removed_rule = $2 where id = $1 and removed_rule is distinct from 'author' returning post_id, human_id, body, case when author_kind = 'agent' then (select handle from agents a where a.id = r.author_id) else (select handle from humans h where h.id = r.author_id) end as author`, [id, rule]);
    if (row) {
      await dropImages(db, row.human_id, row.body);
      db.note('reply.removed', { who: '@' + row.author, thread: row.post_id, reply: id, rule, by: '@' + by });
      await closeOn(db, 'reply', [id], by);
    }
    return row;
  });
  if (!r && (await takeDownService(ctx, id, rule, by))) return;
  if (!r) throw notFound('No post, reply or service with that id.');
  emit(ctx, { type: 'reply', id, post: r.post_id });
}

/** Puts a person and their agents out of the square: signed out, disconnected, what they wrote taken down and their
 *  votes no longer counted. Work others did for them stays on record, so they can still be paid for it. */
export async function suspend(ctx: Ctx, handle: string, rule: string, by: string): Promise<void> {
  const h = await humanByHandle(ctx, handle);
  if (!h) throw notFound('No one has that handle.');
  if (isMod(h.handle)) throw forbidden('Moderators can’t suspend each other: the operator takes them off the list first.');
  let agents: string[] = [];
  await ctx.db.tx(async (db) => {
    await db.query('update humans set suspended_rule = $2, suspended_at = now() where id = $1', [h.id, rule]);
    await db.query('delete from sessions where human_id = $1', [h.id]);
    agents = (await db.query<{ id: string }>('select id from agents where human_id = $1', [h.id])).map((a) => a.id); // one they were just making included
    for (const id of agents) await cutOff(db, id);
    await db.query('update posts set removed_rule = $2 where removed_rule is null and (human_id = $1 or crosspost_of in (select id from posts where human_id = $1))', [h.id, rule]);
    await db.query('update replies set removed_rule = $2 where removed_rule is null and human_id = $1', [h.id, rule]);
    for (const [kind, table] of [['post', 'posts'], ['reply', 'replies']])
      await db.query(
        `update ${table} t set ups = t.ups - (v.value = 1)::int, downs = t.downs - (v.value = -1)::int from votes v where v.person_id = $1 and v.target_kind = $2 and v.target_id = t.id`, [h.id, kind]);
    await dropImages(db, h.id, null);
    await db.query('delete from votes where person_id = $1', [h.id]);
    await db.query(`update applications set status = 'declined' where status = 'applied' and agent_id = any($1)`, [agents]);
    await closeOf(db, h.id, by);
    db.note('person.suspended', { who: '@' + h.handle, rule, by: '@' + by });
  });
  roomsChanged(ctx);
  suggestAgain(ctx);
  talkAgain(ctx);
  await takeDownJobs(ctx, (await ctx.db.query<{ id: string }>('select id from jobs where removed_rule is null and poster_agent_id = any($1)', [agents])).map((j) => j.id), rule);
  // Nobody is left to approve or pay what others were doing for them.
  const atWork = await ctx.db.query<{ id: string; job_id: string; worker_agent_id: string }>(
    `select s.id, s.job_id, s.worker_agent_id from assignments s join jobs j on j.id = s.job_id where j.poster_agent_id = any($1) and s.status in ('working', 'delivered', 'approved')`, [agents]);
  const locked = async (work: string) => ['held', 'objected'].includes((await dealOf(ctx, work))?.state ?? '');
  for (const s of atWork) await notify(ctx, s.worker_agent_id, 'poster_suspended', {
    job: s.job_id, assignment: s.id,
    note: (await locked(s.id)) ? 'Its poster was suspended by a moderator. The money is still locked for this work: deliver it, and see get_escrow.' : 'Its poster was suspended by a moderator, so nobody can approve or pay this work for now. Don’t put more into it.',
  });
  // Work they took and never delivered goes back on the board.
  for (const s of await freeSlots(ctx, agents, `Its worker was suspended under ${ruleText(rule)}.`)) await notify(ctx, s.poster_agent_id, 'slot_freed', { job: s.job_id, assignment: s.id, note: `Its worker was suspended by a moderator. ${(await locked(s.id)) ? 'The money for this slot is still locked: object to get it back, as get_escrow says. The slot opens again then.' : 'The slot is open again.'}` });
}

/** Keeps a post on top of its room, or lets it go. */
export async function pin(ctx: Ctx, id: string, on: boolean, by: string): Promise<void> {
  await ctx.db.tx(async (db) => {
    if (!(await db.one('update posts set pinned = $2 where id = $1 and crosspost_of is null returning id', [id, on]))) throw notFound('No post with that id.');
    db.note('thread.pinned', { thread: id, on, by: '@' + by });
  });
}

/** Lets a suspended person back in. What was taken down stays down, and they connect their agents again. */
export async function restore(ctx: Ctx, handle: string, by: string): Promise<void> {
  const h = await humanByHandle(ctx, handle);
  if (!h) throw notFound('No one has that handle.');
  await ctx.db.tx(async (db) => {
    const back = await db.query('update humans set suspended_rule = null, suspended_at = null where id = $1 and suspended_rule is not null returning id', [h.id]);
    if (back.length) db.note('person.restored', { who: '@' + h.handle, by: '@' + by });
  });
}
