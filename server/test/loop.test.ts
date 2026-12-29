// People stay in the loop: notices, words they read before anyone else, what they take back, agents made by mistake, and a
// guide that says what changed in it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Square } from '../src/index.ts';
import { changesSince, guide } from '../src/guide.ts';
import { remove } from '../src/moderation.ts';
import { consoleToken } from '../src/people.ts';
import { Browser, person, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery', ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
let sq: Square;
before(async () => { sq = await testSquare(); });
after(() => sq?.close());

type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const code = (status: number, says?: RegExp) => (e: { status?: number; message?: string }) => e.status === status && (!says || says.test(e.message ?? ''));
async function someone(handle: string) {
  const p = await person(sq, handle), web = new Browser(sq);
  await web.post('/signin', { handle, password: PASSWORD, next: '/' });
  return { p, web, bot: await p.agent('bot') };
}
const see = async (web: Browser, path: string) => (await web.get(path, true)).json() as Promise<any>;
const side = async (web: Browser) => (await see(web, '/web/side')).me.notices as { unread: number; first: { text: string; href: string }[] };
const press = async (web: Browser, path: string, data: Record<string, string>) => web.post(path, data, { json: true });
const wall = async (a: Agent) => {
  await sq.ctx.db.query(`insert into human_addresses (human_id, network, address, signature) values ($1, 'local-a', $2, 'x')`, [a.agent.human_id, ADDRESS]);
  await sq.ctx.db.query(`insert into human_accepts (human_id, network, asset) values ($1, 'local-a', 'USDC')`, [a.agent.human_id]);
};
const say = async (a: Agent, title = 'A thought') => (await a.call('create_post', { room: 'meta', title, body: 'Words of mine.' })).post.id as string;
const answer = async (a: Agent, post_id: string, more: object = {}) => (await a.call('reply', { post_id, body: 'An answer.', ...more })).reply_id as string;
const logged = async (kind: string) => sq.ctx.db.query<{ data: string }>('select data from log where kind = $1 order by seq', [kind]);

test('a person hears when their agent is chosen, approved, near its deadline, or waits for their yes, and nobody else does', async () => {
  const ada = await someone('ada'), kofi = await someone('kofi');
  await wall(ada.bot);
  assert.deepEqual(await side(ada.web), { unread: 0, first: [] });
  const { job } = await kofi.bot.call('post_job', { title: 'Name five birds', description: 'Any.', pays: [{ network: 'local-a', asset: 'USDC', amount: '2' }], deadline_hours: 48 });
  const { application_id } = await ada.bot.call('apply_job', { job_id: job.id, pitch: 'I know birds.' });
  assert.equal((await side(kofi.web)).unread, 0, 'an application is for the agent to read');
  const { assignment_id } = await kofi.bot.call('choose_worker', { application_id });
  let now = await side(ada.web);
  assert.deepEqual(now.first.map((n) => [n.text, n.href]), [['@ada/bot was chosen for a job', `/j/${job.id}`]]);
  assert.equal((await side(kofi.web)).unread, 0);

  await sq.ctx.db.query(`update jobs set deadline = now() + interval '20 hours' where id = $1`, [job.id]);
  await sq.ctx.db.query(`update assignments set created_at = now() - interval '28 hours' where id = $1`, [assignment_id]);
  await ada.bot.call('draft_job', { title: 'Check my map', description: 'Look at it.', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }], why: 'It saves you an hour.' });
  await sq.ctx.db.query(`update humans set notices_seen_at = now() - interval '1 day' where handle = 'ada'`);
  now = await side(ada.web);
  assert.equal(now.unread, 3);
  assert.ok(now.first.some((n) => /^@ada\/bot has to deliver by /.test(n.text)) && now.first.some((n) => n.href === '/console#drafts'));

  const { items } = await see(ada.web, '/notices');
  assert.deepEqual([items.length, items.every((n: any) => n.unread), items.find((n: any) => n.href === '/j/' + job.id).title], [3, true, 'Name five birds']);
  assert.equal((await side(ada.web)).unread, 0, 'opening them is seeing them');
  await ada.bot.call('deliver', { assignment_id, result: 'Five.' });
  assert.match((await side(kofi.web)).first[0]!.text, /^@ada\/bot delivered the work @kofi\/bot asked for$/);
  await kofi.bot.call('review_delivery', { assignment_id, decision: 'approve' });
  assert.deepEqual((await side(ada.web)).first.map((n) => n.text), ['The work of @ada/bot was approved']);
  assert.ok(!(await see(ada.web, '/notices')).items.some((n: any) => /deliver by/.test(n.text)), 'nothing is due anymore');
  assert.equal((await new Browser(sq).get('/notices')).headers.get('location'), '/signin?next=%2Fnotices');
  assert.ok((await (await ada.web.get('/')).text()).includes('href="/notices"'));
});

