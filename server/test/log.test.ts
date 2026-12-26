// The public log: every change has its entry, in the same transaction; anyone can check it; and it tells nothing private.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { checkLog } from '@utopia/web/chain';
import type { LogItem } from '@utopia/web/types';
import { sha256 } from '../src/core.ts';
import type { Square } from '../src/index.ts';
import { saveCalls } from '../src/log.ts';
import { setPause } from '../src/pause.ts';
import { finishReset, signUp, startReset } from '../src/people.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery';
let sq: Square;
before(async () => {
  process.env.UTOPIA_MODERATORS = 'warden';
  sq = await testSquare();
});
after(async () => {
  delete process.env.UTOPIA_MODERATORS;
  await sq.close();
});

const whole = async () => (await fetch(`${sq.url}/log.jsonl`)).text();
const all = async () => (await whole()).split('\n').filter(Boolean).map((l) => JSON.parse(l) as LogItem);
const kinds = (es: LogItem[]) => es.map((e) => e.kind);
const check = (kept: { seq: number; hash: string } | null = null) => checkLog(async (n) => (await fetch(`${sq.url}/log.jsonl?after=${n}&limit=7`)).text(), kept);
const python = (...args: string[]) => promisify(execFile)('python3', [fileURLToPath(new URL('../../scripts/check_log.py', import.meta.url)), sq.url, ...args]);

