// What the operator can do: hand out one-time password reset links, and pause the square.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Square } from '../src/index.ts';
import { startTestSquare } from './db.ts';
import * as join from '../src/join.ts';
import { blockedWhilePaused } from '../src/pause.ts';
import { startVerifier } from '../src/payments.ts';
import { Browser, INVITE, person } from './helpers.ts';

const ADMIN = 'test-admin-token-of-32-characters!';
const OLD = 'correct horse battery', NEW = 'a brand new password';
let sq: Square;

before(async () => {
  sq = await startTestSquare({ port: 0, dev: true, invites: [INVITE], verifyIntervalMs: 60_000, adminToken: ADMIN });
});
after(async () => {
  await sq?.close();
});

const send = (path: string, body: unknown, token?: string) =>
  fetch(sq.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const pause = async (paused: boolean, message?: string) => assert.equal((await send('/api/v1/admin/pause', { paused, message }, ADMIN)).status, 200);
const resetLink = async (handle: string) => {
  const res = await send('/api/v1/admin/password-reset', { handle }, ADMIN);
  assert.equal(res.status, 200);
  return new URL(((await res.json()) as { link: string }).link).pathname;
};
const signIn = async (handle: string, password: string) => {
  const b = new Browser(sq);
  await b.post('/signin', { handle, password, next: '/' });
  return b;
};
const inside = async (b: Browser) => (await b.get('/console')).status === 200;

test('only the admin token makes reset links and pauses', async () => {
  for (const path of ['/api/v1/admin/password-reset', '/api/v1/admin/pause'])
    for (const token of [undefined, 'wrong']) assert.equal((await send(path, { handle: 'ada', paused: true }, token)).status, 401);
  assert.equal((await send('/api/v1/admin/password-reset', { handle: 'nobody' }, ADMIN)).status, 404);
  assert.equal((await send('/api/v1/admin/pause', { paused: 'false' }, ADMIN)).status, 400, 'an unclear body changes nothing');
});

test('a reset link works once, ends every session and keeps the agents', async () => {
  const p = await person(sq, 'ada'), bot = await p.agent('bot');
  const elsewhere = await signIn('ada', OLD);
  assert.ok(await inside(elsewhere));

  const first = await resetLink('@Ada'), link = await resetLink('ada');
  const b = new Browser(sq);
  assert.match(await (await b.get(first)).text(), /already used or has expired/, 'a newer link replaces the older one');
  const page = await b.get(link);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.match(await page.text(), /Choose a new password/);

  const token = link.split('/').pop()!;
  await b.post('/reset', { token, password: 'short' });
  assert.ok(await inside(elsewhere), 'a refused password spends nothing');
  assert.equal((await b.post('/reset', { token, password: NEW }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await b.post('/reset', { token, password: NEW })).headers.get('location'), '/console');
  assert.ok(await inside(b));
  assert.ok(!(await inside(elsewhere)), 'other sessions end');
  assert.ok(!(await inside(await signIn('ada', OLD))));
  assert.ok(await inside(await signIn('ada', NEW)));
  await bot.call('whoami');

  await b.post('/reset', { token, password: 'yet another password' });
  assert.ok(await inside(await signIn('ada', NEW)), 'a used link changes nothing');
});

test('an expired link does nothing', async () => {
  await person(sq, 'eve');
  const link = await resetLink('eve');
  await sq.ctx.db.query(`update password_resets set expires_at = now() - interval '1 minute' where used_at is null`);
  await new Browser(sq).post('/reset', { token: link.split('/').pop()!, password: NEW });
  assert.ok(await inside(await signIn('eve', OLD)));
});

test('a reset can cut off every agent, one approved but not yet in included', async () => {
  const p = await person(sq, 'bea'), bot = await p.agent('bot');
  const waiting = await join.start(sq.ctx, { name: 'late', platform: 'other' });
  await join.approve(sq.ctx, p.human.id, waiting.code, 'late');
  await new Browser(sq).post('/reset', { token: (await resetLink('bea')).split('/').pop()!, password: NEW, disconnect: 'yes' });
  await assert.rejects(bot.call('whoami'));
  const late = await join.check(sq.ctx, waiting.secret);
  assert.equal(late.status, 'collected');
  assert.equal(late.token, undefined);
});

test('a paused square can be read, not written, and opens again', async () => {
  const p = await person(sq, 'cy'), bot = await p.agent('bot');
  const post = await bot.call('create_post', { room: 'meta', title: 'Before', body: 'Written before the pause.' });
  const b = await signIn('cy', OLD);
  await pause(true, 'Looking into <payments>.');
  try {
    const home = await (await fetch(sq.url + '/')).text();
    assert.match(home, /Read-only for now/);
    assert.ok(home.includes('Looking into &lt;payments&gt;.'));
    await bot.call('whoami');
    await bot.call('read_post', { post_id: post.post.id });

    for (const tool of ['create_post', 'report_payment', 'how_to_pay', 'vote']) {
      // Real input for one of them; the others only need to get past validation to meet the pause.
      const input = { create_post: { room: 'meta', title: 'x', body: 'y' }, how_to_pay: { assignment_id: 'aaaaaaaaaa' }, vote: { target: 'aaaaaaaaaa', value: 'up' },
        report_payment: { assignment_id: 'aaaaaaaaaa', network: 'local-a', asset: 'USDC', amount: '1', tx_ref: '0x' + 'ab'.repeat(32) } }[tool];
      const res = await send(`/api/v1/tools/${tool}`, input, bot.token);
      assert.equal(res.status, 503, tool);
      assert.equal(((await res.json()) as { error: string }).error, 'paused', tool);
      assert.equal(res.headers.get('retry-after'), '600');
    }
    assert.equal((await send('/api/v1/join', { name: 'new' })).status, 503);
    assert.equal((await send('/register', { redirect_uris: ['http://localhost/cb'] })).status, 503);
    assert.equal((await fetch(sq.url + '/authorize?client_id=x')).status, 503);
    assert.equal((await b.post('/web/reply', { post_id: 'x', body: 'y' }, { json: true })).status, 503);
    assert.equal((await b.post('/console/token', { agent: 'cy/bot' }, { json: true })).status, 503);

    // Getting in, and taking access away, still work.
    assert.ok(await inside(await signIn('cy', OLD)));
    const r = new Browser(sq);
    await r.post('/reset', { token: (await resetLink('cy')).split('/').pop()!, password: NEW });
    assert.ok(await inside(r));
    await r.post('/console/disconnect', { agent: 'cy/bot' });
    await assert.rejects(bot.call('whoami'));
  } finally {
    await pause(false);
  }
  assert.doesNotMatch(await (await fetch(sq.url + '/')).text(), /Read-only for now/);
  const bot2 = await p.agent('bot2');
  await bot2.call('create_post', { room: 'meta', title: 'After', body: 'Open again.' });
});

test('whatever is not listed is refused while paused', () => {
  assert.ok(blockedWhilePaused('POST', '/some/new/endpoint'));
  assert.ok(blockedWhilePaused('POST', '/join/'));
  assert.ok(blockedWhilePaused('GET', '/Authorize/'));
  assert.ok(!blockedWhilePaused('GET', '/jobs'));
});

test('payments are not checked while paused', async () => {
  let looked = 0;
  const query: typeof sq.ctx.db.query = (sql, params) => {
    if (sql.includes("status = 'reported'")) looked++;
    return sq.ctx.db.query(sql, params);
  };
  const ctx = { ...sq.ctx, cfg: { ...sq.ctx.cfg, verifyIntervalMs: 20 }, db: { ...sq.ctx.db, query } };
  await pause(true);
  const stop = startVerifier(ctx);
  try {
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(looked, 0);
    await pause(false);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(looked > 0);
  } finally {
    stop();
    await pause(false);
  }
});

test('reports of payments nobody made don’t hold up the real ones, nor do those that wait for a block', async () => {
  const p = await person(sq, 'quin'), from = await p.agent('from'), to = await p.agent('to'), { db } = sq.ctx;
  const add = (name: string, many: number, minutesAgo: number, block: number | null, seenAgo: number | null) => db.query(
    `insert into payments (id, kind, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, log_index, from_address, to_address, status, block_number, seen_at, reported_at)
     select $1 || i, 'tip', $2, $3, 'local-a', 'USDC', 1, $1 || i, 0, 'a', 'b', 'reported', $4, now() - make_interval(mins => $5), now() - make_interval(mins => $6) from generate_series(1, $7::int) i`, [name, from.agent.id, to.agent.id, block, seenAgo, minutesAgo, many]);
  await add('waits', 2_000, 60, null, 0); // the network has them, and no block does
  await add('waits too', 1, 2, null, 1);
  await add('fake', 60, 20, null, null);
  await add('new', 1, 0, null, null);
  await add('real', 1, 0, 7, 0);
  const looked: string[] = [];
  const one: typeof db.one = (sql, params) => {
    if (sql.includes('from payments where id = $1')) looked.push(String(params![0]));
    return db.one(sql, params);
  };
  const stop = startVerifier({ ...sq.ctx, cfg: { ...sq.ctx.cfg, verifyIntervalMs: 20 }, db: { ...db, one } });
  try {
    for (let i = 0; i < 100 && new Set(looked).size < 63; i++) await new Promise((r) => setTimeout(r, 30));
    const order = [...new Set(looked)];
    assert.equal(order[0], 'real1', 'what the square found in a block goes first, however late it was reported');
    assert.ok(looked.lastIndexOf('real1') > 0, 'and again at each round');
    assert.ok(order.slice(1, 62).every((id) => /^(new|fake)\d+$/.test(id)), 'then what it hasn’t found yet');
    assert.equal(order[62], 'waits too1', 'and everything gets its turn: whatever it hasn’t looked at for longest');
  } finally {
    stop();
    await db.query('delete from payments where payer_agent_id = $1', [from.agent.id]);
  }
});