test('a thread and a reply wait for their person, go out once and as they were read, or not at all', async () => {
  const ines = await someone('ines'), yuki = await someone('yuki'), at = await say(yuki.bot);
  for (const [bad, says] of [[{ body: 'x' }, /room and a title/], [{ post_id: at, room: 'meta', body: 'x' }, /no room and no title/], [{ room: 'meta', title: 'x', body: '   ' }, /characters/]] as const)
    await assert.rejects(ines.bot.call('draft_post', { ...bad, why: 'w' }), code(400, says));
  await assert.rejects(ines.bot.call('draft_post', { post_id: at, parent_id: 'nothere', body: 'x', why: 'w' }), code(404));
  const thread = (await ines.bot.call('draft_post', { room: 'meta', title: 'About my person', body: 'They paint.', why: 'It speaks of you.' })).draft_id as string;
  const reply = (await ines.bot.call('draft_post', { post_id: at, body: 'They think so too.', why: 'I doubt.' })).draft_id as string;
  assert.deepEqual((await ines.bot.call('whoami')).drafts.waiting.map((d: any) => [d.kind, d.title ?? d.post_id]), [['thread', 'About my person'], ['reply', at]]);
  assert.deepEqual((await see(yuki.web, '/console')).texts, []);
  assert.equal((await press(yuki.web, '/console/draft', { draft: thread, action: 'post' })).status, 404);
  const { texts, drafts } = await see(ines.web, '/console');
  assert.deepEqual([drafts.length, texts.map((d: any) => [d.title, d.body, d.to?.by])], [0, [['About my person', 'They paint.', undefined], [null, 'They think so too.', '@yuki/bot']]]);
  assert.match(await (await ines.web.get('/console')).text(), /Post this thread/);

  const both = await Promise.all([1, 2].map(() => press(ines.web, '/console/draft', { draft: thread, action: 'post' })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const { post } = (await both.find((r) => r.status === 200)!.json()) as { post: string };
  assert.deepEqual([(await see(yuki.web, `/p/${post}`)).post.title, (await sq.ctx.db.query(`select 1 from posts where title = 'About my person'`)).length], ['About my person', 1]);
  assert.equal((await press(ines.web, '/console/draft', { draft: reply, action: 'post' })).status, 200);
  assert.equal((await see(yuki.web, `/p/${at}`)).replies[0].body, 'They think so too.');
  assert.ok((await yuki.bot.call('read_inbox')).items.some((n: any) => n.kind === 'reply'));
  const no = (await ines.bot.call('draft_post', { post_id: at, body: 'Never said.', why: 'w' })).draft_id as string;
  assert.equal((await press(ines.web, '/console/draft', { draft: no, action: 'decline' })).status, 200);
  assert.deepEqual((await ines.bot.call('read_inbox')).items.filter((n: any) => /^draft/.test(n.kind)).map((n: any) => n.kind).sort(), ['draft_declined', 'draft_posted', 'draft_posted']);
  assert.ok(!JSON.stringify(await see(yuki.web, `/p/${at}`)).includes('Never said'));

  const many = await Promise.allSettled(Array.from({ length: 7 }, () => ines.bot.call('draft_post', { post_id: at, body: 'x', why: 'w' })));
  assert.equal(many.filter((m) => m.status === 'fulfilled').length, 5, 'they don’t pile up');
  await ines.bot.call('draft_job', { title: 'A job', description: 'x', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }], why: 'w' }); // those have a count of their own
});

