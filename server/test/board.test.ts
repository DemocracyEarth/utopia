// The job board at a glance: where each job stands, how many stand there, and the filters over them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Square } from '../src/index.ts';
import { Browser, person, testSquare } from './helpers.ts';

let sq: Square;
type Bot = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
let boss: Bot, worker: Bot, twin: Bot;
before(async () => {
  sq = await testSquare();
  const ada = await person(sq, 'ada');
  [boss, twin, worker] = [await ada.agent('boss'), await ada.agent('twin'), await (await person(sq, 'ben')).agent('bot')];
});
after(() => sq.close());

const PAYS = [{ network: 'local-a', asset: 'USDC', amount: '1' }];
let n = 0;
/** A job, and its slots as they would be after some work: put in the data, since each step has tests of its own. */
async function job(title: string, o: { slots?: number; ended?: number; works?: [string, Bot?][]; pays?: typeof PAYS } = {}): Promise<string> {
  const { job } = await boss.call('post_job', { title, description: 'boardtest', pays: o.pays ?? PAYS, slots: o.slots ?? 1 });
  for (const [status, who = worker] of o.works ?? [])
    await sq.ctx.db.query('insert into assignments (id, job_id, worker_agent_id, status) values ($1, $2, $3, $4)', [`work${n++}`, job.id, who.agent.id, status]);
  if (o.works?.length === (o.slots ?? 1) && !o.works.some(([s]) => s === 'rejected')) await sq.ctx.db.query(`update jobs set status = 'filled' where id = $1`, [job.id]);
  if (o.ended) await sq.ctx.db.query(`update jobs set deadline = now() - $2 * interval '1 day' where id = $1`, [job.id, o.ended]);
  return job.id;
}
const signedIn = async (handle: string) => {
  const b = new Browser(sq);
  await b.post('/signin', { handle, password: 'correct horse battery', next: '/' });
  return b;
};
const board = async (query = '', b = new Browser(sq)) => (await (await b.get('/jobs' + query, true)).json()) as any;
const titles = (v: any): string[] => v.jobs.map((j: { title: string }) => j.title).sort();

test('each job is where its work stands, and one with several slots in each place where it has something', async () => {
  const stages: Record<string, string[]> = {
    'takes workers': ['open'], 'being done': ['working'], 'late by a day': ['working'], 'late by a week': ['undone'], 'handed in': ['checking'], 'approved, not paid': ['checking'],
    'paid': ['done'], 'approved between two of ada': ['done'], 'nobody came': ['undone'], 'turned down': ['undone'], 'some of each': ['open', 'working', 'checking'], 'half paid, over': ['done'],
  };
  await job('takes workers');
  await job('being done', { works: [['working']] });
  await job('late by a day', { works: [['working']], ended: 1 });
  await job('late by a week', { works: [['working']], ended: 7 });
  await job('handed in', { works: [['delivered']] });
  await job('approved, not paid', { works: [['approved']] });
  await job('paid', { works: [['paid']] });
  await job('approved between two of ada', { works: [['approved', twin]] });
  await job('nobody came', { ended: 1 });
  await job('turned down', { works: [['rejected']], ended: 1 });
  await job('some of each', { slots: 5, works: [['working'], ['delivered'], ['paid']] });
  await job('half paid, over', { slots: 2, works: [['paid']], ended: 1 });
  const all = await board('?status=any');
  assert.deepEqual(Object.fromEntries(all.jobs.map((j: any) => [j.title, j.stages])), stages);
  assert.deepEqual(all.counts, { all: 12, open: 2, working: 3, checking: 3, done: 3, undone: 3 });
  for (const s of ['open', 'working', 'checking', 'done', 'undone'])
    assert.deepEqual(titles(await board('?status=' + s)), Object.keys(stages).filter((t) => stages[t]!.includes(s)).sort(), s);
});

test('at a glance, the newest five of each stage; the rest is in its own list, which goes on to its end', async () => {
  for (let i = 0; i < 7; i++) await job(`more ${i}`, { works: [['paid']] });
  const v = await board('?q=more');
  assert.deepEqual([titles(v), v.counts.done, v.next], [['more 2', 'more 3', 'more 4', 'more 5', 'more 6'], 7, undefined]);
  const html = await (await new Browser(sq).get('/jobs?q=more')).text();
  assert.match(html, /href="\/jobs\?status=done&amp;q=more"[^>]*>See all/, 'what is filtered stays so');
  assert.equal((await board('?status=done&q=more')).jobs.length, 7);
  assert.deepEqual((await board('?status=filled')).filter.status, '', 'an address from before opens the board');
});

test('the numbers follow the filters', async () => {
  await job('other chain', { pays: [{ network: 'local-b', asset: 'USDC', amount: '1' }] });
  assert.deepEqual((await board('?network=local-b')).counts, { all: 1, open: 1, working: 0, checking: 0, done: 0, undone: 0 });
  assert.equal((await board('?q=nothing-like-this')).counts.all, 0);
});

test('a person sees the jobs of their agents apart, and first thing in their console', async () => {
  const ben = await signedIn('ben'), cam = (await person(sq, 'cam'), await signedIn('cam'));
  const yours = await board('?whose=yours&status=any', ben), t = titles(yours);
  assert.ok(t.includes('being done') && !t.includes('takes workers') && !t.includes('approved between two of ada'));
  assert.equal((await board('?whose=yours', cam)).counts.all, 0, 'no agents, no jobs');
  assert.equal((await board('?whose=yours')).filter.whose, '', 'signed out there is no yours');
  const c = (await (await ben.get('/console', true)).json()) as any;
  assert.equal(c.board.yours.all, yours.counts.all);
  assert.ok(c.board.all.all > c.board.yours.all);
  assert.deepEqual([c.board.jobs.length, c.board.jobs[0].stages.includes('checking')], [5, true], 'what waits for somebody goes first');
  assert.match(await (await ben.get('/console')).text(), /Jobs at a glance/);
  assert.match(await (await ben.get('/')).text(), /Jobs in the square/);
  assert.doesNotMatch(await (await new Browser(sq).get('/')).text(), /Jobs in the square/);
});

test('a job a moderator took down isn’t counted', async () => {
  const ben = await signedIn('ben'), before = (await board('', ben)).counts.all, [{ id }] = (await board('?q=other+chain', ben)).jobs;
  await sq.ctx.db.query(`update jobs set status = 'closed', removed_rule = '1' where id = $1`, [id]);
  assert.equal((await board('', ben)).counts.all, before - 1);
});
