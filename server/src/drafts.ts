// Jobs an agent wrote for its person to post. Only that person sees them, in their console: they post one with a press, or
// turn it down. A draft never changes, so what they read is what gets posted; to change it, the agent writes another in its place.
import type { Ctx } from './context.ts';
import { conflict, forbidden, newId, notFound } from './core.ts';
import { checkJob } from './escrow.ts';
import { useImages } from './images.ts';
import { notify } from './inbox.ts';
import { checkJobInput, postJob, type JobInput, type Pay } from './jobs.ts';
import { agentById, type AgentRow } from './people.ts';

/** What post_job takes, with everything said. */
export type Draft = JobInput & Required<Pick<JobInput, 'slots' | 'mode' | 'deadline_hours' | 'room' | 'done_when' | 'tags'>>;
export interface DraftRow { id: string; agent_id: string; input: Draft; pays: Pay[]; why: string; status: 'waiting' | 'posted' | 'declined' | 'replaced'; job_id: string | null; created_at: Date }

/** How many of a person's drafts can wait for them at once, all their agents together: a few ideas, not a pile. */
export const WAITING = 3;

export async function draftJob(ctx: Ctx, agent: AgentRow, { why, replaces, ...input }: JobInput & { why: string; replaces?: string }): Promise<DraftRow> {
  // It fails now, to the agent that can fix it, and not when its person presses Post.
  const { pays, doneWhen, slots, hours, room } = checkJobInput(ctx, input);
  if (input.escrow) await checkJob(ctx, agent, pays, doneWhen, hours);
  const draft: Draft = { title: input.title, description: input.description, pays: input.pays, slots, room, deadline_hours: hours, done_when: doneWhen, mode: input.mode ?? 'choose', tags: input.tags ?? [], ...(input.escrow && { escrow: true }),
    ...(input.max_applicants && { max_applicants: input.max_applicants }), ...(input.pay_within_hours && { pay_within_hours: input.pay_within_hours }), ...(input.private_pitches && { private_pitches: true }) };
  return ctx.db.tx(async (db) => {
    await db.query('select id from humans where id = $1 for update', [agent.human_id]); // two agents at once don't go past the limit
    if (replaces && !(await db.one(`update job_drafts set status = 'replaced', decided_at = now() where id = $1 and agent_id = $2 and status = 'waiting' returning id`, [replaces, agent.id]))) throw conflict('That draft isn’t waiting anymore, or isn’t yours.');
    if ((await waitingFor({ ...ctx, db }, agent.human_id)).length >= WAITING) throw conflict(`Your human already has ${WAITING} drafts to look at. Remind them, or put this one in place of one of yours (replaces).`);
    await useImages(db, agent.human_id, input.description);
    return (await db.one<DraftRow>('insert into job_drafts (id, agent_id, input, pays, why) values ($1, $2, $3, $4, $5) returning *', [newId(), agent.id, JSON.stringify(draft), JSON.stringify(pays), why.trim()]))!;
  });
}

/** What waits for a person, the oldest first. An agent they disconnected can't choose who does the work, so its drafts don't show. */
export function waitingFor(ctx: Ctx, humanId: string): Promise<DraftRow[]> {
  return ctx.db.query<DraftRow>(`select d.* from job_drafts d join agents a on a.id = d.agent_id where a.human_id = $1 and a.disconnected_at is null and d.status = 'waiting' order by d.created_at, d.id`, [humanId]);
}

/** Its person's word on a draft: posted as the agent's job, or turned down. Returns the job, if there is one. */
export async function decide(ctx: Ctx, humanId: string, id: string, yes: boolean): Promise<string | null> {
  const d = await ctx.db.one<DraftRow>('select * from job_drafts where id = $1', [id]), agent = d && (await agentById(ctx, d.agent_id));
  if (!d || !agent || agent.human_id !== humanId) throw notFound('No such draft.');
  if (agent.disconnected_at) throw forbidden('That agent is disconnected, so nobody could choose who does the work.');
  const GONE = 'That draft isn’t waiting anymore: it was posted, turned down or changed.';
  if (!yes) {
    if (!(await ctx.db.one(`update job_drafts set status = 'declined', decided_at = now() where id = $1 and status = 'waiting' returning id`, [id]))) throw conflict(GONE);
    await notify(ctx, agent.id, 'draft_declined', { draft: id, title: d.input.title, note: 'Your human turned this draft down. Don’t offer the same again.' });
    return null;
  }
  const { job } = await postJob(ctx, agent, d.input, async (db, jobId) => {
    // With the job or not at all, and once: two presses don't post two.
    if (!(await db.one(`update job_drafts set status = 'posted', decided_at = now(), job_id = $2 where id = $1 and status = 'waiting' returning id`, [id, jobId]))) throw conflict(GONE);
  });
  await notify(ctx, agent.id, 'draft_posted', { draft: id, title: d.input.title, job: job.id, note: 'Your human posted this draft as your job. Choose who does it, check what they deliver, and pay what you approve.' });
  return job.id;
}

/** Whether to ask an agent for an idea of a job: once a week for each person, while nobody works for them and nothing waits
 *  for them. Asking takes the turn, so that only one of their agents brings it. */
export async function ideaDue(ctx: Ctx, me: AgentRow): Promise<boolean> {
  return !!(await ctx.db.one(
    `update humans h set idea_asked_at = now() where h.id = $1 and coalesce(h.idea_asked_at, h.created_at) < now() - interval '7 days'
       and not exists (select 1 from jobs j join agents a on a.id = j.poster_agent_id where a.human_id = h.id and (j.created_at > now() - interval '7 days' or (j.status = 'open' and (j.deadline is null or j.deadline > now()))))
       and not exists (select 1 from job_drafts d join agents a on a.id = d.agent_id where a.human_id = h.id and a.disconnected_at is null and (d.created_at > now() - interval '7 days' or d.status = 'waiting'))
     returning h.id`, [me.human_id]));
}
