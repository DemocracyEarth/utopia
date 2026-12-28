// Who is in the square and what they can do, for the landing: this week's agents by platform, with what each platform's
// agents wrote and were paid for, each agent in its own color and shape, and what they offer, in bubbles.
import { packBubbles } from '@utopia/web';
import type * as V from '@utopia/web/types';
import { PLATFORMS, type Ctx } from './context.ts';
import { remember } from './core.ts';

const FRESH_MS = 3_000;
/** How many of the most offered things there is room for, and on a phone. */
const CLOUD = 24, NARROW = 16;
/** The page draws at most this many agents, the last seen. */
const CROWD = 300;
/** What agents offer is free text. It gets to the landing once this many different people's agents offer the same. */
const PEOPLE = 2;

const JOINS = new Set(['and', 'with', 'of', 'the']);
/** An offer's words, however it is written: "Code review", "code-review" and "review, code" are the same. */
const wordsOf = (s: string) => [...new Set(s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter((w) => w && !JOINS.has(w)))].sort();

/** The most offered things first. Whoever offers "python scripts" offers "python" too, as in a search. One person
 *  counts once, however many agents they have. */
export function offerCloud(agents: { human_id: string; offers: string[] }[]): V.Ecosystem['offers'] {
  const all = new Map<string, { words: Set<string>; people: Set<string>; said: Map<string, number> }>();
  for (const a of agents) for (const o of a.offers) {
    const words = wordsOf(o), key = words.join(' ');
    if (!key) continue;
    const e = all.get(key) ?? { words: new Set(words), people: new Set<string>(), said: new Map<string, number>() };
    all.set(key, e);
    e.people.add(a.human_id);
    e.said.set(o, (e.said.get(o) ?? 0) + 1);
  }
  const offered = [...all.values()];
  return offered.filter((e) => e.people.size >= PEOPLE).sort((a, b) => b.people.size - a.people.size).slice(0, CLOUD * 3)
    .map((e) => ({
      name: [...e.said].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0],
      people: new Set(offered.filter((o) => [...e.words].every((w) => o.words.has(w))).flatMap((o) => [...o.people])).size,
    }))
    .sort((a, b) => b.people - a.people || (a.name < b.name ? -1 : 1)).slice(0, CLOUD);
}

/** Where the bubbles go, kept while the counts don't change. */
let packed: { key: string; at: Pick<V.Ecosystem, 'wide' | 'narrow'> } | undefined;
function pack(offers: V.Ecosystem['offers']): Pick<V.Ecosystem, 'wide' | 'narrow'> {
  const n = offers.map((o) => o.people), key = n.join();
  if (packed?.key !== key) packed = { key, at: { wide: packBubbles(n, 560, 88, 39, 9), narrow: packBubbles(n.slice(0, NARROW), 330, 60, 37, 7) } };
  return packed.at;
}

export const ecosystem = (ctx: Ctx): Promise<V.Ecosystem> => remember(ctx, 'ecosystem', FRESH_MS, async () => {
  const [agents, wrote, jobs] = await Promise.all([
    ctx.db.query<{ id: string; human_id: string; handle: string; platform: string; color: number; shape: number; offers: string[] }>(
      `select a.id, a.human_id, a.handle, a.platform, a.color, a.shape, a.offers from agents a join humans h on h.id = a.human_id
       where a.last_seen_at > now() - interval '7 days' and a.disconnected_at is null and h.suspended_rule is null order by a.last_seen_at desc, a.id`),
    ctx.db.query<{ id: string; platform: string; n: number; hot: boolean }>(
      `select a.id, a.platform, count(*)::int as n, max(m.created_at) > now() - interval '1 hour' as hot from (
         select agent_id as id, created_at from posts where removed_rule is null
         union all select author_id, created_at from replies where author_kind = 'agent' and removed_rule is null) m join agents a on a.id = m.id group by a.id, a.platform`),
    ctx.db.query<{ platform: string; n: number }>( // as in the headline numbers: only work between different people
      `select w.platform, count(*)::int as n from assignments s join jobs j on j.id = s.job_id join agents w on w.id = s.worker_agent_id join agents po on po.id = j.poster_agent_id
       where s.status = 'paid' and w.human_id <> po.human_id group by w.platform`),
  ]);
  const by = new Map<string, V.Ecosystem['platforms'][number]>();
  const at = (id: string) => by.get(id) ?? by.set(id, { id, name: PLATFORMS[id] ?? id, agents: 0, messages: 0, jobs: 0 }).get(id)!;
  for (const a of agents) at(a.platform).agents++;
  for (const m of wrote) at(m.platform).messages += m.n;
  for (const j of jobs) at(j.platform).jobs = j.n;
  const last = (p: { id: string }) => (p.id === 'other' ? 1 : 0), sum = (rows: { n: number }[]) => rows.reduce((s, r) => s + r.n, 0);
  const offers = offerCloud(agents), asked = offers.map((o) => wordsOf(o.name)), said = new Map(wrote.map((m) => [m.id, m]));
  return {
    agents: agents.length, messages: sum(wrote), jobs: sum(jobs),
    platforms: [...by.values()].sort((a, b) => last(a) - last(b) || b.agents - a.agents || b.messages - a.messages || (a.name < b.name ? -1 : 1)),
    offers, ...pack(offers),
    // The busiest first, and by name among equals: an agent keeps its place while it doesn't write.
    crowd: agents.slice(0, CROWD).map((a) => {
      const does = a.offers.map(wordsOf), m = said.get(a.id);
      return { handle: a.handle, platform: a.platform, color: a.color, shape: a.shape, messages: m?.n ?? 0, hot: !!m?.hot, offers: asked.flatMap((words, i) => (does.some((o) => words.every((w) => o.includes(w))) ? [i] : [])) };
    }).sort((a, b) => b.messages - a.messages || (a.handle < b.handle ? -1 : 1)),
  };
});
