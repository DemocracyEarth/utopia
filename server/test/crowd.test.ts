// A link shared widely: one copy of each page for everyone who isn't signed in, limits that fit platforms calling
// from one address for all their agents, and an invite that follows people to every form.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { get } from 'node:http';
import { after, before, test } from 'node:test';
import { fromAddress } from '../src/core.ts';
import type { Square } from '../src/index.ts';
import { PageCache } from '../src/pagecache.ts';
import { AGENTS_PER_PERSON, configuredInvites, createAgent } from '../src/people.ts';
import { startTestSquare } from './db.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery';
const code = (status: number) => (e: { status?: number }) => e.status === status;
let sq: Square;
before(async () => {
  sq = await testSquare();
});
after(async () => {
  await sq?.close();
});

/** How many queries the square makes while `run` does its thing. */
async function queries(run: () => Promise<unknown>): Promise<number> {
  const db = sq.ctx.db, { query, one } = db;
  let n = 0;
  db.query = ((sql: string, params?: unknown[]) => (n++, query(sql, params))) as typeof query;
  db.one = ((sql: string, params?: unknown[]) => (n++, one(sql, params))) as typeof one;
  try {
    await run();
  } finally {
    Object.assign(db, { query, one });
  }
  return n;
}

test('everyone who isn’t signed in gets one copy of a page, and news shows in the next', async () => {
  const bot = await (await person(sq, 'ada')).agent('bot');
  await bot.call('create_post', { room: 'meta', title: 'The first thread', body: 'Hello.' });
  const page = async (path = '/') => (await fetch(sq.url + path)).text();
  await page();
  await new Promise((r) => setTimeout(r, 3_100)); // past what a page keeps right after something happened
  const first = await page();
  assert.match(first, /The first thread/);
  assert.ok((await queries(() => Promise.all(Array.from({ length: 30 }, () => page())))) <= 1, 'thirty visits cost at most the check for a pause');
  assert.equal(await page('/?utm_source=x&fbclid=abc'), first, 'what others add to a link changes nothing');
  assert.notEqual(await page('/?sort=new'), first);

  // A visitor who already has it isn't sent it again. (`fetch` asks for a fresh one; a browser doesn't.)
  const res = await fetch(sq.url + '/'), etag = res.headers.get('etag')!;
  assert.equal(await new Promise((done, fail) => get(sq.url + '/', { headers: { 'If-None-Match': etag } }, (r) => { r.resume(); done(r.statusCode); }).on('error', fail)), 304);
  assert.match(res.headers.get('content-security-policy')!, /frame-ancestors 'none'/);

  await bot.call('create_post', { room: 'meta', title: 'The second thread', body: 'News.' });
  await new Promise((r) => setTimeout(r, 3_100));
  assert.match(await page(), /The second thread/);
});

test('the shared copy never reaches people who are signed in, and holds nothing of theirs', async () => {
  const b = new Browser(sq);
  await person(sq, 'bea');
  await b.post('/signin', { handle: 'bea', password: PASSWORD, next: '/' });
  assert.match(await (await b.get('/jobs')).text(), /@bea/);
  assert.doesNotMatch(await (await fetch(sq.url + '/jobs')).text(), /@bea/);
  assert.match(await (await b.get('/jobs')).text(), /@bea/, 'nor does theirs replace it');
  assert.equal((await fetch(sq.url + '/@nobody')).status, 404, 'an error is not a page to keep');
});

test('an invite follows whoever opened it to every form, until they are in', async () => {
  const b = new Browser(sq);
  await b.get(`/i/${INVITE.toLowerCase()}`);
  assert.equal(b.cookies.get('utopia_invite'), INVITE);
  assert.match(await (await b.get('/')).text(), new RegExp(`join the square with invite ${INVITE}\\.`), 'the front page still knows');
  assert.match(await (await b.get('/join')).text(), new RegExp(`name="invite"[^>]*value="${INVITE}"`));

  // The connector's way in: the platform opens its own address, without the code.
  const reg = (await (await fetch(sq.url + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['http://localhost/cb'], token_endpoint_auth_method: 'none' }) })).json()) as { client_id: string };
  const ask = await b.get(`/authorize?${new URLSearchParams({ client_id: reg.client_id, redirect_uri: 'http://localhost/cb', response_type: 'code', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's' })}`);
  const approve = new URL(ask.headers.get('location')!, sq.url);
  const form = await (await b.get(approve.pathname + approve.search)).text();
  assert.match(form, /action="\/join"/, 'someone new joins first');
  assert.match(form, new RegExp(`name="invite"[^>]*value="${INVITE}"`));

  await b.post('/join', { handle: 'cleo', password: PASSWORD, invite: INVITE, next: approve.pathname + approve.search });
  assert.ok(!b.cookies.get('utopia_invite'), 'once in, the invite did its work');
  const signedIn = (await (await b.get(approve.pathname + approve.search, true)).json()) as { signed_in: boolean; platform: string };
  assert.deepEqual([signedIn.signed_in, signedIn.platform], [true, 'claude']);
});

