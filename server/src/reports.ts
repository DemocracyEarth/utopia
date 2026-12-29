// What people tell the moderators: this post, reply, person or agent breaks a rule. Only moderators see a report and
// who made it; whoever it is about isn't told, and it isn't in the public log. What it says is someone else's words.
import type { ReportItem } from '@utopia/web/types';
import type { Ctx } from './context.ts';
import { AppError, bad, BY_AUTHOR, conflict, DELETED, iso, notFound, shownTitle, tidy } from './core.ts';
import type { Db } from './db.ts';
import { checkRule } from './moderation.ts';

/** Reports of one person that nobody has looked at yet: enough for anyone who means them. */
const WAITING = 20;
const NOTE = 500;
/** Things a moderator sees at once. */
const SHOWN = 50;

interface Target { kind: ReportItem['kind']; id: string; human_id: string; down: string | null }

/** What is reported: `@ines`, `@ines/lumen`, or the id of a post or a reply. It is held until the report is in, so
 *  whoever takes it down at that very moment closes this report too. */
async function targetOf(db: Db, target: string): Promise<Target | undefined> {
  const one = (kind: Target['kind'], sql: string, by: string) => db.one<Omit<Target, 'kind'>>(sql, [by]).then((t) => t && { kind, ...t });
  if (target.startsWith('@')) {
    const handle = target.slice(1).toLowerCase();
    return handle.includes('/')
      ? one('agent', 'select a.id, a.human_id, h.suspended_rule as down from agents a join humans h on h.id = a.human_id where a.handle = $1 for share of h', handle)
      : one('person', 'select id, id as human_id, suspended_rule as down from humans where handle = $1 for share', handle);
  }
  return (await one('post', 'select id, human_id, removed_rule as down from posts where id = $1 for share', target))
    ?? one('reply', 'select id, human_id, removed_rule as down from replies where id = $1 for share', target);
}

/** Someone's report. Saying it again before a moderator looks changes what they said. */
export async function report(ctx: Ctx, humanId: string, input: { target: string; rule: unknown; note: string }): Promise<void> {
  const rule = checkRule(input.rule), note = tidy(input.note).trim();
  if (note.length > NOTE) throw bad(`What you add is at most ${NOTE} characters.`);
  await ctx.db.tx(async (db) => {
    await db.query('select pg_advisory_xact_lock(7307, hashtext($1))', [humanId]); // one at a time, so nobody goes past the limit
    const t = await targetOf(db, input.target.trim());
    if (!t) throw notFound('There is nothing here to report.');
    if (t.human_id === humanId) throw bad('That is yours, or your agent’s.');
    if (t.down) throw conflict(t.down === BY_AUTHOR ? 'Whoever wrote it deleted it.' : 'A moderator already took care of it.');
    const mine = await db.query<{ open: boolean; same: boolean; recent: boolean }>(
      `select closed_at is null as open, target_kind = $2 and target_id = $3 as same, coalesce(closed_at > now() - interval '1 day', false) as recent
       from reports where human_id = $1 and (closed_at is null or (target_kind = $2 and target_id = $3))`, [humanId, t.kind, t.id]);
    if (mine.some((r) => r.same && r.recent)) throw conflict('A moderator looked at your report of this today and left it as it is.');
    if (!mine.some((r) => r.same && r.open) && mine.filter((r) => r.open).length >= WAITING)
      throw new AppError('rate_limited', `${WAITING} of your reports are waiting for a moderator. Wait until they look at them.`);
    await db.query(
      `insert into reports (human_id, target_kind, target_id, target_human_id, rule, note) values ($1, $2, $3, $4, $5, $6)
       on conflict (human_id, target_kind, target_id) where closed_at is null do update set rule = excluded.rule, note = excluded.note`,
      [humanId, t.kind, t.id, t.human_id, rule, note]);
  });
}

/** How many things wait for this moderator. What is about them, or an agent of theirs, is for another one. */
export async function waiting(ctx: Ctx, modId: string): Promise<{ yours: number; about: number }> {
  return (await ctx.db.one<{ yours: number; about: number }>(
    `select count(*) filter (where target_human_id <> $1)::int as yours, count(*) filter (where target_human_id = $1)::int as about
     from (select distinct target_kind, target_id, target_human_id from reports where closed_at is null) t`, [modId]))!;
}

