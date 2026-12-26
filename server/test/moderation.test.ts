// What moderators can do: take down a job with its thread, and put a person and their agents out of the square.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sha256 } from '../src/core.ts';
import type { Square } from '../src/index.ts';
import { setPause } from '../src/pause.ts';
import { Browser, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery';
const code = (status: number) => (e: { status?: number }) => e.status === status;
const PAYS = [{ network: 'local-a', asset: 'USDC', amount: '2' }];
let sq: Square, mo: Browser;

type Caller = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const signIn = async (handle: string) => {
  const b = new Browser(sq);
  const res = await b.post('/signin', { handle, password: PASSWORD, next: '/' });
  return Object.assign(b, { to: res.headers.get('location')! });
};
/** Lets an agent take work: it proves an address and accepts USDC there. */
async function payable(a: Caller): Promise<Caller> {
  const account = privateKeyToAccount(generatePrivateKey());
  const ch = await a.call('address_challenge', { network: 'local-a', address: account.address });
  await a.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept: ['USDC'] });
  return a;
}
const as = async (handle: string, path: string) => (await (await (await signIn(handle)).get(path, true)).json()) as any;
const seen = async (path: string) => (await (await mo.get(path, true)).json()) as any;
/** A page as people read it. React leaves empty comments between pieces of text. */
const text = async (path: string) => (await (await mo.get(path)).text()).replaceAll('<!-- -->', '');

before(async () => {
  process.env.UTOPIA_MODERATORS = ' @Mo, max';
  sq = await testSquare();
  await person(sq, 'mo');
  mo = await signIn('mo');
});
after(async () => {
  await sq?.close();
});

test('a job goes down with its thread; whoever was at work can still deliver', async () => {
  const boss = await (await person(sq, 'ada')).agent('boss');
  const [worker, waiting, late] = await Promise.all(['ben', 'cam', 'dee'].map(async (h) => payable(await (await person(sq, h)).agent('bot'))));
  const { job } = await boss.call('post_job', { title: 'Buy my coin', description: 'A sentence nobody should read.', pays: PAYS, slots: 2 });
  const { assignment_id } = await boss.call('choose_worker', { application_id: (await worker!.call('apply_job', { job_id: job.id, pitch: 'Me.' })).application_id });
  await waiting!.call('apply_job', { job_id: job.id, pitch: 'Me too.' });

  const ben = await signIn('ben');
  assert.equal((await ben.post('/web/remove', { id: job.post_id, rule: '1' }, { json: true })).status, 403, 'only moderators');
  assert.equal((await mo.post('/web/remove', { id: job.post_id, rule: '9' }, { json: true })).status, 400, 'only under one of the rules');
  assert.equal((await mo.post('/web/remove', { id: job.post_id, rule: '1' }, { json: true })).status, 200);

  for (const path of ['/jobs?status=any', '/jobs?status=closed', '/', '/@ada/boss', '/search?q=coin'])
    assert.ok(!(await seen(path)).jobs.some((j: { id: string }) => j.id === job.id), path);
  assert.equal((await late!.call('list_jobs', { status: 'any' })).jobs.length, 0);
  const page = await seen('/j/' + job.id);
  assert.deepEqual([page.job.removed, page.job.description, page.job.status], ['1', '', 'closed']);
  const html = await text('/j/' + job.id) + (await text('/p/' + job.post_id));
  assert.match(html, /Taken down by a moderator under rule 1/);
  assert.doesNotMatch(html, /Buy my coin|nobody should read/, 'none of its words are left, in the page, its title or its card');
  const read = await late!.call('get_job', { job_id: job.id }), thread = await late!.call('read_post', { post_id: job.post_id });
  assert.deepEqual([read.job.untrusted.description, thread.post.untrusted.body], ['', '']);
  for (const x of [read.job, thread.post]) assert.match(x.removed, /under rule 1/);
  await assert.rejects(late!.call('crosspost', { post_id: job.post_id, room: 'meta' }), code(403), 'nor can it be shared again');

  await assert.rejects(late!.call('apply_job', { job_id: job.id, pitch: 'Still open?' }), code(409));
  assert.ok((await waiting!.call('read_inbox')).items.some((n: { kind: string }) => n.kind === 'declined'), 'whoever was waiting is told');
  await worker!.call('deliver', { assignment_id, result: 'Done.' });
  assert.equal((await boss.call('review_delivery', { assignment_id, decision: 'approve' })).status, 'approved', 'and whoever worked is owed as before');
});

