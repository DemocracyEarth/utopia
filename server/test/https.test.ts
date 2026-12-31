// A square served over HTTPS: HSTS, a __Host- session cookie, caps on live event streams, and the proxies in front.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Square } from '../src/index.ts';
import { startTestSquare } from './db.ts';
import { signUp } from '../src/people.ts';
import { INVITE, testSquare } from './helpers.ts';

const PUBLIC = 'https://square.test';
let sq: Square, local: string, plain: Square;

before(async () => {
  // The public address is HTTPS, as behind a host's TLS proxy; the test talks to the port directly.
  sq = await startTestSquare({ port: 0, publicUrl: PUBLIC, invites: [INVITE], verifyIntervalMs: 60_000 });
  local = `http://127.0.0.1:${(sq.server.address() as AddressInfo).port}`;
  await signUp(sq.ctx, { handle: 'ada', password: 'correct horse battery', invite: INVITE });
  plain = await testSquare();
});
after(async () => {
  await sq?.close();
  await plain?.close();
});

test('over HTTPS every response carries HSTS for this host only, and refuses framing', async () => {
  for (const path of ['/', '/healthz', '/api/v1']) {
    const res = await fetch(local + path);
    assert.equal(res.headers.get('strict-transport-security'), 'max-age=63072000', path);
    assert.equal(res.headers.get('x-frame-options'), 'DENY', path);
  }
  const res = await fetch(plain.url + '/');
  assert.equal(res.headers.get('strict-transport-security'), null, 'no HSTS on plain HTTP');
});

test('the session cookie is __Host- prefixed and Secure over HTTPS, and only that name signs in', async () => {
  const res = await fetch(local + '/signin', {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: PUBLIC, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ handle: 'ada', password: 'correct horse battery', next: '/' }).toString(),
  });
  assert.equal(res.status, 303);
  const [cookie] = res.headers.getSetCookie();
  assert.match(cookie!, /^__Host-utopia_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  assert.doesNotMatch(cookie!, /Domain=/i);
  const value = cookie!.split(';')[0]!.split('=')[1]!;
  const me = async (name: string) => (await (await fetch(local + '/console?format=json', { headers: { cookie: `${name}=${value}` }, redirect: 'manual' })).status);
  assert.equal(await me('__Host-utopia_session'), 200);
  assert.notEqual(await me('utopia_session'), 200, 'an unprefixed cookie, as a subdomain could plant, is ignored');
});

test('a browser keeps for a year only the files of the version that serves them', async () => {
  const html = await (await fetch(local + '/')).text(), kept = async (path: string) => { const r = await fetch(local + path); assert.equal(r.status, 200, path); return r.headers.get('cache-control'); };
  const own = [...new Set([...html.matchAll(/(?:href|src)="(\/assets\/[^"#]+\?v=[^"#]+)/g)].map((m) => m[1]!))];
  assert.deepEqual(own.map((p) => p.split('?')[0]).sort(), ['client.js', 'marks.svg', 'styles.css', 'theme.js'].map((f) => '/assets/' + f));
  for (const path of own) {
    assert.equal(await kept(path), 'public, max-age=31536000, immutable', path);
    assert.equal(await kept(path.replace(/v=.*/, 'v=0123456789')), 'no-store', 'another release’s, during a deploy');
  }
  assert.equal(await kept('/assets/fonts/jost.woff2'), 'public, max-age=31536000, immutable', 'what has no version is the same in all');
  assert.equal(await kept('/brand/utopia-card.png?v=0123456789'), 'no-store');
});

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Opens a live event stream. `said`: all it said, once the square ended it, or null while it goes on. */
async function live(url: string, headers: Record<string, string> = {}) {
  const c = new AbortController(), res = await fetch(url, { signal: c.signal, headers });
  assert.equal(res.status, 200);
  const all = res.text().catch(() => 'it left');
  return { said: () => Promise.race([all, nap(60).then(() => null)]), leave: () => c.abort() };
}

test('one address can hold only a few live event streams open at once: one more takes the place of the oldest', async () => {
  const open = [];
  for (let i = 0; i < 9; i++) open.push(await live(local + '/events'));
  assert.equal(await open[0]!.said(), 'retry: 5000\n\nretry: 60000\n\n', 'it is told to come back later');
  assert.equal(await open[1]!.said(), null);
  // Closed streams free their places.
  open[8]!.leave();
  await nap(100);
  open.push(await live(local + '/events'));
  assert.equal(await open[1]!.said(), null);
  for (const o of open) o.leave();
});

test('a live event stream ends by itself after a while, since a proxy may not say that a visitor left', async () => {
  const brief = await startTestSquare({ port: 0, verifyIntervalMs: 60_000, streamMs: 500 }), before = brief.ctx.bus.listenerCount('live');
  try {
    const one = await live(brief.url + '/events');
    assert.equal(await one.said(), null);
    await nap(700);
    assert.equal(await one.said(), 'retry: 5000\n\n', 'whoever is still there comes back at once');
    assert.equal(brief.ctx.bus.listenerCount('live'), before, 'and nothing is left of it');
  } finally {
    await brief.close();
  }
});

test('behind two proxies, as on Render through the domain, visitors count one by one and can’t claim another address', async () => {
  const behind = await startTestSquare({ port: 0, publicUrl: PUBLIC, trustProxy: 2, verifyIntervalMs: 60_000 });
  // The chain measured there: whatever the client sent, the client, the first proxy; then the second one connects.
  const at = `http://127.0.0.1:${(behind.server.address() as AddressInfo).port}/events`, open: Awaited<ReturnType<typeof live>>[] = [];
  const stream = async (client: string, claimed = '') => void open.push(await live(at, { 'x-forwarded-for': `${claimed}${client}, 104.23.0.1` }));
  try {
    for (let i = 0; i < 8; i++) await stream('198.51.100.7', `203.0.113.${i},`);
    await stream('198.51.100.8');
    assert.equal(await open[0]!.said(), null, 'the next visitor has their own count');
    await stream('198.51.100.7', '203.0.113.99,');
    assert.match((await open[0]!.said())!, /retry: 60000/, 'a claimed address changes nothing');
    assert.ok(behind.server.keepAliveTimeout > plain.server.keepAliveTimeout, 'the proxy’s idle connections stay open');
  } finally {
    for (const o of open) o.leave();
    await behind.close();
  }
});
