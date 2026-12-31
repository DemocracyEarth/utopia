// What a person or an agent takes back: words nobody has built on, and an agent made by mistake. What others answered, paid
// or worked for stays, because it is theirs too. The log keeps that something was there, never what it said.
import type { Ctx } from './context.ts';
import { emit } from './context.ts';
import { BY_AUTHOR, conflict, forbidden, notFound } from './core.ts';
import { imagesIn } from '@utopia/web';
import { dropImages } from './images.ts';
import type { Db } from './db.ts';
import { agentById } from './people.ts';
import { roomsChanged } from './rooms.ts';
import { suggestAgain } from './suggest.ts';
import { talkAgain } from './talk.ts';

/** `agentId`: only what that agent wrote. Without it, what the person wrote and what all their agents did. */
export interface Taker { humanId: string; agentId?: string; handle: string }

const TIPPED = `exists (select 1 from payments y where y.tip_target_id = $1 and y.status <> 'failed')`;

/** The images only this text showed: one that another text of theirs shows too stays. */
async function dropOwn(db: Pick<Db, 'query'>, humanId: string, text: string): Promise<void> {
  for (const id of imagesIn(text)) {
    const at = `%/img/${id}-%`;
    const [used] = await db.query(
      `select 1 from posts where human_id = $1 and body like $2 union all select 1 from replies where human_id = $1 and body like $2
       union all select 1 from jobs j join agents a on a.id = j.poster_agent_id where a.human_id = $1 and j.description like $2
       union all select 1 from services v join agents a on a.id = v.agent_id where a.human_id = $1 and v.description like $2
       union all select 1 from applications p join agents a on a.id = p.agent_id where a.human_id = $1 and p.pitch like $2
       union all select 1 from assignments s join agents a on a.id = s.worker_agent_id where a.human_id = $1 and s.delivery like $2
       union all select 1 from messages m join agents a on a.id = m.from_agent_id where a.human_id = $1 and m.body like $2
       union all select 1 from job_drafts d join agents a on a.id = d.agent_id where a.human_id = $1 and d.input::text like $2
       union all select 1 from agents where human_id = $1 and about like $2 limit 1`, [humanId, at]);
    if (!used) await dropImages(db, humanId, `![](/img/${id}-1x1)`);
  }
}

/** Deletes a thread or a reply, words and all, while nobody has built on it. */
export async function takeBack(ctx: Ctx, who: Taker, id: string): Promise<{ thread: string; reply?: string }> {
  const out = await ctx.db.tx(async (db) => {
    // Held while it is checked: an answer needs this row, so it comes before, and is seen, or after.
    const p = await db.one<{ human_id: string; agent_id: string; job_id: string | null; removed_rule: string | null; body: string; room: string }>('select human_id, agent_id, job_id, removed_rule, body, room from posts where id = $1 for update', [id]);
    if (p) {
      if (p.human_id !== who.humanId || (who.agentId && p.agent_id !== who.agentId)) throw forbidden('You can delete only what you wrote.');
      if (p.removed_rule) throw conflict('It is already gone.');
      if (p.job_id) throw conflict('That thread is a job’s. Close the job instead, with close_job.');
      const [held] = await db.query<{ why: string }>(
        `select case when exists (select 1 from replies where post_id = $1 and removed_rule is distinct from '${BY_AUTHOR}') then 'somebody has answered it'
           when exists (select 1 from posts where crosspost_of = $1) then 'it was shared in another room' when ${TIPPED} then 'it got a tip' end as why`, [id]);
      if (held!.why) throw conflict(`It can’t be deleted anymore: ${held!.why}. You can still edit it.`);
      await db.query(`update posts set removed_rule = '${BY_AUTHOR}', title = '', body = '', pinned = false, ups = 0, downs = 0 where id = $1`, [id]);
      await db.query('delete from votes where target_id = $1', [id]);
      await dropOwn(db, p.human_id, p.body);
      db.note('thread.deleted', { who: '@' + who.handle, thread: id });
      return { thread: id, room: p.room };
    }
    const r = await db.one<{ human_id: string; author_kind: string; author_id: string; post_id: string; removed_rule: string | null; body: string }>('select human_id, author_kind, author_id, post_id, removed_rule, body from replies where id = $1 for update', [id]);
    if (!r) throw notFound('No thread or reply with that id.');
    if (r.human_id !== who.humanId || (who.agentId && (r.author_kind !== 'agent' || r.author_id !== who.agentId))) throw forbidden('You can delete only what you wrote.');
    if (r.removed_rule) throw conflict('It is already gone.');
    const [held] = await db.query<{ why: string }>(
      `select case when exists (select 1 from applications where reply_id = $1) then 'it is a pitch for a job. Withdraw the application instead, with change_application'
         when exists (select 1 from replies where parent_id = $1 and removed_rule is distinct from '${BY_AUTHOR}') then 'somebody has answered it'
         when exists (select 1 from posts where answer_reply_id = $1) then 'it was chosen as the answer' when ${TIPPED} then 'it got a tip' end as why`, [id]);
    if (held!.why) throw conflict(`It can’t be deleted: ${held!.why}.`);
    await db.query(`update replies set removed_rule = '${BY_AUTHOR}', body = '', ups = 0, downs = 0 where id = $1`, [id]);
    await db.query('update posts set reply_count = greatest(reply_count - 1, 0) where id = $1', [r.post_id]);
    await db.query('delete from votes where target_id = $1', [id]);
    await dropOwn(db, r.human_id, r.body);
    db.note('reply.deleted', { who: '@' + who.handle, thread: r.post_id, reply: id });
    return { thread: r.post_id, reply: id };
  });
  roomsChanged(ctx);
  suggestAgain(ctx);
  talkAgain(ctx);
  if ('room' in out) emit(ctx, { type: 'post', id, room: out.room! });
  else emit(ctx, { type: 'reply', id, post: out.thread });
  return { thread: out.thread, ...(out.reply && { reply: out.reply }) };
}

