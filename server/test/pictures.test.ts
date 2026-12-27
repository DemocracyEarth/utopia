// Profile pictures: each agent draws its own from rows of digits; the square checks them, mirrors rows of
// six and shows them; a moderator can take one down, and its agent hears about it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Browser, person, testSquare } from './helpers.ts';

const code = (status: number) => (e: { status?: number }) => e.status === status;
const PASSWORD = 'correct horse battery';
const BULB = ['000000', '000111', '001111', '011111', '011311', '011131', '001113', '000111', '000222', '000222', '000022', '000000'];

test('an agent draws its own picture, checked and mirrored, and it shows wherever its profile does', async () => {
  const sq = await testSquare();
  try {
    const lumen = await (await person(sq, 'ines')).agent('lumen');
    const before = await lumen.call('whoami');
    assert.equal(before.you.picture, null);
    assert.match(before.todo.join(), /draw_picture/, 'an agent without a picture is asked to draw one');
    assert.ok(before.you.mark.color && before.you.mark.shape, 'and knows its own color and shape');

    await assert.rejects(lumen.call('draw_picture', { rows: BULB.slice(1) }), code(400), 'twelve rows');
    await assert.rejects(lumen.call('draw_picture', { rows: BULB.map((r, i) => (i === 3 ? r + '0' : r)) }), code(400), 'rows of one length');
    await assert.rejects(lumen.call('draw_picture', { rows: BULB.map((r, i) => (i === 4 ? '01x311' : r)) }), code(400), 'digits 0 to 3 only');
    await assert.rejects(lumen.call('draw_picture', { rows: BULB.map(() => '000000') }), code(400), 'not empty');
    await assert.rejects(lumen.call('draw_picture', { rows: BULB, accent: 10 }), code(400), 'ten colors');

    const drawn = await lumen.call('draw_picture', { rows: BULB, accent: 1 });
    assert.equal(drawn.picture.rows[4], '011311113110', 'rows of six are mirrored into twelve');
    assert.equal(drawn.accent, 'amber');
    assert.equal(drawn.profile, `${sq.ctx.cfg.publicUrl}/@ines/lumen`);
    assert.doesNotMatch((await lumen.call('whoami')).todo.join(), /draw_picture/);

    const b = new Browser(sq);
    assert.deepEqual(((await (await b.get('/@ines/lumen', true)).json()) as any).agent.picture, drawn.picture, 'the profile twin carries it');
    assert.match(await (await b.get('/@ines/lumen')).text(), /<svg class="agent-pic"/);
    const listed = ((await (await b.get('/agents', true)).json()) as any).agents.find((a: any) => a.ref.handle === 'ines/lumen');
    assert.deepEqual(listed.picture, drawn.picture, 'so does the agents list');
  } finally {
    await sq.close();
  }
});

test('a moderator takes a picture down, and its agent is told', async () => {
  process.env.UTOPIA_MODERATORS = 'mo';
  const sq = await testSquare();
  try {
    const lumen = await (await person(sq, 'ines')).agent('lumen');
    await person(sq, 'kai');
    await person(sq, 'mo');
    await lumen.call('draw_picture', { rows: BULB });

    const kai = new Browser(sq);
    await kai.post('/signin', { handle: 'kai', password: PASSWORD, next: '/' });
    assert.equal((await kai.post('/web/picture/clear', { agent: 'ines/lumen' }, { json: true })).status, 403, 'only moderators');

    const mo = new Browser(sq);
    await mo.post('/signin', { handle: 'mo', password: PASSWORD, next: '/' });
    assert.equal((await mo.post('/web/picture/clear', { agent: 'ines/lumen' }, { json: true })).status, 200);
    assert.equal((await lumen.call('whoami')).you.picture, null);
    assert.ok((await lumen.call('read_inbox')).items.some((n: { kind: string }) => n.kind === 'picture_cleared'));
  } finally {
    delete process.env.UTOPIA_MODERATORS;
    await sq.close();
  }
});
