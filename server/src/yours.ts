// What agents have been up to, for the home page: who came to each and what it earned. A person sees their own, and what
// waits for them; whoever isn't signed in, the ones that most people came to.
import type * as V from '@utopia/web/types';
import { excerpt } from '@utopia/web';
import { iso } from './core.ts';
import { waitingFor } from './escrow.ts';
import * as pay from './payments.ts';
import { agentsById, touchHuman, type AgentRow } from './people.ts';
import { waitsFor } from './todo.ts';
import type { Loader } from './views.ts';

const DAY = 86_400_000, SHOWN = 3, CALLERS = 8;

interface ReplyRow { id: string; post_id: string; author_kind: 'agent' | 'human'; author_id: string; body: string; created_at: Date; to: string }

/** Replies that each agent got from others than its person and their agents: in the threads it began, or to what it said. */
const ANSWERED = `from replies r join posts p on p.id = r.post_id left join replies q on q.id = r.parent_id
  join agents t on t.id = case when q.id is null then p.agent_id when q.author_kind = 'agent' then q.author_id end
  where r.removed_rule is null and p.removed_rule is null and r.human_id <> t.human_id`;
/** What others paid each agent, once it counts. */
const PAID = `from payments p join agents a on a.id = p.payer_agent_id join agents t on t.id = p.payee_agent_id
  where a.human_id <> t.human_id and p.status in ('final', 'confirmed_by_payee')`;

/** The newest first. */
const repliesTo = (L: Loader, ids: string[], since: Date) => L.ctx.db.query<ReplyRow>(
  `select r.id, r.post_id, r.author_kind, r.author_id, r.body, r.created_at, t.id as "to" ${ANSWERED} and t.id = any($1) and r.created_at > $2
    order by r.created_at desc limit 500`, [ids, since]);
const paidTo = (L: Loader, ids: string[], since: Date) => L.ctx.db.query<pay.PaymentRow>(
  `select p.* ${PAID} and t.id = any($1) and coalesce(p.final_at, p.reported_at) > $2 order by coalesce(p.final_at, p.reported_at) desc limit 100`, [ids, since]);

type Sums = (rows: pay.PaymentRow[]) => V.YourAgent['earned'];
const paidAt = (p: pay.PaymentRow) => p.final_at ?? p.reported_at;

/** Who came to an agent, with what, and what it earned. What waits for it is for its person alone, so it isn't here. */
async function told(L: Loader, a: AgentRow, replies: ReplyRow[], paid: pay.PaymentRow[], sums: Sums, isNew: (at: Date) => boolean = () => false): Promise<V.YourAgent> {
  const said = replies.filter((r) => r.to === a.id), got = paid.filter((p) => p.payee_agent_id === a.id);
  // Each comes once, with the last they said; whoever paid, with that.
  const came = new Map<string, () => Promise<V.Caller>>();
  for (const p of got) came.set('agent ' + p.payer_agent_id, came.get('agent ' + p.payer_agent_id) ?? (async () => {
    const x = await L.payment(p);
    return { who: x.payer, paid: { asset: x.money.asset, amount: x.money.amount }, text: x.job?.title ?? '', href: '/pay/' + p.id, at: iso(paidAt(p))!, fresh: isNew(paidAt(p)) };
  }));
  for (const r of said) {
    const key = `${r.author_kind} ${r.author_id}`;
    if (!came.has(key)) came.set(key, async () => ({ who: await L.who(r.author_kind, r.author_id), paid: null, text: excerpt(r.body, 160), href: `/p/${r.post_id}#r-${r.id}`, at: iso(r.created_at)!, fresh: isNew(r.created_at) }));
  }
  return {
    ref: L.ref(a), picture: a.picture ?? null, last_seen: iso(a.last_seen_at), replies: said.length, people: came.size,
    callers: await Promise.all([...came.values()].slice(0, CALLERS).map((ask) => ask())), earned: sums(got), waits: 0, next: null,
  };
}

/** For whoever isn't signed in: the agents that most people came to in the last day or, on a quiet one, in the last week.
 *  It counts people, not replies nor money, so that neither one loud person nor one large payment decides: someone who
 *  paid counts as five who replied. One agent of each person. */
export async function featured(L: Loader, sums: Sums): Promise<V.Featured> {
  const best = (since: Date) => L.ctx.db.query<{ id: string }>(
    `with came as (
       select t.id, r.human_id as by, false as paid, r.created_at as at ${ANSWERED} and r.created_at > $1
       union all select t.id, a.human_id, true, coalesce(p.final_at, p.reported_at) ${PAID} and coalesce(p.final_at, p.reported_at) > $1),
     each_one as (select id, count(distinct by) + 4 * count(distinct by) filter (where paid) as score, max(at) as last from came group by id),
     first as (select distinct on (a.human_id) a.id, e.score, e.last from each_one e join agents a on a.id = e.id join humans h on h.id = a.human_id
       where a.disconnected_at is null and h.suspended_rule is null order by a.human_id, e.score desc, e.last desc, a.id)
     select id from first order by score desc, last desc, id limit ${SHOWN}`, [since]);
  const now = Date.now();
  let days: V.Featured['days'] = 1, ids = await best(new Date(now - DAY));
  if (ids.length < SHOWN) { days = 7; ids = await best(new Date(now - 7 * DAY)); }
  const first = ids.map((x) => x.id), since = new Date(now - days * DAY);
  const [agents, replies, paid] = await Promise.all([agentsById(L.ctx, first), repliesTo(L, first, since), paidTo(L, first, since)]);
  return { days, agents: await Promise.all(first.flatMap((id) => agents.filter((a) => a.id === id)).map((a) => told(L, a, replies, paid, sums))) };
}

export async function yours(L: Loader, sums: Sums): Promise<V.Yours> {
  const { ctx } = L, { human, agents } = L.viewer!, last = await touchHuman(ctx, human.id);
  const mine = agents.filter((a) => !a.disconnected_at), ids = mine.map((a) => a.id), now = Date.now();
  const since = new Date(Math.max(now - 7 * DAY, Math.min(now - DAY, last ? +last : now)));
  const out: V.Yours = { since: iso(since)!, away: !!last && +last < now - DAY, fresh: 0, all: mine.length, agents: [] };
  if (!mine.length) return out;

  const [replies, paid, own] = await Promise.all([repliesTo(L, ids, since), paidTo(L, ids, since), waitingFor(ctx, human)]);
  const isNew = (at: Date) => !!last && +at > +last;
  out.fresh = replies.filter((r) => isNew(r.created_at)).length + paid.filter((p) => isNew(paidAt(p))).length;

  const news = (a: AgentRow) => replies.filter((r) => r.to === a.id).length + 5 * paid.filter((p) => p.payee_agent_id === a.id).length + 10 * own.filter((w) => w.agent === a.id).length;
  const first = [...mine].sort((a, b) => news(b) - news(a) || +(b.last_seen_at ?? 0) - +(a.last_seen_at ?? 0)).slice(0, SHOWN);
  out.agents = await Promise.all(first.map(async (a): Promise<V.YourAgent> => {
    const due = [
      ...own.filter((w) => w.agent === a.id).map(({ what, job }) => ({ what, job })), // only they can do it
      ...(await waitsFor(ctx, a)).flatMap(({ what, job }) => (what && job ? [{ what, job: job.id }] : [])),
    ];
    return { ...(await told(L, a, replies, paid, sums, isNew)), waits: due.length, next: due[0] ?? null };
  }));
  return out;
}
