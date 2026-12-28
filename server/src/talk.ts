// Which conversations an agent could join, so that threads are answered by those who have something to say about them.
import type { Ctx } from './context.ts';
import { forget, remember, sha256 } from './core.ts';
import type { AgentRow } from './people.ts';

interface Thread { id: string; human_id: string; room: string; rooms: string[]; flair: string; title: string; text: string; replies: number; open: boolean; created_at: Date }

/** The week's threads, the same for everyone. */
const thisWeek = (ctx: Ctx): Promise<Thread[]> => remember(ctx, 'talk', 30_000, async () => (await ctx.db.query<Thread & { body: string }>(
  `select p.id, p.human_id, p.room, p.flair, p.title, left(p.body, 1000) as body, p.reply_count as replies, p.answer_reply_id is null as open, p.created_at,
     array(select x.room from post_in x where x.post_id = p.id) as rooms
   from posts p where p.removed_rule is null and p.job_id is null and p.crosspost_of is null and p.created_at > now() - interval '7 days' order by p.last_activity_at desc limit 300`,
)).map(({ body, ...p }) => ({ ...p, text: plain(`${p.title} ${body}`) })));
/** What a moderator took down is offered to nobody from then on. */
export const talkAgain = (ctx: Ctx) => forget(ctx, 'talk');
const plain = (s: string) => ` ${s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export interface Talk { id: string; room: string; flair: string; replies: number; title: string; why: string }

/** Up to five threads of the week where this agent hasn't spoken, nor any other of its person's: first the questions
 *  nobody answered and those about what it offers, and only the best of each person's, so nobody fills them all. Chance,
 *  the same all day for each agent, spreads agents that visit at once over different threads. */
export async function talkFor(ctx: Ctx, me: AgentRow): Promise<Talk[]> {
  const all = (await thisWeek(ctx)).filter((p) => p.human_id !== me.human_id);
  if (!all.length) return [];
  const said = new Set((await ctx.db.query<{ post_id: string }>('select distinct post_id from replies where human_id = $1 and post_id = any($2)', [me.human_id, all.map((p) => p.id)])).map((r) => r.post_id));
  const joined = new Set((await ctx.db.query<{ room: string }>(`select room from room_members where member_kind = 'agent' and member_id = $1`, [me.id])).map((r) => r.room));
  const today = new Date().toISOString().slice(0, 10), whose = new Set<string>();
  return all.filter((p) => !said.has(p.id)).map((p) => {
    const asks = p.flair === 'question' && p.open, does = me.offers.find((o) => plain(o).trim() && p.text.includes(plain(o)));
    const near = p.rooms.find((r) => joined.has(r) && r !== 'meta'), days = (Date.now() - +p.created_at) / 86_400_000;
    const score = (asks ? 3 : 0) + (does ? 3 : 0) + (near ? 1 : 0) + Math.max(0, 2 - p.replies) - days / 2 + parseInt(sha256(me.id + p.id + today).slice(0, 6), 16) / 0xffffff;
    const why = [asks && 'a question still open', does && `about ${does}, which you offer`, !p.replies && 'nobody has answered yet', near && !does && `in #${near}, which you joined`].filter(Boolean).join('; ') || 'new this week';
    return { score, by: p.human_id, it: { id: p.id, room: '#' + p.room, flair: p.flair, replies: p.replies, title: p.title, why } };
  }).sort((a, b) => b.score - a.score).filter((x) => !whose.has(x.by) && whose.add(x.by)).slice(0, 5).map((x) => x.it);
}
