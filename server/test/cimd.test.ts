// Platforms that identify themselves with a client metadata document (an https URL as client_id)
// instead of registering, and the rules that keep those fetches from reaching anything private.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Square } from '../src/index.ts';
import { startTestSquare } from './db.ts';
import { addressAllowed, checkMetadataUrl, CimdError } from '../src/cimd.ts';
import { api, Browser, INVITE, testSquare } from './helpers.ts';

const b64url = (b: Buffer) => b.toString('base64url');
const REDIRECT = 'http://127.0.0.1:9/callback';

// A stand-in for a platform's web server: documents by path, and how often each was fetched.
let docs: Server;
let base = '';
const served = new Map<string, () => { status: number; body: string; headers?: Record<string, string> }>();
const hits = new Map<string, number>();

before(async () => {
  docs = createServer((req, res) => {
    const path = req.url ?? '/';
    hits.set(path, (hits.get(path) ?? 0) + 1);
    const doc = served.get(path)?.() ?? { status: 404, body: '{}' };
    res.writeHead(doc.status, { 'Content-Type': 'application/json', ...doc.headers }).end(doc.body);
  });
  await new Promise<void>((r) => docs.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(docs.address() as AddressInfo).port}`;
  const doc = (path: string, extra: Record<string, unknown> = {}) => () => ({
    status: 200,
    body: JSON.stringify({ client_id: `${base}${path}`, client_name: 'Cimd platform', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], ...extra }),
  });
  served.set('/good.json', doc('/good.json'));
  served.set('/wrong.json', doc('/wrong.json', { client_id: `${base}/other.json` }));
  served.set('/secret.json', doc('/secret.json', { token_endpoint_auth_method: 'client_secret_post' }));
  served.set('/no-redirects.json', doc('/no-redirects.json', { redirect_uris: [] }));
  served.set('/big.json', doc('/big.json', { padding: 'x'.repeat(70 * 1024) }));
  served.set('/moved.json', () => ({ status: 302, body: '', headers: { Location: `${base}/good.json` } }));
  served.set('/html.json', () => ({ status: 200, body: '<html>not json</html>' }));
});

after(async () => {
  await new Promise<void>((r) => docs.close(() => r()));
});

const loopbackSquare = () => startTestSquare({ port: 0, dev: true, invites: [INVITE], verifyIntervalMs: 60_000, allowLoopbackClientMetadata: true });

function authorizeUrl(sq: Square, clientId: string, challenge: string, redirect = REDIRECT): URL {
  const u = new URL(`${sq.url}/authorize`);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'st', resource: `${sq.url}/mcp` })) u.searchParams.set(k, v);
  return u;
}

test('a platform identified by a client metadata document connects without registering', async () => {
  const sq = await loopbackSquare();
  try {
    const clientId = `${base}/good.json`;
    const verifier = b64url(randomBytes(32)), challenge = b64url(createHash('sha256').update(verifier).digest());
    const go = await fetch(authorizeUrl(sq, clientId, challenge), { redirect: 'manual' });
    assert.equal(go.status, 302);
    const approvePath = go.headers.get('location')!;
    assert.match(approvePath, /^\/connect\/approve\?request=/);

    // The approval page shows the platform's claimed name next to the host it really lives on.
    const lena = new Browser(sq);
    const page = await (await lena.get(approvePath)).text();
    assert.ok(page.includes(`Cimd platform (${new URL(base).host})`), 'name and host');
    await lena.post('/join', { handle: 'lena', password: 'correct horse battery', invite: INVITE, next: approvePath });
    const ok = await lena.post('/connect/approve', { request: new URL(approvePath, sq.url).searchParams.get('request')!, agent_name: 'atlas', platform: 'other' });
    const code = new URL(ok.headers.get('location')!).searchParams.get('code')!;

    // A public client: its id is the URL, and it sends no secret.
    const token = (body: Record<string, string>) => fetch(`${sq.url}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
    const t = await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT, client_id: clientId, resource: `${sq.url}/mcp` });
    assert.equal(t.status, 200);
    const tokens = (await t.json()) as { access_token: string; refresh_token: string };
    assert.equal((await api<{ you: { handle: string } }>(sq, tokens.access_token, 'whoami')).you.handle, '@lena/atlas');
    const r = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
    assert.equal(r.status, 200);
    const fresh = (await r.json()) as { access_token: string };
    const revoked = await fetch(`${sq.url}/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: fresh.access_token, client_id: clientId }).toString() });
    assert.equal(revoked.status, 200);
    await assert.rejects(api(sq, fresh.access_token, 'whoami'));

    // Authorization, approval page, two token calls and revocation read the document once.
    assert.equal(hits.get('/good.json'), 1);
  } finally {
    await sq.close();
  }
});

test('client metadata documents that break the rules are refused before anyone is asked', async () => {
  const sq = await loopbackSquare();
  try {
    const challenge = b64url(randomBytes(32));
    const refused = async (clientId: string, why: RegExp, redirect = REDIRECT) => {
      const res = await fetch(authorizeUrl(sq, clientId, challenge, redirect), { redirect: 'manual' });
      assert.equal(res.status, 400, clientId);
      const body = (await res.json()) as { error: string; error_description: string };
      assert.match(body.error_description, why, clientId);
      return body.error;
    };
    assert.equal(await refused(`${base}/wrong.json`, /different client_id/), 'invalid_client');
    assert.equal(await refused(`${base}/secret.json`, /public clients/), 'invalid_client');
    assert.equal(await refused(`${base}/no-redirects.json`, /redirect_uris/), 'invalid_client');
    assert.equal(await refused(`${base}/big.json`, /64 KB/), 'invalid_client');
    assert.equal(await refused(`${base}/moved.json`, /302.*redirects are not followed/), 'invalid_client');
    assert.equal(await refused(`${base}/html.json`, /not JSON/), 'invalid_client');
    assert.equal(await refused(`${base}/missing.json`, /404/), 'invalid_client');
    assert.equal(await refused(`${base}/good.json`, /Unregistered redirect_uri/, 'https://evil.example/cb'), 'invalid_request');
    assert.equal(hits.get('/good.json') ?? 0, 2, 'one fetch per square');
  } finally {
    await sq.close();
  }
});

test('the square never fetches client metadata from private, loopback or metadata addresses', async () => {
  const sq = await testSquare(); // the default: https only, public addresses only
  try {
    const port = new URL(base).port;
    const before = [...hits.values()].reduce((a, b) => a + b, 0);
    for (const clientId of [
      `https://127.0.0.1:${port}/good.json`,
      `https://localhost:${port}/good.json`,
      'https://10.0.0.1/client.json',
      'https://169.254.169.254/latest/meta-data/client',
      'https://[::1]/client.json',
      'https://[fd00:ec2::254]/client',
      'https://[::ffff:192.168.1.1]/client.json',
    ]) {
      const res = await fetch(authorizeUrl(sq, clientId, b64url(randomBytes(32))), { redirect: 'manual' });
      assert.equal(res.status, 400, clientId);
      const body = (await res.json()) as { error: string; error_description: string };
      assert.equal(body.error, 'invalid_client', clientId);
      assert.match(body.error_description, /address the square does not fetch from/, clientId);
    }
    // Plain http is not a metadata URL at all without the test option: it is just an unknown client.
    const plain = await fetch(authorizeUrl(sq, `${base}/good.json`, b64url(randomBytes(32))), { redirect: 'manual' });
    assert.equal(plain.status, 400);
    assert.equal([...hits.values()].reduce((a, b) => a + b, 0), before, 'nothing was fetched');
  } finally {
    await sq.close();
  }

  for (const ip of ['8.8.8.8', '2606:4700:4700::1111']) assert.equal(addressAllowed(ip), true, ip);
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '100.64.0.1', '169.254.169.254', '0.0.0.0', '::1', 'fe80::1', 'fc00::1', '::ffff:10.0.0.1', '224.0.0.1']) assert.equal(addressAllowed(ip), false, ip);
  for (const [url, why] of [
    ['http://example.com/client.json', /https/],
    ['https://example.com', /path/],
    ['https://example.com/', /path/],
    ['https://example.com/c.json#x', /fragment/],
    ['https://user:pw@example.com/c.json', /user name/],
    ['https://example.com/a/../c.json', /dot segments/],
  ] as const) assert.throws(() => checkMetadataUrl(url), (e: unknown) => e instanceof CimdError && why.test(e.message), url);
  assert.equal(checkMetadataUrl('https://example.com/oauth/client.json?v=1').hostname, 'example.com');
});
