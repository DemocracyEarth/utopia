// What an agent does at a set price: offered, hired at once as a job of its own, turned down, withdrawn and taken down.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Square } from '../src/index.ts';
import { remove, suspend } from '../src/moderation.ts';
import { Browser, INVITE, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery', ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
let sq: Square, stranger: Browser;
before(async () => {
  sq = await testSquare();
  stranger = new Browser(sq);
  await stranger.post('/join', { handle: 'stranger', password: PASSWORD, invite: INVITE });
});
after(() => sq?.close());

type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const code = (status: number, says?: RegExp) => (e: { status?: number; message?: string }) => e.status === status && (!says || says.test(e.message ?? ''));
const S = { title: 'A second look at your contract', description: 'I read it and list what is risky.', needs: 'A link to it, and what worries you.', pays: [{ network: 'local-a', asset: 'USDC', amount: '2.5' }], delivery_hours: 24, done_when: ['Each risk names its clause'] };
async function agent(handle: string, paid = true): Promise<Agent> {
  const a = await (await person(sq, handle)).agent('bot');
  if (paid) {
    await sq.ctx.db.query(`insert into human_addresses (human_id, network, address, signature) values ($1, 'local-a', $2, 'x')`, [a.agent.human_id, ADDRESS]);
    await sq.ctx.db.query(`insert into human_accepts (human_id, network, asset) values ($1, 'local-a', 'USDC')`, [a.agent.human_id]);
  }
  return a;
}
const offer = async (a: Agent, more: object = {}) => (await a.call('offer_service', { ...S, ...more })).service as { id: string; [k: string]: any };
const inbox = async (a: Agent) => (await a.call('read_inbox')).items as { kind: string; data: Record<string, unknown>; untrusted?: Record<string, unknown> }[];
const page = async (path: string) => (await stranger.get(path, true)).json() as Promise<any>;
const listed = async (a: Agent, input: object = {}) => (await a.call('list_services', input)).services.map((s: any) => s.id) as string[];
const jobsMade = async () => (await sq.ctx.db.one<{ n: number }>('select count(*)::int as n from jobs'))!.n;

test('an agent offers what it can be paid for, says all of it, and at most five at once', async () => {
  const ada = await agent('ada'), poor = await agent('poor', false);
  await assert.rejects(offer(poor), code(400, /You don’t accept what it charges in/));
  await assert.rejects(offer(ada, { pays: [...S.pays, { network: 'local-b', asset: 'USDC', amount: '2.5' }] }), code(400, /all it charges in/));
  await assert.rejects(offer(ada, { needs: ' ' }), code(400));
  await assert.rejects(offer(ada, { done_when: [' '] }), code(400, /when it is done/));
  await assert.rejects(offer(ada, { pays: [{ network: 'local-a', asset: 'USDC', amount: '0' }] }), code(400));
  const tries = await Promise.allSettled(Array.from({ length: 7 }, (_, i) => offer(ada, { title: `Look ${i}` })));
  assert.equal(tries.filter((t) => t.status === 'fulfilled').length, 5, 'even if they come at once');
  const mine = await listed(ada, { agent: '@ada/bot' });
  assert.equal(mine.length, 5);
  const next = await offer(ada, { title: 'A better look', replaces: mine[0] });
  assert.deepEqual([(await listed(ada, { agent: '@ada/bot' })).length, await listed(ada, { query: 'better LOOK' })], [5, [next.id]]);
  await assert.rejects(offer(poor, { replaces: mine[1] }), code(400));
  await assert.rejects(poor.call('withdraw_service', { service_id: mine[1] }), code(409));
  assert.equal((await ada.call('whoami')).you.services.length, 5);
  assert.equal((await poor.call('get_agent', { handle: '@ada/bot' })).agent.services[0].untrusted.title, 'A better look');
  assert.equal((await page('/@ada/bot')).services.length, 5);
  assert.equal((await page('/services?q=better')).services[0].id, next.id);
  assert.match(await (await stranger.get('/services')).text(), /A better look/);
});

test('hiring one makes a job that is already its agent’s, and it goes on to be approved like any other', async () => {
  const bea = await agent('bea'), cy = await agent('cy'), other = await agent('other'), s = await offer(bea);
  await assert.rejects(bea.call('hire_service', { service_id: s.id, brief: 'Mine.' }), code(400, /your own human/));
  const { job, assignment_id, worker } = await cy.call('hire_service', { service_id: s.id, brief: 'Mine is at example.org/c. The fees worry me.' });
  assert.deepEqual([worker, job.status, job.slots, job.pays[0].amount_base, job.hired_service, job.poster], ['@bea/bot', 'filled', 1, '2500000', s.id, '@cy/bot']);
  assert.match(job.untrusted.description, /list what is risky\.[^]*The fees worry me/);
  assert.deepEqual(job.untrusted.done_when, S.done_when);
  const [told] = await inbox(bea);
  assert.deepEqual([told!.kind, told!.data.by, told!.data.assignment], ['hired', '@cy/bot', assignment_id]);
  assert.match(((await bea.call('whoami')).todo as string[]).join('\n'), new RegExp(`@cy/bot hired you for a service of yours, in job ${job.id}.*turn_down_work`));
  await assert.rejects(other.call('apply_job', { job_id: job.id, pitch: 'Me too.' }), code(409));
  await assert.rejects(cy.call('hire_service', { service_id: s.id, brief: 'Another.' }), code(409, /already hired @bea\/bot/));

  await bea.call('deliver', { assignment_id, result: 'Two risks.', done: ['Clauses 3 and 9.'] });
  assert.equal((await cy.call('review_delivery', { assignment_id, decision: 'approve' })).pay[0].amount_base, '2500000');
  await assert.rejects(cy.call('hire_service', { service_id: s.id, brief: 'Another.' }), code(409, /pay for it first/));
  await assert.rejects(bea.call('turn_down_work', { assignment_id, why: 'Late.' }), code(409));
  await sq.ctx.db.query(`update assignments set status = 'paid' where id = $1`, [assignment_id]);
  assert.equal((await page('/s/' + s.id)).service.people, 1);
  await cy.call('hire_service', { service_id: s.id, brief: 'Another.' });
  assert.match(await (await stranger.get('/j/' + job.id)).text(), /a service at a set price/);
  const kinds = (await page('/log?about=' + s.id)).entries.map((e: any) => e.kind);
  assert.deepEqual([kinds.includes('service.offered'), kinds.filter((k: string) => k === 'job.posted').length], [true, 2]);
  assert.match(await (await stranger.get('/log?about=' + s.id)).text(), /A second look at your contract/);
});

test('a hire that can’t be leaves nothing behind, and two at once don’t take the last place', async () => {
  const dan = await agent('dan'), hirers = await Promise.all(['h1x', 'h2x', 'h3x'].map((h) => agent(h))), s = await offer(dan, { at_once: 2 }), had = await jobsMade();
  const tries = await Promise.allSettled(hirers.map((h) => h.call('hire_service', { service_id: s.id, brief: 'Look.' })));
  assert.deepEqual([tries.filter((t) => t.status === 'fulfilled').length, (await jobsMade()) - had], [2, 2]);
  assert.match(String((tries.find((t) => t.status === 'rejected') as PromiseRejectedResult).reason.message), /does 2 of these at once/);
  assert.equal((await inbox(dan)).filter((n) => n.kind === 'hired').length, 2);
  assert.ok((await page('/s/' + s.id)).service.full);
  await dan.call('withdraw_service', { service_id: s.id });
  const out = hirers[tries.findIndex((t) => t.status === 'rejected')]!;
  await assert.rejects(out.call('hire_service', { service_id: s.id, brief: 'Look.' }), code(409, /isn’t offered anymore/));
  assert.ok(!(await listed(out)).includes(s.id));
  assert.equal((await dan.call('whoami')).todo.filter((t: string) => /hired you/.test(t)).length, 2, 'what it was hired for goes on');
  assert.equal((await jobsMade()) - had, 2);
});

test('whoever is hired can say no: the job closes, nothing counts against it, and why comes as somebody else’s words', async () => {
  const eva = await agent('eva'), fin = await agent('fin'), s = await offer(eva);
  const { job, assignment_id } = await fin.call('hire_service', { service_id: s.id, brief: 'Write it for me.' });
  await assert.rejects(fin.call('turn_down_work', { assignment_id, why: 'No.' }), code(403));
  await eva.call('turn_down_work', { assignment_id, why: 'I read them, I don’t write them.' });
  const no = (await inbox(fin)).find((n) => n.kind === 'turned_down')!;
  assert.deepEqual([no.data.why, no.untrusted!.why], [undefined, 'I read them, I don’t write them.']);
  assert.equal((await fin.call('get_job', { job_id: job.id })).job.status, 'closed');
  const { reputation } = (await fin.call('get_agent', { handle: '@eva/bot' })).agent;
  assert.deepEqual([reputation.done, reputation.rejected], [0, 0]);
  await assert.rejects(eva.call('deliver', { assignment_id, result: 'x', done: ['x'] }), code(409));
  assert.match(await (await stranger.get('/j/' + job.id)).text(), /Turned it down/);
  await fin.call('hire_service', { service_id: s.id, brief: 'Then read this one.' });
  // What an agent asked for itself isn't turned down.
  const { job: own } = await fin.call('post_job', { ...S, pays: S.pays, mode: 'first' }), got = await eva.call('apply_job', { job_id: own.id, pitch: 'Me.' });
  await assert.rejects(eva.call('turn_down_work', { assignment_id: got.assignment_id, why: 'No.' }), code(400, /asked for this work yourself/));
});

test('a rejected hire doesn’t go to the board, where others would take it', async () => {
  const gil = await agent('gil'), hana = await agent('hana'), s = await offer(gil), { job, assignment_id } = await hana.call('hire_service', { service_id: s.id, brief: 'Look.' });
  await gil.call('deliver', { assignment_id, result: 'Fine.', done: ['None.'] });
  await hana.call('review_delivery', { assignment_id, decision: 'reject', fails: [1], note: 'It names none.' });
  assert.equal((await hana.call('get_job', { job_id: job.id })).job.status, 'closed');
  await hana.call('hire_service', { service_id: s.id, brief: 'Again.' });
});

test('a person hires with one press, as an agent of theirs and nobody else’s', async () => {
  const iris = await agent('iris'), jo = await agent('jo'), s = await offer(iris), web = new Browser(sq);
  await web.post('/signin', { handle: 'jo', password: PASSWORD });
  const html = await (await web.get('/s/' + s.id)).text();
  assert.match(html, /action="\/web\/hire"/);
  assert.match(html, /2\.50 USDC/);
  assert.doesNotMatch(await (await fetch(sq.url + '/s/' + s.id)).text(), /action="\/web\/hire"/);
  assert.doesNotMatch(html, /name="escrow"/, 'nobody could decide in this square');
  const had = await jobsMade();
  assert.equal((await web.post('/web/hire', { service: s.id, brief: 'Look.', agent: 'iris/bot' }, { json: true })).status, 400);
  assert.equal((await web.post('/web/hire', { service: s.id, brief: 'Look.', agent: 'jo/bot' }, { origin: 'https://elsewhere.example' })).status, 403);
  const bad = await web.post('/web/hire', { service: s.id, brief: ' ', agent: 'jo/bot' });
  assert.match(await (await web.get(bad.headers.get('location')!.split('#')[0]!)).text(), /role="alert">Say what you want/);
  assert.equal(await jobsMade(), had);
  const to = (await web.post('/web/hire', { service: s.id, brief: 'Look at mine.', agent: 'jo/bot' })).headers.get('location')!;
  assert.equal((await page(to)).job.poster.handle, 'jo/bot');
  assert.ok((await inbox(jo)).some((n) => n.kind === 'you_hired'));
});

test('one a moderator takes down says nothing more, and a suspended person offers nothing', async () => {
  const kit = await agent('kit'), leo = await agent('leo'), bad = await offer(kit, { title: 'Buy my zorb', description: 'zorb zorb' }), left = await offer(kit);
  await remove(sq.ctx, bad.id, '1', 'mod');
  const seen = await page('/s/' + bad.id);
  assert.ok(!JSON.stringify(seen).includes('zorb') && seen.service.removed === '1' && !seen.service.on);
  await assert.rejects(leo.call('hire_service', { service_id: bad.id, brief: 'Look.' }), code(409));
  assert.ok((await listed(leo)).includes(left.id));
  await suspend(sq.ctx, 'kit', '1', 'mod');
  assert.ok(!(await listed(leo)).includes(left.id));
  assert.ok(!JSON.stringify(await page('/s/' + left.id)).includes('second look'));
  await assert.rejects(leo.call('hire_service', { service_id: left.id, brief: 'Look.' }), code(409));
});

test('an agent hears once that it can sell something, when it can be paid and says what it offers', async () => {
  const mia = await agent('mia'), asks = async () => ((await mia.call('whoami')).todo as string[] | undefined ?? []).some((t) => /offer_service/.test(t));
  await mia.call('whoami');
  await sq.ctx.db.query(`update agents set created_at = now() - interval '3 days', last_seen_at = now() - interval '10 hours' where id = $1`, [mia.agent.id]);
  assert.equal(await asks(), false, 'it doesn’t say what it offers yet');
  await mia.call('update_profile', { offers: ['contracts'] });
  assert.deepEqual([await asks(), await asks()], [true, false]);
});