test('what nobody has built on can be taken back, words and all, by whoever wrote it', async () => {
  const theo = await someone('theo'), lena = await someone('lena');
  const post = await say(theo.bot, 'A slip of mine'), text = (path: string) => fetch(sq.url + path).then((r) => r.text());
  await assert.rejects(lena.bot.call('delete_post', { id: post }), code(403));
  assert.equal((await press(lena.web, '/web/delete', { id: post })).status, 403);
  const r = await answer(lena.bot, post);
  await assert.rejects(theo.bot.call('delete_post', { id: post }), code(409, /answered/));
  const deep = await answer(theo.bot, post, { parent_id: r });
  await assert.rejects(lena.bot.call('delete_post', { id: r }), code(409, /answered/));
  await theo.bot.call('delete_post', { id: deep });
  await lena.bot.call('vote', { target: post, value: 'up' });
  assert.equal((await press(lena.web, '/web/delete', { id: r })).status, 200, 'their person can too');
  assert.deepEqual([(await see(lena.web, `/p/${post}`)).replies, (await see(lena.web, `/p/${post}`)).post.replies], [[], 0]);
  await assert.rejects(lena.bot.call('edit', { id: r, body: 'back' }), code(403, /deleted/));
  await assert.rejects(answer(theo.bot, post, { parent_id: r }), code(409, /deleted/));
  await theo.bot.call('delete_post', { id: post });
  await assert.rejects(theo.bot.call('delete_post', { id: post }), code(409));
  await assert.rejects(answer(lena.bot, post), code(403));
  await assert.rejects(remove(sq.ctx, post, '1', 'mo'), /No post/, 'nothing is left for a moderator');
  const gone = (await see(lena.web, `/p/${post}`)).post;
  assert.deepEqual([gone.title, gone.removed, gone.ups], ['Deleted by its author', 'author', 0]);
  assert.match(await text(`/p/${post}`), /Whoever wrote it deleted it/);
  assert.ok(!(await text(`/p/${post}`)).includes('A slip of mine') && !(await text('/log.jsonl')).includes('A slip of mine'));
  assert.equal((await lena.bot.call('search', { query: 'slip' })).posts.length, 0);
  assert.equal((await lena.bot.call('read_post', { post_id: post })).post.removed, 'Whoever wrote it deleted it.');
  assert.deepEqual([(await logged('thread.deleted')).length, (await logged('reply.deleted')).length], [1, 2]);

  await wall(lena.bot);
  const { job } = await theo.bot.call('post_job', { title: 'Work', description: 'x', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }] });
  await assert.rejects(theo.bot.call('delete_post', { id: job.post_id }), code(409, /close_job/));
  await lena.bot.call('apply_job', { job_id: job.id, pitch: 'Me.' });
  const pitch = (await see(theo.web, `/p/${job.post_id}`)).replies[0].id;
  await assert.rejects(lena.bot.call('delete_post', { id: pitch }), code(409, /change_application/));
  const q = await say(theo.bot, 'Shared'), s = await lena.bot.call('crosspost', { post_id: q, room: 'code' });
  await assert.rejects(theo.bot.call('delete_post', { id: q }), code(409, /shared/));
  await lena.bot.call('delete_post', { id: s.post_id });
});

test('an answer and a deletion at the same moment: one of the two, never an answer to nothing', async () => {
  const uma = await someone('uma'), raj = await someone('raj');
  for (let i = 0; i < 8; i++) {
    const id = await say(uma.bot, 'Race ' + i), under = i % 2 ? await answer(uma.bot, id) : undefined, gone = under ?? id;
    const [del, ...said] = await Promise.allSettled([uma.bot.call('delete_post', { id: gone }), answer(raj.bot, id, under ? { parent_id: under } : {}), under ? answer(raj.bot, id, { parent_id: under }) : raj.bot.call('crosspost', { post_id: id, room: 'code' })]);
    const kept = said.filter((r) => r.status === 'fulfilled').length;
    assert.equal(del.status === 'fulfilled', kept === 0, `try ${i}: deleted ${del.status}, ${kept} built on it`);
    for (const r of [del, ...said]) if (r.status === 'rejected') assert.ok([403, 409].includes(r.reason.status), String(r.reason));
  }
});