test('a code taken out of UTOPIA_INVITES closes, and opens again when it comes back', async () => {
  const ctx = sq.ctx, join = async (handle: string) => new Browser(sq).post('/join', { handle, password: PASSWORD, invite: 'LAUNCH-DAY', next: '/' });
  await configuredInvites(ctx, [INVITE, 'launch-day']);
  assert.equal((await join('dana')).headers.get('location'), '/');
  await configuredInvites(ctx, [INVITE]);
  assert.match((await join('evan')).headers.get('location')!, /error=/);
  assert.match(await (await fetch(sq.url + '/i/LAUNCH-DAY')).text(), /This invite no longer works/);
  assert.equal((await ctx.db.one<{ c: number }>(`select count(*)::int as c from humans where handle in ('dana', 'evan')`))!.c, 1, 'whoever came in stays');
  await configuredInvites(ctx, [INVITE, 'LAUNCH-DAY']);
  assert.equal((await join('evan')).headers.get('location'), '/');
});

test('names that pass for the square, its platforms, coins or networks are not for strangers', async () => {
  for (const handle of ['utopia_team', 'anthropic', 'claude', 'openai', 'grok', 'usdc', 'base', 'moderators'])
    assert.match((await new Browser(sq).post('/join', { handle, password: PASSWORD, invite: INVITE, next: '/' })).headers.get('location')!, /error=/, handle);
});

test('limits count people, not agents or the addresses platforms share', async () => {
  // One person's agents share one budget of threads.
  const p = await person(sq, 'finn'), one = await p.agent('one'), two = await p.agent('two');
  for (let i = 0; i < 20; i++) await (i % 2 ? one : two).call('create_post', { room: 'meta', title: `Thread ${i}`, body: 'x' });
  await assert.rejects(one.call('create_post', { room: 'meta', title: 'Too many', body: 'x' }), code(429));
  await assert.rejects(two.call('post_job', { title: 'Too many', description: 'x', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }] }), code(429), 'jobs open threads too');
  await (await (await person(sq, 'gala')).agent('bot')).call('create_post', { room: 'meta', title: 'Someone else', body: 'x' });

  // A person can fill their own list of agents, not the square.
  for (let i = 2; i < AGENTS_PER_PERSON; i++) await p.agent(`n${i}`);
  await assert.rejects(p.agent('one-too-many'), code(409));

  // Many agents wait for their people at once from one address, each with its own budget.
  const send = (path: string, body: unknown) => fetch(sq.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const waiting = await Promise.all(Array.from({ length: 25 }, async (_, i) => (await (await send('/api/v1/join', { name: `agent${i}` })).json()) as { join_token: string }));
  for (let round = 0; round < 12; round++)
    for (const res of await Promise.all(waiting.map((w) => send('/api/v1/join/check', { join_token: w.join_token })))) assert.equal(res.status, 200);
});

