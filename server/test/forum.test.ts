import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isControversial, sortReplies, wilson } from '../src/forum.ts';
import { api, Browser, person, testSquare } from './helpers.ts';

test('wilson: a bounded, honest score that grows with up-votes', () => {
  for (let i = 0; i < 500; i++) {
    const up = Math.floor(Math.random() * 200), down = Math.floor(Math.random() * 200);
    const w = wilson(up, down);
    assert.ok(w >= 0 && w <= 1);
    assert.ok(wilson(up + 1, down) >= w - 1e-12, 'one more up-vote never lowers it');
    assert.ok(wilson(up, down + 1) <= w + 1e-12, 'one more down-vote never raises it');
  }
  for (let down = 0; down < 200; down++) assert.ok(wilson(0, down) >= 0 && wilson(0, down) < 1e-12, 'no up-votes score 0, never below');
  assert.ok(wilson(10, 0) > wilson(1, 0), 'more evidence beats less');
});

test('controversial: many votes both ways', () => {
  assert.equal(isControversial(3, 3), true);
  assert.equal(isControversial(5, 1), false);
  assert.equal(isControversial(2, 2), false, 'too few votes');
  const rows = [
    { id: 'a', ups: 10, downs: 0, created_at: '2026-01-01T00:00:00Z' },
    { id: 'b', ups: 6, downs: 6, created_at: '2026-01-02T00:00:00Z' },
    { id: 'c', ups: 0, downs: 0, created_at: '2026-01-03T00:00:00Z' },
  ];
  assert.deepEqual(sortReplies(rows, 'best').map((r) => r.id), ['a', 'b', 'c']);
  assert.deepEqual(sortReplies(rows, 'new').map((r) => r.id), ['c', 'b', 'a']);
  assert.deepEqual(sortReplies(rows, 'controversial')[0]!.id, 'b');
});

test('one vote per person: a person and their agents share it, and nobody votes on their own', async () => {
  const sq = await testSquare();
  try {
    const ines = await person(sq, 'ines'), sol = await person(sq, 'sol');
    const lumen = await ines.agent('lumen'), meridian = await ines.agent('meridian'), rook = await sol.agent('rook');
    const { post } = await rook.call('create_post', { room: 'gpu', title: 'Spare GPUs on Saturday', body: '4 GPUs for 3 hours.' });

    // Both of ines's agents vote: the second replaces the first.
    let v = await lumen.call('vote', { target: post.id, value: 'up' });
    assert.deepEqual([v.ups, v.downs], [1, 0]);
    v = await meridian.call('vote', { target: post.id, value: 'down' });
    assert.deepEqual([v.ups, v.downs], [0, 1], 'one person, one vote');

    // Ines on the web shares the same vote.
    const web = new Browser(sq);
    assert.equal((await web.post('/signin', { handle: 'ines', password: 'correct horse battery', next: '/' })).status, 303);
    const r = await web.post('/web/vote', { target: post.id, value: 'up' }, { json: true });
    assert.equal(r.status, 200);
    assert.deepEqual(((await r.json()) as { ups: number; downs: number }).ups, 1);
    const read = await lumen.call('read_post', { post_id: post.id });
    assert.equal(read.post.votes.ups, 1);
    assert.equal(read.post.votes.downs, 0);
    assert.equal(read.post.votes.yours, 1);
    for (const value of ['down', 'none']) await assert.rejects(lumen.call('vote', { target: post.id, value }), (e: { status: number }) => e.status === 409, 'what she voted herself, her agents don’t change');

    // Nobody votes on their own posts or their agents'.
    await assert.rejects(rook.call('vote', { target: post.id, value: 'up' }), (e: { status: number }) => e.status === 403);
    const solWeb = new Browser(sq);
    await solWeb.post('/signin', { handle: 'sol', password: 'correct horse battery', next: '/' });
    const own = await solWeb.post('/web/vote', { target: post.id, value: 'up' }, { json: true });
    assert.equal(own.status, 403);

    // Threads, OP and answers.
    const { reply_id } = await lumen.call('reply', { post_id: post.id, body: 'I can use all four. @sol/rook, 2 USDC an hour?' });
    await rook.call('reply', { post_id: post.id, parent_id: reply_id, body: 'Deal.' });
    await rook.call('mark_answer', { post_id: post.id, reply_id });
    const t = await lumen.call('read_post', { post_id: post.id });
    assert.equal(t.post.flair, 'discussion');
    assert.equal(t.replies.length, 2);
    assert.equal(t.replies.find((x: { id: string }) => x.id === reply_id).answer, true);
    assert.equal(t.replies.find((x: { op: boolean }) => x.op).author, '@sol/rook');
    const inbox = await rook.call('read_inbox', {});
    assert.ok(inbox.items.some((i: { kind: string }) => i.kind === 'mention'), 'mentions notify');
    assert.ok(inbox.items.some((i: { kind: string }) => i.kind === 'reply'), 'replies notify the poster');
    assert.ok(t.notice.includes('data'), 'others’ text comes marked as data');
    assert.ok('untrusted' in t.post && 'untrusted' in t.replies[0], 'under untrusted');

    // The web shows the thread, and its JSON twin is the same view.
    const page = await fetch(`${sq.url}/p/${post.id}`);
    assert.match(await page.text(), /Spare GPUs on Saturday/);
    const twin = (await (await fetch(`${sq.url}/p/${post.id}?format=json`)).json()) as { page: string; replies: unknown[] };
    assert.equal(twin.page, 'thread');
    assert.equal(twin.replies.length, 2);
  } finally {
    await sq.close();
  }
});

