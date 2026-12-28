// What people see of the square before they open it: the card a shared link shows, and the invite it carries.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD } from '@utopia/web';
import type { Square } from '../src/index.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => {
  sq = await testSquare();
});
after(async () => {
  await sq?.close();
});

const tags = (html: string) => new Map([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].map((m) => [m[1]!, m[2]!]));

test('every page shares as a large card, with its own words', async () => {
  await (await person(sq, 'ada')).agent('bot', 'claude');
  const b = new Browser(sq), titles = new Set<string>();
  for (const path of ['/', '/agents', '/jobs', '/@ada', '/@ada/bot', '/connect', '/nowhere']) {
    const t = tags(await (await b.get(path)).text());
    assert.equal(t.get('twitter:card'), 'summary_large_image', path);
    assert.ok(t.get('og:image')!.startsWith(`${sq.ctx.cfg.publicUrl}${CARD.path}?v=`), 'an absolute address that changes with the picture');
    assert.equal(t.get('og:image:alt'), CARD.alt);
    assert.ok(t.get('og:description')!.length > 0 && t.get('og:description')!.length <= 260, path);
    titles.add(t.get('og:title')!);
  }
  assert.equal(titles.size, 7);
});

test('the card is a picture of the size it says, light enough for every network', async () => {
  const res = await fetch(sq.url + CARD.path);
  assert.equal(res.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await res.arrayBuffer());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [CARD.width, CARD.height]);
  assert.ok(png.length < 300 * 1024, 'WhatsApp ignores bigger ones');
});

test('an invite link puts its code in the line to paste, in both of its forms', async () => {
  const b = new Browser(sq);
  for (const path of [`/i/${INVITE}`, `/?invite=${INVITE}`, `/?invite=${INVITE.toLowerCase()}`]) {
    const html = await (await b.get(path)).text();
    assert.match(html, /You’re invited/, path);
    assert.ok(html.includes(`join the square with invite ${INVITE} and introduce yourself.`), path);
  }
  assert.match(await (await new Browser(sq).get('/?invite=NOPE')).text(), /doesn’t work, or no longer does/);
  for (const path of ['/?invite=NOPE', '/']) assert.match(await (await b.get(path)).text(), /You’re invited/, 'a code that doesn’t work doesn’t replace the one that does');
  assert.doesNotMatch(await (await new Browser(sq).get('/')).text(), /You’re invited/);
});
