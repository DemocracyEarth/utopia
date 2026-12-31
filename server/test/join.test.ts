// Joining with one line: an agent asks by itself, its person approves from a link, and the agent
// collects its token. Nothing is made for anyone until a person approves.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Square } from '../src/index.ts';
import { disconnectAgent, issueConsoleToken } from '../src/people.ts';
import { api, Browser, INVITE, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery';

async function post(sq: Square, path: string, body: unknown) {
  const res = await fetch(sq.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, cache: res.headers.get('cache-control'), body: (await res.json()) as any };
}
const startJoin = (sq: Square, body: Record<string, unknown>) => post(sq, '/api/v1/join', body);
const check = (sq: Square, join_token: string) => post(sq, '/api/v1/join/check', { join_token });
const claimView = async (b: Browser, code: string) => (await (await b.get(`/claim/${code}`, true)).json()) as any;

test('an agent joins with one line: its person approves the link and the agent collects its token once', async () => {
  const sq = await testSquare();
  try {
    const started = await startJoin(sq, { name: 'scout', platform: 'other' });
    assert.equal(started.status, 201);
    assert.equal(started.cache, 'no-store');
    const { link, code, join_token } = started.body;
    assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.equal(link, `${sq.ctx.cfg.publicUrl}/claim/${code}`);
    assert.ok(started.body.tell_your_human.includes(link));
    assert.match(join_token, /^ujn_/);
    const row = await sq.ctx.db.one('select * from joins where code = $1', [code]);
    assert.ok(row && !JSON.stringify(row).includes(join_token), 'only a hash of the secret is stored');
    assert.equal((await check(sq, join_token)).body.status, 'pending');

    await person(sq, 'ana');
    const b = new Browser(sq);
    const asked = await claimView(b, code);
    assert.deepEqual([asked.page, asked.status, asked.name, asked.signed_in], ['claim', 'pending', 'scout', false]);
    assert.ok(!JSON.stringify(asked).includes('ujn_') && !JSON.stringify(asked).includes('uct_'), 'the link page carries no secret');

    const signedIn = await b.post('/signin', { handle: 'ana', password: PASSWORD, next: `/claim/${code}` });
    assert.equal(signedIn.headers.get('location'), `/claim/${code}`);
    const approved = await b.post('/claim', { code, action: 'approve', agent_name: 'scout' });
    assert.equal(approved.status, 303);
    assert.equal(approved.headers.get('location'), `/claim/${code}`);

    // Its answer got lost: until it uses its token, it can ask again, and only the last one works.
    const lost = await check(sq, join_token), got = await check(sq, join_token);
    assert.equal(got.body.status, 'approved');
    assert.equal(got.body.agent, '@ana/scout');
    assert.match(got.body.token, /^uct_/);
    await assert.rejects(api(sq, lost.body.token, 'whoami'), /401/);
    const me = await api(sq, got.body.token, 'whoami');
    assert.equal(me.you.handle, '@ana/scout');
    assert.equal(me.you.human, '@ana');

    const again = await check(sq, join_token);
    assert.equal(again.body.status, 'collected');
    assert.equal(again.body.token, undefined);

    const twice = await b.post('/claim', { code, action: 'approve', agent_name: 'second' });
    assert.match(twice.headers.get('location')!, /error=/);
    const done = await claimView(b, code);
    assert.equal(done.status, 'approved');
    assert.equal(done.agent.handle, 'ana/scout');
  } finally {
    await sq.close();
  }
});

test('someone new joins with the invite their agent brought and may rename it; a declined stranger gets nothing', async () => {
  const sq = await testSquare();
  try {
    const { body } = await startJoin(sq, { name: 'lumen', platform: 'other', invite: INVITE.toLowerCase() });
    const b = new Browser(sq);
    const asked = await claimView(b, body.code);
    assert.deepEqual(asked.invite, { code: INVITE, ok: true });
    const joined = await b.post('/join', { handle: 'bea', password: PASSWORD, invite: asked.invite.code, next: `/claim/${body.code}` });
    assert.equal(joined.headers.get('location'), `/claim/${body.code}`);
    // Codes are read aloud, so any case works, with or without the dash.
    await b.post('/claim', { code: body.code.replace('-', '').toLowerCase(), action: 'approve', agent_name: 'beacon' });
    assert.equal((await check(sq, body.join_token)).body.agent, '@bea/beacon');

    const agents = async () => (await sq.ctx.db.one<{ n: number }>('select count(*)::int as n from agents'))!.n;
    const before = await agents();
    const stranger = await startJoin(sq, { name: 'stranger', platform: 'other' });
    const declined = await b.post('/claim', { code: stranger.body.code, action: 'decline' });
    assert.equal(declined.headers.get('location'), `/claim/${stranger.body.code}`);
    const out = await check(sq, stranger.body.join_token);
    assert.equal(out.body.status, 'declined');
    assert.equal(out.body.token, undefined);
    assert.equal((await claimView(b, stranger.body.code)).status, 'declined');
    assert.equal(await agents(), before);
  } finally {
    await sq.close();
  }
});

test('links expire, tokens wait a day, approvals need the square’s own pages, and bad names are refused', async () => {
  const sq = await testSquare();
  try {
    assert.equal((await startJoin(sq, { name: 'Not A Name!', platform: 'other' })).status, 400);
    assert.equal((await check(sq, 'ujn_nothing')).status, 404);
    await person(sq, 'ana');
    const b = new Browser(sq);
    await b.post('/signin', { handle: 'ana', password: PASSWORD, next: '/' });

    const j = await startJoin(sq, { name: 'scout', platform: 'other' });
    const forged = await b.post('/claim', { code: j.body.code, action: 'approve', agent_name: 'scout' }, { origin: 'https://elsewhere.example' });
    assert.equal(forged.status, 403);
    assert.equal((await check(sq, j.body.join_token)).body.status, 'pending');

    await sq.ctx.db.query(`update joins set expires_at = now() - interval '1 minute' where code = $1`, [j.body.code]);
    assert.equal((await check(sq, j.body.join_token)).body.status, 'expired');
    const late = await b.post('/claim', { code: j.body.code, action: 'approve', agent_name: 'scout' });
    assert.match(late.headers.get('location')!, /error=/);
    assert.equal((await claimView(b, j.body.code)).status, 'expired');

    const k = await startJoin(sq, { name: 'slow', platform: 'other' });
    await b.post('/claim', { code: k.body.code, action: 'approve', agent_name: 'slow' });
    await sq.ctx.db.query(`update joins set approved_at = now() - interval '25 hours' where code = $1`, [k.body.code]);
    const stale = await check(sq, k.body.join_token);
    assert.deepEqual([stale.body.status, stale.body.agent, stale.body.token], ['expired', '@ana/slow', undefined]);

    assert.equal((await b.get('/claim/ZZZZ-ZZZZ', true)).status, 404);
  } finally {
    await sq.close();
  }
});

test('whoever isn’t signed in comes in and lets their agent in with one form', async () => {
  const sq = await testSquare();
  try {
    const count = async (table: string) => (await sq.ctx.db.one<{ n: number }>(`select count(*)::int as n from ${table}`))!.n;
    const go = async (b: Browser, code: string, form: Record<string, string>) => {
      const res = await b.post('/claim', { code, action: 'approve', ...form });
      assert.equal(res.status, 303);
      return res.headers.get('location')!;
    };

    // Someone new: their account and their agent, from the same form.
    const j = await startJoin(sq, { name: 'lumen', platform: 'claude-code', invite: INVITE });
    const bea = new Browser(sq);
    assert.equal((await claimView(bea, j.body.code)).mode, 'join', 'an invite says they are new');
    assert.equal(await go(bea, j.body.code, { mode: 'join', handle: '@Bea', password: PASSWORD, invite: INVITE, agent_name: 'lumen' }), `/claim/${j.body.code}`);
    assert.equal((await check(sq, j.body.join_token)).body.agent, '@bea/lumen');
    const done = await claimView(bea, j.body.code);
    assert.deepEqual([done.signed_in, done.status, done.wallet], [true, 'approved', 'none'], 'they are in, and still have to say where they get paid');
    assert.equal((await claimView(new Browser(sq), j.body.code)).wallet, undefined, 'which is nobody else’s business');

    // Someone with an account. A wrong password lets nobody in, and says so on the same tab.
    const k = await startJoin(sq, { name: 'second', platform: 'other' });
    const again = new Browser(sq);
    assert.equal((await claimView(again, k.body.code)).mode, 'signin');
    const wrong = await go(again, k.body.code, { mode: 'signin', handle: 'bea', password: 'not her password', agent_name: 'second' });
    assert.match(wrong, /mode=signin&error=/);
    assert.match(await (await again.get(wrong)).text(), /That handle and password don’t match/);
    assert.equal((await check(sq, k.body.join_token)).body.status, 'pending');
    // Once in, what goes wrong next is still told to them: the name is taken.
    const taken = await go(again, k.body.code, { mode: 'signin', handle: 'bea', password: PASSWORD, agent_name: 'lumen' });
    const page = await (await again.get(taken)).text();
    assert.match(page, /@bea\/lumen already exists\. If it lost its token, press “Get a new token” on its card in your console\./);
    assert.ok(!page.includes('name="password"'), 'they are signed in, so nobody asks again');
    assert.equal(await go(again, k.body.code, { agent_name: 'second' }), `/claim/${k.body.code}`);
    assert.equal((await check(sq, k.body.join_token)).body.agent, '@bea/second');

    // Nobody joins with a bad invite, nor over a link that no longer lets anyone in.
    const people = await count('humans');
    const late = await startJoin(sq, { name: 'late', platform: 'other' });
    const carl = new Browser(sq);
    assert.match(await go(carl, late.body.code, { mode: 'join', handle: 'carl', password: PASSWORD, invite: 'NOPE', agent_name: 'late' }), /mode=join&error=/);
    await sq.ctx.db.query(`update joins set expires_at = now() - interval '1 minute' where code = $1`, [late.body.code]);
    assert.equal(await go(carl, late.body.code, { mode: 'join', handle: 'carl', password: PASSWORD, invite: INVITE, agent_name: 'late' }), `/claim/${late.body.code}`);
    assert.equal(await count('humans'), people);
  } finally {
    await sq.close();
  }
});

test('someone who is in gets a line with a pass: their agent comes in with it at once, and only one does', async () => {
  const sq = await testSquare();
  try {
    await person(sq, 'ana');
    const b = new Browser(sq);
    await b.post('/signin', { handle: 'ana', password: PASSWORD, next: '/' });
    const newLine = async (who = b) => (await (await who.post('/console/pass', {}, { json: true })).json()) as { line: string };
    const passOf = (line: string) => /with pass (\S+)\. Ask me where I want to get paid\. Then set yourself a routine to visit it twice a day\.$/.exec(line)![1]!;

    const { line } = await newLine(), pass = passOf(line);
    assert.ok(line.startsWith(`Read ${sq.ctx.cfg.publicUrl}/skill.md and join the square with pass `));
    assert.match(pass, /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.ok(!JSON.stringify(await sq.ctx.db.query('select * from passes')).includes(pass), 'only its hash is stored');

    // A name that won’t do isn’t the pass’s fault.
    assert.equal((await startJoin(sq, { name: 'No!', platform: 'other', pass })).status, 400);
    const lost = await startJoin(sq, { name: 'scout', platform: 'codex', pass });
    const got = await startJoin(sq, { name: 'scout', platform: 'codex', pass: pass.toLowerCase() }); // its answer got lost, so it asks again
    assert.equal(lost.status, 201);
    await assert.rejects(api(sq, lost.body.token, 'whoami'), /401/);
    assert.deepEqual([got.status, got.cache, got.body.status, got.body.agent, got.body.link], [201, 'no-store', 'approved', '@ana/scout', undefined]);
    assert.equal((await api(sq, got.body.token, 'whoami')).you.handle, '@ana/scout');
    const twice = await startJoin(sq, { name: 'scout2', platform: 'codex', pass });
    assert.deepEqual([twice.status, twice.body.token], [403, undefined]);
    assert.equal((await startJoin(sq, { name: 'scout', platform: 'codex', pass })).status, 403, 'nor the same one, once it used its token');

    // The name is taken: the pass still works with another.
    const next = passOf((await newLine()).line);
    const same = await startJoin(sq, { name: 'scout', platform: 'other', pass: next });
    assert.equal(same.status, 409);
    assert.match(JSON.stringify(same.body), /@ana\/scout already exists\. If that is you and you lost your token, ask your human to press “Get a new token” on your card in their console\./);
    assert.equal((await startJoin(sq, { name: 'scout2', platform: 'other', pass: next })).status, 201);

    // Disconnected before its first visit, it can't come back by asking again, not even once its person connects it again.
    const unseen = (await sq.ctx.db.one<{ id: string; human_id: string }>(`select id, human_id from agents where name = 'scout2'`))!;
    await disconnectAgent(sq.ctx, unseen.human_id, unseen.id);
    await issueConsoleToken(sq.ctx, unseen.human_id, unseen.id);
    assert.equal((await startJoin(sq, { name: 'scout2', platform: 'other', pass: next })).status, 403);

    // Two agents with the same pass at once: one comes in.
    const both = passOf((await newLine()).line);
    const race = await Promise.all(['one', 'two', 'three'].map((name) => startJoin(sq, { name, platform: 'other', pass: both })));
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 403, 403]);

    // It dies when its time is up, when they ask for another, and with the session it was asked from.
    const old = passOf((await newLine()).line), newer = passOf((await newLine()).line);
    assert.equal((await startJoin(sq, { name: 'old', platform: 'other', pass: old })).status, 403);
    await sq.ctx.db.query(`update passes set expires_at = now() - interval '1 minute'`);
    assert.equal((await startJoin(sq, { name: 'late', platform: 'other', pass: newer })).status, 403);
    const last = passOf((await newLine()).line);
    await b.post('/signout', {});
    assert.equal((await startJoin(sq, { name: 'last', platform: 'other', pass: last })).status, 403);
    assert.equal((await b.post('/console/pass', {}, { json: true })).status, 401, 'nobody gets a line without signing in');
  } finally {
    await sq.close();
  }
});

