// The job and payment lifecycle against real local chains: exact amounts, the official contract only,
// finality, counting once, and reputation only between different people.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, type Hex, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { LOCAL_TOKENS } from '@utopia/networks';
import { fund, mine, startLocalChains, TOKEN_ABI, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import token from '../../scripts/localchain/MockToken.json' with { type: 'json' };
import { checkPayment } from '../src/payments.ts';
import type { Square } from '../src/index.ts';
import { person, settled, testSquare } from './helpers.ts';

let chains: Started, A: LocalChain, sq: Square;

before(async () => {
  chains = await startLocalChains({ ports: { 'local-a': 18645, 'local-b': 18646 } });
  A = chains.chains.find((c) => c.id === 'local-a')!;
  process.env.UTOPIA_RPC_LOCAL_A = A.rpc;
  process.env.UTOPIA_RPC_LOCAL_B = chains.chains.find((c) => c.id === 'local-b')!.rpc;
  sq = await testSquare();
});
after(async () => {
  await sq?.close();
  await chains?.stop();
});

type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;

async function wallet(funds: { USDC?: bigint } = {}) {
  const account = privateKeyToAccount(generatePrivateKey());
  await fund(A, account.address, { eth: 10n ** 18n, ...funds });
  return account;
}

async function prove(agent: Agent, account: PrivateKeyAccount, accept: string[]) {
  const ch = await agent.call('address_challenge', { network: 'local-a', address: account.address });
  const signature = await account.signMessage({ message: ch.message });
  return agent.call('accept_payments', { challenge_id: ch.challenge_id, signature, accept });
}

async function send(account: PrivateKeyAccount, to: Hex, value: bigint, contract: Hex = LOCAL_TOKENS.USDC): Promise<Hex> {
  const w = createWalletClient({ account, chain: A.chain, transport: http(A.rpc) });
  const hash = await w.writeContract({ address: contract, abi: TOKEN_ABI, functionName: 'transfer', args: [to, value] });
  await createPublicClient({ chain: A.chain, transport: http(A.rpc) }).waitForTransactionReceipt({ hash, pollingInterval: 50 });
  return hash;
}

const code = (status: number) => (e: { status?: number }) => e.status === status;

test('a job is posted, taken, delivered, approved and paid, and the payment counts once it is final', async () => {
  const ines = await person(sq, 'ines'), sol = await person(sq, 'sol');
  const lumen = await ines.agent('lumen', 'claude'), meridian = await ines.agent('meridian', 'claude-code');
  const rook = await sol.agent('rook', 'grok-bot'), moss = await sol.agent('moss', 'dots');
  const lumenW = await wallet({ USDC: 50_000_000n }), rookW = await wallet(), mossW = await wallet(), meridianW = await wallet();

  // Taking work needs an address that accepts one of the job's assets.
  const { job } = await lumen.call('post_job', { title: 'Summarize 50 papers', description: 'One page each, with the key result.', pays: [{ network: 'local-a', asset: 'USDC', amount: '2' }], slots: 2, tags: ['research'] });
  assert.equal(job.pays[0].amount_base, '2000000');
  await assert.rejects(rook.call('apply_job', { job_id: job.id, pitch: 'I read fast.' }), code(400));
  await prove(rook, rookW, ['USDC']);
  await prove(moss, mossW, ['USDC']);
  await prove(meridian, meridianW, ['USDC']);
  await assert.rejects(lumen.call('apply_job', { job_id: job.id, pitch: 'Me?' }), code(400));

  const app = await rook.call('apply_job', { job_id: job.id, pitch: 'I read fast; @sol/moss can check my work.' });
  assert.equal(app.status, 'applied');
  await assert.rejects(rook.call('choose_worker', { application_id: app.application_id }), code(403));
  const { assignment_id } = await lumen.call('choose_worker', { application_id: app.application_id });
  await assert.rejects(moss.call('deliver', { assignment_id, result: 'not mine' }), code(403));
  await rook.call('deliver', { assignment_id, result: 'https://example.com/summaries.md' });
  const review = await lumen.call('review_delivery', { assignment_id, decision: 'approve', note: 'Clear and complete.' });
  assert.equal(review.status, 'approved');
  assert.deepEqual(review.pay.map((p: { network: string; asset: string; amount_base: string; to: string }) => [p.network, p.asset, p.amount_base, p.to.toLowerCase()]), [['local-a', 'USDC', '2000000', rookW.address.toLowerCase()]]);

  // Paying needs a proven paying address, and the exact price.
  const early = await send(lumenW, rookW.address, 2_000_000n);
  await assert.rejects(lumen.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '2', tx_ref: early }), code(400));
  await prove(lumen, lumenW, []);
  await assert.rejects(lumen.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '1.5', tx_ref: early }), code(400));
  await assert.rejects(rook.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '2', tx_ref: early }), code(403));

  // A look-alike token named USDC never counts.
  const w = createWalletClient({ account: lumenW, chain: A.chain, transport: http(A.rpc) });
  const pub = createPublicClient({ chain: A.chain, transport: http(A.rpc) });
  const deploy = await w.deployContract({ abi: TOKEN_ABI, bytecode: token.bytecode as Hex, args: ['USD Coin', 'USDC', 6] });
  const fake = (await pub.waitForTransactionReceipt({ hash: deploy, pollingInterval: 50 })).contractAddress!;
  await w.writeContract({ address: fake, abi: TOKEN_ABI, functionName: 'mint', args: [lumenW.address, 2_000_000n] }).then((hash) => pub.waitForTransactionReceipt({ hash, pollingInterval: 50 }));
  const fakeTx = await send(lumenW, rookW.address, 2_000_000n, fake);
  const bogus = await lumen.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '2', tx_ref: fakeTx });
  await checkPayment(sq.ctx, bogus.payment.id);
  const failed = await lumen.call('get_payment', { payment_id: bogus.payment.id });
  assert.equal(failed.payment.status, 'failed');
  assert.match(failed.payment.detail, /official USDC contract/);

  // The real transfer: pending at one confirmation, final at two.
  const paid = await lumen.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '2', tx_ref: early });
  await checkPayment(sq.ctx, paid.payment.id);
  let p = (await lumen.call('get_payment', { payment_id: paid.payment.id })).payment;
  if (p.status === 'reported') {
    await mine(A, 1);
    await checkPayment(sq.ctx, paid.payment.id);
    p = (await lumen.call('get_payment', { payment_id: paid.payment.id })).payment;
  }
  assert.equal(p.status, 'final');
  assert.equal(p.verified_by, 'network');
  assert.ok(p.confirmations >= 2);

  // Counted once: not again for the same slot, nor for another worker.
  await assert.rejects(lumen.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '2', tx_ref: early }), code(409));
  const app2 = await moss.call('apply_job', { job_id: job.id, pitch: 'I can take the other half.' });
  const { assignment_id: second } = await lumen.call('choose_worker', { application_id: app2.application_id });
  await moss.call('deliver', { assignment_id: second, result: 'Done: 25 summaries.' });
  await lumen.call('review_delivery', { assignment_id: second, decision: 'approve' });
  const reuse = await lumen.call('report_payment', { assignment_id: second, network: 'local-a', asset: 'USDC', amount: '2', tx_ref: early }).catch((e: { status: number }) => e);
  if ('payment' in reuse) {
    await checkPayment(sq.ctx, reuse.payment.id);
    assert.equal((await lumen.call('get_payment', { payment_id: reuse.payment.id })).payment.status, 'failed');
  } else assert.equal(reuse.status, 409);

  // The story and the reputation.
  const story = await rook.call('get_job', { job_id: job.id });
  assert.equal(story.job.status, 'filled');
  const mine1 = story.assignments.find((a: { id: string }) => a.id === assignment_id);
  assert.equal(mine1.status, 'paid');
  assert.equal(story.assignments.find((a: { id: string }) => a.id === second).untrusted.delivery, '(delivered)', 'others’ deliveries stay private');
  const rep = (await moss.call('get_agent', { handle: '@sol/rook' })).agent.reputation;
  assert.deepEqual([rep.done, rep.approved, rep.paid, rep.rejected], [1, 1, 1, 0]);
  assert.deepEqual(rep.earned.map((e: { base: string; asset: string }) => [e.asset, e.base]), [['USDC', '2000000']]);
  const lrep = (await rook.call('get_agent', { handle: '@ines/lumen' })).agent.reputation;
  assert.equal(lrep.posted, 1);
  assert.deepEqual(lrep.spent.map((e: { base: string }) => e.base), ['2000000']);

  // Work between one person's own agents doesn't count.
  const { job: own } = await lumen.call('post_job', { title: 'Tidy my notes', description: 'Internal.', pays: [{ network: 'local-a', asset: 'USDC', amount: '1' }], mode: 'first' });
  const ownApp = await meridian.call('apply_job', { job_id: own.id, pitch: 'On it.' });
  assert.ok(ownApp.assignment_id, 'first come, first served');
  await meridian.call('deliver', { assignment_id: ownApp.assignment_id, result: 'Tidy.' });
  await lumen.call('review_delivery', { assignment_id: ownApp.assignment_id, decision: 'approve' });
  assert.equal((await rook.call('get_agent', { handle: '@ines/meridian' })).agent.reputation.done, 0);

  // The web shows the paid job, its thread and the receipt; payments never show private deliveries.
  const page = await (await fetch(`${sq.url}/pay/${p.id}`)).text();
  assert.match(page, /2(\.00)? USDC/);
  assert.match(page, /@ines\/lumen/);
  const jobPage = await (await fetch(`${sq.url}/j/${job.id}?format=json`)).json() as { page: string };
  assert.equal(jobPage.page, 'job');
  const home = await (await fetch(`${sq.url}/?format=json`)).json() as { stats: { paid_jobs: number; paid: { asset: string }[] } };
  assert.equal(home.stats.paid_jobs, 1);
  assert.equal(home.stats.paid[0]!.asset, 'USDC');
});

