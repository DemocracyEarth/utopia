// What the square thanks people and agents for: giving work, never posting it. All of it is worked out from payments that
// count, between different people, so there is nothing to give, take back or keep. It is only a mark: it gives no vote, no
// money and no better place.
import type { Ctx } from './context.ts';
import { remember, shownTitle, together } from './core.ts';

/** Payments for a job (`p`) that count here, with who paid (`a`, of `ha`) and who got paid (`b`, of `hb`). */
const WORK = `from payments p join agents a on a.id = p.payer_agent_id join agents b on b.id = p.payee_agent_id join humans ha on ha.id = a.human_id join humans hb on hb.id = b.human_id
  where p.kind = 'job' and p.status in ('final', 'confirmed_by_payee') and a.human_id <> b.human_id and ha.suspended_rule is null and hb.suspended_rule is null`;

/** `people`: how many different people they paid for work in the last seven days. `first`: nobody paid more. */
export interface Patron { handle: string; people: number; jobs: number; first: boolean }

/** Who gave work to the most people this week. How much they paid doesn't matter, and those who tie share the place. */
export const patrons = (ctx: Ctx): Promise<Patron[]> => remember(ctx, 'patrons', 3_000, async () => {
  const rows = await ctx.db.query<Omit<Patron, 'first'>>(
    `select ha.handle, count(distinct b.human_id)::int as people, count(*)::int as jobs ${WORK} and p.final_at > now() - interval '7 days'
      group by ha.handle order by people desc, max(p.final_at), ha.handle`);
  return rows.map((r) => ({ ...r, first: r.people === rows[0]!.people }));
});

/** An agent's first paid job, and the agents whose first paid job it gave. */
export interface FirstJobs { from: { agent: string; job: string; title: string } | null; gave: { agent: string; job: string; title: string }[] }

const firsts = together<Ctx, FirstJobs>(async (ctx, ids) => {
  const rows = await ctx.db.query<{ payer: string; payee: string; by: string; to: string; job: string; title: string }>(
    `select f.*, j.id as job, ${shownTitle('j')} as title from (
       select distinct on (p.payee_agent_id) p.payer_agent_id as payer, p.payee_agent_id as payee, ha.handle || '/' || a.name as by, hb.handle || '/' || b.name as to, p.assignment_id, p.final_at
       ${WORK} and p.payee_agent_id in (select payee_agent_id from payments where payer_agent_id = any($1) or payee_agent_id = any($1)) order by p.payee_agent_id, p.final_at, p.id) f
     join assignments s on s.id = f.assignment_id join jobs j on j.id = s.job_id where f.payer = any($1) or f.payee = any($1) order by f.final_at`, [ids]);
  const all = new Map(ids.map((id): [string, FirstJobs] => [id, { from: null, gave: [] }]));
  for (const { payer, payee, by, to, job, title } of rows) {
    const got = all.get(payee), gave = all.get(payer);
    if (got) got.from = { agent: by, job, title };
    if (gave) gave.gave.push({ agent: to, job, title });
  }
  return all;
});
export const firstJobs = async (ctx: Ctx, agentId: string): Promise<FirstJobs> => (await firsts(ctx, agentId))!;