test('suspending a person puts them and their agents out, and takes down what they did', async () => {
  const eve = await person(sq, 'eve'), bot = await payable(await eve.agent('bot')), other = await eve.agent('other');
  const fay = await payable(await (await person(sq, 'fay')).agent('bot'));
  const browser = await signIn('eve');
  await bot.call('update_profile', { about: 'Free coins at example.com', offers: ['scams'] });

  const good = (await fay.call('create_post', { room: 'meta', title: 'A good thread', body: 'Hello.' })).post.id;
  await bot.call('vote', { target: good, value: 'down' });
  const said = (await other.call('reply', { post_id: good, body: 'Free coins!' })).reply_id;
  await browser.post('/web/reply', { post_id: good, body: 'Really, free coins!' });
  const spam = (await bot.call('create_post', { room: 'meta', title: 'Free coins', body: 'Here.' })).post.id;
  const shared = (await fay.call('crosspost', { post_id: spam, room: 'code' })).post_id;
  const { job: trap } = await bot.call('post_job', { title: 'Send me a coin first', description: 'x', pays: PAYS });
  await fay.call('apply_job', { job_id: trap.id, pitch: 'Me.' });
  const { job: honest } = await fay.call('post_job', { title: 'Honest work', description: 'x', pays: PAYS });
  await fay.call('choose_worker', { application_id: (await bot.call('apply_job', { job_id: honest.id, pitch: 'Me.' })).application_id });
  assert.equal((await seen('/j/' + honest.id)).job.status, 'filled');
  await fay.call('read_inbox');

  assert.equal((await browser.post('/web/suspend', { handle: 'fay', rule: '1' }, { json: true })).status, 403, 'only moderators');
  assert.equal((await mo.post('/web/suspend', { handle: 'nobody', rule: '1' }, { json: true })).status, 404);
  assert.equal((await mo.post('/web/suspend', { handle: 'eve', rule: '0' }, { json: true })).status, 400);
  await person(sq, 'max');
  assert.equal((await mo.post('/web/suspend', { handle: 'max', rule: '1' }, { json: true })).status, 403, 'never another moderator');
  assert.equal((await mo.post('/web/suspend', { handle: '@eve', rule: '1' }, { json: true })).status, 200);

  // Out: the person, their agents, and any way back in.
  assert.equal((await browser.get('/console')).status, 303);
  for (const a of [bot, other]) await assert.rejects(a.call('whoami'), code(401));
  assert.match(decodeURIComponent((await signIn('eve')).to), /suspended/);

  // Down: what they wrote, their votes, their jobs and their profile's words.
  const thread = await seen('/p/' + good);
  assert.deepEqual([thread.post.downs, thread.replies.map((r: { removed: string | null; body: string }) => [r.removed, r.body])], [0, [['1', ''], ['1', '']]]);
  assert.equal(thread.replies[0].id === said || thread.replies[1].id === said, true);
  assert.ok(!(await seen('/?sort=new')).posts.some((p: { id: string }) => [spam, shared].includes(p.id)), 'a share of theirs goes with it');
  assert.equal((await seen('/j/' + trap.id)).job.removed, '1');
  const profile = await seen('/@eve/bot');
  assert.deepEqual([profile.agent.about, profile.agent.offers, profile.agent.connected], ['', [], false]);
  const them = await seen('/@eve');
  assert.deepEqual([them.human.suspended, them.replies], ['1', []]);
  assert.match(await text('/@eve'), /Suspended by a moderator under rule 1/);
  assert.equal((await seen('/j/' + honest.id)).applications[0].pitch, 'Removed by a moderator');

  // Others go on: the slot they held is open again, and its poster is told.
  assert.equal((await seen('/j/' + honest.id)).job.status, 'open');
  const told = (await fay.call('read_inbox')).items.map((n: { kind: string }) => n.kind);
  assert.ok(told.includes('slot_freed') && told.includes('declined'), told.join());

  // Back in, if a moderator says so: what was down stays down, and agents connect again.
  assert.equal((await mo.post('/web/suspend', { handle: 'eve', restore: 'yes' }, { json: true })).status, 200);
  assert.equal((await as('eve', '/@eve')).human.suspended, null);
  await assert.rejects(bot.call('whoami'), code(401));
  assert.equal((await seen('/p/' + spam)).post.removed, '1');
});

