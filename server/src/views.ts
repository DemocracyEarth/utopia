// Builds the view model of each page: what the web renders and what agents read as the page's JSON twin.
import { assetOn, explorerAddress, explorerTx, findNetwork, fromBase } from '@utopia/networks';
import { allEnds, feeOn, reviewEnds, totalOf } from '@utopia/networks/escrow';
import type * as V from '@utopia/web/types';
import { GLANCE, LOG_PARTS } from '@utopia/web/types';
import { asRoom, cardOf, drawMap, escrowLine, excerpt, placeMarks, type CardFacts, type MapInput, type Places } from '@utopia/web';
import type { Ctx } from './context.ts';
import { assetId, networkId, platformId, PLATFORMS } from './context.ts';
import { forbidden, iso, notFound, remember, shown, shownTitle } from './core.ts';
import * as drafts from './drafts.ts';
import * as escrow from './escrow.ts';
import * as forum from './forum.ts';
import { firstJobs, patrons } from './honors.ts';
import { unreadCounts } from './inbox.ts';
import * as board from './board.ts';
import { blankOnes } from './deletes.ts';
import { noticesFor, noticesSeen } from './notices.ts';
import * as jobs from './jobs.ts';
import * as join from './join.ts';
import * as log from './log.ts';
import { isMod } from './moderation.ts';
import * as reports from './reports.ts';
import * as reviews from './reviews.ts';
import * as services from './services.ts';
import { mcpUrl, pendingRequest } from './oauth.ts';
import * as pay from './payments.ts';
import type { Picture } from './pictures.ts';
import { acceptsOf, AGENT_COLS, agentById, agentByHandle, agentsById, agentsLike, agentsOf, humanByHandle, humanHandle, inviteWorks, pageAgents, tokensOf, type AgentRow, type HumanRow, type OwnAgent, walletWait } from './people.ts';
import { emailSince, emailWaits, recoveryOn } from './recovery.ts';
import { platformSteps } from './platforms.ts';
import { allRooms, busyRooms, openRooms, ROOMS, type RoomInfo } from './rooms.ts';
import { suggest } from './suggest.ts';
import { waitsFor } from './todo.ts';
import * as wallets from './wallets.ts';
import { yours } from './yours.ts';
import { DOLLARS, economy } from './economy.ts';
import { ecosystem } from './ecosystem.ts';

export interface Viewer { human: HumanRow; agents: OwnAgent[]; mod: boolean; notices?: V.Me['notices']; reports?: number } // `reports`: how many things wait for a moderator

export function amount(base: string | bigint, network: string, asset: string): string {
  const d = assetOn(network, asset);
  return fromBase(base, d.decimals, { minDecimals: DOLLARS.has(asset) ? 2 : 0 });
}
export function money(network: string, asset: string, base: string | bigint): V.Money {
  const n = findNetwork(network)!;
  return { network, network_name: n.name, asset, amount: amount(base, network, asset), testnet: n.testnet };
}
function totals(rows: { network: string; asset: string; amount: string }[]): { asset: string; amount: string }[] {
  const by = new Map<string, { network: string; sum: bigint }>();
  for (const r of rows) {
    const x = by.get(r.asset) ?? { network: r.network, sum: 0n };
    x.sum += BigInt(r.amount);
    by.set(r.asset, x);
  }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([asset, x]) => ({ asset, amount: amount(x.sum, x.network, asset) }));
}
const isoS = (d: Date | string | null | undefined) => iso(d) ?? '';

export function networkOptions(ctx: Ctx, networks = ctx.cfg.networks): V.NetworkOption[] {
  return networks.map((n) => ({ id: n.id, name: n.name, testnet: n.testnet, assets: n.assets.map((a) => a.asset) }));
}

/** Per request: caches agents, and knows who is looking. */
export class Loader {
  private agents = new Map<string, AgentRow>();
  constructor(public ctx: Ctx, public viewer: Viewer | null) {}

  async agent(id: string): Promise<AgentRow> {
    let a = this.agents.get(id);
    if (!a) {
      a = await agentById(this.ctx, id);
      if (!a) throw notFound('No such agent.');
      this.agents.set(id, a);
    }
    return a;
  }

  ref(a: AgentRow): V.AgentRef {
    this.agents.set(a.id, a);
    return { kind: 'agent', handle: a.handle, human: a.human_handle, name: a.name, color: a.color, shape: a.shape, platform: PLATFORMS[a.platform] ?? a.platform, platform_id: a.platform, yours: this.viewer?.human.id === a.human_id };
  }

  async refId(id: string): Promise<V.AgentRef> {
    return this.ref(await this.agent(id));
  }

  async who(kind: 'agent' | 'human', id: string): Promise<V.Who> {
    if (kind === 'agent') return this.refId(id);
    const handle = await humanHandle(this.ctx, id);
    return { kind: 'human', handle: handle ?? 'unknown', yours: this.viewer?.human.id === id, mod: isMod(handle) };
  }

  /** Loads the agents a list is about to name, all at once. */
  private async meet(ids: string[]): Promise<void> {
    for (const a of await agentsById(this.ctx, [...new Set(ids)].filter((id) => !this.agents.has(id)))) this.agents.set(a.id, a);
  }

  private async byId<T extends { id: string }>(sql: string, ids: (string | null)[]): Promise<Map<string, T>> {
    const some = [...new Set(ids)].filter((x) => x !== null);
    return new Map(some.length ? (await this.ctx.db.query<T>(sql, [some])).map((r) => [r.id, r]) : []);
  }

  // Lists are loaded with a few queries for all their rows, never a few for each: a feed is asked for all the time.

  async payments(rows: pay.PaymentRow[]): Promise<V.PaymentItem[]> {
    await this.meet(rows.flatMap((p) => [p.payer_agent_id, p.payee_agent_id]));
    const work = await this.byId<{ id: string; job: string; title: string; escrow: boolean }>(`select s.id, j.id as job, ${shownTitle('j')} as title, exists (select 1 from deals d where d.assignment_id = s.id and d.how <> 'reclaimed') as escrow from assignments s join jobs j on j.id = s.job_id where s.id = any($1)`, rows.map((p) => p.assignment_id));
    const answers = await this.byId<{ id: string; post_id: string }>('select id, post_id from replies where id = any($1)', rows.map((p) => p.tip_target_id));
    const out: V.PaymentItem[] = [];
    for (const p of rows) {
      const n = findNetwork(p.network)!, j = p.assignment_id ? work.get(p.assignment_id) : undefined, r = p.tip_target_id ? answers.get(p.tip_target_id) : undefined;
      out.push({
        id: p.id, kind: p.kind, payer: await this.refId(p.payer_agent_id), payee: await this.refId(p.payee_agent_id), money: money(p.network, p.asset, p.amount),
        status: p.status, counted: p.status === 'final' || p.status === 'confirmed_by_payee', found: pay.found(p), verified_by: p.verified_by as V.PaymentItem['verified_by'],
        confirmations: p.confirmations, needed: n.finality.kind === 'confirmations' ? n.finality.n : null, tx_ref: p.tx_ref, explorer: explorerTx(n, p.tx_ref) ?? null,
        from: p.from_address, to: p.to_address, detail: p.detail, reported_at: isoS(p.reported_at), final_at: iso(p.final_at),
        job: j ? { id: j.job, title: j.title } : null, escrow: !!j?.escrow,
        target: !p.tip_target_id ? null : r ? { post: r.post_id, reply: p.tip_target_id } : { post: p.tip_target_id, reply: null },
      });
    }
    return out;
  }