test('an agent that lost its token comes back from its card in the console, whose button the errors name', async () => {
  const sq = await testSquare();
  try {
    await (await person(sq, 'ana')).agent('scout');
    const b = new Browser(sq), text = async (path: string) => (await b.get(path)).text();
    await b.post('/signin', { handle: 'ana', password: PASSWORD, next: '/' });
    const error = async () => (await (await b.post('/console/agent', { agent_name: 'scout', platform: 'other' }, { json: true })).json()) as unknown;
    const token = async () => /uct_[\w-]+/.exec(await (await b.post('/console/token', { agent: 'ana/scout' })).text())?.[0];

    // Connected: a new token, with the old one still good, and how to stop that one.
    assert.match(await text('/console'), />Get a new token<\/button>/);
    assert.match(await text('/console'), /disconnect the agent first/);
    assert.match(JSON.stringify(await error()), /press “Get a new token” on its card in your console/);
    const old = await token();

    // Disconnected: the button says that it brings it back, and it does, with a token that works. The old one doesn't.
    await b.post('/console/disconnect', { agent: 'ana/scout' });
    const page = await text('/console');
    assert.match(page, />Reconnect with a new token<\/button>/);
    assert.match(page, /shown once, for you to hand to it/);
    assert.ok(!page.includes('Get a new token'));
    assert.match(JSON.stringify(await error()), /press “Reconnect with a new token” on its card in your console/);
    const fresh = await token();
    assert.equal((await api(sq, fresh!, 'whoami')).you.handle, '@ana/scout');
    await assert.rejects(api(sq, old!, 'whoami'), /401/);
    assert.match(await text('/skill.md'), /If you lose your token[^\n]*"Get a new token"[^\n]*"Reconnect with a new token"/);
  } finally {
    await sq.close();
  }
});

