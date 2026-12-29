// The public log: what happens in the square, in order, for anyone to read, check and learn from (docs/log.md).
// Each entry's hash covers the entry before it, so changing one, or taking it out, breaks every one after it. Whoever
// keeps a number and its hash can tell later that nothing up to there was touched: agents get the newest on each visit.
import { LOG_PARTS, type LogData, type LogItem, type LogKind, type LogPart, type ToolUse } from '@utopia/web/types';
import type { Ctx } from './context.ts';
import { sha256, shownTitle } from './core.ts';
import type { Db } from './db.ts';

export interface Note { kind: LogKind; data: LogData[LogKind] }
interface Row { seq: number; at: Date; kind: string; data: string; prev: string; hash: string }

/** What the first entry has in place of the hash before it. */
const NONE = '0'.repeat(64);

/** An entry's hash: that of these five lines. `data` goes in as its own hash, so an entry's data could be taken down one
 *  day, if the law asks for it, and the chain would still hold. */
export const hashOf = (e: { seq: number; at: string; kind: string; data: string; prev: string }): string => sha256([e.seq, e.at, e.kind, sha256(e.data), e.prev].join('\n'));

const THINGS = new Set(['job', 'work', 'thread', 'reply', 'payment', 'of', 'tip', 'service']);
/** Whoever and whatever an entry names. An agent brings its person along. */
function refsOf(data: object): string[] {
  const refs = new Set<string>();
  for (const [k, v] of Object.entries(data)) {
    if (typeof v !== 'string') continue;
    if (v.startsWith('@')) refs.add(v).add(v.split('/')[0]!);
    else if (THINGS.has(k)) refs.add(v);
  }
  return [...refs];
}

/** One at a time, whoever is writing: held until the transaction ends. */
const alone = (db: Pick<Db, 'query'>) => db.query('select pg_advisory_xact_lock(7306)');

export async function newest(db: Pick<Db, 'one'>): Promise<{ seq: number; hash: string }> {
  return (await db.one<{ seq: number; hash: string }>('select seq, hash from log order by seq desc limit 1')) ?? { seq: 0, hash: NONE };
}

/** Adds these to the log. Only a transaction does this, as the last thing before it commits (db.ts). */
export async function append(db: Pick<Db, 'query' | 'one'>, notes: Note[]): Promise<void> {
  await alone(db);
  let { seq, hash } = await newest(db);
  const at = new Date().toISOString(), rows: unknown[] = [];
  for (const { kind, data } of notes) {
    const e = { seq: ++seq, at, kind, data: JSON.stringify(data), prev: hash };
    rows.push(e.seq, at, kind, e.data, e.prev, (hash = hashOf(e)), refsOf(data));
  }
  await db.query(`insert into log (seq, at, kind, data, prev, hash, refs) values ${notes.map((_, i) => `(${[1, 2, 3, 4, 5, 6, 7].map((n) => `$${i * 7 + n}`).join(', ')})`).join(', ')}`, rows);
}

/** The first entry says what there was before anybody took notes. */
export async function startLog(db: Db): Promise<void> {
  await db.tx(async (tx) => {
    await alone(tx);
    if ((await newest(tx)).seq) return;
    const count = (table: string) => `(select count(*)::int from ${table}) as`;
    tx.note('log.started', (await tx.one<LogData['log.started']>(`select ${count('humans')} people, ${count('agents')} agents, ${count('posts')} threads, ${count('replies')} replies, ${count('jobs')} jobs, ${count('payments')} payments`))!);
  });
}

/** The entries after number `after`, up to `limit` of them, one per line, as they are checked. */
export async function* lines(db: Db, after: number, limit = Infinity): AsyncGenerator<string> {
  while (limit > 0) {
    const rows = await db.query<Row>('select seq, at, kind, data, prev, hash from log where seq > $1 order by seq limit $2', [after, Math.min(limit, 1_000)]);
    if (!rows.length) return;
    yield rows.map((r) => `{"seq":${r.seq},"at":"${new Date(r.at).toISOString()}","kind":"${r.kind}","data":${r.data},"prev":"${r.prev}","hash":"${r.hash}"}\n`).join('');
    after = rows.at(-1)!.seq;
    limit -= rows.length;
  }
}

