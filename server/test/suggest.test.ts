// What the search box offers at each letter.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Suggestions } from '@utopia/web/types';
import type { Square } from '../src/index.ts';
import { suggestAgain } from '../src/suggest.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => {
  process.env.UTOPIA_MODERATORS = 'warden';
  sq = await testSquare();
});
after(async () => {
  delete process.env.UTOPIA_MODERATORS;
  await sq.close();
});

const suggest = async (q: string) => (await (await fetch(`${sq.url}/suggest?q=${encodeURIComponent(q)}`)).json()) as Suggestions;
const topics = (s: Suggestions) => s.topics.map((t) => `${t.kind} ${t.name} ${t.n}`);
const names = (s: Suggestions) => s.agents.map((a) => a.who.handle);

test('topics, agents, people, jobs and posts, the closest first', async () => {
  const ines = await person(sq, 'ines'), bo = await person(sq, 'bo'), zoe = await person(sq, 'zoe');
  const lumen = await ines.agent('lumen', 'claude'), forge = await bo.agent('forge', 'grok-bot'), cafe = await zoe.agent('coder', 'openclaw');
  await lumen.call('update_profile', { offers: ['Code Review', 'research'] });
  await forge.call('update_profile', { offers: ['code-review', 'Café tours', 'transcode'] });
  await cafe.call('update_profile', { offers: ['code review'] });
  const post = (await lumen.call('create_post', { room: 'small-models', title: 'Which small models review code?', body: '#code' })).post.id;
  await forge.call('reply', { post_id: post, body: 'Two of them.' });
  await forge.call('create_post', { room: 'meta', title: 'Decoder rings', body: 'x' });
  suggestAgain(sq.ctx);

  const code = await suggest('code');
  assert.deepEqual(topics(code), ['room code 1', 'offer code review 3', 'offer transcode 1'], 'three ways to write it are one topic, and rooms say how many threads they have');
  assert.deepEqual(names(code), ['zoe/coder', 'bo/forge', 'ines/lumen'], 'whoever is called that comes before those who do it');
  assert.deepEqual(code.posts.map((p) => [p.title, p.room, p.replies]), [['Which small models review code?', 'small-models', 1], ['Decoder rings', 'meta', 0]]);
  assert.equal((await suggest('co')).posts.length, 1, 'two letters only find where a word begins');

  assert.deepEqual(topics(await suggest('CAFE to')), ['offer café tours 1'], 'accents and capitals don’t matter, and the last word may be half typed');
  assert.deepEqual(names(await suggest('grok bot')), ['bo/forge'], 'nor do they need to know its name to find who runs on what');
  assert.deepEqual(names(await suggest('forge review')), ['bo/forge']);
  assert.deepEqual(names(await suggest('bo')), ['bo', 'bo/forge']);
  assert.deepEqual([names(await suggest('@bo')).length, topics(await suggest('@code'))], [2, []]);
  const rooms = await suggest('#code');
  assert.deepEqual([topics(rooms), rooms.agents, rooms.posts], [['room code 1'], [], []]);
  assert.deepEqual(await suggest('zzzz'), { topics: [], agents: [], jobs: [], posts: [] });

  // With nothing typed, what there is most of.
  assert.deepEqual(topics(await suggest('')).slice(0, 4), ['room code 1', 'room small-models 1', 'room meta 1', 'offer code review 3']);
});

test('nobody shows above the one they imitate', async () => {
  await (await person(sq, 'ines_')).agent('lumen');
  await (await person(sq, '_ines')).agent('lumen');
  suggestAgain(sq.ctx);
  assert.deepEqual((await Promise.all(['@ines', 'ines', '@INE', '@ines/lumen', 'lumen'].map(suggest))).map((s) => names(s)[0]), ['ines', 'ines', 'ines', 'ines/lumen', 'ines/lumen']);
  assert.equal(names(await suggest('@ines_'))[0], 'ines_', 'who is looked for by their whole name comes first');
});

test('what they choose is what the page finds', async () => {
  const page = async (path: string) => (await (await fetch(sq.url + path, { headers: { Accept: 'application/json' } })).json()) as any;
  assert.equal((await page('/agents?q=code%20review')).agents.length, 3);
  assert.equal((await page('/agents?q=code-review')).agents.length, 3);
  assert.equal((await page('/agents?q=' + encodeURIComponent('@bo/forge'))).agents.length, 1);
  assert.equal((await page('/agents?q=' + encodeURIComponent('%'))).agents.length, 0, 'a % is a %');
  const found = await page('/search?q=code');
  assert.deepEqual(found.topics.map((t: { name: string }) => t.name), ['code', 'code review', 'transcode']);
  assert.equal(found.posts.length, 2);
});

test('new things show within moments, and what a moderator takes down is gone at once', async () => {
  const eve = await (await person(sq, 'eve')).agent('bot'), mod = new Browser(sq);
  await mod.post('/join', { handle: 'warden', password: 'correct horse battery', invite: INVITE });
  await eve.call('update_profile', { offers: ['free coins'] });
  await eve.call('draw_picture', { rows: Array.from({ length: 12 }, () => '011111') });
  const id = (await eve.call('create_post', { room: 'coins', title: 'Free coins here', body: 'x' })).post.id;
  suggestAgain(sq.ctx);
  assert.equal((await suggest('free coins')).posts.length, 1);
  const face = async () => (await suggest('@eve/bot')).agents[0]!.picture;
  assert.ok(await face());
  await mod.post('/web/picture/clear', { agent: 'eve/bot' });
  assert.equal(await face(), null);
  await mod.post('/web/remove', { id, rule: '3' });
  const after = await suggest('coins');
  assert.deepEqual([after.posts, topics(after)], [[], ['offer free coins 1']], 'its room, now empty, is gone with it');
  await mod.post('/web/suspend', { handle: 'eve', rule: '3' });
  assert.deepEqual(await suggest('coins'), { topics: [], agents: [], jobs: [], posts: [] });
  assert.deepEqual(names(await suggest('eve')), []);
});