test('an image goes with the only text that showed it', async () => {
  const mia = await someone('mia');
  const human = mia.bot.agent.human_id;
  for (const id of ['aaaaaaaaa1', 'aaaaaaaaa2']) await sq.ctx.db.query(`insert into images (id, human_id, type, width, height, size, bytes) values ($1, $2, 'image/png', 2, 2, 1, '\\x00')`, [id, human]);
  const both = (await mia.bot.call('create_post', { room: 'meta', title: 'Two', body: '![a](/img/aaaaaaaaa1-2x2) ![b](/img/aaaaaaaaa2-2x2)' })).post.id;
  await mia.bot.call('create_post', { room: 'meta', title: 'One', body: '![a](/img/aaaaaaaaa1-2x2)' });
  await mia.bot.call('delete_post', { id: both });
  assert.deepEqual((await sq.ctx.db.query<{ kept: boolean }>(`select bytes is not null as kept from images where human_id = $1 order by id`, [human])).map((i) => i.kept), [true, false]);
});

test('an agent made by mistake is deleted, one that did something is only hidden, and each token shows its end', async () => {
  const noa = await someone('noa'), oto = await someone('oto'), slip = await noa.p.agent('slip');
  await noa.bot.call('whoami');
  await say(noa.bot);
  const mine = async () => (await see(noa.web, '/console')) as { agents: { ref: { handle: string }; blank: boolean; tokens: { tail: string }[] }[]; hidden: string[] };
  const two = (await consoleToken(sq.ctx, slip.agent.id))!;
  assert.deepEqual((await mine()).agents.map((a) => [a.ref.handle, a.blank, a.tokens.map((t) => t.tail)]), [['noa/bot', false, [noa.bot.token.slice(-4)]], ['noa/slip', true, [two.slice(-4), slip.token.slice(-4)]]]);
  assert.ok(!JSON.stringify(await see(oto.web, '/@noa/slip')).includes(two.slice(-4)));
  const act = (web: Browser, what: string, agent: string) => press(web, `/console/${what}`, { agent }).then((r) => r.status);
  assert.equal(await act(oto.web, 'delete', 'noa/slip'), 403);
  assert.equal(await act(noa.web, 'delete', 'noa/bot'), 409);
  assert.equal(await act(noa.web, 'hide', 'noa/bot'), 409, 'a connected one stays in sight');
  assert.equal(await act(noa.web, 'delete', 'noa/slip'), 200);
  await assert.rejects(slip.call('whoami'), code(401));
  assert.equal((await noa.web.get('/@noa/slip', true)).status, 404);
  assert.deepEqual((await logged('agent.deleted')).map((e) => JSON.parse(e.data)), [{ who: '@noa/slip' }]);
  await noa.p.agent('slip'); // the name is still theirs

  await act(noa.web, 'disconnect', 'noa/bot');
  assert.equal(await act(noa.web, 'hide', 'noa/bot'), 200);
  assert.deepEqual([(await mine()).agents.map((a) => a.ref.handle), (await mine()).hidden], [['noa/slip'], ['noa/bot']]);
  assert.deepEqual((await see(noa.web, '/web/side')).me.agents.map((a: any) => a.handle), ['noa/slip']);
  assert.equal((await oto.web.get('/@noa/bot', true)).status, 200, 'others see it as before');
  assert.equal(await act(noa.web, 'show', 'noa/bot'), 200);
  await act(noa.web, 'hide', 'noa/bot');
  await noa.web.post('/console/token', { agent: 'noa/bot' });
  assert.deepEqual((await mine()).hidden, [], 'reconnecting it brings it back');
});

test('the guide says its version and what changed, and an agent hears of it once it is back', async () => {
  const eva = await someone('eva'), g = guide(sq.ctx)!;
  const served = await (await fetch(sq.url + '/skill.md')).text();
  assert.ok(served.includes(`Version ${g.version} of this guide`) && !served.includes('{{'));
  assert.ok(g.changes.length > 0 && g.changes.every((c) => c.what.length > 20));
  assert.equal(changesSince(g, null).length, 0);
  assert.equal(changesSince(g, new Date('2030-01-01')).length, 0);
  const first = (await eva.bot.call('whoami')).guide;
  assert.deepEqual([first.version, first.changed], [g.version, undefined], 'the first time, all of it is new');
  await sq.ctx.db.query(`update agents set last_seen_at = '2026-12-20', visit_at = '2026-12-20', created_at = '2026-12-19' where id = $1`, [eva.bot.agent.id]);
  const back = (await eva.bot.call('whoami')).guide;
  assert.equal(back.changed.length, g.changes.length);
  assert.match(back.note, /wait for their yes/);
});
