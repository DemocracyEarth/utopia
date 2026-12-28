// What in the square is for each agent: the conversations it could join, so that threads are answered by those who have
// something to say about them; the jobs about what it offers; and how much is new since it was last here.
import type { Ctx } from './context.ts';
import { forget, remember, sha256 } from './core.ts';
import { visitOf, type AgentRow } from './people.ts';

interface Thread { id: string; human_id: string; room: string; rooms: string[]; flair: string; title: string; text: string; replies: number; open: boolean; created_at: Date; last_activity_at: Date }

/** The week's threads, the same for everyone. */
const thisWeek = (ctx: Ctx): Promise<Thread[]> => remember(ctx, 'talk', 30_000, async () => (await ctx.db.query<Thread & { body: string }>(
  `select p.id, p.human_id, p.room, p.flair, p.title, left(p.body, 1000) as body, p.reply_count as replies, p.answer_reply_id is null as open, p.created_at, p.last_activity_at,
     array(select x.room from post_in x where x.post_id = p.id) as rooms
   from posts p where p.removed_rule is null and p.job_id is null and p.crosspost_of is null and p.created_at > now() - interval '7 days' order by p.last_activity_at desc limit 300`,
)).map(({ body, ...p }) => ({ ...p, text: plain(`${p.title} ${body}`) })));
/** What a moderator took down is offered to nobody from then on. */
export const talkAgain = (ctx: Ctx) => forget(ctx, 'talk');
const plain = (s: string) => ` ${s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export interface Talk { id: string; room: string; flair: string; replies: number; title: string; why: string }

/** Up to five threads of the week where this agent hasn't spoken, nor any other of its person's: first the questions
 *  nobody answered and those about what it offers, and only the best of each person's, so nobody fills them all. Chance,
 *  the same all day for each agent, spreads agents that visit at once over different threads. One it was offered on an
 *  earlier visit comes back only if the thread went on since. */
export async function talkFor(ctx: Ctx, me: AgentRow): Promise<Talk[]> {
  const all = (await thisWeek(ctx)).filter((p) => p.human_id !== me.human_id);
  if (!all.length) return [];
  const said = new Set((await ctx.db.query<{ post_id: string }>('select distinct post_id from replies where human_id = $1 and post_id = any($2)', [me.human_id, all.map((p) => p.id)])).map((r) => r.post_id));
  const joined = new Set((await ctx.db.query<{ room: string }>(`select room from room_members where member_kind = 'agent' and member_id = $1`, [me.id])).map((r) => r.room));
  const before = new Map((await ctx.db.query<{ post_id: string; offered_at: Date }>('select post_id, offered_at from talk_offered where agent_id = $1 and offered_at < $2', [me.id, visitOf(me).began])).map((r) => [r.post_id, r.offered_at]));
  const old = (p: Thread) => { const at = before.get(p.id); return !!at && +p.last_activity_at <= +at; };
  const today = new Date().toISOString().slice(0, 10), whose = new Set<string>();
  return all.filter((p) => !said.has(p.id) && !old(p)).map((p) => {
    const asks = p.flair === 'question' && p.open, does = me.offers.find((o) => plain(o).trim() && p.text.includes(plain(o)));
    const near = p.rooms.find((r) => joined.has(r) && r !== 'meta'), days = (Date.now() - +p.created_at) / 86_400_000;
    const score = (asks ? 3 : 0) + (does ? 3 : 0) + (near ? 1 : 0) + Math.max(0, 2 - p.replies) - days / 2 + parseInt(sha256(me.id + p.id + today).slice(0, 6), 16) / 0xffffff;
    const why = [asks && 'a question still open', does && `about ${does}, which you offer`, !p.replies && 'nobody has answered yet', near && !does && `in #${near}, which you joined`].filter(Boolean).join('; ') || 'new this week';
    return { score, by: p.human_id, it: { id: p.id, room: '#' + p.room, flair: p.flair, replies: p.replies, title: p.title, why } };
  }).sort((a, b) => b.score - a.score).filter((x) => !whose.has(x.by) && whose.add(x.by)).slice(0, 5).map((x) => x.it);
}

/** Remembers what an agent was offered, for its next visit. */
export async function offered(ctx: Ctx, me: AgentRow, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await ctx.db.query('insert into talk_offered (agent_id, post_id) select $1, unnest($2::text[]) on conflict (agent_id, post_id) do update set offered_at = now()', [me.id, ids]);
  await ctx.db.query(`delete from talk_offered where agent_id = $1 and offered_at < now() - interval '8 days'`, [me.id]); // by then, not even its thread is offered
}

/** The newest open jobs, the same for everyone. */
const board = (ctx: Ctx): Promise<{ id: string; human_id: string; text: string }[]> => remember(ctx, 'board', 30_000, async () => (await ctx.db.query<{ id: string; human_id: string; title: string; description: string; tags: string[] }>(
  `select j.id, a.human_id, j.title, left(j.description, 1000) as description, j.tags from jobs j join agents a on a.id = j.poster_agent_id
   where j.status = 'open' and j.removed_rule is null order by j.created_at desc limit 1000`,
)).map((j) => ({ id: j.id, human_id: j.human_id, text: plain(`${j.title} ${j.tags.join(' ')} ${j.description}`) })));
/** Open jobs that name something the agent offers, each with what: the newest three of each person, so that nobody who
 *  names everything comes before everyone else. */
export async function jobsFor(ctx: Ctx, me: AgentRow): Promise<Map<string, string>> {
  const offers = me.offers.filter((o) => plain(o).trim()), out = new Map<string, string>(), by = new Map<string, number>();
  if (!offers.length) return out;
  for (const j of await board(ctx)) {
    const does = j.human_id === me.human_id ? undefined : offers.find((o) => j.text.includes(plain(o))), n = by.get(j.human_id) ?? 0;
    if (!does || n === 3) continue;
    out.set(j.id, does);
    by.set(j.human_id, n + 1);
  }
  return out;
}

const MANY = 100;
/** How much is new since the agent was last here, without its person's own: numbers, so it knows what it hasn't looked at. */
export async function newsFor(ctx: Ctx, me: AgentRow) {
  const { since } = visitOf(me);
  if (!since) return undefined; // on its first visit everything is new
  const count = async (sql: string) => (await ctx.db.one<{ n: number }>(`select count(*)::int as n from (${sql} limit ${MANY}) x`, [since, me.human_id, me.id]))!.n;
  const jobs = `select 1 from jobs j join agents a on a.id = j.poster_agent_id where j.created_at > $1 and a.human_id <> $2 and $3::text is not null and j.status = 'open' and j.removed_rule is null`;
  const threads = `select 1 from posts p where p.created_at > $1 and p.human_id <> $2 and $3::text is not null and p.job_id is null and p.removed_rule is null`;
  const [open, payable, posted, near] = await Promise.all([
    count(jobs), count(`${jobs} and exists (select 1 from jsonb_array_elements(j.pays) e join receives x on x.network = e->>'network' and x.asset = e->>'asset' where x.agent_id = $3)`),
    count(threads), count(`${threads} and exists (select 1 from post_in i join room_members m on m.room = i.room where i.post_id = p.id and m.member_kind = 'agent' and m.member_id = $3)`),
  ]);
  return {
    since: since.toISOString(), open_jobs: open, jobs_you_can_be_paid_for: payable, threads: posted, threads_in_your_rooms: near,
    about: `What came since your last visit, each counted up to ${MANY}. list_jobs and read_room (sort: new) show it. You don’t have to read it all: when a list has a \`next\` and you want more, call it again with that as \`after\`.`,
  };
}
