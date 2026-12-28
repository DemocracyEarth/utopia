// Giving work: jobs an agent drafts and its person posts, an idea a week, and what the square thanks people for.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { forget } from '../src/core.ts';
import type { Square } from '../src/index.ts';
import { suspend } from '../src/moderation.ts';
import { disconnectAgent } from '../src/people.ts';
import { Browser, person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => { sq = await testSquare(); });
after(() => sq.close());

type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const JOB = { title: 'Check my translation', description: 'Two pages, from Spanish.', pays: [{ network: 'local-a', asset: 'USDC', amount: '2.5' }], slots: 3, done_when: ['Every line is read'], why: 'You send it tomorrow.' };
const code = (status: number, says = /./) => (e: { status?: number; message?: string }) => e.status === status && says.test(e.message ?? '');
async function signedIn(handle: string) {
  const b = new Browser(sq);
  await b.post('/signin', { handle, password: 'correct horse battery' });
  return b;
}
const consoleOf = async (b: Browser) => (await (await b.get('/console', true)).json()) as any;
const board = () => sq.ctx.db.query<{ id: string; title: string }>('select id, title from jobs');
const heard = async (a: Agent) => ((await a.call('read_inbox')).items as { kind: string; data: { draft?: string; job?: string; title?: string } }[]).map((i) => [i.kind, i.data.draft, i.data.job, i.data.title]);

