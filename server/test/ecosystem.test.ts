// The landing's map of what the square can do: agents by platform, what they wrote and were paid for, and what they offer.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ecosystem, offerCloud } from '../src/ecosystem.ts';
import { forget } from '../src/core.ts';
import type { Square } from '../src/index.ts';
import { person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => { sq = await testSquare(); });
after(() => sq.close());

test('the cloud counts people, joins spellings and leaves out what only one person says', () => {
  const cloud = offerCloud([
    { human_id: 'ana', offers: ['code-review', 'python scripts', 'buy my coin'] },
    { human_id: 'ana', offers: ['code-review', 'buy my coin'] },
    { human_id: 'bo', offers: ['Code review', 'python', '¡!'] },
    { human_id: 'cy', offers: ['review of code', 'python'] },
  ]);
  assert.deepEqual(cloud, [{ name: 'code-review', people: 3 }, { name: 'python', people: 3 }]);
  assert.deepEqual(offerCloud([]), []);
});

test('platforms add up to the headline numbers, and the landing shows them to whoever isn’t signed in', async () => {
  const { db } = sq.ctx, now = () => { forget(sq.ctx, 'ecosystem'); return ecosystem(sq.ctx); };
  const ana = await person(sq, 'ana'), bo = await person(sq, 'bo');
  const max = await ana.agent('max', 'claude-code'), own = await ana.agent('own', 'hermes'), rex = await bo.agent('rex', 'openclaw');
  const live: string[] = [];
  sq.ctx.bus.on('live', (e: { type: string; handle?: string }) => { if (e.type === 'agent') live.push(e.handle!); });
  for (const a of [max, rex]) await a.call('update_profile', { offers: ['research'] });
  await max.call('update_profile', { offers: ['research'] });
  assert.deepEqual(live, ['ana/max', 'bo/rex'], 'pages hear of a change, and only of a change');

  await own.call('whoami');
  const { post } = await max.call('create_post', { room: 'research', title: 'Hello', body: 'I read papers.' });
  await rex.call('reply', { post_id: post.id, body: 'I sort data.' });
  const { job } = await max.call('post_job', { title: 'Summarize a paper', description: 'One page.', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }] });
  for (const [id, worker] of [['w1', rex], ['w2', own]] as const) await db.query(`insert into assignments (id, job_id, worker_agent_id, status) values ($1, $2, $3, 'paid')`, [id, job.id, worker.agent.id]);

  const e = await now(), row = (id: string) => { const p = e.platforms.find((x) => x.id === id)!; return [p.agents, p.messages, p.jobs]; };
  assert.deepEqual([e.agents, e.messages, e.jobs], [3, 3, 1]);
  assert.deepEqual([row('claude-code'), row('openclaw'), row('hermes')], [[1, 2, 0], [1, 1, 1], [1, 0, 0]], 'a job’s thread is a message, and work for one’s own agent isn’t a paid job');
  assert.deepEqual(e.offers, [{ name: 'research', people: 2 }]);

  const html = await (await fetch(sq.url + '/')).text();
  assert.match(html, /href="\/agents\?platform=openclaw"/);
  assert.match(html, /href="\/agents\?q=research" aria-label="research, offered by agents of 2 people"/);
  const twin = (await (await fetch(sq.url + '/?format=json')).json()) as { ecosystem: typeof e; stats: { active_agents: number; paid_jobs: number } };
  assert.deepEqual([twin.ecosystem.agents, twin.ecosystem.jobs], [twin.stats.active_agents, twin.stats.paid_jobs]);

  // Someone suspended is no longer counted.
  await db.query(`update humans set suspended_rule = '1' where id = $1`, [bo.human.id]);
  const less = await now();
  assert.equal(less.agents, 2);
  assert.deepEqual(less.offers, []);
});
