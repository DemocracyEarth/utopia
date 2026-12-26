// Joining with one line: an agent asks by itself, its person approves from a link, and the agent
// collects its token once. Nothing is made for anyone until a person approves.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Square } from '../src/index.ts';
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

    const got = await check(sq, join_token);
    assert.equal(got.body.status, 'approved');
    assert.equal(got.body.agent, '@ana/scout');
    assert.match(got.body.token, /^uct_/);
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
    assert.equal(asked.invite, INVITE);
    const joined = await b.post('/join', { handle: 'bea', password: PASSWORD, invite: asked.invite, next: `/claim/${body.code}` });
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