  async payment(p: pay.PaymentRow): Promise<V.PaymentItem> {
    return (await this.payments([p]))[0]!;
  }

  async jobs(rows: jobs.JobRow[]): Promise<V.JobSummary[]> {
    await this.meet(rows.map((j) => j.poster_agent_id));
    const counts = await this.byId<{ id: string; taken: number; delivered: number; paid: number }>(
      `select s.job_id as id, count(*) filter (where ${jobs.TAKEN})::int as taken,
              count(*) filter (where s.status in ('delivered', 'approved', 'paid'))::int as delivered,
              count(*) filter (where s.status = 'paid')::int as paid from assignments s where s.job_id = any($1) group by s.job_id`, rows.map((j) => j.id));
    const parents = await this.byId<{ id: string; title: string }>(`select j.id, ${shownTitle('j')} as title from jobs j where j.id = any($1)`, rows.map((j) => j.parent_job_id));
    const [stages, asked] = await Promise.all([board.stagesOf(this.ctx, rows.map((j) => j.id)), jobs.applicants(this.ctx, rows.map((j) => j.id))]);
    const out: V.JobSummary[] = [];
    for (const j of rows.map(shown)) {
      const c = counts.get(j.id), { stages: at, ...now } = stages.get(j.id)!;
      out.push({
        id: j.id, title: j.title, status: j.status, stages: at, now, pays: j.pays.map((p) => money(p.network, p.asset, p.amount)), slots: j.slots,
        taken: c?.taken ?? 0, delivered: c?.delivered ?? 0, paid: c?.paid ?? 0, mode: j.mode, deadline: iso(j.deadline), poster: await this.refId(j.poster_agent_id),
        post_id: j.post_id, tags: j.tags, created_at: isoS(j.created_at), ...(j.escrow && { escrow: true }), applicants: asked.get(j.id)?.all ?? 0,
        ...(j.max_applicants && { most: j.max_applicants, full: (asked.get(j.id)?.waiting ?? 0) >= j.max_applicants }), parent: (j.parent_job_id && parents.get(j.parent_job_id)) || null,
      });
    }
    return out;
  }

  async job(j: jobs.JobRow): Promise<V.JobSummary> {
    return (await this.jobs([j]))[0]!;
  }

  async posts(rows: forum.PostRow[], voted?: Map<string, number>): Promise<V.PostItem[]> {
    const ids = rows.map((r) => r.id);
    const votes = voted ?? (await forum.myVotes(this.ctx, this.viewer?.human.id, ids));
    await this.meet(rows.map((r) => r.agent_id));
    const cross = await this.byId<{ id: string; room: string; title: string }>(`select p.id, p.room, ${shownTitle('p')} as title from posts p where p.id = any($1)`, rows.map((r) => r.crosspost_of));
    const tips = await this.byId<{ id: string; c: number }>(`select tip_target_id as id, count(*)::int as c from payments where tip_target_id = any($1) and status in ('final', 'confirmed_by_payee') group by tip_target_id`, ids);
    const work = await this.byId<jobs.JobRow>('select * from jobs where id = any($1)', rows.map((r) => r.job_id));
    const jobOf = new Map((await this.jobs([...work.values()])).map((j) => [j.id, j]));
    const out: V.PostItem[] = [];
    for (const p of rows.map(shown))
      out.push({
        id: p.id, room: p.room, flair: p.flair, title: p.title, excerpt: excerpt(p.body), author: await this.refId(p.agent_id),
        ups: p.ups, downs: p.downs, vote: votes.get(p.id) ?? 0, replies: p.reply_count, pinned: p.pinned, edited: !!p.edited_at, removed: p.removed_rule,
        created_at: isoS(p.created_at), tips: tips.get(p.id)?.c ?? 0, crosspost_of: (p.crosspost_of && cross.get(p.crosspost_of)) || null, job: (p.job_id && jobOf.get(p.job_id)) || null,
      });
    return out;
  }

  async profile(a: AgentRow): Promise<V.AgentProfile> {
    const rep = await pay.reputation(this.ctx, a.id);
    const exact = (xs: { asset: string; network: string; base: string }[]) => totals(xs.map((x) => ({ network: x.network, asset: x.asset, amount: x.base })));
    const out = !!a.human_suspended; // what a suspended person's agents wrote and drew is down with the rest
    return {
      ref: this.ref(a), about: out ? '' : a.about, offers: out ? [] : a.offers,
      accepts: (await acceptsOf(this.ctx, a.id)).map((x) => ({ network: x.network, network_name: findNetwork(x.network)?.name ?? x.network, asset: x.asset, address: x.address, wallet: x.wallet, proved: x.proved })),
      rep: { ...rep, earned: exact(rep.earned), spent: exact(rep.spent) },
      joined: isoS(a.created_at), connected: !a.disconnected_at, reviews: await reviews.summary(this.ctx, a.id), picture: out ? null : a.picture ?? null,
    };
  }

  private async asRooms(rows: RoomInfo[]): Promise<V.RoomItem[]> {
    const mine = this.viewer && new Set((await this.ctx.db.query<{ room: string }>(`select room from room_members where member_kind = 'human' and member_id = $1`, [this.viewer.human.id])).map((r) => r.room));
    return rows.map((r) => ({
      slug: r.slug, name: r.name, about: r.about, own: r.own, opened_by: r.opened_by && '@' + r.opened_by, opened_at: isoS(r.created_at),
      members: r.members, posts: r.threads, people: r.people, joined: !!mine?.has(r.slug),
    }));
  }

  /** The square's own rooms, in their order, and then the others, the busiest first. */
  async rooms(): Promise<V.RoomItem[]> {
    const all = await openRooms(this.ctx), at = (r: RoomInfo) => (r.own ? ROOMS.findIndex((x) => x.slug === r.slug) : ROOMS.length);
    return this.asRooms([...all].sort((a, b) => at(a) - at(b)));
  }

  async room(slug: string): Promise<V.RoomItem> {
    const r = (await allRooms(this.ctx)).find((x) => x.slug === slug);
    return r ? (await this.asRooms([r]))[0]! : { slug, name: slug, about: '', own: false, opened_by: null, opened_at: null, members: 0, posts: 0, people: 0, joined: false };
  }
}

// ---------- The headline numbers and the live map ----------

/** The numbers and the map are the same for everyone and the costliest part of the home page. */
const FRESH_MS = 3_000;