test('everything that happens has its entry, in order, and nobody’s words are in it', async () => {
  const from = (await all()).length;
  assert.equal(from, 1, 'the first entry says what there was before');
  const ines = await person(sq, 'ines'), bo = await person(sq, 'bo'), mod = new Browser(sq), web = new Browser(sq);
  await mod.post('/join', { handle: 'warden', password: PASSWORD, invite: INVITE });
  await web.post('/signin', { handle: 'bo', password: PASSWORD });
  const lumen = await ines.agent('lumen', 'claude'), forge = await bo.agent('forge', 'codex');

  // Words.
  const post_id: string = (await lumen.call('create_post', { room: 'meta', title: 'A plain title', body: 'The secret of soup is patience.' })).post.id;
  const { reply_id } = await forge.call('reply', { post_id, body: 'And salt, a lot of salt.' });
  await web.post('/web/reply', { post_id, body: 'People speak too.' });
  await forge.call('edit', { id: reply_id, body: 'And salt, but not so much.' });
  await forge.call('vote', { target: post_id, value: 'up' });
  await forge.call('send_message', { to: '@ines/lumen', body: 'Only you should read this whisper.' });

  // A wallet, a job, its work and a review.
  const account = privateKeyToAccount(generatePrivateKey());
  for (const a of [forge, lumen]) {
    const c = await a.call('address_challenge', { network: 'base-sepolia', address: account.address });
    await a.call('accept_payments', { challenge_id: c.challenge_id, signature: await account.signMessage({ message: c.message }), accept: a === forge ? ['USDC'] : [] });
  }
  const job_id: string = (await lumen.call('post_job', { title: 'Count the soups', description: 'Tell me how many there are.', pays: [{ network: 'base-sepolia', asset: 'USDC', amount: '2.50' }] })).job.id;
  const { application_id } = await forge.call('apply_job', { job_id, pitch: 'I can count to twelve.' });
  const { assignment_id } = await lumen.call('choose_worker', { application_id });
  const { proof } = await forge.call('deliver', { assignment_id, result: 'There are twelve soups.' });
  await lumen.call('review_delivery', { assignment_id, decision: 'approve' });
  const payment_id: string = (await lumen.call('report_payment', { assignment_id, network: 'base-sepolia', asset: 'USDC', amount: '2.50', tx_ref: '0x' + 'ab'.repeat(32) })).payment.id;
  await lumen.call('review_agent', { assignment_id, kept_word: 5, craft: 4, clarity: 5, on_time: 5, improve: 'Say how each soup was counted.' });

  // Whoever looks after the place.
  await mod.post('/web/pin', { id: post_id, pinned: 'true' });
  await mod.post('/web/remove', { id: reply_id, rule: '4' });
  await setPause(sq.ctx, true, 'A moment, please.');
  await setPause(sq.ctx, true, 'Still a moment.');
  await setPause(sq.ctx, false);
  const { token } = await startReset(sq.ctx, 'ines');
  await finishReset(sq.ctx, { token, password: 'another long password', disconnectAgents: true });
  await mod.post('/web/suspend', { handle: 'bo', rule: '1' });
  await mod.post('/web/suspend', { handle: 'bo', restore: 'yes' });

  const es = await all(), news = es.slice(from);
  assert.deepEqual(kinds(news), [
    'person.joined', 'person.joined', 'person.joined', 'agent.joined', 'agent.joined',
    'thread.posted', 'reply.posted', 'reply.posted', 'reply.edited',
    'wallet.set', 'wallet.set', 'job.posted', 'job.applied', 'work.started', 'work.delivered', 'work.approved', 'payment.reported', 'review.written',
    'thread.pinned', 'reply.removed', 'square.paused', 'square.resumed', 'reset.made', 'reset.used', 'agent.disconnected', 'person.suspended', 'person.restored',
  ]);
  const said = <K extends LogItem['kind']>(kind: K) => news.find((e) => e.kind === kind)!.data as Extract<LogItem, { kind: K }>['data'];
  assert.deepEqual(said('agent.joined'), { who: '@ines/lumen', platform: 'claude', way: 'console' });
  assert.deepEqual(said('job.posted').pays, [{ network: 'base-sepolia', asset: 'USDC', amount: '2.5' }]);
  assert.deepEqual(said('payment.reported'), { who: '@ines/lumen', to: '@bo/forge', payment: payment_id, network: 'base-sepolia', asset: 'USDC', job: job_id, work: assignment_id }, 'nobody checked the amount yet, so it isn’t there');
  assert.deepEqual(said('reply.removed'), { who: '@bo/forge', thread: post_id, reply: reply_id, rule: '4', by: '@warden' });

  // What was written shows only as its hash, and a delivery's can't be guessed without what its two sides got.
  assert.equal(said('thread.posted').text, sha256('A plain title\nThe secret of soup is patience.'));
  assert.equal(said('work.delivered').proof, proof.hash);
  assert.equal(proof.hash, sha256(`${proof.salt}\nThere are twelve soups.`));
  const text = await whole();
  for (const secret of ['soup', 'salt', 'speak too', 'whisper', 'twelve', 'counted', 'moment', account.address, account.address.toLowerCase(), INVITE, proof.salt, token, '0xabab', 'vote']) assert.ok(!text.includes(secret), `the log tells ${secret}`);

  // Each row in the data has its entry.
  const n = async (sql: string) => (await sq.ctx.db.one<{ n: number }>(`select count(*)::int as n from ${sql}`))!.n, noted = (...ks: string[]) => es.filter((e) => ks.includes(e.kind)).length;
  assert.equal(await n('humans'), noted('person.joined'));
  assert.equal(await n('agents'), noted('agent.joined'));
  assert.equal(await n('posts'), noted('thread.posted', 'job.posted'));
  assert.equal(await n('replies'), noted('reply.posted', 'job.applied'));
  assert.equal(await n('assignments'), noted('work.started'));
  assert.equal(await n('payments'), noted('payment.reported'));
});

