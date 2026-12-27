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

/** Runs the verifier on payments of these people, already reported, and says which it looked at and in what order. `slow`
 *  says how long a look takes. */
async function looks(people: string[], add: (add: (who: string, name: string, many: number, o?: { network?: string; ago?: number; block?: number; seen?: number }) => Promise<unknown>) => Promise<unknown>, enough: (looked: string[]) => boolean, slow = (_id: string) => 0) {
  const { db } = sq.ctx, agents: Record<string, string> = {}, to = await (await person(sq, `${people[0]}_payee`)).agent('to'), looked: string[] = [];
  for (const who of people) agents[who] = (await (await person(sq, who)).agent('from')).agent.id;
  await add((who, name, many, { network = 'local-a', ago = 0, block, seen } = {}) => db.query(
    `insert into payments (id, kind, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, log_index, from_address, to_address, status, block_number, seen_at, reported_at)
     select $1 || i, 'tip', coalesce($2, '!' || i), $3, $4, 'USDC', 1, $1 || i, 0, 'a', 'b', 'reported', $5, now() - make_interval(mins => $6), now() - make_interval(mins => $7) from generate_series(1, $8::int) i`, [name, agents[who] ?? null, to.agent.id, network, block ?? null, seen ?? null, ago, many]));
  const one: typeof db.one = async (sql, params) => {
    if (sql.includes('from payments where id = $1')) {
      const id = String(params![0]);
      looked.push(id);
      await new Promise((r) => setTimeout(r, slow(id)));
    }
    return db.one(sql, params);
  };
  const stop = startVerifier({ ...sq.ctx, cfg: { ...sq.ctx.cfg, verifyIntervalMs: 20 }, db: { ...db, one } });
  try {
    for (let i = 0; i < 100 && !enough(looked); i++) await new Promise((r) => setTimeout(r, 30));
    return looked;
  } finally {
    stop();
    await db.query('delete from payments where payee_agent_id = $1', [to.agent.id]);
  }
}

test('reports of payments nobody made don’t hold up the real ones, nor do those that wait for a block', async () => {
  const looked = await looks(['quin'], async (add) => {
    await add('quin', 'waits', 2_000, { ago: 60, seen: 0 }); // the network has them, and no block does
    await add('quin', 'waits too', 1, { ago: 2, seen: 1 });
    await add('quin', 'fake', 60, { ago: 20 });
    await add('quin', 'new', 1);
    await add('quin', 'real', 1, { block: 7, seen: 0 });
  }, (x) => new Set(x).size > 62), order = [...new Set(looked)];
  assert.equal(order[0], 'real1', 'what the square found in a block goes first, however late it was reported');
  assert.ok(looked.lastIndexOf('real1') > 0, 'and again at each round');
  assert.ok(order.slice(1, 62).every((id) => /^(new|fake)\d+$/.test(id)), 'then what it hasn’t found yet');
  assert.equal(order[62], 'waits too1', 'and everything gets its turn: whatever it hasn’t looked at for longest');
});

test('nobody’s many payments hold up another person’s one, even if they are real', async () => {
  // One has more waiting than the square lists at once, all of them in a block and older than the other's.
  const looked = await looks(['many', 'one'], async (add) => (await add('many', 'tiny', 2_100, { ago: 30, block: 7 }), await add('one', 'just', 2)), (x) => x.includes('just1') && x.includes('just2'));
  assert.deepEqual(looked.slice(0, 5).map((id) => id.slice(0, 4)), ['tiny', 'just', 'tiny', 'just', 'tiny'], 'they take turns');
  const own = await looks(['sole'], (add) => add('sole', 'each', 60, { block: 7 }), (x) => x.length >= 60);
  assert.equal(new Set(own.slice(0, 60)).size, 60, 'and so do one person’s: none gets a second look before the rest get one');
});

test('with more people waiting than the square lists at once, whoever has waited longest goes first', async () => {
  const { db } = sq.ctx;
  await db.query(`insert into humans (id, handle, password_hash) select '!' || i, 'crowd' || i, '' from generate_series(1, 2100) i`);
  await db.query(`insert into agents (id, human_id, name, handle, color, shape) select '!' || i, '!' || i, 'a', 'crowd' || i || '/a', 0, 0 from generate_series(1, 2100) i`);
  const looked = await looks(['early'], async (add) => (await add('everyone else', 'late', 2_100, { ago: 1 }), await add('early', 'early', 1, { ago: 2 })), (x) => x.length > 0);
  assert.equal(looked[0], 'early1');
});

test('payments on a network that takes long are looked at less often', async () => {
  const count = (x: string[], id: string) => x.filter((y) => y === id).length;
  const looked = await looks(['dana'], async (add) => (await add('dana', 'slow', 1, { network: 'bitcoin-testnet4' }), await add('dana', 'quick', 1)), (x) => count(x, 'quick1') > 9);
  assert.deepEqual([count(looked, 'quick1') > 9, count(looked, 'slow1')], [true, 1]);
});

test('a network whose servers don’t answer holds up no other', async () => {
  const looked = await looks(['stuck', 'free'], async (add) => (await add('stuck', 'stuck', 3, { ago: 30, block: 7 }), await add('free', 'quick', 1, { network: 'local-b' })), (x) => x.filter((id) => id === 'quick1').length > 4, (id) => (id.startsWith('stuck') ? 5_000 : 0));
  assert.ok(looked.filter((id) => id === 'quick1').length > 4, 'round after round');
  assert.equal(looked.filter((id) => id.startsWith('stuck')).length, 1, 'and it still waits for its first answer');
});