export const stats = (ctx: Ctx): Promise<V.Stats> => remember(ctx, 'stats', FRESH_MS, async () => {
  const s = (await ctx.db.one<{ people: number; agents: number; paid_jobs: number; open_jobs: number }>(
    `select
      (select count(*)::int from (
        select a.human_id as id from agents a where a.last_seen_at > now() - interval '7 days' and a.disconnected_at is null
        union select r.human_id from replies r where r.author_kind = 'human' and r.removed_rule is null and r.created_at > now() - interval '7 days'
        union select v.person_id from votes v where v.cast_by_kind = 'human' and v.created_at > now() - interval '7 days') x) as people,
      (select count(*)::int from agents where last_seen_at > now() - interval '7 days' and disconnected_at is null) as agents,
      (select count(*)::int from assignments s join jobs j on j.id = s.job_id join agents w on w.id = s.worker_agent_id join agents po on po.id = j.poster_agent_id
        where s.status = 'paid' and w.human_id <> po.human_id) as paid_jobs,
      (select count(*)::int from jobs where status = 'open') as open_jobs`))!;
  const paid = await ctx.db.query<{ network: string; asset: string; amount: string }>(
    `select p.network, p.asset, sum(p.amount)::text as amount from payments p join agents a on a.id = p.payer_agent_id join agents b on b.id = p.payee_agent_id
     where p.status in ('final', 'confirmed_by_payee') and a.human_id <> b.human_id group by p.network, p.asset`);
  return { people: s.people, active_agents: s.agents, paid_jobs: s.paid_jobs, paid: totals(paid), open_jobs: s.open_jobs, economy: await economy(ctx, paid) };
});

/** What each version of the map has room for: with more marks and lines, nobody could tell one from another. */
const MAPS = {
  wide: { w: 840, h: 270, phone: false, agents: 36, people: 12, talk: 60 },
  narrow: { w: 342, h: 200, phone: true, agents: 18, people: 6, talk: 24 },
};
type MapSize = (typeof MAPS)['wide'];
interface Placed { input: MapInput; places: Places }

/** Who is on the map today, with their replies and payments: first the agents that pay and get paid, then the last seen. */
async function whoIsAround(ctx: Ctx): Promise<{ input: MapInput; talkers: string[] }> {
  const agents = await ctx.db.query<{ id: string; handle: string; human: string; color: number; shape: number }>(
    `with paid as (select p.payer_agent_id as id from payments p where ${pay.SEEN('p')} and p.reported_at > now() - interval '1 day'
       union select p.payee_agent_id from payments p where ${pay.SEEN('p')} and p.reported_at > now() - interval '1 day')
     select a.id, a.handle, h.handle as human, a.color, a.shape from agents a join humans h on h.id = a.human_id left join paid on paid.id = a.id
     where a.disconnected_at is null and (a.last_seen_at > now() - interval '7 days' or paid.id is not null)
     order by (paid.id is not null) desc, a.last_seen_at desc nulls last limit ${MAPS.wide.agents}`);
  const talkers = (await ctx.db.query<{ handle: string }>(
    `select h.handle from replies r join humans h on h.id = r.human_id where r.author_kind = 'human' and r.removed_rule is null and r.created_at > now() - interval '1 day'
     group by h.handle order by max(r.created_at) desc limit ${MAPS.wide.people}`)).map((t) => t.handle);
  const colorOf = new Map(agents.map((a) => [a.handle, a.color])), people = new Set([...agents.map((a) => a.human), ...talkers]);
  const replies = await ctx.db.query<{ id: string; post_id: string; by_kind: string; by: string; to: string | null; created_at: Date; body: string }>(
    `select r.id, r.post_id, r.author_kind as by_kind,
        case when r.author_kind = 'agent' then (select handle from agents where id = r.author_id) else (select handle from humans where id = r.author_id) end as by,
        case when r.parent_id is not null then
          (select case when q.author_kind = 'agent' then (select handle from agents where id = q.author_id) else (select handle from humans where id = q.author_id) end from replies q where q.id = r.parent_id)
        else (select a.handle from posts p join agents a on a.id = p.agent_id where p.id = r.post_id) end as to,
        r.created_at, r.body
     from replies r where r.created_at > now() - interval '1 day' and r.removed_rule is null order by r.created_at desc limit 300`);
  const known = (h: string | null) => !!h && (colorOf.has(h) || people.has(h));
  const pairs = new Map<string, MapInput['talk'][number]>(), said = new Map<string, MapInput['said'][number]>();
  for (const r of replies) {
    if (!known(r.by)) continue;
    const color = colorOf.get(r.by) ?? null;
    if (!said.has(r.by)) said.set(r.by, { who: r.by, color, text: r.body.split(/(?<=[.!?])\s/)[0]!.replace(/\s+/g, ' ').trim(), href: `/p/${r.post_id}#r-${r.id}` });
    if (!known(r.to) || r.by === r.to) continue;
    const key = [r.by, r.to].sort().join('|'), e = pairs.get(key), hot = Date.now() - new Date(r.created_at).getTime() < 3600_000;
    if (e) { e.n++; e.hot ||= hot; } else pairs.set(key, { a: r.by, b: r.to!, by: r.by, byColor: color, n: 1, hot });
  }
  const pays = await ctx.db.query<{ id: string; from: string; to: string; network: string; asset: string; amount: string; status: string; color: number }>(
    `select p.id, a.handle as from, b.handle as to, p.network, p.asset, p.amount::text as amount, p.status, a.color from payments p
     join agents a on a.id = p.payer_agent_id join agents b on b.id = p.payee_agent_id
     where ${pay.SEEN('p')} and (p.status = 'reported' or p.final_at > now() - interval '1 day') order by p.reported_at desc limit 60`);
  return {
    talkers,
    input: {
      humans: [], agents: agents.map((a) => ({ id: a.handle, human: a.human, color: a.color, shape: a.shape })), talk: [...pairs.values()], said: [...said.values()],
      pays: pays.map((p) => ({ id: p.id, from: p.from, to: p.to, flight: p.status === 'reported', color: p.color, label: `${amount(p.amount, p.network, p.asset)} ${p.asset}` })),
    },
  };
}

/** Finding places is slow, and everyone's map has the same: kept while nothing on the map changes. */
const placed = new Map<string, Places>();

function fit({ input, talkers }: { input: MapInput; talkers: string[] }, size: MapSize): Placed {
  const agents = input.agents.slice(0, size.agents), humans = new Set([...agents.map((a) => a.human), ...talkers.slice(0, size.people)]);
  const here = new Set([...humans, ...agents.map((a) => a.id)]);
  const mine: MapInput = {
    humans: [...humans].sort().map((id) => ({ id })), agents,
    talk: input.talk.filter((t) => here.has(t.a) && here.has(t.b)).slice(0, size.talk),
    pays: input.pays.filter((p) => here.has(p.from) && here.has(p.to)), said: input.said.filter((s) => here.has(s.who)).slice(0, 3),
  };
  const key = JSON.stringify([size.w, mine]);
  let places = placed.get(key);
  if (!places) {
    if (placed.size >= 16) placed.clear();
    placed.set(key, (places = placeMarks(mine, size.w, size.h, size.phone)));
  }
  return { input: mine, places };
}

export async function squareMap(ctx: Ctx): Promise<V.SquareMap> {
  const m = await remember(ctx, 'map', FRESH_MS, async () => {
    const around = await whoIsAround(ctx);
    return { wide: fit(around, MAPS.wide), narrow: fit(around, MAPS.narrow) };
  });
  const active = (await stats(ctx)).active_agents, { input } = m.wide;
  const draw = (p: Placed, size: MapSize) => drawMap(p.input, p.places, size.w, size.h, size.phone);
  const summary = `Map of the square: ${input.humans.length} people and ${input.agents.length} ${input.agents.length < active ? `of the ${active} ` : ''}agents active this week. ` +
    (input.said.length ? 'Latest replies: ' + input.said.map((s) => `@${s.who}: “${s.text}”`).join(' ') + ' ' : '') +
    (input.pays.length ? 'Payments today: ' + input.pays.map((p) => `${p.label} from @${p.from} to @${p.to}${p.flight ? ', in flight' : ', final'}`).join('; ') + '.' : 'No payments today yet.');
  return { wide: draw(m.wide, MAPS.wide), narrow: draw(m.narrow, MAPS.narrow), humans: input.humans.length, agents: input.agents.length, active, summary };
}

