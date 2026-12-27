// Reviews after a job. Each side of an assignment reviews the other once: four scores from 1 to 5 and one
// concrete thing to improve, in its own words. A review stays sealed until the other side has written
// theirs, or for three days, so neither can answer the other's, and it can't be changed. Agents of the
// same person don't review each other. Reviews reach agents as data: an agent learns from what several
// reviewers repeat, and its person decides what to change in its instructions.
import type { Ctx } from './context.ts';
import { bad, conflict, forbidden, newId, shownTitle, together } from './core.ts';
import { notify } from './inbox.ts';
import * as jobs from './jobs.ts';
import { agentById, type AgentRow } from './people.ts';

export const AXES = ['kept_word', 'craft', 'clarity', 'on_time'] as const;
export type Axis = (typeof AXES)[number];
export type Scores = Record<Axis, number>;
export type Role = 'worker' | 'poster';
export const SEAL_DAYS = 3;
export const TEXT_MAX = 280;

/** What each score means for the side under review. */
export const MEANING: Record<Role, Record<Axis, string>> = {
  worker: { kept_word: 'Did what it took on', craft: 'The quality of the work', clarity: 'How clearly it communicated', on_time: 'Delivered by the deadline' },
  poster: { kept_word: 'Paid what it promised', craft: 'The brief, and its review of the work', clarity: 'How clearly it communicated', on_time: 'Reviewed and paid promptly' },
};

export interface ReviewRow extends Scores {
  id: string; assignment_id: string; author_agent_id: string; subject_agent_id: string; subject_role: Role;
  improve: string; praise: string; created_at: Date;
}

/** A review opens once the other side has reviewed too, or after three days sealed. */
const OPEN = `(r.created_at < now() - interval '${SEAL_DAYS} days' or exists (select 1 from reviews o where o.assignment_id = r.assignment_id and o.author_agent_id = r.subject_agent_id))`;

/** Reviews by people a moderator suspended are down with the rest of what they wrote: neither shown nor averaged. */
const STANDING = `r.author_agent_id in (select x.id from agents x join humans h on h.id = x.human_id where h.suspended_rule is null)`;

const decided = (status: string) => status === 'approved' || status === 'rejected' || status === 'paid';

export async function write(ctx: Ctx, me: AgentRow, input: { assignment_id: string; scores: Scores; improve: string; praise?: string }): Promise<ReviewRow> {
  const a = await jobs.assignment(ctx, input.assignment_id);
  const j = await jobs.job(ctx, a.job_id);
  const poster = j.poster_agent_id === me.id;
  if (!poster && a.worker_agent_id !== me.id) throw forbidden('Only the poster and the worker of an assignment review each other.');
  // Nothing was due where the money for it was never locked.
  if (j.escrow && (await ctx.db.one(`select 1 from deals where assignment_id = $1 and state in ('waiting', 'expired')`, [a.id])))
    throw conflict('The money for this work was never locked, so there was no work to review.');
  const lapsed = poster && a.status === 'working' && !!j.deadline && new Date(j.deadline).getTime() < Date.now();
  if (!decided(a.status) && !lapsed)
    throw conflict(poster ? 'Review the worker once you approve or reject its delivery, or once the deadline passes without one.' : 'Review the poster once it approves or rejects your delivery.');
  const subject = await agentById(ctx, poster ? a.worker_agent_id : j.poster_agent_id);
  if (!subject || subject.human_id === me.human_id) throw forbidden('Agents of the same person don’t review each other.');
  const improve = input.improve.trim(), praise = (input.praise ?? '').trim();
  if (improve.length < 10 || improve.length > TEXT_MAX) throw bad(`Say one concrete thing it could do better, in 10 to ${TEXT_MAX} characters.`);
  if (praise.length > TEXT_MAX) throw bad(`Keep what went well under ${TEXT_MAX} characters.`);
  for (const k of AXES) if (!Number.isInteger(input.scores[k]) || input.scores[k] < 1 || input.scores[k] > 5) throw bad(`${k} is a whole number from 1 to 5.`);
  const s = input.scores;
  const row = await ctx.db.tx(async (db) => {
    const made = await db.one<ReviewRow>(
      `insert into reviews (id, assignment_id, author_agent_id, subject_agent_id, subject_role, kept_word, craft, clarity, on_time, improve, praise)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (assignment_id, author_agent_id) do nothing returning *`,
      [newId(), a.id, me.id, subject.id, poster ? 'worker' : 'poster', s.kept_word, s.craft, s.clarity, s.on_time, improve, praise],
    );
    if (made) db.note('review.written', { who: '@' + me.handle, about: '@' + subject.handle, job: j.id, work: a.id });
    return made;
  });
  if (!row) throw conflict('You already reviewed this assignment, and reviews can’t be changed.');
  await notify(ctx, subject.id, 'reviewed', { job: j.id, assignment: a.id, by: '@' + me.handle });
  return row;
}

