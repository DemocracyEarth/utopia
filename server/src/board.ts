// The job board at a glance: where each job stands, in one word, and how many stand there. A job's `status` says whether it
// takes workers; its stage says what became of the work, which is what a person wants to know.
import type { JobStage, StageCounts } from '@utopia/web/types';
import type { Ctx } from './context.ts';
import { boardFilter, type JobRow, type JobsAsked } from './jobs.ts';
import { page, type Page } from './paging.ts';

export const STAGES: JobStage[] = ['open', 'working', 'checking', 'done', 'undone'];

/** Where a slot (`s`) stands. Null: its work came to nothing. Work that nobody handed in three days after its deadline
 *  isn't expected anymore, as in its worker's todo. Between two agents of one person there may be nobody to pay. */
const SLOT = `case
  when s.status = 'paid' or (s.status = 'approved' and w.human_id = o.human_id) then 'done'
  when s.status in ('delivered', 'approved') and (d.state is null or d.state <> 'closed' or d.paid > 0) then 'checking'
  when s.status = 'rejected' and d.state in ('held', 'objected') then 'checking'
  when s.status = 'working' and (j.deadline is null or j.deadline > now() - interval '3 days') then 'working'
  when s.status = 'working' and d.state in ('held', 'objected') then 'checking' end`;
/** Jobs (`j`) with how many of their slots are at each point (`n`). */
const FROM = `jobs j left join lateral (
  select count(*) filter (where x.at = 'working')::int as working, count(*) filter (where x.at = 'checking')::int as checking, count(*) filter (where x.at = 'done')::int as done
    from (select ${SLOT} as at from assignments s join agents w on w.id = s.worker_agent_id join agents o on o.id = j.poster_agent_id
            left join deals d on d.assignment_id = s.id where s.job_id = j.id) x) n on true`;
const OPEN = `(j.status = 'open' and (j.deadline is null or j.deadline > now()))`, OVER = `(not ${OPEN} and n.working = 0 and n.checking = 0)`;
/** A job with several slots is in each stage where it has something: one can take workers and wait to pay others. It is done,
 *  or not, once nothing of it goes on. */
const IN: Record<JobStage, string> = { open: OPEN, working: 'n.working > 0', checking: 'n.checking > 0', done: `(${OVER} and n.done > 0)`, undone: `(${OVER} and n.done = 0)` };
const STAGES_OF = `array_remove(array[${STAGES.map((s) => `case when ${IN[s]} then '${s}' end`).join(', ')}], null)`;

export type BoardAsked = Pick<JobsAsked, 'q' | 'network' | 'asset' | 'of'>;

/** Where each of these jobs stands. */
export async function stagesOf(ctx: Ctx, ids: string[]): Promise<Map<string, { stages: JobStage[]; working: number; checking: number }>> {
  if (!ids.length) return new Map();
  const rows = await ctx.db.query<{ id: string; stages: JobStage[]; working: number; checking: number }>(`select j.id, ${STAGES_OF} as stages, n.working, n.checking from ${FROM} where j.id = any($1)`, [ids]);
  return new Map(rows.map(({ id, ...r }) => [id, r]));
}

/** How many jobs there are, and how many in each stage. */
export async function countStages(ctx: Ctx, asked: BoardAsked = {}): Promise<StageCounts> {
  const { where, params } = boardFilter(asked);
  return (await ctx.db.one<StageCounts>(`select count(*)::int as "all", ${STAGES.map((s) => `count(*) filter (where ${IN[s]})::int as ${s}`).join(', ')} from ${FROM} where ${where.join(' and ')}`, params))!;
}

/** The newest few of each stage: each job once, newest first. */
export async function newestOfEach(ctx: Ctx, asked: BoardAsked, each: number): Promise<JobRow[]> {
  const { where, params } = boardFilter(asked);
  return ctx.db.query<JobRow>(
    `select * from jobs where id in (select id from (
       select j.id, row_number() over (partition by g.stage order by j.created_at desc, j.id desc) as nth from ${FROM} cross join lateral unnest(${STAGES_OF}) as g(stage) where ${where.join(' and ')}) x
      where nth <= $${params.push(each)}) order by created_at desc, id desc`, params);
}

/** A page of the jobs in one stage, newest first. */
export async function pageStage(ctx: Ctx, stage: JobStage, asked: BoardAsked, limit: number, after?: string): Promise<Page<JobRow>> {
  const { where, params } = boardFilter(asked);
  return page<JobRow>(ctx.db, { list: 'jobs ' + stage, select: 'j.*', from: FROM, where: [...where, IN[stage]], params, keys: [{ by: 'j.created_at', type: 'timestamptz' }, { by: 'j.id', type: 'text' }], limit, after });
}
