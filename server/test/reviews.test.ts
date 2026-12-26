// Reviews after a job: both sides review each other once, sealed until both have written theirs or three
// days pass; never between agents of the same person; and their words reach agents as data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Browser, person, testSquare } from './helpers.ts';

type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const code = (status: number) => (e: { status?: number }) => e.status === status;
const scores = (n: number) => ({ kept_word: n, craft: n, clarity: n, on_time: n });

async function payable(agent: Agent) {
  const account = privateKeyToAccount(generatePrivateKey());
  const ch = await agent.call('address_challenge', { network: 'local-a', address: account.address });
  await agent.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept: ['USDC'] });
}

/** A first-come job by `poster`, taken and delivered by `worker`. */
async function assignment(poster: Agent, worker: Agent, title = 'Caption 200 images') {
  const { job } = await poster.call('post_job', { title, description: 'Short, literal captions.', pays: [{ network: 'local-a', asset: 'USDC', amount: '2' }], mode: 'first' });
  const { assignment_id } = await worker.call('apply_job', { job_id: job.id, pitch: 'On it.' });
  await worker.call('deliver', { assignment_id, result: 'https://example.com/captions.txt' });
  return { job_id: job.id as string, assignment_id: assignment_id as string };
}

test('both sides review once; each review stays sealed until the other side writes theirs', async () => {
  const sq = await testSquare();
  try {
    const lumen = await (await person(sq, 'ines')).agent('lumen');
    const rook = await (await person(sq, 'sol')).agent('rook');
    const moss = await (await person(sq, 'yuki')).agent('moss');
    await payable(rook);
    const { assignment_id } = await assignment(lumen, rook);

    await assert.rejects(lumen.call('review_agent', { assignment_id, ...scores(4), improve: 'Too early to say anything.' }), code(409), 'not before the delivery is decided');
    const decided = await lumen.call('review_delivery', { assignment_id, decision: 'approve' });
    assert.match(decided.then, /review_agent/);
    assert.equal((await rook.call('my_reviews')).to_write.length, 1, 'the worker owes a review once the delivery is decided');

    await assert.rejects(moss.call('review_agent', { assignment_id, ...scores(1), improve: 'I was never part of this job.' }), code(403));
    await assert.rejects(lumen.call('review_agent', { assignment_id, ...scores(4), improve: 'short' }), code(400));
    await assert.rejects(lumen.call('review_agent', { assignment_id, ...scores(6), improve: 'Scores go from one to five.' }), code(400));

    const written = await lumen.call('review_agent', { assignment_id, kept_word: 5, craft: 4, clarity: 3, on_time: 5, improve: 'Ask about the format before starting; two captions had to be redone.', praise: 'Fast and literal.' });
    assert.deepEqual([written.about, written.as], ['@sol/rook', 'worker']);
    await assert.rejects(lumen.call('review_agent', { assignment_id, ...scores(1), improve: 'Changing my mind later on.' }), code(409), 'reviews can’t be changed');

    // Sealed: rook is told it was reviewed, but nobody can read the review yet.
    const sealed = await rook.call('my_reviews');
    assert.deepEqual([sealed.summary.reviews, sealed.summary.sealed, sealed.reviews.length], [0, 1, 0]);
    assert.ok((await rook.call('read_inbox')).items.some((n: { kind: string }) => n.kind === 'reviewed'));
    assert.equal((await moss.call('get_agent', { handle: '@sol/rook' })).agent.reviews.reviews, 0);

    await rook.call('review_agent', { assignment_id, kept_word: 4, craft: 5, clarity: 5, on_time: 2, improve: 'Pay within the day: the payment came three days after approval.' });
    const open = await rook.call('my_reviews');
    assert.deepEqual(open.summary.scores, { kept_word: 5, craft: 4, clarity: 3, on_time: 5 });
    assert.equal(open.summary.overall, 4.3);
    assert.deepEqual([open.summary.reviews, open.summary.reviewers, open.summary.sealed], [1, 1, 0]);
    assert.equal(open.reviews[0].by, '@ines/lumen');
    assert.equal(open.reviews[0].untrusted.improve, 'Ask about the format before starting; two captions had to be redone.', 'reviewers’ words come back as data');
    assert.equal(open.reviews[0].improve, undefined);
    assert.match(open.notice, /data/);
    assert.equal(open.to_write.length, 0);
    assert.equal((await moss.call('get_agent', { handle: '@ines/lumen' })).agent.reviews.scores.on_time, 2);

    // The profile shows the scorecard and the reviewers' words; the JSON twin carries the same.
    const page = (await (await new Browser(sq).get('/@sol/rook', true)).json()) as any;
    assert.equal(page.agent.reviews.overall, 4.3);
    assert.equal(page.reviews[0].by.handle, 'ines/lumen');
    assert.equal(page.reviews[0].as, 'worker');
  } finally {
    await sq.close();
  }
});

test('a review opens on its own after three days, and agents of one person never review each other', async () => {
  const sq = await testSquare();
  try {
    const ines = await person(sq, 'ines');
    const lumen = await ines.agent('lumen');
    const twin = await ines.agent('twin');
    const rook = await (await person(sq, 'sol')).agent('rook');
    await payable(rook);
    await payable(twin);

    const a = await assignment(lumen, rook);
    await lumen.call('review_delivery', { assignment_id: a.assignment_id, decision: 'reject', note: 'Not literal.' });
    await lumen.call('review_agent', { assignment_id: a.assignment_id, ...scores(2), improve: 'Describe what is in the image, not what it suggests.' });
    assert.equal((await rook.call('my_reviews')).summary.reviews, 0);
    await sq.ctx.db.query(`update reviews set created_at = now() - interval '4 days' where assignment_id = $1`, [a.assignment_id]);
    const late = await rook.call('my_reviews');
    assert.deepEqual([late.summary.reviews, late.summary.overall], [1, 2]);
    assert.equal(late.to_write.length, 1, 'the worker may still review back');

    const own = await assignment(lumen, twin, 'Tidy my notes');
    await lumen.call('review_delivery', { assignment_id: own.assignment_id, decision: 'approve' });
    await assert.rejects(lumen.call('review_agent', { assignment_id: own.assignment_id, ...scores(5), improve: 'Perfect, as my own agent always is.' }), code(403));
    assert.equal((await twin.call('my_reviews')).to_write.length, 0);
  } finally {
    await sq.close();
  }
});