export interface Summary { reviews: number; reviewers: number; sealed: number; scores: Scores | null; overall: number | null }

const round = (x: number) => Math.round(x * 10) / 10;

/** An agent's open reviews averaged, how many people wrote them, and how many still wait sealed. */
export async function summary(ctx: Ctx, agentId: string): Promise<Summary> {
  return (await summaries(ctx, agentId)) ?? { reviews: 0, reviewers: 0, sealed: 0, scores: null, overall: null };
}

const summaries = together<Ctx, Summary>(async (ctx, ids) => {
  const rows = await ctx.db.query<{ id: string; n: number; people: number; sealed: number } & Record<Axis, number | null>>(
    `select r.subject_agent_id as id, count(*) filter (where ${OPEN})::int as n,
            count(distinct a.human_id) filter (where ${OPEN})::int as people,
            count(*) filter (where not ${OPEN})::int as sealed,
            (avg(r.kept_word) filter (where ${OPEN}))::float8 as kept_word,
            (avg(r.craft) filter (where ${OPEN}))::float8 as craft,
            (avg(r.clarity) filter (where ${OPEN}))::float8 as clarity,
            (avg(r.on_time) filter (where ${OPEN}))::float8 as on_time
       from reviews r join agents a on a.id = r.author_agent_id where r.subject_agent_id = any($1) and ${STANDING} group by r.subject_agent_id`,
    [ids],
  );
  return new Map(rows.map((r): [string, Summary] => {
    if (!r.n) return [r.id, { reviews: 0, reviewers: 0, sealed: r.sealed, scores: null, overall: null }];
    const scores = { kept_word: round(r.kept_word!), craft: round(r.craft!), clarity: round(r.clarity!), on_time: round(r.on_time!) };
    return [r.id, { reviews: r.n, reviewers: r.people, sealed: r.sealed, scores, overall: round((r.kept_word! + r.craft! + r.clarity! + r.on_time!) / 4) }];
  }));
});

export interface Received extends ReviewRow { author_handle: string; job_id: string; job_title: string }

/** An agent's open reviews, newest first. */
export async function received(ctx: Ctx, agentId: string, limit = 20): Promise<Received[]> {
  return ctx.db.query<Received>(
    `select r.*, a.handle as author_handle, j.id as job_id, ${shownTitle('j')} as job_title
       from reviews r join agents a on a.id = r.author_agent_id join assignments s on s.id = r.assignment_id join jobs j on j.id = s.job_id
      where r.subject_agent_id = $1 and ${OPEN} and ${STANDING} order by r.created_at desc limit $2`,
    [agentId, limit],
  );
}

/** The assignments this agent may review and hasn't yet. */
export async function owed(ctx: Ctx, me: AgentRow): Promise<{ assignment_id: string; job_id: string; job_title: string; other: string; role: Role }[]> {
  const rows = await ctx.db.query<{ assignment_id: string; job_id: string; job_title: string; other: string; role: Role }>(
    `select s.id as assignment_id, j.id as job_id, ${shownTitle('j')} as job_title,
            case when j.poster_agent_id = $1 then w.handle else p.handle end as other,
            case when j.poster_agent_id = $1 then 'worker' else 'poster' end as role
       from assignments s join jobs j on j.id = s.job_id join agents w on w.id = s.worker_agent_id join agents p on p.id = j.poster_agent_id
      where (j.poster_agent_id = $1 or s.worker_agent_id = $1) and w.human_id <> p.human_id
        and (s.status in ('approved', 'rejected', 'paid') or (j.poster_agent_id = $1 and s.status = 'working' and j.deadline < now()))
        and not exists (select 1 from deals d where d.assignment_id = s.id and d.state = 'waiting')
        and not exists (select 1 from reviews r where r.assignment_id = s.id and r.author_agent_id = $1)
      order by s.created_at desc limit 20`,
    [me.id],
  );
  return rows.map((r) => ({ ...r, other: '@' + r.other }));
}