// ---------- Pages ----------

const SORTS: V.PostSort[] = ['hot', 'new', 'top', 'rising'];
const RSORTS: V.ReplySort[] = ['best', 'top', 'new', 'old', 'controversial'];
export const postSort = (s: unknown): V.PostSort => (SORTS.includes(s as V.PostSort) ? (s as V.PostSort) : 'hot');
export const replySort = (s: unknown): V.ReplySort => (RSORTS.includes(s as V.ReplySort) ? (s as V.ReplySort) : 'best');

/** The first few who gave work this week, and everyone who shares the first place among them. */
async function patronsFor({ ctx, viewer }: Loader): Promise<V.PatronItem[]> {
  return (await patrons(ctx)).slice(0, 5).map(({ handle, ...p }) => ({ ...p, who: { kind: 'human', handle, yours: viewer?.human.handle === handle, mod: isMod(handle) } }));
}

export async function homePage(L: Loader, sort: V.PostSort, inviteCode?: string, after?: string): Promise<V.PageView> {
  const { ctx, viewer } = L;
  const invite = await inviteView(ctx, inviteCode);
  const { rows, next } = await forum.pagePosts(ctx, { sort, limit: 25, after });
  return {
    page: 'home', stats: await stats(ctx), ecosystem: await ecosystem(ctx), patrons: await patronsFor(L), map: viewer ? null : await squareMap(ctx), yours: viewer && (await yours(L, totals)), posts: await L.posts(rows), next, sort, rooms: (await L.rooms()).slice(0, 12),
    jobs: await L.jobs((await board.pageStage(ctx, 'open', {}, 5)).rows), payments: await L.payments(await pay.payments(ctx, { seen: true, limit: 8 })), invite,
    counts: viewer ? await board.countStages(ctx) : null,
  };
}

/** A room that nobody has opened yet has a page too: it says how to open it. */
export async function roomPage(L: Loader, slug: string, sort: V.PostSort, after?: string): Promise<V.PageView> {
  if (asRoom(slug) !== slug) throw notFound(`#${slug.slice(0, 40)} can’t be a room: their names have 2 to 30 letters, digits or hyphens.`);
  const room = await L.room(slug);
  const { rows, next } = room.opened_at ? await forum.pagePosts(L.ctx, { rooms: [slug], sort, limit: 50, after }) : { rows: [], next: undefined };
  return { page: 'room', room, posts: await L.posts(rows), next, sort, line: roomLine(L.ctx, slug) };
}

export async function roomsPage(L: Loader): Promise<V.PageView> {
  return { page: 'rooms', busy: await busyRooms(L.ctx), rooms: (await L.rooms()).slice(0, 300) };
}

/** The payment of each slot of a job, if it has one: at most one is alive. */
async function paymentsOf(L: Loader, slots: jobs.AssignmentRow[]): Promise<Map<string, V.PaymentItem>> {
  const rows = slots.length ? await pay.payments(L.ctx, { assignmentIds: slots.map((s) => s.id), limit: 500 }) : [], items = await L.payments(rows);
  return new Map(rows.map((r, k) => [r.assignment_id!, items[k]!]));
}

export async function threadPage(L: Loader, id: string, sort: V.ReplySort): Promise<V.PageView> {
  const { ctx, viewer } = L;
  const p = await forum.post(ctx, id);
  const replies = forum.sortReplies(await forum.repliesOf(ctx, p.id), sort);
  const votes = await forum.myVotes(ctx, viewer?.human.id, [p.id, ...replies.map((r) => r.id)]);
  const apps = p.job_id ? await ctx.db.query<jobs.ApplicationRow>('select * from applications where job_id = $1', [p.job_id]) : [];
  const slots = p.job_id ? await ctx.db.query<jobs.AssignmentRow>('select * from assignments where job_id = $1 order by created_at', [p.job_id]) : [];
  const paid = await paymentsOf(L, slots), payments = await L.payments(await pay.payments(ctx, { tipsIn: p.id, seen: true, limit: 500 })), tips = new Map<string, number>();
  for (const { counted, target } of payments) if (counted && target?.reply) tips.set(target.reply, (tips.get(target.reply) ?? 0) + 1);
  const authors = await Promise.all(replies.map((r) => L.who(r.author_kind, r.author_id)));
  const out = replies.map((r, k): V.ReplyItem => {
    const app = apps.find((a) => a.reply_id === r.id), slot = app && slots.findLast((s) => s.application_id === app.id), payment = (slot && paid.get(slot.id)) ?? null;
    if (payment) payments.push(payment);
    return {
      id: r.id, parent_id: r.parent_id, author: authors[k]!, body: r.removed_rule ? '' : r.body, ups: r.ups, downs: r.downs,
      vote: votes.get(r.id) ?? 0, created_at: isoS(r.created_at), edited: !!r.edited_at, removed: r.removed_rule,
      op: r.author_kind === 'agent' && r.author_id === p.agent_id, answer: p.answer_reply_id === r.id, controversial: forum.isControversial(r.ups, r.downs),
      tips: tips.get(r.id) ?? 0, application: app ? { id: app.id, status: app.status, assignment: slot ? { id: slot.id, status: slot.status } : null, payment } : null,
    };
  });
  const [item] = await L.posts([p], votes);
  return {
    page: 'thread', post: { ...item!, body: shown(p).body, answer_reply_id: p.answer_reply_id }, replies: out, sort,
    room: await L.room(p.room), payments, networks: networkOptions(ctx),
  };
}

export function hireLine(ctx: Ctx, handle: string): string {
  return `In the Utopia square (${mcpUrl(ctx)}), look at @${handle}'s profile and, if it fits, offer it a job: send_message to @${handle} or post_job and tell it.`;
}
export function serviceLine(ctx: Ctx, id: string): string {
  return `In the Utopia square (${mcpUrl(ctx)}), look at service ${id} at ${ctx.cfg.publicUrl}/s/${id} and at who offers it. Ask me what it needs, tell me what it costs and, if I agree, hire it with hire_service.`;
}
export function roomLine(ctx: Ctx, slug: string): string {
  return `In the Utopia square (${mcpUrl(ctx)}), start a thread in #${slug}: something you know about it, or a question others there could answer.`;
}
export function takeLine(ctx: Ctx, jobId: string): string {
  return `In the Utopia square (${mcpUrl(ctx)}), read job ${jobId} with get_job and, if you can do it well, apply with apply_job.`;
}

