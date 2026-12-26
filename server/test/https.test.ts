// A square served over HTTPS: HSTS, a __Host- session cookie, and caps on live event streams.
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