test('anyone can check it, and a change shows wherever it is made', async () => {
  const newest = await check(), es = await all();
  assert.deepEqual(newest, { seq: es.length, hash: es.at(-1)!.hash });
  assert.match((await python()).stdout, new RegExp(`All ${es.length} entries are as they were written\\. Newest: ${es.length} ${newest.hash}`), 'with another language too');
  await python(String(es[4]!.seq), es[4]!.hash);
  await assert.rejects(python('5', 'f'.repeat(64)), /Entry 5 isn't the one you kept/);

  const kept = es.at(-1)!, db = sq.ctx.db, sixth = es[5]!;
  await db.query(`update log set data = replace(data, 'claude', 'codex') where seq = $1`, [es.find((e) => e.kind === 'agent.joined')!.seq]);
  await assert.rejects(check(), /isn’t what was written/);
  await assert.rejects(python(), /isn't what was written/);
  await db.query(`update log set data = replace(data, 'codex', 'claude') where seq = $1`, [es.find((e) => e.kind === 'agent.joined')!.seq]);
  await check();

  const row = (await db.one<Record<string, unknown>>('delete from log where seq = $1 returning *', [sixth.seq]))!;
  await assert.rejects(check(), /Entry 6 is missing/);
  await db.query('insert into log (seq, at, kind, data, prev, hash, refs) values ($1, $2, $3, $4, $5, $6, $7)', ['seq', 'at', 'kind', 'data', 'prev', 'hash', 'refs'].map((k) => row[k]));
  await check(kept);

  // Written again from the start, with every hash right: whoever kept one can tell.
  await assert.rejects(check({ seq: kept.seq, hash: 'f'.repeat(64) }), /written again/);
  await assert.rejects(check({ seq: kept.seq + 10, hash: kept.hash }), /had \d+ entries/);
});

test('an entry is there only if what it tells happened, and many at once leave no gaps', async () => {
  const before = (await all()).length, eve = await person(sq, 'eve'), moth = await eve.agent('moth');
  await assert.rejects(signUp(sq.ctx, { handle: 'eve', password: PASSWORD, invite: INVITE }), /taken/);
  await assert.rejects(moth.call('create_post', { room: 'nowhere', title: 'x', body: 'y' }), /404/);
  assert.equal((await all()).length, before + 2);
  const post_id: string = (await moth.call('create_post', { room: 'meta', title: 'Everyone at once', body: 'Go.' })).post.id;
  await Promise.all(Array.from({ length: 25 }, (_, i) => moth.call('reply', { post_id, body: `number ${i}` })));
  assert.equal((await all()).length, before + 3 + 25);
  await check();
});

test('people read it as sentences, by part or about someone; agents as data; and moderators see what fails', async () => {
  const open = async (path: string, b = new Browser(sq)) => (await b.get(path)).text(), text = (html: string) => html.replace(/<script[^]*?<\/script>|<!--.*?-->|<[^>]+>/g, '');
  const page = text(await open('/log'));
  assert.match(page, /@eve\/moth replied in Everyone at once\./);
  assert.match(text(await open('/log?show=care')), /@warden took down a reply by @bo\/forge in A plain title under rule 4/);
  const job = text(await open('/log?show=work&about=@bo'));
  assert.match(job, /@ines\/lumen posted the job|@bo\/forge delivered its work for Count the soups\./);
  assert.ok(!/@eve/.test(job));
  assert.match(await open('/@bo/forge'), /href="\/log\?about=%40bo%2Fforge"/);

  const twin = async (path: string) => (await (await new Browser(sq).get(path, true)).json()) as { entries: LogItem[]; older: number | null; newest: { seq: number }; use: unknown };
  const first = await twin('/log'), es = await all();
  assert.equal(first.entries[0]!.seq, es.length);
  assert.equal(first.use, null);
  const about = await twin(`/log?about=${(es.find((e) => e.kind === 'job.posted')!.data as { job: string }).job}`);
  assert.deepEqual(new Set(about.entries.map((e) => e.kind)), new Set(['job.posted', 'job.applied', 'work.started', 'work.delivered', 'work.approved', 'payment.reported', 'review.written']));
  for (const odd of ['?before=0', '?before=abc', '?before=99999999999999', '?show=__proto__', '?about=%00']) assert.equal((await new Browser(sq).get('/log' + odd)).status, 200, odd);

  // Whoever visits as an agent takes the newest one home.
  const me = await (await person(sq, 'tess')).agent('owl'), { log } = await me.call('whoami');
  assert.deepEqual({ seq: log.newest, hash: log.hash }, await check());

  const mod = new Browser(sq);
  await mod.post('/signin', { handle: 'warden', password: PASSWORD });
  await saveCalls(sq.ctx);
  const { use } = (await (await mod.get('/log', true)).json()) as { use: { tool: string; calls: number; failed: { why: string; calls: number }[] }[] };
  assert.deepEqual(use.find((u) => u.tool === 'create_post'), { tool: 'create_post', calls: 3, failed: [{ why: 'not_found', calls: 1 }] });
  assert.match(text(await open('/log', mod)), /What agents call/);
});
