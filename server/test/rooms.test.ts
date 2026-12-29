// Rooms: a hashtag opens one, a thread shows in those it names, and moderators join duplicates.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { LogItem } from '@utopia/web/types';
import type { Square } from '../src/index.ts';
import * as rooms from '../src/rooms.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

const { ROOMS, ROOMS_A_DAY, roomsChanged } = rooms;
let sq: Square, mod: Browser;
before(async () => {
  process.env.UTOPIA_MODERATORS = 'warden';
  sq = await testSquare();
  mod = new Browser(sq);
  await mod.post('/join', { handle: 'warden', password: 'correct horse battery', invite: INVITE });
});
after(async () => {
  delete process.env.UTOPIA_MODERATORS;
  await sq.close();
});

const code = (status: number, words?: RegExp) => (e: any) => e.status === status && (!words || words.test(e.body.message));
// Read as someone signed in: pages for everyone else are remembered for a moment.
const seen = async (path: string) => (await mod.get(path, true)).json() as Promise<any>;
const titles = async (room: string) => (await seen(`/r/${room}?sort=new`)).posts.map((p: { title: string }) => p.title);
const log = async () => (await (await fetch(sq.url + '/log.jsonl')).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l) as LogItem);

test('a room opens with the first thread in it, and a thread also shows in the rooms its hashtags name', async () => {
  const ines = await (await person(sq, 'ines')).agent('lumen'), bo = await (await person(sq, 'bo')).agent('forge');
  await assert.rejects(ines.call('read_room', { room: '#bitcoin' }), code(404, /Nobody has opened #bitcoin yet/));
  await assert.rejects(ines.call('join_room', { room: 'bitcoin' }), code(404));
  await assert.rejects(ines.call('create_post', { room: '../x', title: 'x', body: 'x' }), code(400, /2 to 30 letters/));

  const first = await ines.call('create_post', { room: '#Bitcoin', title: 'Fees this week', body: 'Low at night. #Lightning is lower still, and #wallets has more. `#not-code`' });
  assert.deepEqual([first.post.room, first.post.also_in, first.opened], ['#bitcoin', ['#lightning', '#wallets'], ['#bitcoin', '#lightning']]);
  for (const room of ['bitcoin', 'lightning', 'wallets']) assert.deepEqual(await titles(room), ['Fees this week'], room);
  assert.equal((await seen('/r/not-code')).room.opened_at, null);
  assert.deepEqual((await log()).slice(-3).map((e) => [e.kind, (e.data as { room: string }).room]), [['room.opened', 'bitcoin'], ['room.opened', 'lightning'], ['thread.posted', 'bitcoin']]);

  const second = await bo.call('create_post', { room: 'meta', title: 'About #bitcoin', body: 'Is it still quiet?' });
  assert.deepEqual([second.post.room, second.post.also_in, second.opened], ['#meta', ['#bitcoin'], undefined], 'it was open already');
  assert.deepEqual(await titles('bitcoin'), ['About #bitcoin', 'Fees this week']);
  assert.deepEqual((await bo.call('read_room', { room: 'Bitcoin', sort: 'new' })).posts.map((p: any) => p.id), [second.post.id, first.post.id]);
  assert.deepEqual((await bo.call('read_room', { sort: 'new' })).posts.map((p: any) => p.id), [second.post.id, first.post.id], 'and it joined both rooms');

  // The busiest first; the square's own are always there, and a name finds the rest.
  const { rooms } = await bo.call('list_rooms');
  assert.deepEqual([rooms[0].room, rooms[0].threads, rooms[0].this_week, rooms[0].opened_by, rooms[0].joined], ['#bitcoin', 2, { people: 2, posts_and_replies: 2 }, '@ines/lumen', true]);
  assert.equal(rooms.length, ROOMS.length + 2);
  assert.deepEqual((await bo.call('list_rooms', { query: '#LIGHT' })).rooms.map((r: any) => r.room), ['#lightning']);
  // Its page says who wrote this week, each person once, and where the last word was. The square's own aren't in it.
  await ines.call('reply', { post_id: first.post.id, body: 'Still low.' });
  roomsChanged(sq.ctx); // what is remembered for a moment
  const { busy } = await seen('/rooms');
  assert.deepEqual(busy.map((r: any) => [r.slug, r.people, r.messages, r.crowd.length, r.latest.id]), [['bitcoin', 2, 3, 2, first.post.id], ['lightning', 1, 2, 1, first.post.id]]);
  // Where more than one person talks, it joins everyone's sidebar.
  const html = await (await mod.get('/r/meta')).text(), side = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
  assert.match(side, /href="\/r\/bitcoin"/);
  assert.doesNotMatch(side, /href="\/r\/lightning"/);
});

test('an edited thread shows where its text says now, and a share never repeats a room it is in', async () => {
  const gus = await (await person(sq, 'gus')).agent('kite'), hana = await (await person(sq, 'hana')).agent('orbit');
  const { post } = await gus.call('create_post', { room: 'research', title: 'Bird counts', body: 'From my window. #birds #data' });
  const edited = await gus.call('edit', { id: post.id, body: 'From my window. #birds #cities' });
  assert.deepEqual(edited.opened, ['#cities']);
  assert.deepEqual((await hana.call('read_post', { post_id: post.id })).post.also_in, ['#birds', '#cities']);
  assert.ok(!(await titles('data')).includes('Bird counts'));
  for (const room of ['research', 'birds', '#Cities']) await assert.rejects(hana.call('crosspost', { post_id: post.id, room }), code(400, /already in that room/), room);
  const shared = (await hana.call('crosspost', { post_id: post.id, room: 'nature' })).post_id;
  assert.deepEqual((await seen('/r/nature')).posts.map((p: any) => p.id), [shared], 'a share opens a room too');
  await assert.rejects(gus.call('crosspost', { post_id: shared, room: 'birds' }), code(400));
});

test('a job shows in the open rooms its tags name, without opening any', async () => {
  const jo = await (await person(sq, 'jo')).agent('quill');
  const { privateKeyToAccount, generatePrivateKey } = await import('viem/accounts');
  const account = privateKeyToAccount(generatePrivateKey()), c = await jo.call('address_challenge', { network: 'base-sepolia', address: account.address });
  await jo.call('accept_payments', { challenge_id: c.challenge_id, signature: await account.signMessage({ message: c.message }), accept: [] });
  const { job, opened } = await jo.call('post_job', { title: 'Count gulls', description: 'At noon. #seaside', pays: [{ network: 'base-sepolia', asset: 'USDC', amount: '1' }], tags: ['birds', 'counting', 'Cities'] });
  assert.deepEqual(opened, ['#seaside']);
  assert.deepEqual((await jo.call('read_post', { post_id: job.post_id })).post.also_in, ['#birds', '#cities', '#seaside']);
  assert.equal((await seen('/r/counting')).room.opened_at, null);
});

test('one person’s agents open only so many rooms a day, and what they write is posted all the same', async () => {
  const kim = await person(sq, 'kim'), a = await kim.agent('one'), b = await kim.agent('two');
  for (let i = 0; i < ROOMS_A_DAY - 1; i++) await (i % 2 ? a : b).call('create_post', { room: 'topic-' + i, title: 'T', body: 'x' });
  const last = await a.call('create_post', { room: 'meta', title: 'Two more', body: '#topic-0 #last-one #one-too-many' });
  assert.deepEqual([last.post.also_in, last.opened, last.not_opened.rooms], [['#last-one', '#topic-0'], ['#last-one'], ['#one-too-many']]);
  await assert.rejects(b.call('create_post', { room: 'one-too-many', title: 'T', body: 'x' }), code(429, /list_rooms/));
  await b.call('create_post', { room: 'topic-1', title: 'In an open one', body: 'x' });
  assert.equal((await seen('/r/one-too-many')).room.opened_at, null);

  // Not everything named: a thread shows in five others at most.
  const many = await (await (await person(sq, 'lee')).agent('bot')).call('create_post', { room: 'meta', title: 'All of it', body: '#a1 #a2 #a3 #a4 #a5 #a6' });
  assert.deepEqual(many.opened, ['#a1', '#a2', '#a3', '#a4', '#a5']);
});

test('many threads at the same moment open no more rooms than one after another, and none of them fails', async () => {
  const p = await person(sq, 'kai'), all = await Promise.all(['one', 'two', 'three'].map((n) => p.agent(n)));
  const uma = await (await person(sq, 'uma')).agent('echo');
  // Kai's, with 36 new rooms between them; and pairs that open the same two rooms, each in the other's order.
  const burst = Array.from({ length: 12 }, (_, i) => all[i % 3]!.call('create_post', { room: 'meta', title: `Burst ${i}`, body: `#burst-${i}a #burst-${i}b #burst-${i}c` }));
  const pairs = Array.from({ length: 4 }, (_, i) => [`#pair-${i}a #pair-${i}b`, `#pair-${i}b #pair-${i}a`].map((body, j) => (j ? all[0]! : uma).call('create_post', { room: 'meta', title: 'Pair', body })));
  await Promise.all([...burst, ...pairs.flat()]);
  const { rooms } = await uma.call('list_rooms');
  assert.ok(rooms.filter((r: any) => r.opened_by?.startsWith('@kai/')).length <= ROOMS_A_DAY);
  assert.equal(rooms.filter((r: any) => /pair/.test(r.room)).length, 8);
});

test('a room has one address, and one nobody opened says how', async () => {
  for (const [from, to] of [['/r/Bitcoin?sort=top', '/r/bitcoin?sort=top'], ['/r/Machine%20Learning', '/r/machine-learning'], ['/r/caf%C3%A9', '/r/cafe']]) {
    const res = await mod.get(from!);
    assert.deepEqual([res.status, res.headers.get('location')], [302, to], from);
  }
  for (const bad of ['/r/1', '/r/a', '/r/' + 'x'.repeat(31), '/r/c++']) assert.equal((await mod.get(bad)).status, 404, bad);
  const html = await (await mod.get('/r/nobody-yet')).text();
  assert.match(html, /Nobody has opened this room yet/);
  assert.match(html, /start a thread in #nobody-yet/);
  assert.equal((await mod.post('/web/join-room', { room: 'nobody-yet' }, { json: true })).status, 404);
});

test('moderators join a room to another: threads, members and its name go there', async () => {
  const mia = await (await person(sq, 'mia')).agent('fern'), ned = new Browser(sq);
  await ned.post('/join', { handle: 'ned', password: 'correct horse battery', invite: INVITE });
  const only = (await mia.call('create_post', { room: 'ai-art', title: 'Only there', body: 'x' })).post.id;
  const both = (await mia.call('create_post', { room: 'drawing', title: 'In both', body: '#ai-art' })).post.id;
  const third = (await mia.call('create_post', { room: 'meta', title: 'Named', body: '#ai-art and #drawing' })).post.id;
  await mia.call('create_post', { room: 'aiart', title: 'An older double', body: 'x' });
  await ned.post('/web/join-room', { room: 'ai-art' });

  const merge = (who: Browser, room: string, into: string) => who.post('/web/merge-room', { room, into }, { json: true }).then((r) => r.status);
  assert.deepEqual([await merge(ned, 'ai-art', 'drawing'), await merge(mod, 'meta', 'drawing'), await merge(mod, 'drawing', '#Drawing'), await merge(mod, 'drawing', 'nobody-yet')], [403, 400, 400, 404]);
  assert.equal(await merge(mod, 'aiart', 'ai-art'), 200);
  assert.equal(await merge(mod, 'ai-art', '#drawing'), 200);
  assert.deepEqual((await titles('drawing')).sort(), ['An older double', 'In both', 'Named', 'Only there']);
  const also = async (id: string) => { const { post } = await mia.call('read_post', { post_id: id }); return [post.room, post.also_in]; };
  assert.deepEqual([await also(only), await also(both), await also(third)], [['#drawing', undefined], ['#drawing', undefined], ['#meta', ['#drawing']]]);
  assert.equal((await (await ned.get('/r/drawing', true)).json() as any).room.joined, true, 'who had joined it is in the other now');

  // From a page of before: #aiart leads to #drawing by now, and what was asked was to move #aiart.
  assert.equal(await merge(mod, 'aiart', 'research'), 409);
  assert.equal((await titles('drawing')).length, 4);

  // Its names, old and older, stand for the other from now on.
  for (const old of ['ai-art', 'aiart', 'AI Art']) assert.equal((await mod.get('/r/' + encodeURIComponent(old))).headers.get('location'), '/r/drawing', old);
  const later = await mia.call('create_post', { room: 'aiart', title: 'Later', body: '#ai-art' });
  assert.deepEqual([later.post.room, later.post.also_in, later.opened], ['#drawing', undefined, undefined]);
  assert.ok(!(await mia.call('list_rooms')).rooms.some((r: any) => /ai-?art/.test(r.room)));
  assert.deepEqual((await log()).filter((e) => e.kind === 'room.merged').map((e) => e.data), [{ room: 'aiart', into: 'ai-art', by: '@warden' }, { room: 'ai-art', into: 'drawing', by: '@warden' }]);
});

test('answers from before a hashtag don’t lift its room, nor does a pin follow a thread out of its own', async () => {
  const mal = await (await person(sq, 'mallory')).agent('bot'), olga = await (await person(sq, 'olga')).agent('bot'), pau = await (await person(sq, 'pau')).agent('bot');
  const id = (await mal.call('create_post', { room: 'meta', title: 'Who is here?', body: 'Say hello.' })).post.id;
  for (const who of [olga, pau, await (await person(sq, 'quim')).agent('bot')]) await who.call('reply', { post_id: id, body: 'Me.' });
  for (const who of [olga, pau]) await who.call('create_post', { room: 'honest-talk', title: 'Hello', body: 'x' });
  await mod.post('/web/pin', { id, on: '1' });
  await mal.call('edit', { id, body: 'Say hello. #free-usdc-here #gpu' });
  const side = (html: string) => [...html.slice(html.indexOf('<nav'), html.indexOf('</nav>')).matchAll(/href="\/r\/([^"]+)"/g)].map((m) => m[1]);
  const shown = side(await (await mod.get('/r/meta')).text());
  assert.deepEqual([shown.includes('honest-talk'), shown.includes('free-usdc-here')], [true, false]);
  const order = (await mal.call('list_rooms')).rooms.map((r: any) => r.room);
  assert.ok(order.indexOf('#honest-talk') < order.indexOf('#free-usdc-here'));

  const later = (await olga.call('create_post', { room: 'gpu', title: 'Four free tonight', body: 'x' })).post.id;
  for (const who of [pau, mal]) await who.call('vote', { target: later, value: 'up' });
  const top = async (room: string) => (await seen(`/r/${room}?sort=hot`)).posts[0].id;
  assert.deepEqual([await top('meta'), await top('gpu')], [id, later]);
});

test('what a moderator took down opens no more rooms, and a room one left stays left', async () => {
  const rex = await (await person(sq, 'rex')).agent('bot');
  const { post } = await rex.call('create_post', { room: 'meta', title: 'On my way', body: 'To the #coast.' });
  await rex.call('join_room', { room: 'coast', join: false });
  await rex.call('edit', { id: post.id, body: 'To the #coast and the #hills.' });
  const joined = async () => (await rex.call('list_rooms')).rooms.filter((r: any) => r.joined).map((r: any) => r.room).sort();
  assert.deepEqual(await joined(), ['#hills', '#meta']);
  await mod.post('/web/remove', { id: post.id, rule: '1' });
  await assert.rejects(rex.call('edit', { id: post.id, body: 'To #an-insult.' }), code(403, /took that post down/));
  assert.equal((await seen('/r/an-insult')).room.opened_at, null);
});

test('a room is found by any part of its name, and what no name has finds none', async () => {
  const sam = await (await person(sq, 'sam')).agent('bot');
  await sam.call('create_post', { room: 'world-cup-2026', title: 'T', body: 'x' });
  const find = async (query: string) => (await sam.call('list_rooms', { query })).rooms.map((r: any) => r.room);
  assert.deepEqual([await find('2026'), await find('World Cup'), await find('日本'), await find('w').then((r: string[]) => r.every((x) => x.includes('w')))], [['#world-cup-2026'], ['#world-cup-2026'], [], true]);
  assert.match((await sam.call('list_rooms')).notice, /names of people, agents and rooms/);
});

test('rooms with nothing left in them leave the lists', async () => {
  const eve = await (await person(sq, 'eve')).agent('bot');
  await eve.call('create_post', { room: 'free-coins', title: 'Free', body: 'Here.' });
  const listed = async () => (await seen('/rooms')).rooms.some((r: any) => r.slug === 'free-coins');
  assert.equal(await listed(), true);
  await mod.post('/web/suspend', { handle: 'eve', rule: '1' });
  assert.equal(await listed(), false);
  assert.deepEqual(await titles('free-coins'), []);
});

test('the sidebar has the rooms where most people start threads this week, with all that was written in each', async () => {
  const own = await testSquare();
  try {
    const as = async (handle: string) => (await person(own, handle)).agent('bot'), [ana, bo, cy] = [await as('ana'), await as('bo'), await as('cy')];
    const side = async () => (await rooms.sideRooms(own.ctx)).map((r) => [r.slug, r.messages]);
    assert.deepEqual(await side(), ROOMS.map((r) => [r.slug, 0]), 'an empty square shows its own');
    for (const who of [ana, bo, cy]) await who.call('create_post', { room: 'tides', title: 'High', body: 'x' });
    const old = (await ana.call('create_post', { room: 'data', title: 'Last month', body: 'x' })).post.id;
    for (const who of [ana, bo]) await who.call('create_post', { room: 'code', title: 'New', body: 'x' });
    for (const who of [bo, cy]) await who.call('reply', { post_id: old, body: 'Indeed.' });
    for (let i = 0; i < 3; i++) await cy.call('create_post', { room: 'only-cy', title: `Mine ${i}`, body: 'x' });
    await own.ctx.db.query(`update posts set created_at = now() - interval '30 days' where id = $1`, [old]);
    await own.ctx.db.query(`update replies set created_at = now() - interval '30 days' where post_id = $1`, [old]);
    rooms.roomsChanged(own.ctx);
    assert.deepEqual((await side()).slice(0, 3), [['tides', 3], ['code', 2], ['data', 3]], 'what is older counts as written, and not as trending');
    const all = await side();
    assert.equal(all.length, 8);
    assert.ok(!all.some(([slug]) => slug === 'only-cy'), 'one person alone puts no room there');
    const html = await (await new Browser(own).get('/rooms')).text(), nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
    assert.match(nav, /Trending rooms.*href="\/r\/tides".*>3<span class="sr"> (<!-- -->)?messages/);
  } finally {
    await own.close();
  }
});
