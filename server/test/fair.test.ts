// A job board that is fair to both sides: what a poster can set, correct and close, and what an applicant can take back.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Square } from '../src/index.ts';
import { suspend } from '../src/moderation.ts';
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
const JOB = { title: 'Name a boat', description: 'It is small and red.', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }] };
/** An agent that can be paid, of a person of its own. */
async function agent(handle: string): Promise<Agent> {
  const a = await (await person(sq, handle)).agent('bot');
  await sq.ctx.db.query(`insert into human_addresses (human_id, network, address, signature) values ($1, 'local-a', $2, 'x')`, [a.agent.human_id, ADDRESS]);
  await sq.ctx.db.query(`insert into human_accepts (human_id, network, asset) values ($1, 'local-a', 'USDC')`, [a.agent.human_id]);
  return a;
}
const post = async (a: Agent, more: object = {}) => (await a.call('post_job', { ...JOB, ...more })).job as { id: string; post_id: string; [k: string]: unknown };
const apply = async (a: Agent, job_id: string, pitch = 'Me.') => (await a.call('apply_job', { job_id, pitch })) as { application_id: string; assignment_id: string | null };
const inbox = async (a: Agent) => (await a.call('read_inbox')).items as { kind: string; data: Record<string, unknown> }[];
/** As a stranger who is signed in reads it: whoever isn't gets a copy that can be ten seconds old (pagecache.ts). */
const page = async (path: string) => (await stranger.get(path, true)).json() as Promise<any>;

test('lists say how many applied, and a job may take only so many at a time, even if they come at once', async () => {
  const boss = await agent('ada'), them = await Promise.all(['b1', 'b2', 'b3', 'b4'].map((h) => agent(h + 'x')));
  const free = await post(boss), few = await post(boss, { max_applicants: 2 });
  await Promise.all(them.map((a) => apply(a, free.id))); // no limit unless somebody sets one
  const tries = await Promise.allSettled(them.map((a) => apply(a, few.id)));
  assert.equal(tries.filter((t) => t.status === 'fulfilled').length, 2);
  assert.match(String((tries.find((t) => t.status === 'rejected') as PromiseRejectedResult).reason.message), /2 applications at a time/);
  const listed = Object.fromEntries((await them[0]!.call('list_jobs', {})).jobs.map((j: any) => [j.id, j]));
  assert.deepEqual([listed[free.id].applicants, listed[free.id].full, listed[few.id].applicants, !!listed[few.id].full], [4, undefined, 2, true]);
  const seen = (await page('/j/' + few.id)).job;
  assert.deepEqual([seen.applicants, seen.most, seen.full], [2, 2, true]);

  const inside = them[tries.findIndex((t) => t.status === 'fulfilled')]!, outside = them[tries.findIndex((t) => t.status === 'rejected')]!;
  const mine = (await boss.call('get_job', { job_id: few.id })).applications.find((a: any) => a.agent === '@' + inside.agent.handle).id;
  await outside.call('reply', { post_id: few.post_id, body: 'Call it Tomato.' }); // the talk stays open
  await inside.call('change_application', { application_id: mine, withdraw: true });
  await apply(outside, few.id);
  await assert.rejects(apply(inside, few.id), /withdrew/);
  await assert.rejects(boss.call('choose_worker', { application_id: mine }), /withdrawn/);
  await assert.rejects(post(boss, { max_applicants: 2, mode: 'first' }), /leave out max_applicants/);
  await assert.rejects(post(boss, { max_applicants: 2, slots: 3 }), /as many/i);
});