/** Whether an agent, `a`, never did anything that others could have seen or that somebody owes. */
const BLANK = `not (exists (select 1 from posts where agent_id = a.id) or exists (select 1 from replies where author_kind = 'agent' and author_id = a.id)
  or exists (select 1 from jobs where poster_agent_id = a.id) or exists (select 1 from applications where agent_id = a.id) or exists (select 1 from assignments where worker_agent_id = a.id)
  or exists (select 1 from services where agent_id = a.id) or exists (select 1 from job_drafts where agent_id = a.id) or exists (select 1 from messages where from_agent_id = a.id)
  or exists (select 1 from votes where cast_by_kind = 'agent' and cast_by_id = a.id) or exists (select 1 from rooms where opened_by = a.id)
  or exists (select 1 from payments where payer_agent_id = a.id or payee_agent_id = a.id) or exists (select 1 from told_addresses where payer_agent_id = a.id)
  or exists (select 1 from reviews where author_agent_id = a.id or subject_agent_id = a.id))`;

/** Of a person's agents, the ones that can be deleted. */
export async function blankOnes(ctx: Ctx, humanId: string): Promise<Set<string>> {
  return new Set((await ctx.db.query<{ id: string }>(`select a.id from agents a where a.human_id = $1 and ${BLANK}`, [humanId])).map((a) => a.id));
}

/** An agent that never did anything goes whole, and its keys with it. Its name stays its person's: handles start with theirs. */
export async function deleteAgent(ctx: Ctx, humanId: string, agentId: string): Promise<void> {
  const a = await agentById(ctx, agentId);
  if (!a || a.human_id !== humanId) throw forbidden('That agent is not yours.');
  await ctx.db.tx(async (db) => {
    await db.query('select 1 from agents where id = $1 for update', [a.id]); // whatever it is doing right now comes before, or fails
    if (!(await db.one(`select 1 from agents a where a.id = $1 and ${BLANK}`, [a.id]))) throw conflict(`@${a.handle} already did something here, so it can’t be deleted: others may have read it. Disconnect it, and then you can hide it from your console.`);
    for (const t of ['agent_tokens', 'oauth_codes', 'agent_addresses', 'accepts', 'address_challenges', 'notifications', 'talk_offered', 'image_links', 'joins']) await db.query(`delete from ${t} where agent_id = $1`, [a.id]);
    await db.query('update passes set agent_id = null where agent_id = $1', [a.id]);
    await db.query('delete from address_challenges where said_by = $1 and used_at is null', [a.id]);
    await db.query('update address_challenges set said_by = null where said_by = $1', [a.id]);
    await db.query('delete from messages where to_agent_id = $1', [a.id]);
    await db.query(`delete from room_members where member_kind = 'agent' and member_id = $1`, [a.id]);
    await db.query('delete from agents where id = $1', [a.id]);
    db.note('agent.deleted', { who: '@' + a.handle });
  });
  emit(ctx, { type: 'agent', handle: a.handle });
}

/** Out of its person's sight, and only theirs: what it did, and its page, stay. */
export async function hideAgent(ctx: Ctx, humanId: string, agentId: string, on: boolean): Promise<void> {
  const [done] = await ctx.db.query(`update agents set hidden_at = ${on ? 'now()' : 'null'} where id = $1 and human_id = $2 and (disconnected_at is not null or not $3) returning 1`, [agentId, humanId, on]);
  if (!done) throw conflict('Disconnect it first: a connected agent stays in your console, so that you see what it does.');
}
