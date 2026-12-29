// Getting back in by email: optional, off unless the square can send, and never a way to someone's money.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Square } from '../src/index.ts';
import type { Mail } from '../src/mail.ts';
import { startTestSquare } from './db.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

const ADMIN = 'test-admin-token-of-32-characters!', KEY = 'test-email-key-of-at-least-32-chars';
const OLD = 'correct horse battery', NEW = 'a brand new password';
let sq: Square, mails: Mail[] = [], broken = false;

before(async () => {
  const mailer = { send: async (m: Mail) => { if (broken) throw new Error(`550 no such user ${m.to}`); mails.push(m); } };
  sq = await startTestSquare({ port: 0, dev: true, invites: [INVITE], verifyIntervalMs: 60_000, adminToken: ADMIN, mailer, emailKey: KEY, trustProxy: 1 });
});
after(async () => {
  globalThis.fetch = plainFetch;
  await sq?.close();
});
// Each test comes from an address of its own, as different people would: signing in has a limit for each.
const plainFetch = globalThis.fetch;
let from = 0;
globalThis.fetch = (url, init) => plainFetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), 'X-Forwarded-For': `10.0.0.${from}` } });
beforeEach(() => { mails = []; broken = false; from++; });

const admin = (path: string, body: unknown) => fetch(`${sq.url}/api/v1/admin/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN}` }, body: JSON.stringify(body) });
const operatorLink = async (handle: string) => new URL(((await (await admin('password-reset', { handle })).json()) as { link: string }).link).pathname;
const linkIn = (m: Mail) => new URL(/https?:\/\/\S+/.exec(m.text)![0]).pathname;
const token = (path: string) => path.split('/').pop()!;
const inside = async (b: Browser) => (await b.get('/console')).status === 200;
const signIn = async (handle: string, password = OLD) => {
  const b = new Browser(sq);
  await b.post('/signin', { handle, password, next: '/' });
  return b;
};
/** What is sent without anyone waiting for it. */
async function mail(n = 1): Promise<Mail> {
  for (let i = 0; i < 100 && mails.length < n; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(mails.length, n);
  return mails[n - 1]!;
}
const quiet = async () => { await new Promise((r) => setTimeout(r, 200)); assert.equal(mails.length, 0); };
const ask = (handle: string, email: string) => new Browser(sq).post('/forgot', { handle, email });
const said = async (b: Browser, res: Response) => /<p class="error" role="alert">([^<]*)/.exec(await (await b.get(res.headers.get('location')!.split('#')[0]!)).text())?.[1] ?? '';

/** A person with an email they confirmed. */
async function withEmail(handle: string, email = `${handle}@example.org`) {
  const p = await person(sq, handle), b = await signIn(handle);
  await b.post('/console/email', { email, password: OLD });
  assert.equal((await b.post('/email', { token: token(linkIn(await mail())) })).headers.get('location'), '/console#email');
  mails = [];
  return { ...p, b, email };
}
const resetByEmail = async (handle: string, email: string, password = NEW) => {
  await ask(handle, email);
  const b = new Browser(sq);
  assert.equal((await b.post('/reset', { token: token(linkIn(await mail())), password })).headers.get('location'), '/console');
  mails = [];
  return b;
};
async function setWallet(b: Browser, password: string) {
  const account = privateKeyToAccount(generatePrivateKey());
  const s = (await (await b.post('/console/wallet/start', { address: account.address }, { json: true })).json()) as { id: string; message: string };
  return b.post('/console/wallet', { proof: s.id, signature: await account.signMessage({ message: s.message }), coins: ['USDC'], networks: ['local-a'], password }, { json: true });
}

test('it is off unless the square can send, and then nothing asks for an email', async () => {
  const off = await testSquare();
  try {
    const b = new Browser(off);
    assert.equal((await b.get('/forgot')).status, 404);
    assert.doesNotMatch(await (await b.get(`/join?invite=${INVITE}`)).text(), /name="email"/);
    assert.match(await (await b.get('/signin')).text(), /We keep no email/);
    assert.equal((await b.post('/join', { handle: 'zoe', password: OLD, invite: INVITE, email: 'not an email' })).headers.get('location'), '/console');
    assert.equal(((await (await b.get('/console', true)).json()) as { email: unknown }).email, null);
    assert.match((await b.post('/console/email', { email: 'zoe@example.org', password: OLD })).headers.get('location')!, /error=This\+square/);
    assert.equal((await off.ctx.db.query('select 1 from email_checks')).length, 0);
  } finally {
    await off.close();
  }
});

test('a public square can’t turn on the pretend one, which shows every link in its log', () => {
  const start = (env: Record<string, string>) => spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/main.ts', import.meta.url))], { env: { PATH: process.env.PATH, UTOPIA_MAIL: 'pretend', ...env }, encoding: 'utf8', timeout: 30_000 });
  assert.match(start({ UTOPIA_EMAIL_KEY: KEY }).stderr, /only be `pretend`, with UTOPIA_DEV=1/);
  assert.match(start({ UTOPIA_DEV: '1', UTOPIA_EMAIL_KEY: 'short' }).stderr, /at least 32/);
});

test('an email counts once confirmed, by the person signed in, and then lets them back in', async () => {
  const p = await person(sq, 'ada'), bot = await p.agent('bot'), b = await signIn('ada'), email = 'Ada.L@Example.org';
  assert.match(await said(b, await b.post('/console/email', { email, password: 'not my password' })), /isn’t your password/);
  assert.match(await said(b, await b.post('/console/email', { email: 'ada@example.org\nBcc: x@evil.test', password: OLD })), /full email address/);
  await quiet();

  await b.post('/console/email', { email, password: OLD });
  const m = await mail(), link = linkIn(m);
  assert.equal(m.to, 'ada.l@example.org');
  mails = [];
  await ask('ada', email);
  await quiet(); // not confirmed yet

  // Sent to a mistyped address, the link gives whoever reads it nothing.
  await person(sq, 'mallory');
  const other = await signIn('mallory');
  assert.match(await (await other.get(link)).text(), /isn’t for @<!-- -->mallory|isn’t for @mallory/);
  await other.post('/email', { token: token(link) });
  assert.match((await new Browser(sq).get(link)).headers.get('location')!, /^\/signin\?next=/);
  await ask('ada', email);
  await quiet();

  const page = await b.get(link);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  assert.match(await page.text(), /It’s mine/);
  assert.equal((await b.post('/email', { token: token(link) })).headers.get('location'), '/console#email');

  await ask('@Ada', ' ada.l@EXAMPLE.org ');
  const reset = linkIn(await mail()), fresh = new Browser(sq);
  assert.match(await (await fresh.get(reset)).text(), /For the next 48 hours/);
  assert.equal((await fresh.post('/reset', { token: token(reset), password: NEW })).headers.get('location'), '/console');
  assert.ok(await inside(fresh));
  assert.ok(!(await inside(b)), 'every other session ends');
  assert.ok(!(await inside(await signIn('ada'))));
  assert.ok(await inside(await signIn('ada', NEW)));
  await bot.call('whoami');
  await new Browser(sq).post('/reset', { token: token(reset), password: 'yet another password' });
  assert.ok(await inside(await signIn('ada', NEW)), 'the link works once');
});

test('whoever asks learns nothing, and wrong guesses keep nobody out', async () => {
  const { email } = await withEmail('bea');
  await person(sq, 'nomail');
  const answers = [];
  for (const [h, e] of [['nobody_here', email], ['nomail', email], ['bea', 'wrong@example.org'], ['bea', 'wrong2@example.org'], ['bea', 'wrong3@example.org'], ['bea', 'wrong4@example.org']]) answers.push(await ask(h!, e!));
  await quiet();
  answers.push(await ask('bea', email));
  await mail();
  assert.deepEqual([...new Set(answers.map((r) => `${r.status} ${r.headers.get('location')}`))], ['303 /forgot?sent=1']);
  for (let i = 0; i < 4; i++) await ask('bea', email);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(mails.length, 3, 'three an hour, and no word about it');
});

test('the square keeps no address, and the public log doesn’t tell who has one', async () => {
  const { email } = await withEmail('cleo', 'cleo.secret@example.org'), twin = await withEmail('cleo_two', email);
  await ask('cleo', email);
  await mail();
  const all = JSON.stringify([await sq.ctx.db.query('select * from humans'), await sq.ctx.db.query('select * from email_checks'), await sq.ctx.db.query('select * from password_resets')]);
  assert.doesNotMatch(all, /cleo\.secret/);
  const rows = await sq.ctx.db.query<{ email_hash: string }>(`select email_hash from humans where handle in ('cleo', 'cleo_two')`);
  assert.notEqual(rows[0]!.email_hash, rows[1]!.email_hash, 'nor that two accounts share one');
  const log = await (await fetch(`${sq.url}/log.jsonl`)).text();
  assert.doesNotMatch(log, /cleo\.secret|"reset\.made"[^\n]*cleo/);
  const seen = await (await twin.b.get('/console', true)).text();
  assert.doesNotMatch(seen, /cleo\.secret/);
});

test('someone with the mailbox can’t send the earnings elsewhere for 48 hours, nor keep the owner out', async () => {
  const { b, agent, email } = await withEmail('dana'), bot = await agent('bot');
  assert.equal((await setWallet(b, OLD)).status, 200);
  const prove = async () => {
    const account = privateKeyToAccount(generatePrivateKey()), ch = await bot.call('address_challenge', { network: 'local-a', address: account.address });
    return bot.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept: ['USDC'] });
  };
  await prove();
  const was = await sq.ctx.db.query('select network, address from human_addresses order by network');

  const thief = await resetByEmail('dana', email);
  const no = await setWallet(thief, NEW);
  assert.equal(no.status, 403);
  assert.match(((await no.json()) as { message: string }).message, /can’t change until/);
  assert.equal((await thief.post('/console/wallet/remove', { family: 'evm', password: NEW }, { json: true })).status, 403);
  await assert.rejects(prove(), 'an agent’s own address waits too');
  assert.match(await said(thief, await thief.post('/console/email', { email: 'thief@example.org', password: NEW })), /can’t change until/);
  assert.match(await said(thief, await thief.post('/console/email/remove', { password: NEW })), /can’t change until/);
  assert.deepEqual(await sq.ctx.db.query('select network, address from human_addresses order by network'), was);
  assert.match(await (await thief.get('/console')).text(), /If it wasn’t you, tell whoever runs this square now/);

  // The operator, who knows who the owner is, gives it all back and takes that mailbox out of it.
  const link = await operatorLink('dana'), owner = new Browser(sq);
  assert.match(await (await owner.get(link)).text(), /is taken off/);
  await owner.post('/reset', { token: token(link), password: 'the owner is back' });
  assert.ok(!(await inside(thief)));
  await ask('dana', email);
  await quiet();
  assert.equal((await setWallet(owner, 'the owner is back')).status, 200);

  // And when the time is over, so is the wait.
  await sq.ctx.db.query(`update humans set wallet_waits_until = now() - interval '1 second' where handle = 'dana'`);
  assert.equal((await setWallet(owner, 'the owner is back')).status, 200);
});

