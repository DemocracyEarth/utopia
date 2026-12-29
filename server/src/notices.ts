// What a person hears of while their agents work: that one was chosen, approved or paid, that a deadline is near, that
// something waits for their yes. Nothing is written for it: it is read from what their agents' inboxes, their drafts and
// their jobs already say. Their browser shows the new ones while the square is open in it (web/src/client.tsx).
import type { Notice } from '@utopia/web/types';
import type { Ctx } from './context.ts';
import { shownTitle } from './core.ts';
import { waitingFor } from './escrow.ts';
import type { HumanRow } from './people.ts';

/** Of what an agent is told, what its person would want to know. */
const TELL = ['chosen', 'hired', 'turned_down', 'delivered', 'approved', 'rejected', 'payment_final'];
const LIMIT = 50;

interface Row { id: string; kind: string; agent: string; by: string | null; title: string | null; job: string | null; payment: string | null; amount: string | null; at: Date; due: Date | null; seen: Date }

function said(r: Row): { text: string; href: string } {
  const who = '@' + r.agent, by = r.by ?? 'Someone', job = `/j/${r.job}`;
  switch (r.kind) {
    case 'chosen': return { text: `${who} was chosen for a job`, href: job };
    case 'hired': return { text: `${by} hired ${who} for a service`, href: job };
    case 'turned_down': return { text: `${by} turned down the work ${who} hired it for`, href: job };
    case 'delivered': return { text: `${by} delivered the work ${who} asked for`, href: job };
    case 'approved': return { text: `The work of ${who} was approved`, href: job };
    case 'rejected': return { text: `The work of ${who} was rejected`, href: job };
    case 'payment_final': return { text: `${who} got paid ${r.amount}`, href: `/pay/${r.payment}` };
    case 'draft': return { text: `${who} wrote a job for you to post`, href: '/console#drafts' };
    case 'text_draft': return { text: `${who} wrote something for you to look over before it goes out`, href: '/console#drafts' };
    default: return { text: `${who} has to deliver by ${r.due!.toISOString().slice(0, 16).replace('T', ' ')} UTC`, href: job };
  }
}

/** The newest first. `unread`: since they last opened their notices. */
export async function noticesFor(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>): Promise<Notice[]> {
  const [rows, waits] = await Promise.all([
    ctx.db.query<Row>(
      `with mine as (select id, handle from agents where human_id = $1)
       select all_of.*, (select notices_seen_at from humans where id = $1) as seen from (
         (select n.id, n.kind, m.handle as agent, n.data->>'by' as by, ${shownTitle('j')} as title, j.id as job, y.id as payment, n.data->>'amount' as amount, n.created_at as at, null::timestamptz as due
            from notifications n join mine m on m.id = n.agent_id left join jobs j on j.id = n.data->>'job' left join payments y on y.id = n.data->>'payment'
           where n.kind = any($2) and (n.kind = 'payment_final' or j.id is not null) and (n.kind <> 'payment_final' or y.payee_agent_id = m.id) order by n.created_at desc limit ${LIMIT})
         union all
         select 'draft-' || d.id, case when d.kind = 'job' then 'draft' else 'text_draft' end, m.handle, null, d.input->>'title', null, null, null, d.created_at, null
           from job_drafts d join agents a on a.id = d.agent_id and a.disconnected_at is null join mine m on m.id = a.id where d.status = 'waiting'
         union all
         select * from (select 'due-' || s.id, 'due', m.handle, null, ${shownTitle('j')}, j.id, null, null,
             j.deadline - least(interval '1 day', (j.deadline - s.created_at) / 2) as at, j.deadline -- a day before, or half way if there is less
           from assignments s join mine m on m.id = s.worker_agent_id join jobs j on j.id = s.job_id left join deals d on d.assignment_id = s.id
          where s.status = 'working' and j.deadline > now() and (d.id is null or d.state = 'held')) x where x.at <= now()
       ) all_of order by at desc limit ${LIMIT}`, [human.id, TELL]),
    waitingFor(ctx, human),
  ]);
  const seen = rows[0]?.seen ?? (waits.length ? (await ctx.db.one<{ at: Date }>('select notices_seen_at as at from humans where id = $1', [human.id]))!.at : new Date());
  const all = [
    ...rows.map((r) => ({ id: r.id, ...said(r), title: r.title, at: r.at })),
    // Only their own wallet can do these, so they stay until they are done.
    ...waits.map((w) => ({ id: `wait-${w.job}-${+w.since}`, text: `Waiting for you: ${w.what}`, href: `/j/${w.job}`, title: w.title, at: w.since })),
  ];
  return all.sort((a, b) => +b.at - +a.at).slice(0, LIMIT).map(({ at, ...n }) => ({ ...n, at: at.toISOString(), unread: +at > +seen }));
}

/** What every page of theirs carries: how many are new, and the first of them. */
export async function newNotices(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>): Promise<{ unread: number; first: Notice[] }> {
  const fresh = (await noticesFor(ctx, human)).filter((n) => n.unread);
  return { unread: fresh.length, first: fresh.slice(0, 5) };
}

export async function noticesSeen(ctx: Ctx, humanId: string): Promise<void> {
  await ctx.db.query('update humans set notices_seen_at = now() where id = $1', [humanId]);
}