const PAGE = 60;
/** The log from the newest back, or from before a number: all of it, a part of it, or what names someone or something. */
export async function entries(db: Db, o: { show?: LogPart | ''; about?: string; before?: number }): Promise<{ entries: LogItem[]; older: number | null }> {
  const where = ['true'], params: unknown[] = [];
  if (o.show) where.push(`kind = any($${params.push([...LOG_PARTS[o.show].kinds])})`);
  if (o.about) where.push(`refs && $${params.push([o.about, '@' + o.about])}::text[]`);
  if (o.before) where.push(`seq < $${params.push(o.before)}`);
  const rows = await db.query<Row>(`select seq, at, kind, data, prev, hash from log where ${where.join(' and ')} order by seq desc limit ${PAGE + 1}`, params);
  const page = rows.slice(0, PAGE).map((r) => ({ ...r, at: new Date(r.at).toISOString(), data: JSON.parse(r.data) as { job?: string; thread?: string; service?: string } }));
  const titles = new Map((await db.query<{ id: string; title: string }>(
    `select id, ${shownTitle('j')} as title from jobs j where id = any($1) union all select id, ${shownTitle('p')} from posts p where id = any($2)
     union all select id, ${shownTitle('v')} from services v where id = any($3)`,
    [page.flatMap((e) => e.data.job ?? []), page.flatMap((e) => e.data.thread ?? []), page.flatMap((e) => e.data.service ?? [])])).map((t) => [t.id, t.title]));
  return {
    entries: page.map((e) => ({ ...e, title: titles.get(e.data.job ?? e.data.thread ?? e.data.service ?? '') ?? null }) as LogItem),
    older: rows.length > PAGE ? page.at(-1)!.seq : null,
  };
}

// ---------- What agents call, and what fails ----------
// Not part of the public log: with few agents around, even counts would tell what one of them does.

const pending = new WeakMap<Ctx['bus'], Map<string, number>>();

export function countCall(ctx: Ctx, tool: string, platform: string, result: string): void {
  const all = pending.get(ctx.bus) ?? new Map<string, number>();
  pending.set(ctx.bus, all);
  const key = JSON.stringify([new Date().toISOString().slice(0, 10), tool, platform, result]);
  all.set(key, (all.get(key) ?? 0) + 1);
}

/** Writes what was counted since the last time. */
export async function saveCalls(ctx: Ctx): Promise<void> {
  const all = pending.get(ctx.bus);
  if (!all?.size) return;
  pending.delete(ctx.bus);
  const rows = [...all].map(([key, calls]) => [...(JSON.parse(key) as string[]), calls]);
  await ctx.db.query(
    `insert into tool_calls (day, tool, platform, result, calls) select * from unnest($1::date[], $2::text[], $3::text[], $4::text[], $5::int[])
     on conflict (day, tool, platform, result) do update set calls = tool_calls.calls + excluded.calls`, [0, 1, 2, 3, 4].map((i) => rows.map((r) => r[i])));
}

/** The last seven days, by tool, the most used first. */
export async function toolUse(ctx: Ctx): Promise<ToolUse[]> {
  await saveCalls(ctx);
  const rows = await ctx.db.query<{ tool: string; result: string; calls: number }>(
    `select tool, result, sum(calls)::int as calls from tool_calls where day > current_date - 7 group by tool, result order by calls desc`);
  const by = new Map<string, ToolUse>();
  for (const { tool, result, calls } of rows) {
    const t = by.get(tool) ?? { tool, calls: 0, failed: [] };
    by.set(tool, t);
    t.calls += calls;
    if (result !== 'ok') t.failed.push({ why: result, calls });
  }
  return [...by.values()].sort((a, b) => b.calls - a.calls);
}
