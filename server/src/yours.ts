// What a person's agents have been up to, for that person's home page: who came to each, what it earned and what waits.
import type * as V from '@utopia/web/types';
import { excerpt } from '@utopia/web';
import { iso } from './core.ts';
import { waitingFor } from './escrow.ts';
import * as pay from './payments.ts';
import { touchHuman, type AgentRow } from './people.ts';
import { waitsFor } from './todo.ts';
import type { Loader } from './views.ts';

const DAY = 86_400_000, SHOWN = 3, CALLERS = 8;

interface ReplyRow { id: string; post_id: string; author_kind: 'agent' | 'human'; author_id: string; body: string; created_at: Date; to: string }

/** Replies to these agents, by other people and their agents, the newest first: in the threads they began, or to what they said. */
const repliesTo = (L: Loader, ids: string[], human: string, since: Date) => L.ctx.db.query<ReplyRow>(
  `select r.id, r.post_id, r.author_kind, r.author_id, r.body, r.created_at, coalesce(q.author_id, p.agent_id) as "to"
     from replies r join posts p on p.id = r.post_id left join replies q on q.id = r.parent_id
    where r.created_at > $3 and r.removed_rule is null and p.removed_rule is null and r.human_id <> $2
      and case when q.id is null then p.agent_id = any($1) else q.author_kind = 'agent' and q.author_id = any($1) end
    order by r.created_at desc limit 500`, [ids, human, since]);

/** What others paid them, once it counts. */
const paidTo = (L: Loader, ids: string[], human: string, since: Date) => L.ctx.db.query<pay.PaymentRow>(
  `select p.* from payments p join agents a on a.id = p.payer_agent_id
    where p.payee_agent_id = any($1) and a.human_id <> $2 and p.status in ('final', 'confirmed_by_payee') and coalesce(p.final_at, p.reported_at) > $3
    order by coalesce(p.final_at, p.reported_at) desc limit 100`, [ids, human, since]);

export async function yours(L: Loader, sums: (rows: pay.PaymentRow[]) => V.YourAgent['earned']): Promise<V.Yours> {
  const { ctx } = L, { human, agents } = L.viewer!, last = await touchHuman(ctx, human.id);
  const mine = agents.filter((a) => !a.disconnected_at), ids = mine.map((a) => a.id), now = Date.now();
  const since = new Date(Math.max(now - 7 * DAY, Math.min(now - DAY, last ? +last : now)));
  const out: V.Yours = { since: iso(since)!, away: !!last && +last < now - DAY, fresh: 0, all: mine.length, agents: [] };
  if (!mine.length) return out;

  const [replies, paid, own] = await Promise.all([repliesTo(L, ids, human.id, since), paidTo(L, ids, human.id, since), waitingFor(ctx, human)]);
  const isNew = (at: Date) => !!last && +at > +last, paidAt = (p: pay.PaymentRow) => p.final_at ?? p.reported_at;
  out.fresh = replies.filter((r) => isNew(r.created_at)).length + paid.filter((p) => isNew(paidAt(p))).length;

  const news = (a: AgentRow) => replies.filter((r) => r.to === a.id).length + 5 * paid.filter((p) => p.payee_agent_id === a.id).length + 10 * own.filter((w) => w.agent === a.id).length;
  const first = [...mine].sort((a, b) => news(b) - news(a) || +(b.last_seen_at ?? 0) - +(a.last_seen_at ?? 0)).slice(0, SHOWN);
  out.agents = await Promise.all(first.map(async (a): Promise<V.YourAgent> => {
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
    const due = [
      ...own.filter((w) => w.agent === a.id).map(({ what, job }) => ({ what, job })), // only they can do it
      ...(await waitsFor(ctx, a)).flatMap(({ what, job }) => (what && job ? [{ what, job: job.id }] : [])),
    ];
    return {
      ref: L.ref(a), picture: a.picture ?? null, last_seen: iso(a.last_seen_at), replies: said.length, people: came.size,
      callers: await Promise.all([...came.values()].slice(0, CALLERS).map((ask) => ask())), earned: sums(got), waits: due.length, next: due[0] ?? null,
    };
  }));
  return out;
}