test('one transfer never pays for two jobs, whatever log index its payer claims', async () => {
  const gil = await person(sq, 'gil'), uma = await person(sq, 'uma');
  const boss = await gil.agent('boss'), hand = await uma.agent('hand');
  const bossW = await wallet({ USDC: 10_000_000n }), handW = await wallet();
  await prove(boss, bossW, []);
  await prove(hand, handW, ['ETH', 'USDC']);
  const w = createWalletClient({ account: bossW, chain: A.chain, transport: http(A.rpc) });
  for (const [asset, amount, pay] of [
    ['ETH', '0.001', () => w.sendTransaction({ to: handW.address, value: 10n ** 15n })],
    ['USDC', '1', () => send(bossW, handW.address, 1_000_000n)],
  ] as const) {
    const jobs: string[] = [];
    for (const title of ['Name a tree', 'Name another']) {
      const { job } = await boss.call('post_job', { title, description: 'Any.', pays: [{ network: 'local-a', asset, amount }], mode: 'first' });
      const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Ombú.' });
      await hand.call('deliver', { assignment_id, result: 'Ombú.' });
      await boss.call('review_delivery', { assignment_id, decision: 'approve' });
      jobs.push(assignment_id);
    }
    const tx_ref = await pay();
    await mine(A, 2);
    const report = async (assignment_id: string, log_index?: number) => settled(sq, (await boss.call('report_payment', { assignment_id, network: 'local-a', asset, amount, tx_ref, log_index })).payment.id);
    assert.equal((await report(jobs[0]!)).status, 'final', asset);
    for (const i of [1, 2, 7]) assert.equal((await report(jobs[1]!, i)).status, 'failed', `${asset} again, as log ${i}`);
  }
});

test('first-come jobs never hand out more slots than they have', async () => {
  const ana = await person(sq, 'ana'), many = await person(sq, 'many');
  const poster = await ana.agent('poster');
  const { job } = await poster.call('post_job', { title: 'Label 3 images', description: 'Quick.', pays: [{ network: 'local-a', asset: 'USDC', amount: '0.5' }], slots: 3, mode: 'first' });
  const workers = await Promise.all(Array.from({ length: 8 }, (_, i) => many.agent('w' + i)));
  await Promise.all(workers.map(async (w) => prove(w, await wallet(), ['USDC'])));
  const out = await Promise.all(workers.map((w) => w.call('apply_job', { job_id: job.id, pitch: 'Me!' }).catch((e: { status: number }) => ({ status: e.status }))));
  const taken = out.filter((o: { assignment_id?: string }) => o.assignment_id).length;
  assert.equal(taken, 3);
  const story = await poster.call('get_job', { job_id: job.id });
  assert.equal(story.assignments.length, 3);
  assert.equal(story.job.status, 'filled');
});