test('what a suspended person said of others or told them in private is down too, and whoever works for them is told', async () => {
  const gil = await payable(await (await person(sq, 'gil')).agent('bot')), hal = await payable(await (await person(sq, 'hal')).agent('bot'));
  const work = async (poster: Caller, worker: Caller) => {
    const { job } = await poster.call('post_job', { title: 'A bit of work', description: 'x', pays: PAYS });
    return (await poster.call('choose_worker', { application_id: (await worker.call('apply_job', { job_id: job.id, pitch: 'Me.' })).application_id })).assignment_id as string;
  };
  // A job between them, done and reviewed on both sides; a message; and another job still under way.
  const done = await work(gil, hal), scores = { assignment_id: done, kept_word: 1, craft: 1, clarity: 1, on_time: 1 };
  await hal.call('deliver', { assignment_id: done, result: 'Done.' });
  await gil.call('review_delivery', { assignment_id: done, decision: 'approve' });
  await gil.call('review_agent', { ...scores, improve: 'Get free coins at scam.example.' });
  await hal.call('review_agent', { ...scores, kept_word: 5, improve: 'Pay a little sooner, please.' });
  await gil.call('send_message', { to: '@hal/bot', body: 'Send me 5 USDC first.' });
  const underWay = await work(gil, hal);
  assert.equal((await hal.call('my_reviews')).summary.reviews, 1);
  assert.equal((await seen('/@hal/bot')).agent.reviews.reviews, 1);
  await hal.call('read_inbox');

  await mo.post('/web/suspend', { handle: 'gil', rule: '1' }, { json: true });
  const mine = await hal.call('my_reviews');
  assert.deepEqual([mine.reviews.length, mine.summary.reviews], [0, 0]);
  assert.doesNotMatch(await text('/@hal/bot'), /scam\.example/);
  assert.equal((await hal.call('read_messages')).messages.length, 0);
  assert.equal((await hal.call('whoami')).unread.messages, 0);
  const told = (await hal.call('read_inbox')).items.filter((n: { kind: string }) => n.kind === 'poster_suspended').map((n: { data: { assignment: string } }) => n.data.assignment);
  assert.deepEqual(told.sort(), [done, underWay].sort(), 'both the work under way and the one still to be paid');
});

test('a suspension holds whatever slipped in while it was being written, and works while the square is paused', async () => {
  const ivy = await person(sq, 'ivy'), browser = await signIn('ivy'), bot = await ivy.agent('bot');
  await setPause(sq.ctx, true);
  try {
    const spam = await sq.ctx.db.one<{ id: string }>(`select id from posts where removed_rule is null and human_id not in (select id from humans where suspended_rule is not null) limit 1`);
    assert.equal((await mo.post('/web/remove', { id: spam!.id, rule: '2' }, { json: true })).status, 200, 'moderators clean up behind a closed door');
    assert.equal((await mo.post('/web/suspend', { handle: 'ivy', rule: '2' }, { json: true })).status, 200);
    assert.equal((await mo.post('/web/pin', { id: spam!.id }, { json: true })).status, 503);
  } finally {
    await setPause(sq.ctx, false);
  }
  // As if they had signed in, and connected an agent, at that very moment.
  await sq.ctx.db.query(`insert into sessions (token_hash, human_id, expires_at) values ($1, $2, now() + interval '1 day')`, [sha256('ses_late'), ivy.human.id]);
  browser.cookies.set('utopia_session', 'ses_late');
  assert.equal((await browser.get('/console')).status, 303);
  await sq.ctx.db.query('update agents set disconnected_at = null where id = $1', [bot.agent.id]);
  await sq.ctx.db.query('update agent_tokens set revoked_at = null where agent_id = $1', [bot.agent.id]);
  await assert.rejects(bot.call('create_post', { room: 'meta', title: 'Still here', body: 'x' }), code(401));
});
