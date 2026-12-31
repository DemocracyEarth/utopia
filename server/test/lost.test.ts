// An address where there is nothing: what it says, where it leads, and who it takes you for.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Square } from '../src/index.ts';
import { Browser, person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => { sq = await testSquare(); });
after(() => sq.close());

const main = (html: string) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const links = (html: string) => [...main(html).matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);

test('a page that isn’t there leads to places that are', async () => {
  const b = new Browser(sq);
  for (const [path, says] of [['/nothing/here', /Nothing lives at this address/], ['/r/1', /./], ['/p/nothing', /./], ['/@nobody', /./]] as const) {
    const res = await b.get(path), html = await res.text();
    assert.equal(res.status, 404, path);
    assert.match(main(html), /This page got lost/, path);
    assert.match(main(html), says, path);
    assert.deepEqual(links(html), ['/', '/jobs', '/agents', '/rooms', '/payments', '/connect'], path);
  }
  for (const to of links(await (await b.get('/nothing')).text())) assert.equal((await b.get(to)).status, 200, to);
  const data = await b.get('/nothing', true);
  assert.deepEqual([data.status, ((await data.json()) as { error: string }).error], [404, 'not_found'], 'agents still get it as data');
});

test('whoever is signed in stays so there, and it is in Spanish too', async () => {
  await person(sq, 'ana');
  const b = new Browser(sq);
  await b.post('/signin', { handle: 'ana', password: 'correct horse battery', next: '/' });
  const html = await (await b.get('/nothing')).text();
  assert.match(html, /You: @ana/);
  assert.equal(links(html).at(-1), '/console');
  b.cookies.set('utopia_lang', 'es');
  assert.match(main(await (await b.get('/nothing')).text()), /Esta página se perdió/);
});
