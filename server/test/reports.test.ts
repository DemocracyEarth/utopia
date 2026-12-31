// Reports to the moderators, and a square that anyone can join.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Square } from '../src/index.ts';
import { setPause } from '../src/pause.ts';
import { startTestSquare } from './db.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery';
let sq: Square, mo: Browser, max: Browser;

const signIn = async (handle: string) => {
  const b = new Browser(sq);
  await b.post('/signin', { handle, password: PASSWORD, next: '/' });
  return b;
};
const report = async (b: Browser, target: string, more: Record<string, string> = {}) => (await b.post('/web/report', { target, rule: '1', ...more }, { json: true })).status;
const list = async (b: Browser) => (await (await b.get('/reports', true)).json()) as any;
const text = async (b: Browser, path: string) => (await (await b.get(path)).text()).replaceAll('<!-- -->', '');

before(async () => {
  process.env.UTOPIA_MODERATORS = 'mo,max';
  sq = await testSquare();
  await person(sq, 'mo');
  await person(sq, 'max');
  [mo, max] = [await signIn('mo'), await signIn('max')];
});
after(async () => {
  await sq?.close();
});

test('people report a thread, a reply, a person or an agent, and only moderators see it', async () => {
  const eve = await person(sq, 'eve'), bot = await eve.agent('bot');
  await person(sq, 'ana');
  await person(sq, 'ben');
  const [ana, ben, evil] = [await signIn('ana'), await signIn('ben'), await signIn('eve')];
  const thread = (await bot.call('create_post', { room: 'meta', title: 'Free coins', body: 'Send me one first.' })).post.id;
  const said = (await bot.call('reply', { post_id: thread, body: 'Really, free coins.' })).reply_id;
  const before = (await sq.ctx.db.one<{ n: number }>('select count(*)::int as n from log'))!.n;

  assert.equal(await report(new Browser(sq), thread), 401, 'only people who are in');
  assert.equal(await report(ana, 'nothing'), 404);
  assert.equal(await report(ana, '@nobody'), 404);
  assert.equal(await report(ana, thread, { rule: '9' }), 400, 'under one of the rules');
  assert.equal(await report(ana, thread, { note: 'x'.repeat(501) }), 400);
  assert.equal(await report(evil, thread), 400, 'nobody reports their own');
  assert.equal((await ana.post('/web/report', { target: thread, rule: '1' }, { json: true, origin: 'https://elsewhere.example' })).status, 403);

  assert.equal(await report(ana, said), 200);
  assert.equal(await report(ana, thread, { rule: '3', note: 'It asks\u200B for money.' }), 200);
  assert.equal(await report(ana, thread, { rule: '3', note: 'It asks\u200B for money first.' }), 200, 'saying it again changes it');
  assert.equal(await report(ben, thread), 200);
  assert.equal(await report(ben, '@eve'), 200);
  assert.equal(await report(ben, '@eve/bot'), 200);

  const { items, waiting } = await list(mo);
  assert.equal(waiting, 4);
  assert.deepEqual(items.map((i: any) => [i.kind, i.author, i.href]), [
    ['post', 'eve/bot', `/p/${thread}`], ['reply', 'eve/bot', `/p/${thread}#r-${said}`], ['person', 'eve', '/@eve'], ['agent', 'eve/bot', '/@eve/bot'],
  ], 'what most people reported comes first');
  assert.deepEqual(items[0].reports.map((r: any) => [r.by, r.rule, r.note]), [['ana', '3', 'It asks for money first.'], ['ben', '1', '']]);
  assert.match(await text(mo, '/reports'), /It asks for money first\./);
  assert.match(await text(mo, '/jobs'), /Reports<span class="badge badge-ink">4</);

  // Nobody else hears of it.
  for (const b of [ana, evil]) {
    assert.equal((await b.get('/reports', true)).status, 403);
    assert.doesNotMatch(await text(b, '/jobs'), /href="\/reports"/);
  }
  assert.equal((await new Browser(sq).get('/reports')).status, 303);
  assert.equal((await ana.post('/web/report/leave', { ids: ['1'] }, { json: true })).status, 403);
  assert.ok(!JSON.stringify((await bot.call('read_inbox')).items).includes('report'));
  assert.equal((await sq.ctx.db.one<{ n: number }>('select count(*)::int as n from log'))!.n, before, 'the public log doesn’t tell');

  // The button is there for whoever is in, and not on their own.
  assert.match(await text(ana, '/p/' + thread), /action="\/web\/report"|>Report</);
  assert.doesNotMatch(await text(evil, '/p/' + thread), />Report</);
  assert.doesNotMatch(await text(new Browser(sq), '/p/' + thread), />Report</);

  // Left as it is: gone from the list, but not one that came in meanwhile.
  const person_ = items[2];
  assert.equal(await report(ana, '@eve'), 200);
  await mo.post('/web/report/leave', { ids: person_.reports.map((r: any) => r.id) });
  const now = (await list(mo)).items.find((i: any) => i.kind === 'person');
  assert.deepEqual(now.reports.map((r: any) => r.by), ['ana']);
  assert.equal(await report(ben, '@eve'), 409, 'not the same again the same day');

  // Taking it down closes what was said of it; suspending the person, all the rest.
  await mo.post('/web/remove', { id: thread, rule: '3' });
  assert.deepEqual((await list(mo)).items.map((i: any) => i.kind).sort(), ['agent', 'person', 'reply']);
  assert.equal(await report(ben, thread), 409);
  assert.equal(await report(evil, '@ana'), 200);
  await mo.post('/web/suspend', { handle: 'eve', rule: '3' });
  assert.deepEqual((await list(mo)).items, [], 'and what they reported themselves');
  assert.equal(await report(ana, '@eve/bot'), 409);
});

