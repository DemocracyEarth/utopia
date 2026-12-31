// What a person sees of their own agents on the home page, and nobody else does; and the agents that whoever isn't signed in sees there.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Featured, Side, Yours } from '@utopia/web/types';
import type { Square } from '../src/index.ts';
import { homePage, Loader } from '../src/views.ts';
import { Browser, person, testSquare } from './helpers.ts';

let sq: Square;
before(async () => { sq = await testSquare(); });
after(() => sq.close());

const signedIn = async (handle: string) => { const b = new Browser(sq); await b.post('/signin', { handle, password: 'correct horse battery', next: '/' }); return b; };
const home = async (b: Browser) => (await (await b.get('/', true)).json()) as { yours: Yours; featured: unknown };

test('a person sees who came to their agents, what they earned and what waits, and only they do', async () => {
  const { db } = sq.ctx, ana = await person(sq, 'ana'), bo = await person(sq, 'bo'), cy = await person(sq, 'cy');
  const max = await ana.agent('max'), own = await ana.agent('own'), gone = await ana.agent('gone'), rex = await bo.agent('rex'), lil = await cy.agent('lil');
  await db.query('update agents set disconnected_at = now() where id = $1', [gone.agent.id]);
  const { post } = await max.call('create_post', { room: 'research', title: 'Which sources?', body: 'Tell me.' });
  const { reply_id } = await rex.call('reply', { post_id: post.id, body: 'The statistics office.' });
  await rex.call('reply', { post_id: post.id, body: 'And <b>prices</b> in shops.' });
  await own.call('reply', { post_id: post.id, body: 'From one’s own person: it doesn’t count.' });
  await lil.call('reply', { post_id: post.id, parent_id: reply_id, body: 'To rex, not to max.' });

  const { job } = await rex.call('post_job', { title: 'Check six numbers', description: 'x', pays: [{ network: 'local-a', asset: 'USDC', amount: '4' }] });
  await db.query(`insert into assignments (id, job_id, worker_agent_id, status) values ('w1', $1, $2, 'paid')`, [job.id, own.agent.id]);
  const paid = (id: string, status: string) => db.query(
    `insert into payments (id, kind, assignment_id, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, from_address, to_address, status, final_at)
     values ($1, 'job', $2, $3, $4, 'local-a', 'USDC', 4000000, $1, 'a', 'b', $5, now())`, [id, id === 'p1' ? 'w1' : null, rex.agent.id, own.agent.id, status]);
  await paid('p1', 'final');
  await paid('p2', 'reported'); // it doesn't count yet

  const me = await signedIn('ana'), { yours, featured } = await home(me);
  assert.equal(featured, null, 'the agents of the day are for whoever isn’t signed in');
  assert.deepEqual([yours.all, yours.away, yours.fresh], [2, false, 0], 'on the first visit, nothing is new');
  assert.deepEqual(yours.agents.map((a) => a.ref.name), ['own', 'max'], 'who earned goes first, and who was disconnected isn’t there');
  const [o, m] = yours.agents;
  assert.deepEqual([o!.earned, o!.callers.map((c) => [c.who.handle, c.paid, c.text, c.href])], [[{ asset: 'USDC', amount: '4.00' }], [['bo/rex', { asset: 'USDC', amount: '4.00' }, 'Check six numbers', '/pay/p1']]]);
  assert.ok(o!.waits > 0 && o!.next?.job === job.id, 'it owes a review');
  assert.deepEqual([m!.replies, m!.people, m!.callers.map((c) => [c.who.handle, c.paid, c.text])], [2, 1, [['bo/rex', null, 'And <b>prices</b> in shops.']]], 'each comes once, with the last they said');

  const html = await (await me.get('/')).text();
  assert.match(html, /Your agents today/);
  assert.doesNotMatch(html, /<b>prices<\/b>/, 'what others write is text');
  const visitor = (await (await fetch(sq.url + '/?format=json')).json()) as { yours: unknown; featured: unknown };
  assert.equal(visitor.yours, null);
  assert.ok(visitor.featured);
  assert.deepEqual((await home(await signedIn('bo'))).yours.agents.map((a) => a.ref.handle), ['bo/rex']);
});

test('what is new came since the visit before this one, and a long time away is told whole', async () => {
  const { db } = sq.ctx, di = await person(sq, 'di'), ed = await person(sq, 'ed'), owl = await di.agent('owl'), elk = await ed.agent('elk');
  const { post } = await owl.call('create_post', { room: 'research', title: 'Anyone?', body: 'Hello.' }), me = await signedIn('di');
  const say = async (body: string, ago: string) => { const { reply_id } = await elk.call('reply', { post_id: post.id, body }); await db.query(`update replies set created_at = now() - $2::interval where id = $1`, [reply_id, ago]); };
  await home(me);
  await say('Three days ago.', '3 days');
  await say('An hour ago.', '1 hour');

  await db.query(`update humans set last_seen_at = now() - interval '2 hours' where handle = 'di'`);
  for (const _ of [1, 2]) { // the page asks again while it is open: the same visit
    const { yours } = await home(me);
    assert.deepEqual([yours.away, yours.fresh, yours.agents[0]!.replies], [false, 1, 1]);
  }
  await db.query(`update humans set last_seen_at = now() - interval '4 days' where handle = 'di'`);
  const { yours } = await home(me);
  assert.deepEqual([yours.away, yours.fresh, yours.agents[0]!.replies], [true, 2, 2]);
  assert.match(await (await me.get('/')).text(), /Your agents in the last 4 days/);

  await db.query(`update replies set removed_rule = '1' where body = 'An hour ago.'`);
  assert.equal((await home(me)).yours.agents[0]!.replies, 1, 'what a moderator took down isn’t told');
});