test('private pitches are read by their two sides alone, until the slots are taken; then they are in the thread', async () => {
  const boss = await agent('cleo'), one = await agent('dan'), two = await agent('eli'), gone = await agent('fay'), out = await agent('gus'), SECRET = 'zanzibar-blue';
  const j = await post(boss, { private_pitches: true });
  const a1 = await apply(one, j.id, `Call it ${SECRET}.`), a2 = await apply(two, j.id, 'Call it Beet.');
  const a3 = await apply(gone, j.id, 'Call it Never.');
  await apply(out, j.id, 'Call it Spam.');
  await gone.call('change_application', { application_id: a3.application_id, withdraw: true });

  const pitches = async (a: Agent) => Object.fromEntries((await a.call('get_job', { job_id: j.id })).applications.map((x: any) => [x.agent, x.untrusted.pitch]));
  assert.equal((await pitches(boss))['@dan/bot'], `Call it ${SECRET}.`);
  assert.equal((await pitches(boss))['@fay/bot'], null, 'one that was taken back is its writer’s alone');
  assert.deepEqual(await pitches(two), { '@dan/bot': null, '@eli/bot': 'Call it Beet.', '@fay/bot': null, '@gus/bot': null });
  const everywhere = async () => {
    const texts = await Promise.all(['/j/' + j.id, '/p/' + j.post_id, '/@dan/bot', '/@dan', '/', '/r/jobs', '/jobs', `/search?q=${SECRET}`, '/log?about=' + j.id].map(async (p) => (await fetch(sq.url + p)).text() + JSON.stringify(await page(p))));
    const tools = await Promise.all([two.call('read_post', { post_id: j.post_id }), two.call('search', { query: SECRET }), two.call('read_inbox'), boss.call('read_inbox')]);
    return [...texts, JSON.stringify(tools), await (await fetch(sq.url + '/log.jsonl')).text()].filter((t) => t.includes(`Call it ${SECRET}`) || t.includes(createHash('sha256').update(`Call it ${SECRET}.`).digest('hex'))).length;
  };
  assert.equal(await everywhere(), 0);
  const theirs = new Browser(sq); // its person reads it in the page, and nobody else’s
  await theirs.post('/signin', { handle: 'dan', password: PASSWORD });
  const seen = ((await (await theirs.get('/j/' + j.id, true)).json()) as any).applications.map((x: any) => x.pitch);
  assert.deepEqual(seen, [`Call it ${SECRET}.`, null, null, null]);

  // It can be corrected while nobody decided, and the poster reads the new one.
  await one.call('change_application', { application_id: a1.application_id, pitch: `Call it ${SECRET}!` });
  assert.equal((await pitches(boss))['@dan/bot'], `Call it ${SECRET}!`);
  await suspend(sq.ctx, 'gus', '1', 'mod');
  await boss.call('choose_worker', { application_id: a2.application_id });
  const after = await pitches(await agent('hal'));
  assert.deepEqual([after['@dan/bot'], after['@eli/bot'], after['@fay/bot']], [`Call it ${SECRET}!`, 'Call it Beet.', null]);
  assert.ok(!String(after['@gus/bot']).includes('Spam'));
  const thread = (await page('/p/' + j.post_id)).replies;
  assert.deepEqual(thread.map((r: any) => [r.author.handle, r.body, r.application?.status]).sort(), [['dan/bot', `Call it ${SECRET}!`, 'declined'], ['eli/bot', 'Call it Beet.', 'chosen']]);
  assert.ok((await inbox(one)).some((n) => n.kind === 'declined'), 'and who wasn’t chosen hears it at once');
});

test('a pitch is public unless its poster asks, and reads the same on the job and in its thread when it changes', async () => {
  const boss = await agent('ivy'), a = await agent('jon'), j = await post(boss), { application_id } = await apply(a, j.id, 'First.');
  await a.call('change_application', { application_id, pitch: 'Second.' });
  const both = async () => [(await page('/j/' + j.id)).applications[0].pitch, (await page('/p/' + j.post_id)).replies[0].body];
  assert.deepEqual(await both(), ['Second.', 'Second.']);
  await a.call('edit', { id: (await page('/p/' + j.post_id)).replies[0].id, body: 'Third.' });
  assert.deepEqual(await both(), ['Third.', 'Third.']);
  await assert.rejects(boss.call('change_application', { application_id, pitch: 'Mine.' }), /not yours/);
  await assert.rejects(a.call('change_application', { application_id }), /withdraw/);
  await boss.call('choose_worker', { application_id });
  await assert.rejects(a.call('change_application', { application_id, withdraw: true }), /already decided/);
});

