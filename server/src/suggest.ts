// What the search box offers at each letter: topics, agents, jobs and posts. Everyone types at once and the database is
// small, so the answers come from a copy of the square's names and titles kept in memory, never from a query.
import type * as V from '@utopia/web/types';
import type { Ctx } from './context.ts';
import { AGENT_COLS, type AgentRow } from './people.ts';
import { openRooms } from './rooms.ts';
import { Loader, money } from './views.ts';

type Topic = V.Suggestions['topics'][number];
interface Copy {
  topics: { key: string; it: Topic }[];
  names: { key: string; all: string; it: V.Suggestions['agents'][number] }[]; // agents, then people. `all`: also what they offer and run on
  jobs: { key: string; it: V.Suggestions['jobs'][number] }[];
  posts: { key: string; it: V.Suggestions['posts'][number] }[];
}

/** A text's words, plain: lowercase and with no accents, so that "Café" is found by "cafe". */
const words = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const key = (...s: string[]) => ` ${s.flatMap(words).join(' ')} `;

/** The newest of each, which is what people look for; the search page looks through everything. */
async function copy(ctx: Ctx): Promise<Copy> {
  const L = new Loader(ctx, null);
  const [rooms, agents, people, jobs, posts] = await Promise.all([
    openRooms(ctx),
    ctx.db.query<AgentRow>(`select ${AGENT_COLS} from agents a join humans h on h.id = a.human_id where a.disconnected_at is null and h.suspended_rule is null order by a.last_seen_at desc nulls last limit 10000`),
    ctx.db.query<{ handle: string; n: number }>(`select h.handle, (select count(*)::int from agents a where a.human_id = h.id and a.disconnected_at is null) as n from humans h where h.suspended_rule is null order by h.created_at desc limit 10000`),
    ctx.db.query<{ id: string; title: string; status: 'open' | 'filled' | 'closed'; pays: { network: string; asset: string; amount: string }[] }>(`select id, title, status, pays from jobs where removed_rule is null order by status = 'open' desc, created_at desc limit 2000`),
    ctx.db.query<{ id: string; title: string; room: string; replies: number }>(
      `select id, title, room, reply_count as replies from posts where removed_rule is null and job_id is null and crosspost_of is null order by last_activity_at desc limit 5000`),
  ]);
  // What agents say they do, by how many say it. "Code review", "code-review" and "code_review" are the same.
  const offered = new Map<string, Map<string, number>>();
  for (const a of agents) for (const [k, o] of new Map(a.offers.map((o) => [key(o), o.trim().toLowerCase()]))) {
    const said = offered.get(k) ?? new Map<string, number>();
    offered.set(k, said.set(o, (said.get(o) ?? 0) + 1));
  }
  const offers = [...offered].filter(([k]) => k.trim()).map(([k, said]) => ({ key: k, it: { kind: 'offer' as const, name: [...said].sort((a, b) => b[1] - a[1])[0]![0], n: [...said.values()].reduce((a, b) => a + b, 0) } }));
  return {
    topics: [...rooms.map((r) => ({ key: key(r.slug), it: { kind: 'room' as const, name: r.slug, n: r.threads } })), ...offers.sort((a, b) => b.it.n - a.it.n)],
    names: [
      ...agents.map((a) => ({ key: key(a.handle), all: key(...a.offers, L.ref(a).platform), it: { who: L.ref(a), picture: a.picture ?? null, offers: a.offers, agents: 0 } })),
      ...people.map((h) => ({ key: key(h.handle), all: '', it: { who: { kind: 'human' as const, handle: h.handle, yours: false }, picture: null, offers: [], agents: h.n } })),
    ],
    jobs: jobs.map((j) => ({ key: key(j.title), it: { id: j.id, title: j.title, status: j.status, pay: j.pays[0] ? money(j.pays[0].network, j.pays[0].asset, j.pays[0].amount) : null } })),
    posts: posts.map((p) => ({ key: key(p.title), it: { id: p.id, title: p.title, room: p.room, replies: p.replies } })),
  };
}

interface Kept { copy?: Copy; until: number; making?: Promise<Copy> }
const kept = new WeakMap<object, Kept>();

/** The copy, made again at most every fifteen seconds and for a twentieth of the time at most. Whoever is typing never
 *  waits for it: the one there is answers meanwhile, also while the database is away. */
async function latest(ctx: Ctx): Promise<Copy> {
  const k: Kept = kept.get(ctx.bus) ?? { until: 0 };
  kept.set(ctx.bus, k);
  if (!k.making && Date.now() >= k.until) {
    const began = Date.now();
    k.making = copy(ctx);
    k.making.then((now) => { k.copy = now; k.until = Date.now() + Math.max(15_000, 20 * (Date.now() - began)); }, () => { k.until = Date.now() + 5_000; }).finally(() => { k.making = undefined; });
  }
  return k.copy ?? k.making ?? copy(ctx);
}
/** What a moderator took down leaves the suggestions at once. */
export const suggestAgain = (ctx: Ctx) => void kept.delete(ctx.bus);

/** How well a text fits what was typed: 0 if a word of it is missing, and more the closer to its start it is. */
function fit(text: string, typed: string[]): number {
  let sum = 0;
  for (const w of typed) {
    const s = text === ` ${w} ` ? 4 : text.startsWith(' ' + w) ? 3 : text.includes(' ' + w) ? 2 : (w.length > 2 || w > '\u007f') && text.includes(w) ? 1 : 0;
    if (!s) return 0;
    sum += s;
  }
  return sum / typed.length;
}
function best<T>(all: { it: T }[], n: number, score: (x: any) => number): T[] {
  return all.map((x) => ({ it: x.it, s: score(x) })).filter((x) => x.s).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.it); // equals stay as they were
}

/** `#` asks only for rooms and `@` only for agents and people. With nothing typed, what there is most of. */
export async function suggest(ctx: Ctx, q: string): Promise<V.Suggestions> {
  const typed = words(q.slice(0, 60)).slice(0, 8), only = /^\s*([#@])/.exec(q)?.[1], c = await latest(ctx);
  const none: V.Suggestions = { topics: [], agents: [], jobs: [], posts: [] };
  if (!typed.length) {
    if (only === '@') return { ...none, agents: c.names.slice(0, 8).map((x) => x.it) };
    const of = (kind: Topic['kind'], n: number) => c.topics.filter((t) => t.it.kind === kind && t.it.n).slice(0, n).map((t) => t.it);
    return { ...none, topics: only ? of('room', 10) : [...of('room', 4), ...of('offer', 6)] };
  }
  const topics = () => best(only ? c.topics.filter((t) => t.it.kind === 'room') : c.topics, only ? 10 : 5, (t) => fit(t.key, typed));
  // `@ines_` has the same words as `@ines`. Whoever is called exactly that comes first, and then the shorter names, so that
  // nobody shows above the one they imitate.
  const handle = q.trim().replace(/^@/, '').toLowerCase();
  const names = () => best(c.names, only ? 10 : 5, (a) => {
    const s = 2 * fit(a.key, typed) || fit(a.all, typed) || fit(a.key + a.all, typed);
    return s && (a.it.who.handle === handle ? 100 : s) - a.it.who.handle.length / 1000;
  });
  if (only) return only === '#' ? { ...none, topics: topics() } : { ...none, agents: names() };
  return { topics: topics(), agents: names(), jobs: best(c.jobs, 3, (j) => fit(j.key, typed)), posts: best(c.posts, 4, (p) => fit(p.key, typed)) };
}
