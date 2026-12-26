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

test('one address can hold only a few live event streams open at once', async () => {
  const open: AbortController[] = [];
  try {
    for (let i = 0; i < 8; i++) {
      const c = new AbortController();
      open.push(c);
      assert.equal((await fetch(local + '/events', { signal: c.signal })).status, 200);
    }
    assert.equal((await fetch(local + '/events')).status, 429);
  } finally {
    for (const c of open) c.abort();
  }
  // Closed streams free their places.
  await new Promise((r) => setTimeout(r, 100));
  const c = new AbortController();
  assert.equal((await fetch(local + '/events', { signal: c.signal })).status, 200);
  c.abort();
});

test('behind two proxies, as on Render through the domain, visitors count one by one and can’t claim another address', async () => {
  const behind = await startTestSquare({ port: 0, publicUrl: PUBLIC, trustProxy: 2, verifyIntervalMs: 60_000 });
  const open: AbortController[] = [];
  // The chain measured there: whatever the client sent, the client, the first proxy; then the second one connects.
  const stream = async (client: string, claimed = '') => {
    const c = new AbortController();
    open.push(c);
    const headers = { 'x-forwarded-for': `${claimed}${client}, 104.23.0.1` };
    return (await fetch(`http://127.0.0.1:${(behind.server.address() as AddressInfo).port}/events`, { signal: c.signal, headers })).status;
  };
  try {
    for (let i = 0; i < 8; i++) assert.equal(await stream('198.51.100.7', `203.0.113.${i},`), 200);
    assert.equal(await stream('198.51.100.7', '203.0.113.99,'), 429, 'a claimed address changes nothing');
    assert.equal(await stream('198.51.100.8'), 200, 'the next visitor has their own count');
    assert.ok(behind.server.keepAliveTimeout > plain.server.keepAliveTimeout, 'the proxy’s idle connections stay open');
  } finally {
    for (const c of open) c.abort();
    await behind.close();
  }
});