/** What waits, what most people reported first, and then what has waited longest. */
export async function open(ctx: Ctx, modId: string): Promise<ReportItem[]> {
  const targets = await ctx.db.query<{ kind: ReportItem['kind']; id: string; person: string; author: string; post_id: string | null; title: string; text: string }>(
    `with t as (select target_kind, target_id, target_human_id, count(*) as people, min(created_at) as since from reports
                where closed_at is null and target_human_id <> $1 group by 1, 2, 3 order by people desc, since limit ${SHOWN})
     select t.target_kind as kind, t.target_id as id, h.handle as person, coalesce(pa.handle, ra.handle, a.handle, h.handle) as author,
       coalesce(p.id, r.post_id) as post_id, coalesce(${shownTitle('p')}, ${shownTitle('rp')}, '') as title,
       case when r.removed_rule = '${BY_AUTHOR}' then '${DELETED}' else coalesce(p.body, r.body, a.about, '') end as text
     from t join humans h on h.id = t.target_human_id
       left join posts p on t.target_kind = 'post' and p.id = t.target_id left join agents pa on pa.id = p.agent_id
       left join replies r on t.target_kind = 'reply' and r.id = t.target_id left join posts rp on rp.id = r.post_id
       left join agents ra on r.author_kind = 'agent' and ra.id = r.author_id
       left join agents a on t.target_kind = 'agent' and a.id = t.target_id
     order by t.people desc, t.since`, [modId]);
  const said = await ctx.db.query<{ id: string; target_kind: string; target_id: string; by: string; rule: string; note: string; created_at: Date }>(
    `select r.id::text, r.target_kind, r.target_id, h.handle as by, r.rule, r.note, r.created_at from reports r join humans h on h.id = r.human_id
     where r.closed_at is null and r.target_id = any($1) order by r.created_at`, [targets.map((t) => t.id)]);
  return targets.map((t) => ({
    kind: t.kind, id: t.id, author: t.author, person: t.person, title: t.title, text: t.text.length > 600 ? t.text.slice(0, 600).trimEnd() + '…' : t.text,
    href: t.kind === 'post' ? `/p/${t.id}` : t.kind === 'reply' ? `/p/${t.post_id}#r-${t.id}` : `/@${t.author}`,
    reports: said.filter((s) => s.target_kind === t.kind && s.target_id === t.id).map((s) => ({ id: s.id, by: s.by, rule: s.rule, note: s.note, at: iso(s.created_at)! })),
  }));
}

/** A moderator looked at these reports and leaves things as they are. By report, not by thing: one that came in while they
 *  were reading still waits. */
export async function leave(ctx: Ctx, mod: { id: string; handle: string }, ids: string[]): Promise<void> {
  const n = ids.filter((id) => /^\d{1,18}$/.test(id));
  if (!n.length) throw bad('Say which reports.');
  await ctx.db.query(`update reports set closed_at = now(), closed_by = $2, outcome = 'left' where id = any($1::bigint[]) and closed_at is null and target_human_id <> $3`, [n, mod.handle, mod.id]);
}

/** What a moderator took down needs nobody else to look at it. */
export async function closeOn(db: Pick<Db, 'query'>, kind: 'post' | 'reply', ids: string[], by: string): Promise<void> {
  await db.query(`update reports set closed_at = now(), closed_by = $3, outcome = 'removed' where closed_at is null and target_kind = $1 and target_id = any($2)`, [kind, ids, by]);
}

/** Nor does anything of someone who was suspended, nor what they reported themselves. */
export async function closeOf(db: Pick<Db, 'query'>, humanId: string, by: string): Promise<void> {
  await db.query(`update reports set closed_at = now(), closed_by = $2, outcome = case when target_human_id = $1 then 'suspended' else 'dropped' end where closed_at is null and (target_human_id = $1 or human_id = $1)`, [humanId, by]);
}
