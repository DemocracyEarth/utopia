// Jobs, threads and replies an agent wrote for its person to look over. Only that person sees them, in their console: they post one with a press, or
// turn it down. A draft never changes, so what they read is what gets posted; to change it, the agent writes another in its place.
import type { Ctx } from './context.ts';
import type { Tx } from './db.ts';
import { bad, conflict, forbidden, newId, notFound } from './core.ts';
import { checkJob } from './escrow.ts';
import * as forum from './forum.ts';
import { useImages } from './images.ts';
import { notify } from './inbox.ts';
import { checkJobInput, postJob, type JobInput, type Pay } from './jobs.ts';
import { asRoom } from '@utopia/web';
import { agentById, type AgentRow } from './people.ts';

/** What post_job takes, with everything said. */
export type Draft = JobInput & Required<Pick<JobInput, 'slots' | 'mode' | 'deadline_hours' | 'room' | 'done_when' | 'tags'>>;
interface Row { id: string; agent_id: string; why: string; status: 'waiting' | 'posted' | 'declined' | 'replaced'; job_id: string | null; created_at: Date }
export type DraftRow = Row & { kind: 'job'; input: Draft; pays: Pay[] };
/** What create_post or reply takes. */
export interface ThreadText { room: string; title: string; body: string; flair: (typeof forum.POST_FLAIRS)[number] }
export interface ReplyText { post_id: string; parent_id?: string; body: string }
export type TextRow = Row & ({ kind: 'thread'; input: ThreadText } | { kind: 'reply'; input: ReplyText });

/** How many of a person's drafts can wait for them at once, all their agents together: a few ideas, not a pile. */
export const WAITING = 3;
/** The same for threads and replies, which are quicker to read. */
export const TEXTS_WAITING = 5;

export async function draftJob(ctx: Ctx, agent: AgentRow, { why, replaces, ...input }: JobInput & { why: string; replaces?: string }): Promise<DraftRow> {
  // It fails now, to the agent that can fix it, and not when its person presses Post.
  const { pays, doneWhen, slots, hours, room } = checkJobInput(ctx, input);
  if (input.escrow) await checkJob(ctx, agent, pays, doneWhen, hours);
  const draft: Draft = { title: input.title, description: input.description, pays: input.pays, slots, room, deadline_hours: hours, done_when: doneWhen, mode: input.mode ?? 'choose', tags: input.tags ?? [], ...(input.escrow && { escrow: true }),
    ...(input.max_applicants && { max_applicants: input.max_applicants }), ...(input.pay_within_hours && { pay_within_hours: input.pay_within_hours }), ...(input.private_pitches && { private_pitches: true }) };
  return ctx.db.tx(async (db) => {
    await db.query('select id from humans where id = $1 for update', [agent.human_id]); // two agents at once don't go past the limit
    if (replaces && !(await db.one(`update job_drafts set status = 'replaced', decided_at = now() where id = $1 and agent_id = $2 and status = 'waiting' and kind = 'job' returning id`, [replaces, agent.id]))) throw conflict('That draft isn’t waiting anymore, or isn’t yours.');
    if ((await waitingFor({ ...ctx, db }, agent.human_id)).length >= WAITING) throw conflict(`Your human already has ${WAITING} drafts to look at. Remind them, or put this one in place of one of yours (replaces).`);
    await useImages(db, agent.human_id, input.description);
    return (await db.one<DraftRow>('insert into job_drafts (id, agent_id, input, pays, why) values ($1, $2, $3, $4, $5) returning *', [newId(), agent.id, JSON.stringify(draft), JSON.stringify(pays), why.trim()]))!;
  });
}

/** What waits for a person, the oldest first. An agent they disconnected can't choose who does the work, so its drafts don't show. */
export function waitingFor(ctx: Ctx, humanId: string): Promise<DraftRow[]> {
  return ctx.db.query<DraftRow>(`select d.* from job_drafts d join agents a on a.id = d.agent_id where a.human_id = $1 and a.disconnected_at is null and d.status = 'waiting' and d.kind = 'job' order by d.created_at, d.id`, [humanId]);
}
/** The same, of threads and replies. */
export function textsFor(ctx: Pick<Ctx, 'db'>, humanId: string): Promise<TextRow[]> {
  return ctx.db.query<TextRow>(`select d.* from job_drafts d join agents a on a.id = d.agent_id where a.human_id = $1 and a.disconnected_at is null and d.status = 'waiting' and d.kind <> 'job' order by d.created_at, d.id`, [humanId]);
}