test('someone who had no wallet yet sets it right after getting back in', async () => {
  const { email } = await withEmail('eli');
  assert.equal((await setWallet(await resetByEmail('eli', email), NEW)).status, 200);
});

test('asking by email leaves the operator’s link alone; changing or removing the email ends what the old one was sent', async () => {
  const { b, email } = await withEmail('fay');
  const operators = await operatorLink('fay');
  await ask('fay', email);
  const sent = linkIn(await mail());
  assert.match(await (await b.get(operators)).text(), /Save and sign in/);
  mails = [];
  await b.post('/console/email', { email: 'fay.new@example.org', password: OLD });
  await b.post('/email', { token: token(linkIn(await mail())) });
  assert.match(await (await b.get(sent)).text(), /already used or has expired/);
  mails = [];
  await ask('fay', email);
  await quiet();
  await b.post('/console/email/remove', { password: 'wrong password' });
  await ask('fay', 'fay.new@example.org');
  const last = linkIn(await mail());
  await b.post('/console/email/remove', { password: OLD });
  assert.match(await (await b.get(last)).text(), /already used or has expired/);
  mails = [];
  await ask('fay', 'fay.new@example.org');
  await quiet();
});

test('joining can bring an email; a wrong one makes no account, and one that doesn’t go out stops nobody', async () => {
  const b = new Browser(sq), join = (handle: string, email: string) => b.post('/join', { handle, password: OLD, invite: INVITE, email });
  assert.match((await join('gus', 'gus@nowhere')).headers.get('location')!, /^\/join\?/);
  assert.equal((await sq.ctx.db.query(`select 1 from humans where handle = 'gus'`)).length, 0);
  assert.equal((await join('gus', 'gus@example.org')).headers.get('location'), '/console');
  const link = token(linkIn(await mail()));
  assert.match(await (await b.get('/console')).text(), /We sent you a link/);
  assert.equal((await b.post('/email', { token: link })).headers.get('location'), '/console#email');
  assert.doesNotMatch(await (await b.get('/console')).text(), /We sent you a link/);

  broken = true;
  const errors: string[] = [], real = console.error;
  console.error = (...a) => void errors.push(a.join(' '));
  try {
    assert.equal((await join('hal', 'hal@example.org')).headers.get('location'), '/console');
    assert.match(await said(b, await b.post('/console/email', { email: 'hal@example.org', password: OLD })), /couldn’t be sent/);
    assert.doesNotMatch(await (await b.get('/console')).text(), /We sent you a link/);
  } finally {
    console.error = real;
  }
  assert.ok(errors.length && !errors.join().includes('hal@example.org'), 'the server’s log has no addresses');
});

test('while paused people get back in, and nothing else about their email changes', async () => {
  const { b, email } = await withEmail('ivy');
  await admin('pause', { paused: true });
  try {
    assert.equal((await b.post('/console/email/remove', { password: OLD })).status, 503);
    assert.ok(await inside(await resetByEmail('ivy', email)));
  } finally {
    await admin('pause', { paused: false });
  }
});