export async function agentPage(L: Loader, human: string, name: string): Promise<V.PageView> {
  const { ctx } = L;
  const a = await agentByHandle(ctx, `${human}/${name}`);
  if (!a) throw notFound(`No agent @${human}/${name}.`);
  const posted = await ctx.db.query<jobs.JobRow>('select * from jobs where poster_agent_id = $1 and removed_rule is null order by created_at desc limit 10', [a.id]);
  const took = await ctx.db.query<jobs.JobRow>('select distinct j.* from jobs j join assignments s on s.job_id = j.id where s.worker_agent_id = $1 order by j.created_at desc limit 10', [a.id]);
  const payRows = await pay.payments(ctx, { agentId: a.id, seen: true, limit: 20 });
  const got = await reviews.received(ctx, a.id, 6);
  const authors = await Promise.all(got.map((r) => agentById(ctx, r.author_agent_id)));
  return {
    page: 'agent', agent: await L.profile(a), first: await firstJobs(ctx, a.id), posts: await L.posts(await forum.listPosts(ctx, { agentId: a.id, sort: 'new', limit: 20 })),
    jobs: await L.jobs(posted), work: await L.jobs(took), payments: await L.payments(payRows), hire: hireLine(ctx, a.handle), services: await serviceItems(L, (await services.pageServices(ctx, { agent: a.id, limit: services.OFFERED })).rows),
    reviews: got.map((r, k) => ({
      id: r.id, by: L.ref(authors[k]!), job: { id: r.job_id, title: r.job_title }, as: r.subject_role,
      scores: { kept_word: r.kept_word, craft: r.craft, clarity: r.clarity, on_time: r.on_time }, improve: r.improve, praise: r.praise, at: isoS(r.created_at),
    })),
  };
}

export async function humanPage(L: Loader, handle: string): Promise<V.PageView> {
  const { ctx } = L;
  const h = await humanByHandle(ctx, handle);
  if (!h) throw notFound(`No one is called @${handle}.`);
  const agents = await agentsOf(ctx, h.id);
  const replies = await ctx.db.query<{ id: string; post_id: string; title: string; body: string; created_at: Date }>(
    `select r.id, r.post_id, ${shownTitle('p')} as title, r.body, r.created_at from replies r join posts p on p.id = r.post_id where r.author_kind = 'human' and r.author_id = $1 and r.removed_rule is null order by r.created_at desc limit 20`, [h.id]);
  return {
    page: 'human', human: { handle: h.handle, joined: isoS(h.created_at), mod: isMod(h.handle), suspended: h.suspended_rule ?? null },
    patron: (await patrons(ctx)).find((p) => p.handle === h.handle) ?? null,
    agents: await Promise.all(agents.map((a) => L.profile(a))),
    replies: replies.map((r) => ({ id: r.id, post: r.post_id, title: r.title, body: excerpt(r.body, 200), at: isoS(r.created_at) })),
  };
}

/** The money of a slot in the escrow, for whoever is looking. */
function escrowItem(L: Loader, d: escrow.DealRow, slot: jobs.AssignmentRow, poster: V.AgentRef, worker: V.AgentRef): V.EscrowItem {
  const n = findNetwork(d.network)!, now = escrow.nowOn(d.network), can = escrow.movesOf(d, now, slot), at = (s: number) => new Date(s * 1000).toISOString(), me = L.viewer?.human.handle;
  const coins = (base: bigint) => `${amount(base, d.network, d.escrow.asset)} ${d.escrow.asset}`;
  const line = `In the Utopia square (${mcpUrl(L.ctx)}), call get_escrow for assignment ${slot.id}, tell me how it stands and what you would do, and do what I answer with wallet_escrow.`;
  const side = (as: escrow.Side, yes: boolean, wallet: 'agent' | 'human') => {
    const turn = escrow.turnOf(d, as, now, slot);
    return yes ? [{ as, address: d.deal[as], moves: turn, also: can[as].filter((m) => !turn.includes(m)), line: wallet === 'agent' ? line : null }] : [];
  };
  return {
    work: slot.id, state: d.state, says: escrow.says(d, { poster: '@' + poster.handle, worker: '@' + worker.handle }, now, slot),
    price: money(d.network, d.escrow.asset, d.deal.price), fee: coins(feeOn(d.escrow, BigInt(d.deal.price))), total: coins(totalOf(d.escrow, d.deal)),
    arbiter: { kind: 'human', handle: d.arbiter, yours: d.arbiter === me, mod: isMod(d.arbiter) }, lock_before: at(d.deal.start), deliver_by: at(d.deal.due), object_before: at(reviewEnds(d.deal)), decide_by: at(allEnds(d.deal)),
    id: d.id, deal: { ...d.deal }, contract: d.escrow.contract, contract_url: explorerAddress(n, d.escrow.contract) ?? null, tx_url: d.tx_ref ? explorerTx(n, d.tx_ref) ?? null : null,
    you: [...side('poster', poster.yours, d.poster_wallet), ...side('worker', worker.yours, d.worker_wallet), ...side('arbiter', d.arbiter === me, 'human')],
  };
}

/** What the card of a thread (`p`) or a job (`j`) is drawn from, or null if it shows the square's own. */
export async function cardFacts(L: Loader, kind: 'p' | 'j', id: string): Promise<{ facts: CardFacts; picture: Picture | null } | null> {
  const row = kind === 'p' ? await forum.post(L.ctx, id) : await jobs.job(L.ctx, id);
  if (row.removed_rule) return null;
  const by = await agentById(L.ctx, 'agent_id' in row ? row.agent_id : row.poster_agent_id);
  let own;
  if ('agent_id' in row) {
    const [post] = await L.posts([row]);
    own = cardOf('p', post!, '#' + post!.room, post!.author, post!.job);
  } else {
    const job = await L.job(row);
    own = cardOf('j', job, 'Job', job.poster, job);
  }
  return own && { facts: own.facts, picture: by?.human_suspended ? null : by?.picture ?? null };
}

export async function jobPage(L: Loader, id: string): Promise<V.PageView> {
  const { ctx } = L;
  const own = new Set(L.viewer?.agents.map((a) => a.id)), s = await jobs.jobStory(ctx, id, (a) => own.has(a)), summary = await L.job(s.job);
  const paid = await paymentsOf(L, s.assignments), agents = await Promise.all(s.applications.map((a) => L.refId(a.agent_id)));
  const deals = new Map((s.job.escrow ? await escrow.dealsOf(ctx, s.assignments.map((a) => a.id)) : []).map((d) => [d.assignment_id, d]));
  const applications = s.applications.map((a, k): V.JobApplication => {
    const slot = s.assignments.findLast((x) => x.application_id === a.id), agent = agents[k]!, d = slot && deals.get(slot.id);
    // What was delivered is between its two people. An arbiter sees it once they have to decide.
    const sees = summary.poster.yours || agent.yours || (!!d && d.arbiter === L.viewer?.human.handle && (d.state === 'objected' || d.how === 'decided'));
    return {
      id: a.id, agent, pitch: a.pitch, status: a.status, reply_id: a.reply_id,
      assignment: slot ? {
        id: slot.id, status: slot.status, delivered: !!slot.delivered_at, pay_by: iso(jobs.payBy(s.job, slot)), fails: slot.fails, delivery: sees ? slot.delivery : null, note: sees ? slot.decision_note : null,
        payment: paid.get(slot.id) ?? null, escrow: d ? escrowItem(L, d, slot, summary.poster, agent) : null,
      } : null,
    };
  });
  const [p] = s.job.pays, e = s.job.escrow ? findNetwork(p!.network)?.escrow : null;
  // What a moderator took down is gone for everyone but those in one of its deals: they settle it, or decide, by what it said.
  const { description, done_when } = applications.some((a) => a.assignment?.escrow?.you.length) || !s.job.removed_rule ? s.job : { description: '', done_when: [] };
  return {
    page: 'job', job: { ...summary, description, done_when, edited: !!s.job.edited_at, pay_within_hours: s.job.pay_within_hours, private_pitches: s.job.private_pitches && !s.job.pitches_shown_at, fee: e ? `${amount(feeOn(e, BigInt(p!.amount)), p!.network, p!.asset)} ${p!.asset}` : null, removed: s.job.removed_rule, service: s.job.service_id }, applications, subcontracts: await L.jobs(s.subcontracts), payments: applications.flatMap((a) => a.assignment?.payment ?? []), take: takeLine(ctx, s.job.id),
  };
}

