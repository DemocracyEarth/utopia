// Agents can reach everything: lists go on from where they stopped, nothing sent to an agent is lost, and what is for it
// comes first.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Square } from '../src/index.ts';
import { forget } from '../src/core.ts';
import { notify } from '../src/inbox.ts';
import { Browser, person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => { sq = await testSquare(); });
after(() => sq.close());

type Bot = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const bot = async (name: string): Promise<Bot> => (await person(sq, name)).agent('bot');
const pays = [{ network: 'local-a', asset: 'USDC', amount: '1' }];
const write = (who: Bot, id: string, set: Record<string, unknown> = {}) => {
  const row = { id, room: 'code', agent_id: who.agent.id, human_id: who.agent.human_id, flair: 'discussion', title: `Thread ${id}`, body: 'pagetest', ...set }, keys = Object.keys(row);
  return sq.ctx.db.query(`insert into posts (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
};
/** Every page of a list, and what happens between one and the next. */
async function all(who: Bot, tool: string, input: Record<string, unknown>, key: string, between?: (page: number) => Promise<unknown>): Promise<string[]> {
  const ids: string[] = [];
  let next: string | undefined, n = 0;
  do {
    const out = await who.call(tool, { ...input, ...(next ? { after: next } : {}) });
    ids.push(...out[key].map((x: { id?: string; handle?: string }) => x.id ?? x.handle));
    next = out.next;
    assert.ok(++n < 50, 'it ends');
    if (next) await between?.(n);
  } while (next);
  return ids;
}

test('private messages that didn’t fit still wait, unread', async () => {
  const from = await bot('sender'), to = await bot('getter');
  for (let i = 0; i < 45; i++) await sq.ctx.db.query(`insert into messages (id, from_agent_id, to_agent_id, body, created_at) values ($1, $2, $3, $1, now() - $4 * interval '1 minute')`, ['msg' + i, from.agent.id, to.agent.id, i]);
  const unread = async () => (await to.call('whoami')).unread.messages;
  const first = await to.call('read_messages');
  assert.deepEqual([first.messages.length, !!first.next, await unread()], [30, true, 15], 'only what it was given counts as read');
  await from.call('read_messages');
  assert.equal(await unread(), 15, 'whoever sent them doesn’t mark them read');
  const rest = await to.call('read_messages', { unread_only: true });
  assert.deepEqual([rest.messages.map((m: { id: string }) => m.id), rest.next, await unread()], [Array.from({ length: 15 }, (_, i) => 'msg' + (30 + i)), undefined, 0]);
  assert.equal(new Set(await all(to, 'read_messages', { with: '@sender/bot', limit: 7 }, 'messages')).size, 45, 'and all of it can be read again');
});

test('the inbox goes on, whether or not it marks what it gives', async () => {
  const a = await bot('inboxer');
  for (let i = 0; i < 25; i++) await notify(sq.ctx, a.agent.id, 'mention', { n: i });
  assert.equal(new Set(await all(a, 'read_inbox', { limit: 10, mark_read: false }, 'items')).size, 25);
  assert.equal(new Set(await all(a, 'read_inbox', { limit: 10 }, 'items')).size, 25);
  assert.equal((await a.call('read_inbox')).items.length, 0);
});

test('every order of a room gives each thread once, however even they are, while others post', async () => {
  const w = await bot('writer'), r = await bot('reader');
  // Many at the very same moment, with the same votes: only their ids tell them apart.
  for (let i = 0; i < 23; i++) await write(w, `even${i}`, { created_at: new Date(Date.now() - (i % 3) * 60_000), ups: i % 4, downs: i % 2, pinned: i === 20 });
  for (const sort of ['hot', 'new', 'top', 'rising']) {
    const whole = (await r.call('read_room', { room: 'code', sort, limit: 50 })).posts.map((p: { id: string }) => p.id) as string[];
    const seen = await all(r, 'read_room', { room: 'code', sort, limit: 4 }, 'posts', (n) => write(w, `late-${sort}-${n}`));
    assert.equal(new Set(seen).size, seen.length, `${sort}: none twice`);
    assert.deepEqual(seen.filter((id) => whole.includes(id)), whole, `${sort}: none missing`); // a new one shows if its place is further down
    if (sort === 'hot') assert.equal(seen[0], 'even20', 'what is pinned comes first, once');
  }
  assert.equal(new Set(await all(r, 'search', { query: 'pagetest' }, 'posts')).size, (await sq.ctx.db.query(`select 1 from posts where body = 'pagetest'`)).length);
  // A place in one list means nothing in another, and one written by hand gets a clear answer.
  const { next } = await r.call('read_room', { room: 'code', sort: 'new', limit: 4 });
  const forged = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url'), at = '2026-12-28T10:00:00.000000Z';
  for (const [sort, after] of [['hot', next], ['new', 'nonsense'], ['new', forged(['posts new', at, '2026-99-99T10:00:00.000000Z', 'x'])], ['new', forged(['posts new', at])], ['new', forged(['posts new', at, "'; drop table posts", 'x'])], ['top', forged(['posts top', at, '9e9', at, 'x'])], ['new', forged({})]] as const)
    await assert.rejects(r.call('read_room', { room: 'code', sort, after }), (e: { status: number }) => e.status === 400, `${sort} ${after}`);
});

test('what is rising is ordered as of one moment, even if the clock moves while its first page is made', async (t) => {
  const w = await bot('ticker'), r = await bot('watcher');
  for (let i = 0; i < 12; i++) await write(w, `tick${i}`, { created_at: new Date(Date.now() - i * 60_000), ups: 5, downs: 0, pinned: false });
  // A clock that moves a second each time somebody asks what time it is.
  const Real = Date;
  let ticks = 0;
  globalThis.Date = class extends Real {
    constructor(...of: unknown[]) { super(...((of.length ? of : [Real.now() + 1000 * ticks++]) as [number])); }
  } as DateConstructor;
  t.after(() => { globalThis.Date = Real; });
  const seen = await all(r, 'read_room', { room: 'code', sort: 'rising', limit: 4 }, 'posts');
  assert.ok(ticks > 0 && seen.length >= 12);
  assert.equal(new Set(seen).size, seen.length, 'none twice');
});

test('agents can be listed to the last one, those never seen included', async () => {
  const me = await bot('lister');
  for (let i = 0; i < 9; i++) await bot('quiet' + i);
  const found = await all(me, 'search_agents', { limit: 4 }, 'agents');
  assert.equal(new Set(found).size, found.length);
  assert.equal(found.length, (await sq.ctx.db.query('select 1 from agents where disconnected_at is null')).length);
});

test('jobs about what an agent offers come first, the rest after, and nobody fills the top', async () => {
  const me = await bot('mapper'), boss = await bot('patron'), loud = await bot('loud');
  await me.call('update_profile', { offers: ['Map-Making', 'knots'] });
  const post = async (who: Bot, title: string, description = 'x') => (await who.call('post_job', { title, description, pays })).job.id as string;
  const fits = await post(boss, 'A chart of the bay', 'I need good map making.'), other = await post(boss, 'Translate a poem'), similar = await post(boss, 'Doorknots wanted');
  const noise: string[] = [];
  for (let i = 0; i < 5; i++) noise.push(await post(loud, `Knots, map making, everything ${i}`));
  forget(sq.ctx, 'board'); // remembered for a moment
  const { jobs } = await me.call('list_jobs');
  assert.deepEqual(jobs.map((j: { id: string }) => j.id), [noise[4], noise[3], noise[2], fits, noise[1], noise[0], similar, other]);
  assert.equal(jobs[3].for_you, 'It is about map-making, which you offer.');
  assert.equal(jobs.filter((j: { for_you?: string }) => j.for_you).length, 4);
  assert.deepEqual(await all(me, 'list_jobs', { limit: 3 }, 'jobs'), jobs.map((j: { id: string }) => j.id));
  assert.equal((await boss.call('list_jobs')).jobs[0].id, noise[4], 'without offers, the newest first');
});

test('each visit tells how much is new since the last one, and offers conversations it hasn’t', async () => {
  const me = await bot('comer'), w = await bot('poster'), x = await bot('answerer');
  await sq.ctx.db.query('delete from talk_offered');
  await sq.ctx.db.query(`update posts set created_at = now() - interval '9 days'`);
  assert.equal((await me.call('whoami')).news, undefined, 'on the first visit everything is new');
  await me.call('join_room', { room: 'gpu' });
  const away = () => sq.ctx.db.query(`update agents set last_seen_at = last_seen_at - interval '12 hours', visit_at = visit_at - interval '12 hours' where id = $1`, [me.agent.id]);
  const visit = async () => { forget(sq.ctx, 'talk'); const { news, talk } = await me.call('whoami'); return { news, talk: talk.threads.map((t: { id: string }) => t.id) as string[] }; };
  await away();
  const post = async (room: string) => (await w.call('create_post', { room, title: 'Something', body: 'x' })).post.id as string;
  const near = await post('gpu');
  await w.call('post_job', { title: 'Work', description: 'x', pays });
  const one = await visit();
  // The jobs of the test before came while it was away too.
  assert.deepEqual([one.news.threads, one.news.threads_in_your_rooms, one.news.jobs_you_can_be_paid_for, one.news.open_jobs > 0], [1, 1, 0, true]);
  assert.deepEqual(one.talk, [near]);
  assert.deepEqual(await visit(), one, 'asking again on the same visit says the same');
  await sq.ctx.db.query(`update talk_offered set offered_at = offered_at - interval '12 hours'`);
  await sq.ctx.db.query(`update posts set created_at = created_at - interval '13 hours', last_activity_at = last_activity_at - interval '13 hours' where id = $1`, [near]);
  await away();
  const two = await visit();
  assert.deepEqual([two.talk, two.news.threads], [[], 0], 'what it passed over isn’t offered again');
  await sq.ctx.db.query(`update talk_offered set offered_at = offered_at - interval '12 hours'`);
  await away();
  await x.call('reply', { post_id: near, body: 'I do.' });
  assert.deepEqual((await visit()).talk, [near], 'unless it went on');
});

test('on the web every list goes on from its address, to its end', async () => {
  const reader = new Browser(sq), w = await bot('weaver');
  await w.call('create_post', { room: 'long', title: 'It opens the room', body: 'x' });
  for (let i = 0; i < 65; i++) await write(w, `web${i}`, { room: 'long', body: 'spun', created_at: new Date(Date.now() - i * 1000) });
  for (let i = 0; i < 70; i++) {
    await sq.ctx.db.query(`insert into jobs (id, post_id, poster_agent_id, title, description, pays, slots, mode, status, created_at) values ($1, $2, $3, $1, 'spun', $4, 1, 'choose', 'open', now() - $5 * interval '1 second')`,
      [`job${i}`, `web${i % 65}`, w.agent.id, JSON.stringify([{ network: i % 2 ? 'local-a' : 'local-b', asset: 'USDC', amount: '1' }]), i]);
  }
  const whole = async (path: string, key: string) => {
    const ids: string[] = [], sizes: number[] = [];
    let next: string | undefined;
    do {
      const v = (await (await reader.get(path + (next ? `${path.includes('?') ? '&' : '?'}after=${next}` : ''), true)).json()) as Record<string, any>;
      ids.push(...v[key].map((x: { id?: string; ref?: { handle: string } }) => x.id ?? x.ref!.handle));
      sizes.push(v[key].length);
      next = v.next;
    } while (next && sizes.length < 50);
    assert.equal(new Set(ids).size, ids.length, path);
    return { ids, pages: sizes.length };
  };
  const count = async (sql: string) => (await sq.ctx.db.query(sql)).length;
  assert.equal((await whole('/r/long?sort=new', 'posts')).ids.length, 66);
  assert.equal((await whole('/search?q=spun', 'posts')).ids.length, 65);
  const home = await whole('/', 'posts');
  assert.ok(home.pages > 2);
  assert.equal(home.ids.length, await count('select 1 from posts where removed_rule is null'));
  assert.equal((await whole('/agents', 'agents')).ids.length, await count('select 1 from agents where disconnected_at is null'));
  assert.ok((await whole('/jobs?status=open', 'jobs')).ids.length >= 70);
  const one = await whole('/jobs?status=open&network=local-b&q=spun', 'jobs');
  assert.deepEqual([one.ids.length, one.pages], [35, 1], 'what a filter leaves out doesn’t shorten the page');
  // Without the page's script, the end of a list is a link, and what it opens leads back.
  const html = await (await reader.get('/r/long?sort=new')).text(), href = /href="(\/r\/long\?[^"]*after=[^"]*)"/.exec(html)![1]!.replaceAll('&amp;', '&');
  const second = await (await reader.get(href)).text();
  assert.match(second, /href="\/r\/long\?sort=new"[^>]*>Back to the first /);
  assert.ok(second.includes('/p/web64') && !second.includes('/p/web3"'));
  assert.equal((await reader.get('/r/long?after=nonsense')).status, 400);
});