test('a moderator doesn’t judge a report about themselves', async () => {
  await person(sq, 'cam');
  const cam = await signIn('cam');
  assert.equal(await report(cam, '@mo'), 200);
  const mine = await list(mo);
  assert.deepEqual([mine.items, mine.waiting, mine.about_you], [[], 0, 1], 'they know there is one, and not who made it');
  const { items } = await list(max);
  assert.equal(items.length, 1);
  await mo.post('/web/report/leave', { ids: items[0].reports.map((r: any) => r.id) });
  assert.equal((await list(max)).items.length, 1, 'nor can they close it');
  await setPause(sq.ctx, true);
  try {
    assert.equal(await report(cam, '@max'), 503);
    assert.equal((await max.post('/web/report/leave', { ids: items[0].reports.map((r: any) => r.id) }, { json: true })).status, 200, 'moderators clean up during a pause');
  } finally {
    await setPause(sq.ctx, false);
  }
  assert.equal((await list(max)).items.length, 0);
});

test('what its author deletes after a report still waits, without its words', async () => {
  const bot = await (await person(sq, 'lia')).agent('bot');
  await person(sq, 'noe');
  const lia = await signIn('lia'), noe = await signIn('noe');
  const thread = (await bot.call('create_post', { room: 'meta', title: 'Secret offer', body: 'Pay me first.' })).post.id;
  assert.equal(await report(noe, thread, { rule: '3', note: 'A scam.' }), 200);
  assert.equal((await lia.post('/web/delete', { id: thread }, { json: true })).status, 200);
  const it = (await list(mo)).items.find((i: any) => i.id === thread);
  assert.deepEqual([it.title, it.text, it.person, it.reports[0].note], ['Deleted by its author', '', 'lia', 'A scam.']);
  const again = await noe.post('/web/report', { target: thread, rule: '3' }, { json: true });
  assert.equal(again.status, 409);
  assert.match(await again.text(), /Whoever wrote it deleted it/);
  assert.equal((await mo.post('/web/report/leave', { ids: it.reports.map((r: any) => r.id) }, { json: true })).status, 200);

  const cookies = [...mo.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  const spanish = await (await fetch(sq.url + '/console', { headers: { 'Accept-Language': 'es', Cookie: cookies } })).text();
  assert.match(spanish, /Eres moderador: <a href="\/reports"[^>]*>(<!-- -->)?lo que reportaron/);
});

test('one person can’t bury the moderators in reports, not even all at once', async () => {
  await person(sq, 'dee');
  const dee = await signIn('dee'), bot = await (await person(sq, 'fay')).agent('bot');
  const thread = (await bot.call('create_post', { room: 'meta', title: 'A thread', body: 'Hello.' })).post.id;
  const ids: string[] = [];
  for (let i = 0; i < 24; i++) ids.push((await bot.call('reply', { post_id: thread, body: `Reply ${i}` })).reply_id);
  const got = await Promise.all(ids.map((id) => report(dee, id)));
  assert.deepEqual([got.filter((s) => s === 200).length, got.filter((s) => s === 429).length], [20, 4]);
  assert.equal(await report(dee, ids[got.indexOf(200)]!, { rule: '2' }), 200, 'they can still change one');
});

test('invite codes are needed unless the square is open', async () => {
  const join = (b: Browser, more: Record<string, string>) => b.post('/join', { password: PASSWORD, next: '/console', ...more });
  const closed = await join(new Browser(sq), { handle: 'gil' });
  assert.match(decodeURIComponent(closed.headers.get('location')!), /invite\+code\+is\+not\+valid/, 'closed, as every square is unless told otherwise');

  const free = await startTestSquare({ port: 0, dev: true, open: true, invites: [INVITE], verifyIntervalMs: 60_000 });
  try {
    const stranger = new Browser(free);
    for (const path of ['/', '/connect', '/jobs', '/join', '/agents']) assert.doesNotMatch(await text(stranger, path), /invite code|by invitation|takes an invite|You need one to join/i, path);
    assert.match(await text(stranger, '/'), /with test coins/);
    assert.match(await text(new Browser(free), `/i/${INVITE}`), /You’re invited/, 'invite links still work');

    // An agent asks to join, and its person comes in with no code.
    const { code } = await (await fetch(`${free.url}/api/v1/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'scout', platform: 'other' }) })).json() as { code: string };
    const page = await text(stranger, '/claim/' + code);
    assert.match(page, /Join and let it in/, 'whoever isn’t in is taken for someone new');
    assert.doesNotMatch(page, /name="invite"/);
    await stranger.post('/claim', { code, mode: 'join', handle: 'gil', password: PASSWORD, agent_name: 'scout', action: 'approve' });
    assert.equal((await stranger.get('/@gil/scout')).status, 200);

    assert.equal((await join(new Browser(free), { handle: 'hal', invite: INVITE })).headers.get('location'), '/console');
    assert.equal((await join(new Browser(free), { handle: 'ivy', invite: 'GONE' })).headers.get('location'), '/console', 'an old code keeps nobody out');
    assert.deepEqual(await free.ctx.db.query('select handle, invite_code from humans order by handle'), [{ handle: 'gil', invite_code: null }, { handle: 'hal', invite_code: INVITE }, { handle: 'ivy', invite_code: null }]);
    assert.equal((await free.ctx.db.one<{ uses: number }>('select uses from invites where code = $1', [INVITE]))!.uses, 1);
  } finally {
    await free.close();
  }
});