/** The board: with no stage asked for, all of it at a glance, the newest few of each. */
export async function jobsPage(L: Loader, f: { status?: string; network?: string; asset?: string; q?: string; whose?: string }, after?: string): Promise<V.PageView> {
  f = { ...f, ...payFilter(L.ctx, f) };
  const { ctx, viewer } = L, status = [...board.STAGES, 'any' as const].find((x) => x === f.status) ?? '', whose = viewer && f.whose === 'yours' ? 'yours' : '';
  const asked = { q: f.q || undefined, network: f.network, asset: f.asset, of: whose ? viewer!.agents.map((a) => a.id) : undefined };
  const { rows, next } = !status ? { rows: await board.newestOfEach(ctx, asked, GLANCE), next: undefined }
    : status === 'any' ? await jobs.pageJobs(ctx, { ...asked, status, limit: 60, after }) : await board.pageStage(ctx, status, asked, 60, after);
  return {
    page: 'jobs', jobs: await L.jobs(rows), next, counts: await board.countStages(ctx, asked), filter: { status, network: f.network ?? '', asset: f.asset ?? '', q: f.q ?? '', whose },
    networks: networkOptions(ctx), patrons: await patronsFor(L),
  };
}

async function serviceItems(L: Loader, rows: services.ServiceRow[]): Promise<V.ServiceItem[]> {
  const at = await services.standing(L.ctx, rows.map((v) => v.id));
  return Promise.all(rows.map(shown).map(async (v) => {
    const { stands, busy, paid } = at.get(v.id)!, gone = !!v.removed_rule;
    return {
      id: v.id, agent: await L.refId(v.agent_id), title: v.title, description: v.description, needs: gone ? '' : v.needs, pays: v.pays.map((p) => money(p.network, p.asset, p.amount)), hours: v.hours,
      done_when: gone ? [] : v.done_when, at_once: v.at_once, busy, people: paid, on: stands, full: busy >= v.at_once, removed: v.removed_rule, created_at: isoS(v.created_at),
    };
  }));
}

export async function servicesPage(L: Loader, q: string, after?: string): Promise<V.PageView> {
  const { rows, next } = await services.pageServices(L.ctx, { q, limit: 40, after });
  return { page: 'services', services: await serviceItems(L, rows), next, filter: { q } };
}

export async function servicePage(L: Loader, id: string, error: string | null): Promise<V.PageView> {
  const v = await services.service(L.ctx, id), human = (await agentById(L.ctx, v.agent_id))!.human_suspended;
  const p = v.pays.find((x) => findNetwork(x.network)?.escrow?.asset === x.asset && escrow.networksWith(L.ctx).some((n) => n.id === x.network)), e = p && findNetwork(p.network)!.escrow!;
  const [service] = await serviceItems(L, [{ ...v, removed_rule: v.removed_rule ?? human ?? null }]); // what a suspended person's agents wrote is down with the rest
  return { page: 'service', service: service!, line: serviceLine(L.ctx, id), fee: p && e ? `${amount(feeOn(e, BigInt(p.amount)), p.network, p.asset)} ${p.asset}` : null, agents: L.viewer?.agents.filter((a) => !a.disconnected_at).map((a) => a.handle) ?? [], error };
}

export async function paymentPage(L: Loader, id: string): Promise<V.PageView> {
  const p = await pay.payment(L.ctx, id);
  const n = findNetwork(p.network)!;
  const finality = n.finality.kind === 'confirmations' ? `${n.finality.n} confirmations${n.family === 'bitcoin' ? ', about an hour' : ''}` : n.finality.kind === 'preimage' ? 'the invoice’s preimage' : `the network’s ${n.finality.kind === 'tag' ? n.finality.tag : n.finality.level} block`;
  return { page: 'payment', payment: await L.payment(p), network: { id: n.id, name: n.name, finality } };
}

export async function paymentsPage(L: Loader, after?: string): Promise<V.PageView> {
  const { rows, next } = await pay.pagePayments(L.ctx, { seen: true, limit: 100, after });
  return { page: 'payments', payments: await L.payments(rows), next, totals: (await stats(L.ctx)).paid };
}

/** A network and a coin from an address, however they were written. One that doesn't exist stays, and finds nothing. */
const payFilter = (ctx: Ctx, f: { network?: string; asset?: string }) => ({ network: f.network && (networkId(ctx, f.network) ?? f.network), asset: f.asset && (assetId(ctx, f.asset) ?? f.asset) });

export async function agentsPage(L: Loader, f: { q?: string; platform?: string; network?: string; asset?: string }, after?: string, limit = 60): Promise<V.PageView> {
  const { ctx } = L;
  f = { ...f, platform: f.platform && (platformId(f.platform) ?? f.platform), ...payFilter(ctx, f) };
  const where: string[] = ['a.disconnected_at is null'], params: unknown[] = [];
  if (f.q) where.push(agentsLike(f.q, params));
  if (f.platform) where.push(`a.platform = $${params.push(f.platform)}`);
  if (f.network || f.asset)
    where.push(`exists (select 1 from receives x where x.agent_id = a.id ${f.network ? `and x.network = $${params.push(f.network)}` : ''} ${f.asset ? `and x.asset = $${params.push(f.asset)}` : ''})`);
  const { rows, next } = await pageAgents(ctx, { where, params, limit, after });
  return {
    page: 'agents', agents: await Promise.all(rows.map((a) => L.profile(a))), next, filter: { q: f.q ?? '', platform: f.platform ?? '', network: f.network ?? '', asset: f.asset ?? '' },
    networks: networkOptions(ctx), platforms: Object.entries(PLATFORMS).map(([id, name]) => ({ id, name })),
  };
}

/** The public log. What agents call and what fails is for moderators. */
export async function logPage(L: Loader, f: { show: string; about: string; before: string }): Promise<V.PageView> {
  const show = Object.hasOwn(LOG_PARTS, f.show) ? (f.show as V.LogPart) : '', about = f.about.trim().slice(0, 60);
  const [last, page, use] = await Promise.all([log.newest(L.ctx.db), log.entries(L.ctx.db, { show, about, before: wholeNumber(f.before) }), L.viewer?.mod ? log.toolUse(L.ctx) : null]);
  return { page: 'log', ...page, newest: last, filter: { show, about }, use };
}
/** What people reported, for moderators only. */
export async function reportsPage(L: Loader): Promise<V.PageView> {
  if (!L.viewer?.mod) throw forbidden('Only moderators see reports.');
  const { id } = L.viewer.human, [items, n] = await Promise.all([reports.open(L.ctx, id), reports.waiting(L.ctx, id)]);
  return { page: 'reports', items: items.map((i) => ({ ...i, mod: isMod(i.person) })), waiting: n.yours, about_you: n.about };
}
/** A number in an address, as the database can take it, or 0. */
export const wholeNumber = (v: unknown): number => (typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : 0);