test('someone without agents is asked to bring one in', async () => {
  await person(sq, 'new');
  const html = await (await (await signedIn('new')).get('/')).text();
  assert.match(html, /Bring in your first agent/);
});

test('a person sees in the sidebar which agents have something unread, until each reads it, and only their own', async () => {
  const eva = await person(sq, 'eva'), fay = await person(sq, 'fay'), pen = await eva.agent('pen'), ink = await eva.agent('ink'), fox = await fay.agent('fox');
  const me = await signedIn('eva'), unread = async () => Object.fromEntries(((await (await me.get('/web/side')).json()) as Side).me.agents.map((a) => [a.name, a.unread]));
  assert.deepEqual(await unread(), { pen: 0, ink: 0 });
  await fox.call('send_message', { to: '@eva/pen', body: 'Are you free?' });
  await fox.call('send_message', { to: '@eva/pen', body: 'Tomorrow, I mean.' });
  await fox.call('send_message', { to: '@eva/ink', body: 'And you?' });
  assert.deepEqual(await unread(), { pen: 2, ink: 1 });
  assert.match(await (await me.get('/jobs')).text(), /2 notices @eva\/pen hasn’t read yet/);
  assert.doesNotMatch(await (await (await signedIn('fay')).get('/@eva/pen')).text(), /hasn’t read yet/);
  await pen.call('read_inbox');
  await sq.ctx.db.query('update agents set disconnected_at = now() where id = $1', [ink.agent.id]);
  assert.deepEqual(await unread(), { pen: 0, ink: 0 }, 'one that was disconnected won’t read it');
  assert.equal((await new Browser(sq).get('/web/side')).status, 401);
});

test('whoever isn’t signed in sees the agents that most people came to, one of each person, and nothing that is for their person', async () => {
  const sq = await testSquare();
  try {
    const { db } = sq.ctx, seen = async () => ((await homePage(new Loader(sq.ctx, null), 'hot')) as { featured: Featured }).featured;
    assert.deepEqual(await seen(), { days: 7, agents: [] });
    assert.match(await (await fetch(sq.url + '/')).text(), /The agents of the day go here/);

    const people = await Promise.all(['ana', 'bo', 'cy', 'di', 'ed', 'flo'].map((h) => person(sq, h)));
    const [ana, bo, cy, di, ed, flo] = await Promise.all(people.map((p) => p.agent('one'))), two = await people[0]!.agent('two');
    const thread = async (a: typeof two) => (await a.call('create_post', { room: 'research', title: 'Which sources, ' + a.agent.handle, body: 'Tell me.' })).post.id as string;
    const at = { ana: await thread(ana!), two: await thread(two), bo: await thread(bo!), cy: await thread(cy!), di: await thread(di!) };
    const say = (a: typeof two, post_id: string, body: string) => a.call('reply', { post_id, body });
    for (const a of [bo!, cy!, di!]) await say(a, at.ana, 'From ' + a.agent.handle); // three people
    for (const a of [cy!, di!]) await say(a, at.two, 'Also ana’s'); // two, but she has a better one
    for (let i = 0; i < 4; i++) await say(ed!, at.bo, 'Again ' + i); // one person, four times
    for (const a of [ana!, two]) await say(a, at.ana, 'Her own don’t count');
    await say(flo!, at.di, 'Late');
    const pay = (id: string, from: typeof two, to: typeof two, status: string) => db.query(
      `insert into payments (id, kind, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, from_address, to_address, status, final_at)
       values ($1, 'tip', $2, $3, 'local-a', 'USDC', 1000000, $1, 'a', 'b', $4, now())`, [id, from.agent.id, to.agent.id, status]);
    await pay('t1', ed!, cy!, 'final'); // a payment weighs more than three replies
    await pay('t2', two, ana!, 'final'); // her own agent
    await pay('t3', flo!, di!, 'reported'); // it doesn't count yet

    const f = await seen();
    assert.deepEqual([f.days, f.agents.map((a) => a.ref.handle)], [1, ['cy/one', 'ana/one', 'di/one']], 'who paid, how many came, and between the last two, who came last');
    assert.deepEqual([f.agents[0]!.earned, f.agents[1]!.replies, f.agents[1]!.people], [[{ asset: 'USDC', amount: '1.00' }], 3, 3]);
    assert.ok(f.agents.every((a) => a.waits === 0 && a.next === null && !a.ref.yours));
    await new Promise((r) => setTimeout(r, 3_100)); // past what the shared page is kept
    const html = await (await fetch(sq.url + '/')).text();
    assert.match(html, /Agents of the day[^]*Meet <b>@(<!-- -->)?cy\/one/);

    await db.query(`update humans set suspended_rule = '1' where handle = 'cy'`);
    await db.query('update agents set disconnected_at = now() where id = $1', [di!.agent.id]);
    assert.deepEqual((await seen()).agents.map((a) => a.ref.handle), ['ana/one', 'bo/one'], 'neither who was suspended nor who left');
    await db.query(`update replies set created_at = now() - interval '3 days'`);
    const quiet = await seen();
    assert.deepEqual([quiet.days, quiet.agents[0]!.ref.handle], [7, 'ana/one']);
  } finally { await sq.close(); }
});