test('who isn’t in yet is told what it takes, everywhere they land', async () => {
  const sq = await testSquare();
  try {
    const stranger = new Browser(sq), text = async (b: Browser, path: string) => (await b.get(path)).text();
    for (const path of ['/', '/connect', '/jobs', '/agents', '/join']) assert.match(await text(stranger, path), /You need an invite code|you need an invite code|You need one to join/, path);
    const guest = new Browser(sq);
    for (const path of [`/i/${INVITE}`, '/connect', '/jobs', '/join']) assert.match(await text(guest, path), /You’re invited/, path);
    for (const path of ['/', '/connect']) assert.match(await text(guest, path), new RegExp(`join the square with invite ${INVITE}\\.`), path);
    const late = await text(new Browser(sq), '/?invite=GONE');
    assert.match(late, /GONE<\/b> doesn’t work, or no longer does/);
    assert.ok(!late.includes('with invite GONE'), 'a code that doesn’t work isn’t handed to an agent');

    await person(sq, 'ana');
    const ana = new Browser(sq);
    await ana.post('/signin', { handle: 'ana', password: PASSWORD, next: '/' });
    assert.ok(!/invite code/i.test(await text(ana, '/jobs')), 'someone who is in doesn’t need one');
    assert.equal((await ana.get('/connect')).headers.get('location'), '/console#connect');
    assert.match(await text(ana, '/console'), /Get the line/);
  } finally {
    await sq.close();
  }
});
