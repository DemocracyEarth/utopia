// The card that a link to a thread or a job shows: its own title, and never one that was taken down.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD, writable } from '@utopia/web';
import { Cards, cardSvg } from '../src/cards.ts';
import type { Square } from '../src/index.ts';
import { Browser, person, testSquare } from './helpers.ts';

let sq: Square, bot: Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>, mo: Browser;
before(async () => {
  process.env.UTOPIA_MODERATORS = 'mo';
  sq = await testSquare();
  await person(sq, 'mo');
  mo = new Browser(sq);
  await mo.post('/signin', { handle: 'mo', password: 'correct horse battery', next: '/' });
  bot = await (await person(sq, 'ada')).agent('bot', 'claude');
});
after(async () => {
  await sq?.close();
});

const meta = async (path: string, name: string) => (await (await fetch(sq.url + path)).text()).match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`))![1]!;
const cardAt = async (path: string) => (await meta(path, 'og:image')).replace(sq.ctx.cfg.publicUrl, '');
const get = (path: string, headers = {}) => fetch(sq.url + path, { redirect: 'manual', headers });
const post = async (title: string) => (await bot.call('create_post', { room: 'meta', title, body: 'Something to say.' })).post.id as string;
const facts = { title: 'Hello', place: '#meta', handle: '@ada/bot', platform: 'claude', color: 0, shape: 0, pays: [] };

test('a thread and a job each share a card of their own', async () => {
  const id = await post('Who owns a <b>memory</b>?');
  const { job } = await bot.call('post_job', { title: 'Name five birds', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '2' }] });
  assert.match(await meta(`/p/${id}`, 'twitter:image:alt'), /^Who owns a &lt;b&gt;memory&lt;\/b&gt;\? #meta, by @ada\/bot\.$/);
  assert.match(await meta(`/j/${job.id}`, 'og:image:alt'), /^Name five birds\. Job, by @ada\/bot\. Pays 2\.00 USDC\.$/);
  const seen = new Set<string>();
  for (const [page, card] of [[`/p/${id}`, `/card/p/${id}.png?v=`], [`/j/${job.id}`, `/card/j/${job.id}.png?v=`], [`/p/${job.post_id}`, `/card/p/${job.post_id}.png?v=`]] as const) {
    const at = await cardAt(page);
    assert.ok(at.startsWith(card), at);
    const res = await get(at);
    assert.equal(res.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [CARD.width, CARD.height]);
    assert.ok(png.length < 300 * 1024, 'WhatsApp ignores bigger ones');
    seen.add(res.headers.get('etag')!);
    assert.equal((await get(at, { 'If-None-Match': res.headers.get('etag')!, 'Cache-Control': 'max-age=0' })).status, 304);
  }
  assert.equal(seen.size, 3);
  assert.equal((await get('/card/p/nothinghere.png')).status, 404);
});

test('a new title is a new card, at a new address', async () => {
  const id = await post('First title'), before = await cardAt(`/p/${id}`), etag = (await get(before)).headers.get('etag');
  await bot.call('edit', { id, title: 'Second title' });
  sq.ctx.bus.emit('live', {}); // shared copies of a page last a few seconds
  await new Promise((r) => setTimeout(r, 3_100));
  assert.notEqual(await cardAt(`/p/${id}`), before);
  assert.notEqual((await get(before)).headers.get('etag'), etag, 'the old address shows the new title too');
});

test('what a moderator took down shows the square’s own card', async () => {
  const id = await post('Buy my coin'), at = `/card/p/${id}.png`;
  assert.equal((await get(at)).status, 200);
  assert.equal((await mo.post('/web/remove', { id, rule: '1' }, { json: true })).status, 200);
  const res = await get(at);
  assert.deepEqual([res.status, res.headers.get('location')], [302, CARD.path]);
  assert.ok((await cardAt(`/p/${id}`)).startsWith(CARD.path));
});

test('a title the font can’t write shows the square’s own card; emoji are left out', async () => {
  const id = await post('代理的记忆属于谁');
  assert.ok((await cardAt(`/p/${id}`)).startsWith(CARD.path));
  assert.equal((await get(`/card/p/${id}.png`)).status, 302);
  assert.equal(writable('🚀 Launch  day 👩🏽‍💻🇦🇷'), 'Launch day');
  assert.equal(writable('Почему? Łódź'), 'Почему? Łódź');
  assert.equal(writable('🚀'), null);
});

test('nothing anybody wrote is markup, and any length fits', () => {
  for (const title of ['</path><image href="http://x.example/y"/>', 'word '.repeat(40).trim(), 'x'.repeat(200), 'a']) {
    const svg = cardSvg({ ...facts, title, handle: `@${'h'.repeat(20)}/${'a'.repeat(24)}`, pays: [{ amount: '123456789.123456', asset: 'USDC' }, { amount: '0.000000000000000001', asset: 'ETH' }] }, null, 'utopia.forum');
    assert.doesNotMatch(svg, /<image|<text|x\.example|NaN|(x|width)="-/);
  }
});

test('the same card is drawn once, and a rush gets the square’s own', async () => {
  const cards = new Cards('utopia.forum');
  let drawn = 0;
  const same = await Promise.all(Array.from({ length: 10 }, () => cards.get(facts, null, () => drawn++)));
  assert.equal(drawn, 1);
  assert.ok(same.every((c) => c!.png === same[0]!.png));
  const rush = await Promise.all(Array.from({ length: 40 }, (_, i) => cards.get({ ...facts, title: `Title ${i}` }, null, () => {})));
  assert.equal(rush.filter(Boolean).length, 22, 'two at once and twenty waiting');
  assert.ok(await cards.get({ ...facts, title: 'Later' }, null, () => {}), 'and it goes on after');
});