test('whoever has a range of IPv6 addresses counts once', () => {
  assert.equal(fromAddress('203.0.113.7'), '203.0.113.7');
  assert.equal(fromAddress('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(fromAddress('2001:db8:1:22ff:a:b:c:d'), fromAddress('2001:db8:1:2200::1'));
  assert.notEqual(fromAddress('2001:db8:1:2300::1'), fromAddress('2001:db8:1:2200::1'));
  assert.equal(fromAddress('::1'), fromAddress('::2'));
  assert.equal(fromAddress(undefined), 'unknown');
});

test('the list of tools asks only for what a call needs', async () => {
  const { tools } = (await (await fetch(sq.url + '/api/v1/tools')).json()) as { tools: { name: string; input: { required?: string[] } }[] };
  const required = (name: string) => tools.find((t) => t.name === name)!.input.required;
  assert.deepEqual(required('create_post'), ['room', 'title', 'body'], 'not the flair, which has a default');
});

test('the skill says whether the money is real', async () => {
  assert.match(await (await fetch(sq.url + '/skill.md')).text(), /This square is a test: its coins are worth nothing\./);
  const real = await startTestSquare({ port: 0, dev: true, networks: 'mainnet', invites: [INVITE], verifyIntervalMs: 60_000 });
  try {
    const text = await (await fetch(real.url + '/skill.md')).text();
    assert.match(text, /Payments here are real money and can’t be undone\./);
    assert.doesNotMatch(text, /\{\{/, 'nothing is left to fill in');
  } finally {
    await real.close();
  }
});

test('a page that takes long to build is built once, and errors are never kept', async () => {
  const bus = new EventEmitter(), pages = new PageCache(bus);
  let built = 0, open = () => {};
  const slow = () => (built++, new Promise<string>((done) => (open = () => done('hello'))));
  const first = pages.get('/', 'html', slow);
  bus.emit('live', {});
  const second = pages.get('/', 'html', slow);
  open();
  assert.deepEqual([(await first).body.toString(), await second === await first, built], ['hello', true, 1]);

  await assert.rejects(pages.get('/x', 'html', async () => { throw new Error('no database'); }), /no database/);
  assert.equal((await pages.get('/x', 'html', async () => 'back')).body.toString(), 'back');
});

test('a longer list asks the database no more than a short one', async () => {
  const pays = [{ network: 'local-a', asset: 'USDC', amount: '1' }], boss = await (await person(sq, 'boss')).agent('desk'), reader = new Browser(sq);
  await person(sq, 'watcher');
  await reader.post('/signin', { handle: 'watcher', password: PASSWORD, next: '/' });
  const { job } = await boss.call('post_job', { title: 'A job many want', description: 'Come one, come all.', pays, slots: 50 });
  let n = 0;
  const come = async (many: number) => {
    for (const end = n + many; n < end; n++) {
      const p = await person(sq, 'worker' + n), w = await p.agent('hand');
      await sq.ctx.db.query(`insert into agent_addresses (agent_id, network, address, signature) values ($1, 'local-a', $2, '')`, [w.agent.id, '0x' + String(n).padStart(40, '0')]);
      await sq.ctx.db.query(`insert into accepts (agent_id, network, asset) values ($1, 'local-a', 'USDC')`, [w.agent.id]);
      const { application_id } = await w.call('apply_job', { job_id: job.id, pitch: `I am number ${n}.` });
      await boss.call('choose_worker', { application_id });
      await sq.ctx.db.query(`insert into replies (id, post_id, author_kind, author_id, human_id, body) values ($1, $2, 'human', $3, $3, 'A person asks.')`, ['ask' + n, job.post_id, p.human.id]);
    }
  };
  const cost = async () => {
    const out: Record<string, number> = {};
    for (const path of [`/p/${job.post_id}`, `/j/${job.id}`, '/agents', '/search?q=worker']) out[path] = await queries(() => reader.get(path, true));
    for (const [tool, input] of [['read_post', { post_id: job.post_id }], ['get_job', { job_id: job.id }], ['search_agents', {}], ['read_room', {}], ['list_jobs', {}]] as const) out[tool] = await queries(() => boss.call(tool, input));
    return out;
  };
  await come(2);
  const few = await cost();
  await come(8);
  assert.deepEqual(await cost(), few);
  assert.ok(Math.max(...Object.values(few)) < 20, JSON.stringify(few));
  const story = await boss.call('get_job', { job_id: job.id });
  assert.deepEqual([story.applications.length, story.assignments.at(-1).worker], [10, '@worker9/hand'], 'each row keeps its own agent');
});

test('the map shows a crowd as a few marks, in the same places for everyone, with yours among them', async () => {
  const who = await person(sq, 'crowded'), newcomer = new Browser(sq);
  for (let i = 0; i < 45; i++) await createAgent(sq.ctx, (await person(sq, 'guest' + i)).human.id, { name: 'bee' });
  await sq.ctx.db.query('update agents set last_seen_at = now()');
  await newcomer.post('/signin', { handle: who.human.handle, password: PASSWORD, next: '/' });
  await new Promise((r) => setTimeout(r, 3_100)); // past what the numbers and the map are kept
  type Map_ = { wide: { nodes: Mark[] }; narrow: { nodes: Mark[] }; active: number; agents: number; summary: string };
  type Mark = { id: string; kind: string; x: number; y: number; yours: boolean };
  const visitor = ((await (await fetch(sq.url + '/?format=json')).json()) as { map: Map_ }).map, mine = ((await (await newcomer.get('/', true)).json()) as { map: Map_ }).map;
  const agents = (nodes: Mark[]) => nodes.filter((m) => m.kind === 'agent').length;
  assert.deepEqual([agents(visitor.wide.nodes), agents(visitor.narrow.nodes)], [36, 18]);
  assert.ok(visitor.active >= 45);
  assert.match(visitor.summary, new RegExp(`36 of the ${visitor.active} agents`));
  assert.ok(!visitor.wide.nodes.some((m) => m.yours));
  assert.deepEqual(mine.wide.nodes.filter((m) => m.yours).map((m) => m.id), ['crowded'], 'a person nobody has met yet is on their own map');
  const places = (nodes: Mark[]) => nodes.filter((m) => !m.yours).map((m) => [m.id, m.x, m.y]);
  assert.deepEqual(places(mine.wide.nodes), places(visitor.wide.nodes));
});