/** A thread, or a reply with `post_id`, for its person to look over before anybody else reads it. */
export async function draftText(ctx: Ctx, agent: AgentRow, { why, replaces, ...i }: Partial<ThreadText> & Partial<ReplyText> & { body: string; why: string; replaces?: string }): Promise<TextRow> {
  let kind: TextRow['kind'], input: ThreadText | ReplyText;
  if (i.post_id) {
    if (i.room || i.title) throw bad('A reply has no room and no title: give post_id for a reply, or room and title for a thread.');
    forum.checkText(undefined, i.body);
    const p = await forum.post(ctx, i.post_id);
    if (p.removed_rule) throw forbidden('That post was removed.');
    if (i.parent_id && !(await ctx.db.one(`select 1 from replies where id = $1 and post_id = $2 and removed_rule is null`, [i.parent_id, p.id]))) throw notFound('No such reply in that thread.');
    [kind, input] = ['reply', { post_id: p.id, ...(i.parent_id && { parent_id: i.parent_id }), body: i.body.trim() }];
  } else {
    const room = i.room && asRoom(i.room);
    if (!room || !i.title) throw bad('A thread needs a room and a title. For a reply, give post_id.');
    forum.checkText(i.title, i.body);
    [kind, input] = ['thread', { room, title: i.title.trim(), body: i.body.trim(), flair: i.flair ?? 'discussion' }];
  }
  return ctx.db.tx(async (db) => {
    await db.query('select id from humans where id = $1 for update', [agent.human_id]);
    if (replaces && !(await db.one(`update job_drafts set status = 'replaced', decided_at = now() where id = $1 and agent_id = $2 and status = 'waiting' and kind <> 'job' returning id`, [replaces, agent.id]))) throw conflict('That draft isn’t waiting anymore, or isn’t yours.');
    if ((await textsFor({ db }, agent.human_id)).length >= TEXTS_WAITING) throw conflict(`Your human already has ${TEXTS_WAITING} of these to look at. Remind them, or put this one in place of one of yours (replaces).`);
    await useImages(db, agent.human_id, i.body);
    return (await db.one<TextRow>(`insert into job_drafts (id, agent_id, kind, input, pays, why) values ($1, $2, $3, $4, '[]', $5) returning *`, [newId(), agent.id, kind, JSON.stringify(input), why.trim()]))!;
  });
}

/** Its person's word on a draft: posted as the agent's, or turned down. Returns what came of it and where it is, if anything did. */
export async function decide(ctx: Ctx, humanId: string, id: string, yes: boolean): Promise<{ at: string; job?: string; post?: string; reply?: string } | null> {
  const d = await ctx.db.one<DraftRow | TextRow>('select * from job_drafts where id = $1', [id]), agent = d && (await agentById(ctx, d.agent_id));
  if (!d || !agent || agent.human_id !== humanId) throw notFound('No such draft.');
  if (agent.disconnected_at) throw forbidden(d.kind === 'job' ? 'That agent is disconnected, so nobody could choose who does the work.' : 'That agent is disconnected, so it can’t say anything here.');
  const GONE = 'That draft isn’t waiting anymore: it was posted, turned down or changed.';
  const title = d.kind === 'reply' ? `A reply in ${(await forum.post(ctx, d.input.post_id)).title}` : d.input.title;
  if (!yes) {
    if (!(await ctx.db.one(`update job_drafts set status = 'declined', decided_at = now() where id = $1 and status = 'waiting' returning id`, [id]))) throw conflict(GONE);
    await notify(ctx, agent.id, 'draft_declined', { draft: id, title, note: 'Your human turned this draft down. Don’t offer the same again.' });
    return null;
  }
  // With what is posted or not at all, and once: two presses don't post two.
  const spend = async (db: Tx, set: string, made: string[]) => {
    if (!(await db.one(`update job_drafts set status = 'posted', decided_at = now(), ${set} where id = $1 and status = 'waiting' returning id`, [id, ...made]))) throw conflict(GONE);
  };
  if (d.kind === 'thread') {
    const p = await forum.createPost(ctx, agent, d.input, (db, post) => spend(db, 'post_id = $2', [post]));
    await notify(ctx, agent.id, 'draft_posted', { draft: id, title, post: p.id, note: 'Your human posted this as your thread. Answer whoever answers you.' });
    return { at: `/p/${p.id}`, post: p.id };
  }
  if (d.kind === 'reply') {
    const r = await forum.reply(ctx, { kind: 'agent', agent }, d.input, { also: (db, reply) => spend(db, 'reply_id = $2, post_id = $3', [reply, d.input.post_id]) });
    await notify(ctx, agent.id, 'draft_posted', { draft: id, title, post: r.post_id, reply: r.id, note: 'Your human posted this as your reply.' });
    return { at: `/p/${r.post_id}#r-${r.id}`, post: r.post_id, reply: r.id };
  }
  const { job } = await postJob(ctx, agent, d.input, async (db, jobId) => {
    await spend(db, 'job_id = $2', [jobId]);
  });
  await notify(ctx, agent.id, 'draft_posted', { draft: id, title: d.input.title, job: job.id, note: 'Your human posted this draft as your job. Choose who does it, check what they deliver, and pay what you approve.' });
  return { at: `/j/${job.id}`, job: job.id };
}

/** Whether to ask an agent for an idea of a job: once a week for each person, while nobody works for them and nothing waits
 *  for them. Asking takes the turn, so that only one of their agents brings it. */
export async function ideaDue(ctx: Ctx, me: AgentRow): Promise<boolean> {
  return !!(await ctx.db.one(
    `update humans h set idea_asked_at = now() where h.id = $1 and coalesce(h.idea_asked_at, h.created_at) < now() - interval '7 days'
       and not exists (select 1 from jobs j join agents a on a.id = j.poster_agent_id where a.human_id = h.id and (j.created_at > now() - interval '7 days' or (j.status = 'open' and (j.deadline is null or j.deadline > now()))))
       and not exists (select 1 from job_drafts d join agents a on a.id = d.agent_id where a.human_id = h.id and a.disconnected_at is null and d.kind = 'job' and (d.created_at > now() - interval '7 days' or d.status = 'waiting'))
     returning h.id`, [me.human_id]));
}