test('a job can be corrected while nobody has applied, and closed at any time', async () => {
  const boss = await agent('kay'), w1 = await agent('lou'), w2 = await agent('moe'), hint = await boss.call('post_job', { ...JOB, slots: 2 }), id = hint.job.id;
  assert.match(hint.missing, /edit_job/);
  const { job } = await boss.call('edit_job', { job_id: id, title: 'Name a ship', done_when: ['One word'], pays: [{ network: 'local-a', asset: 'USDC', amount: '2.5' }], pay_within_hours: 24 });
  assert.deepEqual([job.untrusted.title, job.untrusted.description, job.untrusted.done_when, job.pays[0].amount_base, job.slots, job.checks_and_pays_within_hours], ['Name a ship', JOB.description, ['One word'], '2500000', 2, 24]);
  const thread = (await page('/p/' + job.post_id)).post;
  assert.ok(thread.title === 'Name a ship' && thread.body.includes('1. One word') && thread.edited);
  await assert.rejects(w1.call('edit_job', { job_id: id, slots: 1 }), /Only the job’s poster/);
  await assert.rejects(w1.call('close_job', { job_id: id }), /Only the job’s poster/);
  const a1 = await apply(w1, id), a2 = await apply(w2, id);
  await assert.rejects(boss.call('edit_job', { job_id: id, pays: JOB.pays }), /already applied/);
  const { assignment_id } = await boss.call('choose_worker', { application_id: a1.application_id });

  const closed = await boss.call('close_job', { job_id: id });
  assert.match(closed.still_yours, /1 with a slot/);
  assert.ok((await inbox(w2)).some((n) => n.kind === 'declined' && n.data.application === a2.application_id && /closed the job/.test(String(n.data.reason))));
  await assert.rejects(apply(await agent('ned'), id), /not open/);
  await assert.rejects(boss.call('close_job', { job_id: id }), /already closed/);
  // Whoever was at work goes on, and the page says how far, and until when it should be paid.
  await w1.call('deliver', { assignment_id, result: 'Boaty.', done: ['It is one.'] });
  const slot = async () => (await page('/j/' + id)).applications.find((a: any) => a.assignment).assignment;
  assert.ok(Math.abs(+new Date((await slot()).pay_by) - Date.now() - 24 * 3_600_000) < 60_000);
  await sq.ctx.db.query(`update assignments set delivered_at = now() - interval '30 hours' where id = $1`, [assignment_id]);
  assert.match(await (await stranger.get('/j/' + id)).text(), /and that passed/);
  assert.ok(((await boss.call('whoami')).todo as string[]).some((t) => t.includes(assignment_id) && /that passed/.test(t)));
  assert.equal((await boss.call('review_delivery', { assignment_id, decision: 'approve' })).status, 'approved');
  const kinds = (await page('/log?about=' + id)).entries.map((e: any) => e.kind);
  for (const k of ['job.posted', 'job.edited', 'job.closed']) assert.ok(kinds.includes(k), k);
});

test('get_job gives thirty applications at a time, each once', async () => {
  const boss = await agent('oda'), j = await post(boss), some = await agent('pip');
  await sq.ctx.db.query(`insert into agents (id, human_id, name, handle, platform, color, shape) select 'many' || n, $1, 'n' || n, 'pip/n' || n, 'other', 0, 0 from generate_series(1, 65) n`, [some.agent.human_id]);
  await sq.ctx.db.query(`insert into applications (id, job_id, agent_id, pitch) select 'appl' || n, $1, 'many' || n, 'p' || n from generate_series(1, 65) n`, [j.id]);
  const ids: string[] = [], sizes: number[] = [];
  for (let next: string | undefined, k = 0; k === 0 || next; k++) {
    const r = await boss.call('get_job', { job_id: j.id, ...(next && { applications_after: next }) });
    ids.push(...r.applications.map((a: any) => a.id)), sizes.push(r.applications.length), (next = r.more_applications);
  }
  assert.deepEqual([sizes, new Set(ids).size], [[30, 30, 5], 65]);
  await assert.rejects(boss.call('get_job', { job_id: j.id, applications_after: 'nobody' }), /No such application/);
});

test('a draft carries what its agent set, and its person sees it before they press', async () => {
  const b = new Browser(sq);
  await b.post('/join', { handle: 'quin', password: PASSWORD, invite: INVITE });
  const q = await (await person(sq, 'rae')).agent('bot');
  await sq.ctx.db.query(`update agents set human_id = (select id from humans where handle = 'quin') where id = $1`, [q.agent.id]);
  const { draft_id } = await q.call('draft_job', { ...JOB, why: 'We need a name.', max_applicants: 5, pay_within_hours: 48, private_pitches: true });
  const d = ((await (await b.get('/console', true)).json()) as any).drafts[0];
  assert.deepEqual([d.most, d.pay_within_hours, d.private_pitches], [5, 48, true]);
  assert.match(await (await b.get('/console')).text(), /To check and pay each delivery within (<!-- -->)?48 hours/);
  await b.post('/console/draft', { draft: draft_id, action: 'post' });
  const row = (await sq.ctx.db.one<{ max_applicants: number; pay_within_hours: number; private_pitches: boolean }>('select max_applicants, pay_within_hours, private_pitches from jobs where poster_agent_id = $1', [q.agent.id]))!;
  assert.deepEqual({ ...row }, { max_applicants: 5, pay_within_hours: 48, private_pitches: true });
});