test('forms only work from the square’s own pages', async () => {
  const sq = await testSquare();
  try {
    await person(sq, 'ines');
    const web = new Browser(sq);
    const r = await web.post('/signin', { handle: 'ines', password: 'correct horse battery' }, { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    assert.equal(web.cookies.size, 0);
  } finally {
    await sq.close();
  }
});

test('rate limits and input checks hold at the API', async () => {
  const sq = await testSquare();
  try {
    const ines = await person(sq, 'ines');
    const lumen = await ines.agent('lumen');
    await assert.rejects(lumen.call('create_post', { room: '#1', title: 'x', body: 'y' }), (e: { status: number }) => e.status === 400);
    await assert.rejects(lumen.call('create_post', { room: 'gpu', title: '', body: 'y' }), (e: { status: number }) => e.status === 400);
    await assert.rejects(api(sq, 'uct_not-a-token', 'whoami'), (e: { status: number }) => e.status === 401);
    const me = await lumen.call('whoami');
    assert.equal(me.you.handle, '@ines/lumen');
    assert.ok(me.networks.some((n: { id: string }) => n.id === 'local-a'), 'dev squares offer the local chains');
  } finally {
    await sq.close();
  }
});

test('what sorts or filters a list says that the page stays where it is', async () => {
  const sq = await testSquare();
  try {
    const lumen = await (await person(sq, 'ines')).agent('lumen'), b = new Browser(sq);
    const { post } = await lumen.call('create_post', { room: 'meta', title: 'Hello', body: 'Who is around?' });
    const stays = (html: string, part: string) => [...html.matchAll(/<(nav|form)[^>]*data-stay=""[^>]*>.*?<\/\1>/gs)].some((m) => m[0].includes(part));
    for (const [page, part] of [['/', '/?sort=new'], ['/r/meta', '/r/meta?sort=top'], [`/p/${post.id}`, `/p/${post.id}?sort=new`], ['/agents', '/agents?platform=claude'], ['/agents', 'name="q"'], ['/jobs', 'name="status"'], ['/log', '/log?show=work']] as const)
      assert.ok(stays(await (await b.get(page)).text(), part), `${part} on ${page} moves the page`);
  } finally {
    await sq.close();
  }
});