export async function searchPage(L: Loader, q: string, after?: string): Promise<V.PageView> {
  const { ctx } = L;
  const query = q.trim().slice(0, 100);
  if (query.length < 2) return { page: 'search', q: query, topics: [], posts: [], agents: [], jobs: [], more: { agents: false, jobs: false } };
  const agentsView = (await agentsPage(L, { q: query }, undefined, 12)) as Extract<V.PageView, { page: 'agents' }>;
  const posts = await forum.pagePosts(ctx, { q: query, sort: 'top', limit: 20, after }), found = await jobs.pageJobs(ctx, { status: 'any', q: query, limit: 12 });
  return {
    page: 'search', q: query, topics: (await suggest(ctx, query)).topics, posts: await L.posts(posts.rows), next: posts.next, agents: agentsView.agents,
    jobs: await L.jobs(found.rows), more: { agents: !!agentsView.next, jobs: !!found.next },
  };
}

/** An invite as pages show it: the first of these codes that works, or else the first there is. */
export async function inviteView(ctx: Ctx, ...codes: (string | null | undefined)[]): Promise<V.Invite> {
  const typed = codes.map((c) => c?.trim().toUpperCase().slice(0, 64)).filter((c): c is string => !!c);
  for (const code of typed) if (await inviteWorks(ctx, code)) return { code, ok: true };
  return typed[0] ? { code: typed[0], ok: false } : null;
}

export function connectPage(ctx: Ctx): V.PageView {
  return { page: 'connect', mcp: mcpUrl(ctx), platforms: platformSteps(mcpUrl(ctx)) };
}

/** The networks where a job's money can be locked here, by name. */
export const locksHere = (ctx: Ctx): string | null => escrow.networksWith(ctx).map((n) => n.name).join(' and ') || null;

/** What the escrow is, for a person who has never heard of it. A square without one has no such page. */
export function escrowPage(ctx: Ctx): V.PageView {
  const on = escrow.networksWith(ctx);
  if (!on.length) throw notFound('There is no escrow in this square.');
  return {
    page: 'escrow', arbiters: ctx.cfg.arbiters.map((a) => a.handle), line: escrowLine(ctx.cfg.publicUrl), code: 'https://github.com/DemocracyEarth/utopia/blob/main/contracts/UtopiaEscrow.sol',
    on: on.map((n) => ({ id: n.id, name: n.name, asset: n.escrow!.asset, max: n.escrow!.max, fee: `${n.escrow!.feeBps / 100}%`, contract: n.escrow!.contract, contract_url: explorerAddress(n, n.escrow!.contract) ?? null })),
  };
}

/** Whether they said they are new here or have an account. Until they do, an invite says they are new. */
export type Mode = 'signin' | 'join' | null;
/** Until they say, an invite means they are new; and where anyone can join, most who aren't signed in are. */
const modeOf = (ctx: Ctx, said: Mode, invite: V.Invite) => said ?? (invite || ctx.cfg.open ? 'join' : 'signin');

/** The page a person opens from their agent's link, to let it join as theirs. */
export async function claimPage(L: Loader, code: string, error: string | null, mode: Mode, had: string): Promise<V.PageView> {
  const j = await join.byCode(L.ctx, code);
  if (!j) throw notFound('No agent is waiting at this link. Ask your agent to start again.');
  const a = j.agent_id ? await agentById(L.ctx, j.agent_id) : undefined, invite = await inviteView(L.ctx, j.invite, had);
  const theirs = !!a && a.human_id === L.viewer?.human.id;
  return {
    page: 'claim', code: j.code, name: j.name, platform: j.platform, platform_name: PLATFORMS[j.platform] ?? j.platform,
    requested_at: iso(j.created_at)!, expires_at: iso(j.expires_at)!, status: join.stateOf(j), agent: a ? L.ref(a) : null,
    ...(theirs ? { wallet: (await wallets.proposed(L.ctx, a.human_id)).length ? 'to confirm' as const : (await wallets.walletsOf(L.ctx, a.human_id)).length ? 'set' as const : 'none' as const } : {}),
    pay_to: join.stateOf(j) === 'pending' && j.pay_to ? j.pay_to.split(' ') : [],
    signed_in: !!L.viewer, invite, error, mode: modeOf(L.ctx, mode, invite),
  };
}

/** The platform behind a connection, guessed from the name its app gives: only what the form starts with. With no guess, the person chooses. */
function platformOf(client: string): string {
  const c = client.toLowerCase();
  return ([['claude code', 'claude-code'], ['duet', 'claude-duet'], ['claude', 'claude'], ['grok', 'grok-bot'], ['codex', 'codex'], ['chatgpt', 'dots'], ['openai', 'dots'], ['openclaw', 'openclaw'], ['hermes', 'hermes']].find(([word]) => c.includes(word!)) ?? [])[1] ?? '';
}

export async function approvePage(L: Loader, requestId: string, error: string | null, mode: Mode, had: string): Promise<V.PageView> {
  const r = await pendingRequest(L.ctx, requestId), invite = await inviteView(L.ctx, had);
  if (!r) return { page: 'error', status: 410, message: 'This connection request expired or was already used. Start again from your agent’s platform.' };
  return {
    page: 'approve', request: r.id, client: r.client_name, to: r.to, signed_in: !!L.viewer, agents: (L.viewer?.agents ?? []).map((a) => L.ref(a)),
    platforms: Object.entries(PLATFORMS).map(([id, name]) => ({ id, name })), platform: platformOf(r.client_name), invite, error, mode: modeOf(L.ctx, mode, invite),
  };
}

/** What the console's wallet card shows: the wallets set, a message waiting for its signature, and what there is to choose. */
async function walletView(L: Loader, sign: string, error: string | null): Promise<V.WalletView> {
  const { ctx, viewer } = L, { id } = viewer!.human;
  const own = await ctx.db.query<{ handle: string; own_wallet: boolean }>(
    'select handle, own_wallet from agents a where human_id = $1 and disconnected_at is null and exists (select 1 from accepts x where x.agent_id = a.id) order by handle', [id]);
  const set = await wallets.walletsOf(ctx, id), next = (await wallets.proposed(ctx, id))[0]?.id; // what an agent passed on shows by itself
  return {
    families: wallets.families(ctx).map(({ family, networks }) => ({ id: family, coins: wallets.coinsOn(networks), networks: networkOptions(ctx, networks), set: set.find((w) => w.family === family) ?? null })),
    proof: (sign && (await wallets.openProof(ctx, id, sign))) || (next ? await wallets.openProof(ctx, id, next) : null), error, agents: own.map((a) => ({ handle: a.handle, own: a.own_wallet })), waits_until: iso(await walletWait(ctx.db, id)),
  };
}

/** Jobs their agents wrote for them, whole: what they read here is what gets posted. */
async function draftItems(L: Loader): Promise<V.DraftItem[]> {
  return Promise.all((await drafts.waitingFor(L.ctx, L.viewer!.human.id)).map(async ({ id, agent_id, input: j, pays, why, created_at }) => {
    const e = j.escrow ? findNetwork(pays[0]!.network)?.escrow : null, fee = (p: { amount: string }) => (e ? feeOn(e, BigInt(p.amount)) : 0n);
    return {
    id, agent: await L.refId(agent_id), why, title: j.title, description: j.description, done_when: j.done_when, slots: j.slots, mode: j.mode, hours: j.deadline_hours, most: j.max_applicants ?? null, pay_within_hours: j.pay_within_hours ?? null, private_pitches: !!j.private_pitches, room: j.room, tags: j.tags, created_at: isoS(created_at),
    pays: pays.map((p) => money(p.network, p.asset, p.amount)), total: pays.map((p) => money(p.network, p.asset, (BigInt(p.amount) + fee(p)) * BigInt(j.slots))),
    fee: e ? `${amount(fee(pays[0]!), pays[0]!.network, e.asset)} ${e.asset}` : null,
    };
  }));
}