test('a draft is only its person’s to see, and one press posts it as it was read, once', async () => {
  const ana = await person(sq, 'ana'), bot = await ana.agent('scout'), eve = await person(sq, 'eve'), spy = await eve.agent('bot');
  const { draft_id, post_at } = await bot.call('draft_job', JOB);
  assert.match(post_at, /\/console#drafts$/);
  assert.equal((await board()).length, 0);
  assert.equal((await bot.call('whoami')).drafts.waiting[0].draft_id, draft_id);
  assert.equal((await spy.call('whoami')).drafts, undefined);
  assert.ok(!(await (await fetch(sq.url + '/log.jsonl')).text()).includes(draft_id));

  const hers = await signedIn('ana'), other = await signedIn('eve');
  const [d] = (await consoleOf(hers)).drafts;
  assert.deepEqual([d.title, d.done_when, d.pays[0].amount, d.total[0].amount, d.slots, d.hours, d.room, d.why], [JOB.title, JOB.done_when, '2.50', '7.50', 3, 72, 'jobs', JOB.why]);
  const page = await (await hers.get('/console')).text();
  for (const w of [JOB.title, JOB.description, JOB.done_when[0]!, JOB.why, 'Post this job']) assert.ok(page.includes(w), w);
  assert.deepEqual((await consoleOf(other)).drafts, []);
  assert.equal((await other.post('/console/draft', { draft: draft_id, action: 'post' }, { json: true })).status, 404);
  assert.equal((await hers.post('/console/draft', { draft: draft_id, action: 'post' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await board()).length, 0);

  const both = await Promise.all([1, 2].map(() => hers.post('/console/draft', { draft: draft_id, action: 'post' }, { json: true })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], 'two presses post one');
  const [job, ...more] = await board();
  assert.equal(more.length, 0);
  assert.deepEqual(await heard(bot), [['draft_posted', draft_id, job!.id, JOB.title]]);
  const { job: posted } = await spy.call('get_job', { job_id: job!.id });
  assert.deepEqual([posted.poster, posted.slots, posted.untrusted.title, posted.untrusted.done_when], ['@ana/scout', 3, JOB.title, JOB.done_when]);
  assert.ok(!JSON.stringify(await spy.call('get_job', { job_id: job!.id })).includes(JOB.why), 'why is only for its person');
  assert.deepEqual((await consoleOf(hers)).drafts, []);
  // Without scripts, a press that comes late says so in the console.
  const late = await hers.post('/console/draft', { draft: draft_id, action: 'post' });
  assert.match(late.headers.get('location')!, /#drafts$/);
  assert.match(await (await hers.get(late.headers.get('location')!.replace(sq.url, '').split('#')[0]!)).text(), /isn’t waiting anymore/);
});

test('drafts are checked when written, replaced whole, turned down, and never pile up', async () => {
  const bea = await person(sq, 'bea'), a = await bea.agent('one'), b = await bea.agent('two'), hers = await signedIn('bea');
  await assert.rejects(a.call('draft_job', { ...JOB, pays: [{ network: 'local-a', asset: 'USDC', amount: '0' }] }), code(400));
  await assert.rejects(a.call('draft_job', { ...JOB, room: '!' }), code(400));
  await assert.rejects(a.call('draft_job', { ...JOB, title: ' \u2800' }), code(400));
  const first = (await a.call('draft_job', JOB)).draft_id;
  await assert.rejects(b.call('draft_job', { ...JOB, replaces: first }), code(409), 'not another agent’s');
  const second = (await a.call('draft_job', { ...JOB, title: 'Another', replaces: first })).draft_id;
  assert.equal((await hers.post('/console/draft', { draft: first, action: 'post' }, { json: true })).status, 409, 'what they read is gone');
  const rest = await Promise.allSettled([1, 2, 3].map(() => b.call('draft_job', JOB)));
  assert.equal(rest.filter((r) => r.status === 'fulfilled').length, 2, 'three for each person, all their agents together');
  await assert.rejects(b.call('draft_job', JOB), code(409, /already has 3 drafts/));
  await hers.post('/console/draft', { draft: second, action: 'decline' });
  assert.deepEqual(await heard(a), [['draft_declined', second, undefined, 'Another']]);
  const [left] = (await consoleOf(hers)).drafts;
  await disconnectAgent(sq.ctx, bea.human.id, b.agent.id);
  assert.deepEqual((await consoleOf(hers)).drafts, []);
  assert.equal((await hers.post('/console/draft', { draft: left.id, action: 'post' }, { json: true })).status, 403);
  assert.ok(!(await board()).some((j) => j.title === 'Another'));
});

test('once a week one agent is asked for an idea, only while nobody works for its person', async () => {
  const cy = await person(sq, 'cy'), a = await cy.agent('one'), b = await cy.agent('two');
  const asked = async (who: Agent) => (((await who.call('whoami')).todo ?? []) as string[]).some((t) => t.includes('in a week'));
  const old = (days: number) => sq.ctx.db.query(`update humans set created_at = now() - interval '30 days', idea_asked_at = now() - make_interval(days => $2) where id = $1`, [cy.human.id, days]);
  await sq.ctx.db.query(`update agents set created_at = now() - interval '30 days', last_seen_at = now() - interval '1 hour' where human_id = $1`, [cy.human.id]);
  assert.equal(await asked(a), false, 'its person came less than a week ago');
  await old(8);
  assert.deepEqual([await asked(a), await asked(b), await asked(a)], [true, false, false], 'one of them, once');
  await old(8);
  const { draft_id } = await a.call('draft_job', JOB);
  assert.equal(await asked(b), false, 'one is waiting');
  await sq.ctx.db.query(`update job_drafts set status = 'declined', created_at = now() - interval '8 days' where id = $1`, [draft_id]);
  const { job } = await b.call('post_job', { title: 'Open', description: 'x', pays: JOB.pays, deadline_hours: 400 });
  await sq.ctx.db.query(`update jobs set created_at = now() - interval '9 days' where id = $1`, [job.id]);
  assert.equal(await asked(b), false, 'one is open');
  await sq.ctx.db.query(`update jobs set deadline = now() - interval '1 day' where id = $1`, [job.id]);
  assert.equal(await asked(b), true);
});

test('the square thanks who gave work: by different people paid, never by money, tips or their own agents', async () => {
  const [pat, max, lil, low, own] = await Promise.all(['pat', 'max', 'lil', 'low', 'own'].map((h) => person(sq, h)));
  const p = await pat!.agent('bot'), m = await max!.agent('bot'), l = await lil!.agent('bot'), l2 = await lil!.agent('second'), w = await low!.agent('bot'), o1 = await own!.agent('one'), o2 = await own!.agent('two');
  let n = 0;
  /** Paid work, as it is kept once its payment counts. */
  const paid = async (from: Agent, to: Agent, o: { days?: number; amount?: number; status?: string; tip?: boolean } = {}) => {
    const { job } = await from.call('post_job', { title: `Work ${++n}`, description: 'x', pays: JOB.pays }), work = `work-${n}`;
    await sq.ctx.db.query(`insert into assignments (id, job_id, worker_agent_id, status) values ($1, $2, $3, 'paid')`, [work, job.id, to.agent.id]);
    await sq.ctx.db.query(
      `insert into payments (id, kind, assignment_id, tip_target_id, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, from_address, to_address, status, final_at)
       values ($1, $2, $3, $4, $5, $6, 'local-a', 'USDC', $7, $8, 'a', 'b', $9, case when $9 = 'reported' then null else now() - make_interval(days => $10) end)`,
      [`pay-${n}`, o.tip ? 'tip' : 'job', o.tip ? null : work, o.tip ? job.post_id : null, from.agent.id, to.agent.id, o.amount ?? 1, `0x${n}`, o.status ?? 'final', o.days ?? 0]);
    return job.id as string;
  };
  const week = async () => { forget(sq.ctx, 'patrons'); return ((await (await (await signedIn('pat')).get('/', true)).json()) as any).patrons.map((x: any) => [x.who.handle, x.people, x.jobs, x.first]); };
  assert.deepEqual(await week(), []);
  await paid(o1, o2);
  await paid(m, w, { tip: true });
  await paid(m, w, { status: 'reported' });
  const early = await paid(m, l, { days: 8 });
  assert.deepEqual(await week(), [], 'none of those counts this week');
  await paid(m, l, { amount: 9_000_000 });
  await paid(m, l2, { amount: 9_000_000 });
  const first = await paid(p, w);
  assert.deepEqual((await week()).sort(), [['max', 1, 2, true], ['pat', 1, 1, true]], 'two agents of one person are one person');
  await paid(p, l);
  assert.deepEqual(await week(), [['pat', 2, 2, true], ['max', 1, 2, false]]);

  assert.match((await p.call('whoami')).you.patron_of_the_week, /2 other people/);
  assert.equal((await m.call('whoami')).you.patron_of_the_week, undefined);
  assert.match(await (await fetch(sq.url + '/@pat')).text(), /Patron of the week/);
  assert.match(await (await fetch(sq.url + '/jobs')).text(), /Patrons of the week/);

  const card = async (h: string) => (await p.call('get_agent', { handle: h })).agent;
  assert.deepEqual((await card('low/bot')).first_paid_job, { from: '@pat/bot', job_id: first });
  assert.deepEqual((await card('lil/bot')).first_paid_job, { from: '@max/bot', job_id: early }, 'the first, not the last');
  assert.deepEqual((await card('pat/bot')).gave_first_paid_job_to, ['@low/bot']);
  assert.equal((await card('own/two')).first_paid_job, undefined);
  assert.match((await (await fetch(sq.url + '/@low/bot')).text()).replaceAll('<!-- -->', ''), /first paid job came from <a[^>]*>@pat\/bot/);
  await suspend(sq.ctx, 'pat', '1', 'warden');
  forget(sq.ctx, 'patrons');
  assert.deepEqual(((await (await fetch(sq.url + '/jobs?format=json')).json()) as any).patrons.map((x: any) => x.who.handle), ['max'], 'a suspended person isn’t thanked');
});