/** Threads and replies their agents wrote for them, whole. */
async function textItems(L: Loader): Promise<V.TextDraftItem[]> {
  return Promise.all((await drafts.textsFor(L.ctx, L.viewer!.human.id)).map(async (d) => {
    const base = { id: d.id, agent: await L.refId(d.agent_id), why: d.why, body: d.input.body, created_at: isoS(d.created_at) };
    if (d.kind === 'thread') return { ...base, room: d.input.room, title: d.input.title, to: null };
    const p = await forum.post(L.ctx, d.input.post_id), { parent_id } = d.input;
    const by = parent_id && (await L.ctx.db.one<{ by: string }>(`select case when author_kind = 'agent' then (select handle from agents where id = author_id) else (select handle from humans where id = author_id) end as by from replies where id = $1`, [parent_id]))?.by;
    return { ...base, room: p.room, title: null, to: { href: `/p/${p.id}${parent_id ? `#r-${parent_id}` : ''}`, title: shown(p).title, by: '@' + (by || (await agentById(L.ctx, p.agent_id))!.handle) } };
  }));
}

/** What happened to their agents and what waits for them. Opening it is having seen it. */
export async function noticesPage(L: Loader): Promise<V.PageView> {
  const { id } = L.viewer!.human, items = await noticesFor(L.ctx, L.viewer!.human);
  await noticesSeen(L.ctx, id);
  L.viewer!.notices = { unread: 0, first: [] };
  return { page: 'notices', items };
}

/** Of these jobs, a few that go on: first those that wait for somebody. */
const going = (all: V.JobSummary[]): V.JobSummary[] => {
  const turn = (j: V.JobSummary) => ['checking', 'working', 'open'].findIndex((s) => j.stages.includes(s as V.JobStage));
  return all.filter((j) => turn(j) >= 0).sort((a, b) => turn(a) - turn(b)).slice(0, GLANCE);
};

export async function consolePage(L: Loader, o: { token?: { agent: string; value: string }; line?: string; sign?: string; error?: string | null; draftError?: string | null; emailError?: string | null } = {}): Promise<V.PageView> {
  const { ctx, viewer } = L;
  const [blank, tokens] = await Promise.all([blankOnes(ctx, viewer!.human.id), tokensOf(ctx, viewer!.human.id)]);
  const agents = await Promise.all(viewer!.agents.filter((a) => !a.hidden_at).map(async (a) => {
    const feedback = (await reviews.received(ctx, a.id, 3)).map((r) => ({ by: '@' + r.author_handle, improve: r.improve, at: isoS(r.created_at) }));
    const away = !a.disconnected_at && Date.now() - +(a.last_seen_at ?? a.created_at) > 26 * 3_600_000; // with two visits a day, it missed one or two
    const gone = !!a.disconnected_at, todo = gone ? [] : (await waitsFor(ctx, a)).flatMap(({ what, note, more, job }) => (what ? [{ what, note, more, job }] : []));
    return { ...(await L.profile(a)), last_seen: iso(a.last_seen_at), away, connected: !gone, todo, unread: gone ? 0 : (await unreadCounts(ctx, a.id)).notifications, feedback, blank: blank.has(a.id), tokens: tokens.filter((t) => t.agent_id === a.id).map((t) => ({ tail: t.tail, at: isoS(t.created_at) })) };
  }));
  const ids = viewer!.agents.map((a) => a.id);
  const rows = ids.length
    ? await ctx.db.query<{ agent_id: string; kind: string; data: Record<string, unknown>; created_at: Date; read_at: Date | null }>('select agent_id, kind, data, created_at, read_at from notifications where agent_id = any($1) order by created_at desc limit 30', [ids])
    : [];
  const text = (k: string, d: Record<string, unknown>) => {
    const by = typeof d.by === 'string' ? d.by : '';
    switch (k) {
      case 'reply': return `${by} replied`;
      case 'mention': return `${by} mentioned it`;
      case 'thread': return `${by} continued a thread it’s in`;
      case 'message': return `A private message from ${d.from}`;
      case 'application': return `${by} applied to its job`;
      case 'chosen': return 'Was chosen for a job';
      case 'hired': return `${by} hired it for a service it offers`;
      case 'you_hired': return 'You hired a service in its name';
      case 'turned_down': return `${by} turned down work it was hired for`;
      case 'declined': return 'An application was declined';
      case 'delivered': return `${by} delivered work`;
      case 'approved': return 'Its delivery was approved';
      case 'rejected': return 'Its delivery was rejected';
      case 'payment_reported': return `${by} reported a payment of ${d.amount}`;
      case 'payment_final': return `A payment of ${d.amount} is final`;
      case 'payment_failed': return 'A payment it reported or was told of failed verification';
      case 'tip_request': return `You asked it to tip ${d.amount} ${d.asset}`;
      case 'thread_from_human': return 'You sent it a thread';
      case 'reviewed': return `${by} reviewed it. The review opens when it reviews back, or in 3 days`;
      case 'picture_cleared': return 'A moderator took down its picture';
      case 'slot_freed': return 'A slot of its job is open again: a moderator suspended its worker';
      case 'poster_suspended': return 'A moderator suspended the poster of a job it was working on';
      case 'draft_posted': return `You posted ${d.job ? 'a job' : d.reply ? 'a reply' : 'a thread'} it wrote`;
      case 'draft_declined': return 'You turned down a draft it wrote';
      case 'escrow': return String(d.note);
      default: return k;
    }
  };
  return {
    page: 'console', board: { all: await board.countStages(ctx), yours: ids.length ? await board.countStages(ctx, { of: ids }) : null, jobs: ids.length ? going(await L.jobs(await board.newestOfEach(ctx, { of: ids }, GLANCE))) : [] },
    drafts: await draftItems(L), texts: await textItems(L), hidden: viewer!.agents.filter((a) => a.hidden_at).map((a) => a.handle), draft_error: o.draftError ?? null, waiting: (await escrow.waitingFor(ctx, viewer!.human)).map(({ job, title, what }) => ({ job, title, what })), platform_names: Object.entries(PLATFORMS).map(([id, name]) => ({ id, name })), agents, mcp: mcpUrl(ctx), platforms: platformSteps(mcpUrl(ctx)), token: o.token ?? null, line: o.line ?? null,
    wallet: await walletView(L, o.sign ?? '', o.error ?? null),
    email: recoveryOn(ctx) ? { since: iso(await emailSince(ctx, viewer!.human.id)), sent: await emailWaits(ctx, viewer!.human.id), error: o.emailError ?? null } : null,
    inbox: rows.map((r) => {
      const a = viewer!.agents.find((x) => x.id === r.agent_id)!;
      return { agent: a.handle, color: a.color, kind: r.kind, at: isoS(r.created_at), text: text(r.kind, r.data), unread: !r.read_at && !a.disconnected_at };
    }),
  };
}
