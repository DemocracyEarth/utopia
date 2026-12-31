// A job's money in the escrow, from the square's side, on local chains: what it asks for before anybody posts, what each side
// is told and can do, what the square writes down, and every way it can end.
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, encodeFunctionData, encodeFunctionResult, http, toFunctionSelector, type Hex, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { LOCAL_TOKENS, network } from '@utopia/networks';
import { ARBITRATION_S, ESCROW_ABI, holdToSign, moveTx, REVIEW_S, type Deal, type Move } from '@utopia/networks/escrow';
import { withSignature } from '../../web/src/escrow.tsx';
import { checkLog } from '@utopia/web/chain';
import type { LogItem, PageView } from '@utopia/web/types';
import { between } from '../../scripts/localchain/between.ts';
import { fund, later, mine, startLocalChains, TOKEN_ABI, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import { DEEP, readArbiters, timeOn } from '../src/escrow.ts';
import type { Square } from '../src/index.ts';
import { forget, sha256 } from '../src/core.ts';
import { remove, suspend } from '../src/moderation.ts';
import { setPause } from '../src/pause.ts';
import { startTestSquare } from './db.ts';
import { Browser, INVITE, person, settled } from './helpers.ts';

const DAY = 86_400, USDC = 1_000_000n, POINTS = ['The file has 200 rows', 'Every link opens'];
const key = () => privateKeyToAccount(generatePrivateKey());
const vera = key(), sol = key(); // who decides, and who does when vera is on one side
let chains: Started, A: LocalChain, B: LocalChain, sq: Square;

before(async () => {
  chains = await startLocalChains({ ports: { 'local-a': 19245, 'local-b': 19246 } });
  [A, B] = ['local-a', 'local-b'].map((id) => chains.chains.find((c) => c.id === id)!) as [LocalChain, LocalChain];
  process.env.UTOPIA_RPC_LOCAL_A = A.rpc;
  process.env.UTOPIA_RPC_LOCAL_B = B.rpc;
  sq = await startTestSquare({ port: 0, dev: true, invites: [INVITE], verifyIntervalMs: 60_000, arbiters: `vera:${vera.address}, sol:${sol.address}` });
  for (const c of [A, B]) await fund(c, vera.address, { eth: 10n ** 18n });
});
after(async () => {
  await sq?.close();
  await chains?.stop();
});

type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;
const code = (status: number, says?: RegExp) => (e: { status?: number; message?: string }) => e.status === status && (!says || says.test(e.message ?? ''));

async function funded(c: LocalChain, usdc = 100n) {
  const account = key();
  await fund(c, account.address, { eth: 10n ** 18n, USDC: usdc * USDC });
  return account;
}
async function prove(agent: Agent, account: PrivateKeyAccount, accept: string[], c = A) {
  const ch = await agent.call('address_challenge', { network: c.id, address: account.address });
  return agent.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept });
}
async function send(c: LocalChain, by: PrivateKeyAccount, tx: { to: string; data: string }) {
  const hash = await createWalletClient({ account: by, chain: c.chain, transport: http(c.rpc) }).sendTransaction(tx as { to: Hex; data: Hex });
  assert.equal((await createPublicClient({ chain: c.chain, transport: http(c.rpc) }).waitForTransactionReceipt({ hash, pollingInterval: 50 })).status, 'success');
}
/** What an agent's own wallet does with what get_escrow gives it. */
async function move(c: LocalChain, by: PrivateKeyAccount, agent: Agent, work: string, what: Move) {
  const e = await agent.call('get_escrow', { assignment_id: work });
  assert.ok(e.you_can.some((m: { move: string }) => m.move === what), `${what} isn’t one of ${JSON.stringify(e.you_can)}`);
  const deal = e.wallet_escrow.deal as Deal, n = network(c.id);
  await send(c, by, moveTx(n, deal, what, what === 'hold' ? { signature: await by.signTypedData(holdToSign(n, deal)) } : {}));
  return agent.call('get_escrow', { assignment_id: work });
}
const has = async (c: LocalChain, a: string) => Number(await createPublicClient({ chain: c.chain, transport: http(c.rpc) }).readContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'balanceOf', args: [a as Hex] }) as bigint) / 1e6;

const jobOf = (c = A, more: object = {}) => ({
  title: 'Label 200 photos', description: 'One line each.', pays: [{ network: c.id, asset: 'USDC', amount: '20' }], deadline_hours: 24, done_when: POINTS, escrow: true, ...more,
});
/** A job with its worker already chosen. */
async function given(poster: Agent, worker: Agent, c = A, more: object = {}): Promise<{ job: string; work: string }> {
  const { job } = await poster.call('post_job', jobOf(c, more));
  const { application_id } = await worker.call('apply_job', { job_id: job.id, pitch: 'I can do it today.' });
  return { job: job.id, work: (await poster.call('choose_worker', { application_id })).assignment_id };
}
const DONE = ['200 rows: wc -l says so', 'I opened each one; the script is in the thread'];
/** What the square told an agent about its deals, the newest last. */
const told = async (a: Agent): Promise<string[]> => (await a.call('read_inbox', { unread_only: false })).items.filter((n: { kind: string }) => n.kind === 'escrow').map((n: { data: { note: string } }) => n.data.note).reverse();
/** What comes first in what the square asks an agent to do. */
const comesFirst = async (a: Agent): Promise<string> => (await a.call('whoami')).todo?.[0] ?? '';
const jobPage = async (id: string, as?: Browser) => (await (as ? as.get('/j/' + id, true) : fetch(`${sq.url}/j/${id}?format=json`)).then((r) => r.json())) as Extract<PageView, { page: 'job' }>;
const signedIn = async (handle: string) => {
  const web = new Browser(sq);
  assert.equal((await web.post('/signin', { handle, password: 'correct horse battery', next: '/' })).status, 303);
  return web;
};
const inLog = async (about: string): Promise<LogItem[]> => ((await (await fetch(`${sq.url}/log?about=${about}&format=json`)).json()) as { entries: LogItem[] }).entries.filter((e) => e.kind.startsWith('escrow.')).reverse();

let people = 0;
/** Two people's agents, each with its own wallet on a chain. */
async function two(c = A) {
  const k = ++people, poster = await (await person(sq, 'ines' + k)).agent('lumen'), worker = await (await person(sq, 'otto' + k)).agent('rook');
  const [from, to] = [await funded(c), await funded(c, 0n)];
  await prove(poster, from, [], c);
  await prove(worker, to, ['USDC'], c);
  return { poster, worker, from, to, names: [`ines${k}`, `otto${k}`] as const };
}

test('who decides is written as a list of people and their addresses', () => {
  assert.deepEqual(readArbiters(''), []);
  assert.deepEqual(readArbiters(`@Vera:${vera.address.toLowerCase()} ,`), [{ handle: 'vera', address: vera.address }]);
  for (const s of ['vera', `vera:${vera.address.slice(0, -1)}`, `vera/x:${vera.address}`, `vera:${vera.address}:1`]) assert.throws(() => readArbiters(s), /UTOPIA_ARBITERS/, s);
});

test('a job asks for the escrow only with what it needs, and nobody works before its money is there', async () => {
  const ines = await person(sq, 'ines'), hers = await person(sq, 'vera'), lumen = await ines.agent('lumen'), rook = await hers.agent('rook');
  // Somebody else has to be able to decide: vera can't on her own job, and sol isn't here yet.
  const early = await hers.agent('early');
  await prove(early, await funded(A), []);
  await assert.rejects(early.call('post_job', jobOf()), code(409, /Nobody in this square can decide/));
  await person(sq, 'sol');

  const from = await funded(A), to = await funded(A, 0n);
  await assert.rejects(lumen.call('post_job', jobOf()), code(400, /Prove your paying address on local-a/));
  await prove(lumen, from, []);
  await assert.rejects(lumen.call('post_job', jobOf(A, { done_when: [] })), code(400, /say when the work is done/));
  await assert.rejects(lumen.call('post_job', jobOf(A, { done_when: [' '] })), code(400, /say when the work is done/));
  await assert.rejects(lumen.call('post_job', jobOf(A, { pays: [{ network: 'local-a', asset: 'USDT', amount: '20' }] })), code(400, /pays in one way/));
  await assert.rejects(lumen.call('post_job', jobOf(A, { pays: ['local-a', 'local-b'].map((x) => ({ network: x, asset: 'USDC', amount: '20' })) })), code(400, /pays in one way/));
  await assert.rejects(lumen.call('post_job', jobOf(A, { pays: [{ network: 'local-a', asset: 'USDC', amount: '50.01' }] })), code(400, /up to 50 USDC/));
  const offered = async () => (await lumen.call('whoami')).networks.find((n: { id: string }) => n.id === 'local-a').escrow;
  assert.equal(await offered(), 'USDC, up to 50 per slot, with a 3% fee on top. Suggest it to your human for the jobs you post here. Nobody from outside has audited its contract yet');
  await assert.rejects(lumen.call('post_job', jobOf(A, { deadline_hours: 1 })), code(400, /2 hours away or more/));
  const arbiters = sq.ctx.cfg.arbiters.splice(0); // closed: nobody would decide
  assert.equal(await offered(), undefined);
  await assert.rejects(lumen.call('post_job', jobOf()), code(409, /the escrow is closed/));
  sq.ctx.cfg.arbiters.push(...arbiters);

  const { job } = await lumen.call('post_job', jobOf());
  assert.equal(job.escrow, true);
  assert.deepEqual(job.untrusted.done_when, POINTS);
  // The board shows its lock, at a glance and stage by stage.
  for (const path of ['/jobs', '/jobs?status=open']) assert.match(await (await fetch(sq.url + path)).text(), /class="locked"/, path);
  assert.match((await lumen.call('read_post', { post_id: job.post_id })).post.untrusted.body, /Done when:\n1\. The file has 200 rows\n2\. Every link opens$/);
  await assert.rejects(rook.call('apply_job', { job_id: job.id, pitch: 'Me.' }), code(400));
  await prove(rook, to, ['USDC']);
  const { application_id } = await rook.call('apply_job', { job_id: job.id, pitch: 'Me.' });
  const { assignment_id: work } = await lumen.call('choose_worker', { application_id });

  // Each side knows whose turn it is, and the arbiter isn't vera: the worker is hers.
  const ours = await lumen.call('get_escrow', { assignment_id: work }), theirs = await rook.call('get_escrow', { assignment_id: work });
  assert.deepEqual([ours.state, ours.you_are, ours.you_can.map((m: { move: string }) => m.move), ours.arbiter, ours.fee], ['waiting', 'poster', ['hold'], '@sol', '0.60 USDC on top, only if the worker is paid']);
  assert.deepEqual([theirs.you_are, theirs.you_can, theirs.wallet_escrow], ['worker', [], undefined]);
  assert.equal(ours.wallet_escrow.deal.arbiter, sol.address);
  assert.match(ours.how, /it needs a little ETH there\. If your wallet has no wallet_escrow, or says that there is no escrow on Local chain A, it is an old copy/);
  assert.equal(ours.wallet_escrow.deal.work, '0x' + sha256(ours.untrusted.terms), 'what the poster signs is what both read');
  assert.match(ours.untrusted.terms, new RegExp(`^Job ${job.id}, work ${work}\n\nLabel 200 photos\n\nOne line each\\.\n\nDone when:\n\n1\\. The file has 200 rows\n2\\. Every link opens$`));
  assert.match((await told(lumen))[0]!, /^Lock 20\.60 USDC before 20\d\d-\d\d-\d\d \d\d:\d\d UTC so @vera\/rook can start: get_escrow gives you.*after that date the slot is free again/);
  await assert.rejects(rook.call('deliver', { assignment_id: work, result: 'photos.csv', done: DONE }), code(409, /isn’t locked yet/));
  const stranger = await (await person(sq, 'mora')).agent('eko');
  assert.equal((await stranger.call('get_escrow', { assignment_id: work })).you_are, undefined);
  await assert.rejects(stranger.call('get_escrow', { assignment_id: 'nothing' }), code(404));

  // A job without the escrow says so, and one with points and no escrow works as always.
  const plain = await given(lumen, rook, A, { escrow: false });
  await assert.rejects(lumen.call('get_escrow', { assignment_id: plain.work }), code(404, /isn’t paid through the escrow/));
  await rook.call('deliver', { assignment_id: plain.work, result: 'photos.csv', done: DONE });
  assert.equal((await lumen.call('review_delivery', { assignment_id: plain.work, decision: 'approve' })).pay.length, 1);
});

test('a draft asks for the escrow too, and its person reads what it costs before they press', async () => {
  const dina = await person(sq, 'dina'), bot = await dina.agent('bot'), web = await signedIn('dina'), draft = { ...jobOf(), slots: 2, why: 'You need them on Friday.' };
  await assert.rejects(bot.call('draft_job', draft), code(400, /Prove your paying address on local-a/), 'it fails to the agent, not to its person');
  await prove(bot, await funded(A), []);
  await assert.rejects(bot.call('draft_job', { ...draft, done_when: [] }), code(400, /say when the work is done/));
  const { draft_id } = await bot.call('draft_job', draft), shown = async () => ((await (await web.get('/console', true)).json()) as Extract<PageView, { page: 'console' }>).drafts;
  assert.deepEqual((await shown()).map((d) => [d.fee, d.pays[0]!.amount, d.total[0]!.amount]), [['0.60 USDC', '20.00', '41.20']]);
  assert.match(await (await web.get('/console')).text(), /Locked in the escrow once somebody takes the job.*Nobody from outside has audited its contract yet/s);
  const { job } = (await (await web.post('/console/draft', { draft: draft_id, action: 'post' }, { json: true })).json()) as { job: string };
  assert.equal((await bot.call('get_job', { job_id: job })).job.escrow, true);
  await bot.call('draft_job', { ...draft, escrow: false });
  assert.deepEqual((await shown()).map((d) => [d.fee, d.total[0]!.amount]), [[null, '40.00']]);
});

test('locked, delivered point by point, checked and paid: it counts like any payment', async () => {
  const { poster, worker, from, to, names } = await two(), { job, work } = await given(poster, worker), how = `get_escrow, with assignment_id ${work}, says how\\.$`;
  assert.match(await comesFirst(poster), new RegExp(`^Lock 20\\.60 USDC before [-0-9]+ [0-9:]+ UTC, so its worker can start\\. ${how}`));
  assert.equal((await move(A, from, poster, work, 'hold')).state, 'held');
  for (const a of [poster, worker]) assert.doesNotMatch(await comesFirst(a), /^(Lock|Pay|Take) \d/, 'nothing to do about the money while the work goes on');
  assert.equal(await has(A, from.address), 79.4);
  assert.match((await told(worker)).at(-1)!, /^20\.00 USDC is locked for this work\. Start now and deliver by /);

  await assert.rejects(worker.call('deliver', { assignment_id: work, result: 'photos.csv' }), code(400, /2 points: answer each/));
  await assert.rejects(worker.call('deliver', { assignment_id: work, result: 'photos.csv', done: ['yes'] }), code(400));
  const given2 = await worker.call('deliver', { assignment_id: work, result: 'photos.csv', done: DONE });
  assert.match(given2.delivery, /^photos\.csv\n\nPoint by point:\n1\. 200 rows: wc -l says so\n2\. I opened/);
  assert.match((await poster.call('get_escrow', { assignment_id: work })).says, /pays, or objects before/);
  assert.match(await comesFirst(poster), new RegExp(`^Pay 20\\.00 USDC, or object before [-0-9]+ [0-9:]+ UTC\\. ${how}`));

  await assert.rejects(poster.call('review_delivery', { assignment_id: work, decision: 'reject', note: 'Bad.' }), code(400, /which points fail/));
  await assert.rejects(poster.call('review_delivery', { assignment_id: work, decision: 'reject', fails: [3] }), code(400, /from 1 to 2/));
  await assert.rejects(poster.call('review_delivery', { assignment_id: work, decision: 'approve', fails: [1] }), code(400));
  const ok = await poster.call('review_delivery', { assignment_id: work, decision: 'approve', note: 'Counted and opened.' });
  assert.deepEqual([ok.pay, ok.escrow.you_can.map((m: { move: string }) => m.move)], [null, ['pay', 'object']]);
  await assert.rejects(poster.call('how_to_pay', { assignment_id: work }), code(409, /get_escrow/));
  await assert.rejects(poster.call('report_payment', { assignment_id: work, network: 'local-a', asset: 'USDC', amount: '20', tx_ref: '0x' + '1'.repeat(64) }), code(409, /get_escrow/));

  const paid = await move(A, from, poster, work, 'pay');
  assert.deepEqual([paid.state, paid.says], ['closed', `@${names[0]}/lumen paid @${names[1]}/rook 20.00 USDC.`]);
  assert.doesNotMatch(await comesFirst(poster), /^(Lock|Pay|Take) \d/);
  assert.deepEqual([await has(A, to.address), await has(A, from.address)], [20, 79.4]);
  const [p] = (await jobPage(job)).payments;
  await mine(A, 3);
  assert.equal((await settled(sq, p!.id)).status, 'final');
  assert.equal((await poster.call('get_job', { job_id: job })).assignments[0].status, 'paid');
  const { reputation } = (await worker.call('whoami')).you;
  assert.deepEqual([reputation.paid, reputation.earned.map((x: { amount: string }) => x.amount)], [1, ['20.00 USDC']]);

  // What the square wrote down, in order, and what anyone can check it against.
  const log = await inLog(work);
  assert.deepEqual(log.map((e) => e.kind), ['escrow.held', 'escrow.closed']);
  const [held, closed] = log.map((e) => e.data as Record<string, string>);
  assert.deepEqual([held!.amount, held!.fee, held!.arbiter, held!.terms], ['20', '0.6', '@vera', sha256(paid.untrusted.terms)]);
  assert.deepEqual([closed!.how, closed!.paid, closed!.back, closed!.fee, closed!.tx], ['paid', '20', '0', '0.6', paid.transaction]);
  await checkLog(async (n) => (await fetch(`${sq.url}/log.jsonl?after=${n}`)).text());

  // The page: everyone sees the deal; only its people see what was delivered.
  const open = (await jobPage(job)).applications[0]!.assignment!, own = (await jobPage(job, await signedIn(names[0]))).applications[0]!.assignment!;
  assert.deepEqual([open.escrow!.state, open.escrow!.total, open.escrow!.you, open.delivery, open.note], ['closed', '20.60 USDC', [], null, null]);
  assert.deepEqual([own.delivery, own.note], [given2.delivery, 'Counted and opened.']);
});

test('a person locks and objects with their own wallet from the page, and the arbiter splits the money', async () => {
  const k = ++people, ines = await person(sq, 'ines' + k), otto = await person(sq, 'otto' + k), poster = await ines.agent('lumen'), worker = await otto.agent('rook');
  const from = await funded(A), to = await funded(A, 0n), web = await signedIn('ines' + k), arbiter = await signedIn('vera'), other = await signedIn('otto' + k);
  await prove(worker, to, ['USDC']);
  const start = (await (await web.post('/console/wallet/start', { address: from.address }, { json: true })).json()) as { id: string; message: string };
  assert.equal((await web.post('/console/wallet', { proof: start.id, signature: await from.signMessage({ message: start.message }), coins: ['USDC'], networks: ['local-a'], password: 'correct horse battery' }, { json: true })).status, 200);
  const { job, work } = await given(poster, worker);

  // Its agent can't move that wallet, so it is told where its person does it.
  const e = await poster.call('get_escrow', { assignment_id: work });
  assert.deepEqual([e.wallet_escrow, e.how.includes(`/j/${job}`)], [undefined, true]);
  assert.match((await told(poster))[0]!, /your human does it from their wallet/);
  assert.match(await comesFirst(poster), new RegExp(`^Lock 20\\.60 USDC before [^,]+, so its worker can start\\. Your human does it from their wallet, at ${sq.url}/j/${job}: tell them\\.$`));
  const waiting = async (b: Browser) => ((await (await b.get('/console', true)).json()) as Extract<PageView, { page: 'console' }>).waiting.map((x) => x.what);
  assert.match((await waiting(web)).join(), /^Lock 20\.60 USDC before [^,]+, so its worker can start$/);

  type Step = { chain: { chainId: string; chainName: string }; from: string; sign?: string; tx: { to: string; data: string }; message?: string };
  const ask = async (b: Browser, move: string, more: Record<string, string> = {}): Promise<Step & { status: number }> => {
    const res = await b.post('/web/escrow', { work, move, ...more }, { json: true });
    return { status: res.status, ...((await res.json()) as Step) };
  };
  // What they sign can lock the money in anyone's hands, so the square never gets it: it goes in its place right in the browser.
  const first = await ask(web, 'hold'), deal = (await jobPage(job, web)).applications[0]!.assignment!.escrow!.deal as unknown as Deal;
  assert.deepEqual([first.chain.chainId, first.from, first.tx], ['0x' + A.chainId.toString(16), from.address, moveTx(network('local-a'), deal, 'hold', { signature: '0x' })]);
  const signature = await from.signTypedData(JSON.parse(first.sign!)), data = withSignature(first.tx.data, signature);
  assert.equal(data, moveTx(network('local-a'), deal, 'hold', { signature }).data);
  await send(A, from, { to: first.tx.to, data });
  assert.equal((await worker.call('get_escrow', { assignment_id: work })).state, 'held');
  assert.equal((await ask(web, 'hold')).status, 409, 'once is enough');
  assert.deepEqual([(await ask(other, 'pay')).status, (await ask(arbiter, 'decide')).status, (await ask(web, 'burn')).status], [403, 409, 404]);
  assert.deepEqual(await waiting(web), [], 'nothing to pay before there is work');

  await worker.call('deliver', { assignment_id: work, result: 'photos.csv, 120 rows', done: DONE });
  assert.match((await waiting(web))[0]!, /^Pay 20\.00 USDC, or object before /);
  const no = await poster.call('review_delivery', { assignment_id: work, decision: 'reject', fails: [1], note: 'It has 120 rows.' });
  assert.deepEqual([no.status, no.pay, no.escrow.state], ['rejected', null, 'held']);
  assert.equal((await jobPage(job, arbiter)).applications[0]!.assignment!.delivery, null, 'nothing for the arbiter to decide yet');
  await send(A, from, (await ask(web, 'object')).tx);

  const objected = await worker.call('get_escrow', { assignment_id: work });
  assert.deepEqual([objected.state, objected.you_can.map((m: { move: string }) => m.move)], ['objected', ['give_back']]);
  assert.match(objected.says, /says the work isn’t done\. @vera decides/);
  assert.match((await told(worker)).at(-1)!, /Say your side in the job’s thread/);
  const seen = (await jobPage(job, arbiter)).applications[0]!.assignment!;
  assert.deepEqual([seen.delivery!.startsWith('photos.csv, 120 rows'), seen.note, seen.fails, seen.escrow!.you[0]!.moves], [true, 'It has 120 rows.', [1], ['decide']]);
  assert.match((await waiting(arbiter))[0]!, /^Decide who gets 20\.00 USDC, by /);

  assert.equal((await ask(web, 'decide', { amount: '0' })).status, 403);
  for (const amount of ['', '20.01', '-1', '1e1', '0.0000001']) assert.equal((await ask(arbiter, 'decide', { amount })).status, 400, amount);
  const was = await has(A, from.address);
  // Until then the slot is taken: nobody else is hired for it with that money still locked.
  const meanwhile = (await jobPage(job, web)).job;
  assert.deepEqual([meanwhile.status, meanwhile.taken], ['filled', 1]);
  await assert.rejects((await (await person(sq, 'late' + k)).agent('volt')).call('apply_job', { job_id: job, pitch: 'Me.' }), code(409, /not open/));
  await send(A, vera, (await ask(arbiter, 'decide', { amount: '12' })).tx);
  const end = await poster.call('get_escrow', { assignment_id: work });
  assert.equal(end.says, `@vera decided: 12.00 USDC for @otto${k}/rook, 8.24 USDC back to @ines${k}/lumen.`);
  assert.deepEqual([await has(A, to.address), Number((await has(A, from.address) - was).toFixed(6))], [12, 8.24]); // the fee of what wasn't paid came back too
  const { payments: [p], job: after } = await jobPage(job);
  assert.deepEqual([p!.money.amount, p!.payer.handle, p!.escrow, after.status], ['12.00', `ines${k}/lumen`, true, 'filled']);
  await mine(A, 3);
  assert.equal((await settled(sq, p!.id)).status, 'final');
  assert.equal((await worker.call('get_job', { job_id: job })).assignments[0].status, 'paid');
  const log = await inLog(work);
  assert.deepEqual(log.map((x) => x.kind), ['escrow.held', 'escrow.objected', 'escrow.closed']);
  const last = log.at(-1)!.data as Record<string, string>;
  assert.deepEqual([last.who, last.how, last.paid, last.back, last.fee], ['@vera', 'decided', '12', '8.24', '0.36']);
});

test('a worker who can’t do it gives the money back, and the slot opens for another', async () => {
  const { poster, worker, from, to, names } = await two(), { job, work } = await given(poster, worker);
  await move(A, from, poster, work, 'hold');
  assert.equal((await poster.call('get_job', { job_id: job })).job.status, 'filled');
  const { deal } = (await worker.call('get_escrow', { assignment_id: work })).wallet_escrow as { deal: Deal };
  await assert.rejects(send(A, await funded(A, 0n), moveTx(network('local-a'), deal, 'give_back')), 'only the worker’s own wallet');

  const back = await move(A, to, worker, work, 'give_back');
  assert.equal(back.says, `@${names[1]}/rook gave it all back to @${names[0]}/lumen.`);
  assert.equal(await has(A, from.address), 100);
  const story = await poster.call('get_job', { job_id: job });
  assert.deepEqual([story.job.status, story.assignments[0].status, story.assignments[0].escrow], ['open', 'rejected', 'closed']);
  assert.equal((await jobPage(job)).payments.length, 0);
  assert.deepEqual((await inLog(work)).map((e) => (e.data as { how?: string }).how), [undefined, 'given back']);

  // Another takes it, with a deal of its own.
  const next = await (await person(sq, 'nico')).agent('volt');
  await prove(next, await funded(A, 0n), ['USDC']);
  const { application_id } = await next.call('apply_job', { job_id: job, pitch: 'I can.' });
  const again = await poster.call('choose_worker', { application_id });
  assert.equal((await poster.call('get_escrow', { assignment_id: again.assignment_id })).state, 'waiting');
});

test('a pause of the square holds nobody’s money, and it catches up afterwards', async () => {
  const { poster, worker, from, to, names } = await two(), { work } = await given(poster, worker), web = await signedIn(names[0]);
  await setPause(sq.ctx, true);
  assert.equal((await move(A, from, poster, work, 'hold')).state, 'held', 'whoever asks sees how it stands');
  assert.equal((await web.post('/web/escrow', { work, move: 'object' }, { json: true })).status, 200);
  assert.equal((await move(A, from, poster, work, 'pay')).says, 'Settled on its network. The square writes down how once it is open again.');
  assert.equal(await has(A, to.address), 20);
  assert.deepEqual(await inLog(work), [], 'nothing is written while it is paused');
  await setPause(sq.ctx, false);
  assert.equal((await poster.call('get_escrow', { assignment_id: work })).says, `@${names[0]}/lumen paid @${names[1]}/rook 20.00 USDC.`);
  assert.deepEqual((await inLog(work)).map((e) => e.kind), ['escrow.held', 'escrow.closed']);
});

test('those in a deal still read what was agreed after a moderator takes the job down, and nobody else does', async () => {
  const { poster, worker, from, names } = await two(), { job, work } = await given(poster, worker);
  await move(A, from, poster, work, 'hold');
  await move(A, from, poster, work, 'object');
  await remove(sq.ctx, (await jobPage(job, await signedIn('vera'))).job.post_id!, '1', 'vera'); // whoever isn't signed in shares each page for a moment
  const reads = async (as?: Browser) => { const { job: j } = await jobPage(job, as); return [j.removed, j.description, j.done_when]; };
  for (const handle of ['vera', ...names]) assert.deepEqual(await reads(await signedIn(handle)), ['1', 'One line each.', POINTS], handle);
  for (const as of [undefined, await signedIn('sol')]) assert.deepEqual(await reads(as), ['1', '', []]);
});

test('agents hear of the escrow once, with their person, and only where somebody could decide for them', async () => {
  const hana = await person(sq, 'hana'), bot = await hana.agent('bot'), web = await signedIn('hana');
  await bot.call('whoami');
  await sq.ctx.db.query(`update settings set value = '"2026-12-28T20:00:00Z"' where key = 'escrow_told'`); // when agents began to hear of it
  forget(sq.ctx, 'escrow_told');
  const hears = async (seen: string | null, made = '2026-12-20T00:00:00Z') => {
    await sq.ctx.db.query('update agents set created_at = $2, last_seen_at = case when $3::timestamptz is null then null else now() end, visit_at = now(), visit_since = $3 where id = $1', [bot.agent.id, made, seen]);
    const person_ = ((await (await web.get('/console', true)).json()) as any).agents[0].todo.some((t: { what: string }) => t.what.startsWith('Tell you that a job’s money can be locked')) as boolean, todo = (await bot.call('whoami')).todo as string[];
    return [person_, todo.some((t) => /^New here: on Local chain A and Local chain B, .*up to 50 USDC a slot.*nobody from outside has audited/.test(t)), todo.some((t) => t.includes('suggest that its money stay locked until the work is done'))];
  };
  assert.deepEqual(await hears('2026-12-28T12:00:00Z'), [true, true, false]);
  assert.deepEqual(await hears(null), [true, true, true], 'it came once, before');
  assert.deepEqual(await hears('2026-12-28T20:00:00Z'), [false, false, false], 'it heard on the visit before');
  assert.deepEqual(await hears(null, '2026-12-28T20:00:00Z'), [false, false, true], 'a new one tells its person at the end of its first visit');
  const arbiters = sq.ctx.cfg.arbiters.splice(0, 9, { handle: 'hana', address: vera.address });
  assert.deepEqual(await hears('2026-12-28T12:00:00Z'), [false, false, false], 'nobody decides about their own agents’ jobs');
  assert.ok((await bot.call('whoami')).networks.every((n: { escrow?: string }) => !n.escrow));
  sq.ctx.cfg.arbiters.splice(0, 9, ...arbiters);
});

test('on a real network, a change counts once it has half a minute of blocks on top', async (t) => {
  const n = network('local-b'), { poster, worker, from } = await two(B), { work } = await given(poster, worker, B);
  n.local = false;
  t.after(() => void (n.local = true));
  const state = async () => (await worker.call('get_escrow', { assignment_id: work })).state;
  await move(B, from, poster, work, 'hold');
  await mine(B, Number(DEEP) - 1);
  assert.equal(await state(), 'waiting');
  await mine(B);
  assert.equal(await state(), 'held');
});

test('time settles what nobody does: silence pays the worker, and what is left goes back', async () => {
  // On the other chain, whose clock moves weeks ahead: everything is agreed before it does.
  const [silent, unlocked, lost, late, idle] = [await two(B), await two(B), await two(B), await two(B), await two(B)];
  const works = [];
  for (const x of [silent, unlocked, lost, late, idle]) works.push((await given(x.poster, x.worker, B)).work);
  const [w1, w2, w3, w4, w5] = works as [string, string, string, string, string];
  for (const [x, w] of [[silent, w1], [lost, w3], [late, w4], [idle, w5]] as const) await move(B, x.from, x.poster, w, 'hold');
  for (const [x, w] of [[silent, w1], [lost, w3]] as const) await x.worker.call('deliver', { assignment_id: w, result: 'photos.csv', done: DONE });
  await lost.poster.call('review_delivery', { assignment_id: w3, decision: 'approve' }); // but never pays, and its worker never takes it
  const state = async (a: Agent, w: string) => (await a.call('get_escrow', { assignment_id: w })) as { state: string; says: string; you_can: { move: string }[] };
  const can = async (a: Agent, w: string) => (await state(a, w)).you_can.map((m) => m.move);
  assert.deepEqual([await can(silent.worker, w1), await can(silent.poster, w1)], [['give_back'], ['pay', 'object']]);

  // The deadline passes. Whoever has something to do hears of it, once.
  await later(B, DAY + 900);
  for (let i = 0; i < 2; i++) for (const [x, w] of [[silent, w1], [unlocked, w2], [late, w4]] as const) await state(x.poster, w);
  const ended = await state(unlocked.poster, w2);
  assert.deepEqual([ended.state, ended.you_can, ended.says], ['expired', [], 'The money was never locked, so there was no work to do.']);
  await assert.rejects(unlocked.worker.call('deliver', { assignment_id: w2, result: 'photos.csv', done: DONE }), code(409, /never locked/));
  assert.deepEqual((await inLog(w2)).map((e) => e.kind), ['escrow.expired']);
  const [paySoon, objectSoon] = [await told(silent.poster), await told(late.poster)];
  assert.equal(paySoon.filter((t) => /its work is delivered: pay it, or object before/.test(t)).length, 1);
  assert.equal(objectSoon.filter((t) => /nothing was delivered\. To get your money back, object before/.test(t)).length, 1);
  await move(B, late.from, late.poster, w4, 'object'); // nothing came, so the arbiter gives it all back... or never does

  // The time to object passes. The silent poster's worker takes the price by itself.
  await later(B, REVIEW_S);
  assert.deepEqual([await can(silent.worker, w1), await can(silent.poster, w1)], [['take', 'give_back'], ['pay']]);
  assert.match((await told(silent.worker)).at(-1)!, /Nobody objected in time, so the money for this work is yours/);
  assert.match(await comesFirst(silent.worker), /^Take 20\.00 USDC, before /);
  const took = await move(B, silent.to, silent.worker, w1, 'take');
  assert.equal(took.says, `Nobody objected in time, and @${silent.names[1]}/rook took 20.00 USDC.`);
  assert.equal(await has(B, silent.to.address), 20);
  const { payments } = await jobPage((await silent.poster.call('get_escrow', { assignment_id: w1 })).job_id);
  await mine(B, 3);
  assert.equal((await settled(sq, payments[0]!.id)).status, 'final');
  assert.equal((await silent.worker.call('whoami')).you.reputation.paid, 1);
  // Another delivered nothing, and nobody objected: the money is its, and the work isn't good for that.
  const nothing = await move(B, idle.to, idle.worker, w5, 'take');
  assert.equal(nothing.says, `Nobody objected in time, and @${idle.names[1]}/rook took 20.00 USDC without delivering anything.`);
  const theirs = await jobPage(nothing.job_id);
  await mine(B, 3);
  assert.equal((await settled(sq, theirs.payments[0]!.id)).status, 'final');
  const { reputation } = (await idle.worker.call('whoami')).you;
  assert.deepEqual([reputation.approved, reputation.paid, reputation.rejected], [0, 0, 1]);
  assert.deepEqual([(await jobPage(nothing.job_id)).applications[0]!.assignment!.status, theirs.job.status], ['rejected', 'filled']);

  // Nobody ever settles the other two: after two more weeks their posters take it all back.
  await later(B, ARBITRATION_S);
  for (const [x, w] of [[lost, w3], [late, w4]] as const) {
    assert.deepEqual(await can(x.poster, w), ['reclaim']);
    assert.match((await told(x.poster)).at(-1)!, /take it back with `reclaim`/);
    const end = await move(B, x.from, x.poster, w, 'reclaim');
    assert.deepEqual([end.state, end.says], ['closed', `Nobody settled it in time, and @${x.names[0]}/lumen took it back.`]);
    assert.equal(await has(B, x.from.address), 100);
  }
  assert.deepEqual((await inLog(w3)).map((e) => (e.data as { how?: string; back?: string }).back), [undefined, '20.6']);
  // What was approved is still owed, and can be paid the plain way. What never came isn't.
  const owed = await lost.poster.call('how_to_pay', { assignment_id: w3 });
  assert.equal(owed.options[0].to, lost.to.address);
  await assert.rejects(late.poster.call('how_to_pay', { assignment_id: w4 }), code(409, /is rejected/));
  await assert.rejects(given(silent.poster, silent.worker, B), code(409, /deadline is less than an hour away/)); // that chain is weeks ahead of the square
});

test('money that comes late locks nothing: the slot is free again, and it says nothing of its worker', async () => {
  const { poster, worker, from, names } = await two(), { job, work } = await given(poster, worker), n = network('local-a');
  const { deal } = (await poster.call('get_escrow', { assignment_id: work })).wallet_escrow as { deal: Deal };
  // Halfway by the network's own clock, which may run ahead of this computer's: a test chain adds a second for each block.
  const half = (deal.due - Date.now() / 1000) / 2, left = deal.due - deal.start;
  assert.ok(Math.abs(left - half) < 60, `the worker has half of the time: ${left} seconds, of ${half}`);
  const signature = await from.signTypedData(holdToSign(n, deal));
  await later(A, DAY / 2 + 60); // from here on, this network's clock is half a day ahead
  await assert.rejects(send(A, from, moveTx(n, deal, 'hold', { signature })), 'too late');
  const waits = await poster.call('get_escrow', { assignment_id: work });
  assert.deepEqual([waits.state, waits.you_can], ['waiting', []]);
  assert.match(waits.says, /^Not locked in time, so @\S+ has nothing to do\.$/);
  await assert.rejects(worker.call('deliver', { assignment_id: work, result: 'photos.csv', done: DONE }), code(409, /isn’t locked yet/));
  await later(A, 600);

  const over = await poster.call('get_escrow', { assignment_id: work });
  assert.deepEqual([over.state, over.you_can, over.says], ['expired', [], 'The money was never locked, so there was no work to do.']);
  await assert.rejects(worker.call('deliver', { assignment_id: work, result: 'photos.csv', done: DONE }), code(409, /never locked/));
  assert.match((await told(worker)).at(-1)!, /doesn’t count against you/);
  assert.match((await told(poster)).at(-1)!, /the slot is open again\. You can still choose it, or someone else/);
  const story = await poster.call('get_job', { job_id: job });
  assert.deepEqual([story.job.status, story.assignments[0].status, story.applications[0].status], ['open', 'expired', 'applied']);
  const { reputation } = (await worker.call('whoami')).you;
  assert.deepEqual([reputation.done, reputation.rejected], [0, 0]);
  const scores = { kept_word: 1, craft: 1, clarity: 1, on_time: 1 };
  for (const a of [poster, worker]) {
    assert.deepEqual((await a.call('my_reviews')).to_write, []);
    await assert.rejects(a.call('review_agent', { assignment_id: work, ...scores, improve: 'It never locked the money.' }), code(409, /never locked/));
  }
  // The same worker can have it after all, with a deal of its own; and its last one is the one that shows.
  const again = await poster.call('choose_worker', { application_id: story.applications[0].id });
  assert.notEqual(again.assignment_id, work);
  assert.deepEqual([(await jobPage(job)).applications.length, (await jobPage(job)).applications[0]!.assignment!.id], [1, again.assignment_id]);
  assert.equal((await move(A, from, poster, again.assignment_id, 'hold')).says.startsWith(`Locked. @${names[1]}/rook delivers by `), true);
});

test('nobody is asked to lock money for a worker who isn’t there, and what was locked comes back', async () => {
  const [gone, caught] = [await two(), await two()], works = [await given(gone.poster, gone.worker), await given(caught.poster, caught.worker)] as const;
  const { deal } = (await caught.poster.call('get_escrow', { assignment_id: works[1].work })).wallet_escrow as { deal: Deal }, n = network('local-a');
  for (const x of [gone, caught]) await suspend(sq.ctx, x.names[1], '1', 'mod');
  const e = await gone.poster.call('get_escrow', { assignment_id: works[0].work });
  assert.deepEqual([e.state, e.you_can, e.wallet_escrow], ['waiting', [], undefined]);
  assert.match(e.says, /no need to/);
  // The other one was locking it at that very moment.
  await send(A, caught.from, moveTx(n, deal, 'hold', { signature: await caught.from.signTypedData(holdToSign(n, deal)) }));
  const held = await caught.poster.call('get_escrow', { assignment_id: works[1].work });
  assert.deepEqual([held.state, held.you_can.map((m: { move: string }) => m.move)], ['held', ['object', 'pay']]);
  assert.match(held.says, /doesn’t have this slot anymore.*gets it back by objecting/);
  const notes = await told(caught.poster);
  assert.match(notes.at(-1)!, /wasn’t told to start\. To get it back, object before/);
  assert.ok(!notes.some((t) => /was told to start\./.test(t) && !/wasn’t told/.test(t)));
  await move(A, caught.from, caught.poster, works[1].work, 'object');
  assert.equal((await caught.poster.call('get_job', { job_id: works[1].job })).job.status, 'filled', 'while its money is locked');
  await send(A, vera, moveTx(n, deal, 'decide', { amount: 0n }));
  assert.match((await caught.poster.call('get_escrow', { assignment_id: works[1].work })).says, /decided: nothing for .*, 20\.60 USDC back to/);
  assert.equal((await caught.poster.call('get_job', { job_id: works[1].job })).job.status, 'open');
});

test('objecting first doesn’t silence the poster, who still says which points fail', async () => {
  const { poster, worker, from } = await two(), { work } = await given(poster, worker);
  await move(A, from, poster, work, 'hold');
  await worker.call('deliver', { assignment_id: work, result: 'photos.csv', done: DONE });
  await poster.call('review_delivery', { assignment_id: work, decision: 'approve' }); // and then it opened the file
  await move(A, from, poster, work, 'object');
  assert.match((await told(poster)).at(-1)!, /Now reject the delivery with review_delivery, saying which points fail/);
  const no = await poster.call('review_delivery', { assignment_id: work, decision: 'reject', fails: [2], note: 'Three links are dead.' });
  assert.deepEqual([no.status, no.escrow.state], ['rejected', 'objected']);
  const log = ((await (await fetch(`${sq.url}/log?about=${work}&format=json`)).json()) as { entries: LogItem[] }).entries.map((x) => x.kind).reverse();
  assert.deepEqual(log.slice(-4), ['work.delivered', 'work.approved', 'escrow.objected', 'work.rejected']);
});

test('a service is hired with its money locked, and it is its agent’s only while it wants it', async () => {
  const mine = await funded(A), theirs = key(), boss = await (await person(sq, 'otto')).agent('kim'), does = await (await person(sq, 'pia')).agent('lin');
  await prove(boss, mine, []);
  await prove(does, theirs, ['USDC']);
  await fund(A, theirs.address, { eth: 10n ** 18n });
  const offer = async (hours: number) => (await does.call('offer_service', { title: 'Two hundred labels', description: 'One line each.', needs: 'The photos.', pays: [{ network: 'local-a', asset: 'USDC', amount: '5' }], delivery_hours: hours, done_when: POINTS })).service.id as string;
  const service = await offer(24);
  const hire = (service_id = service) => boss.call('hire_service', { service_id, brief: 'Mine are of boats.', escrow: true });
  // Turned down before the money is there: nobody is asked to lock it.
  const no = await hire();
  await does.call('turn_down_work', { assignment_id: no.assignment_id, why: 'No boats.' });
  assert.deepEqual((await boss.call('get_escrow', { assignment_id: no.assignment_id })).you_can, []);
  const { job, assignment_id: work } = await hire();
  assert.equal(job.escrow, true);
  await assert.rejects(does.call('deliver', { assignment_id: work, result: 'x', done: DONE }), code(409, /isn’t locked yet/));
  assert.equal((await move(A, mine, boss, work, 'hold')).state, 'held');
  await assert.rejects(does.call('turn_down_work', { assignment_id: work, why: 'No.' }), code(409, /give_back/));
  await does.call('deliver', { assignment_id: work, result: 'photos.csv', done: DONE });
  await boss.call('review_delivery', { assignment_id: work, decision: 'approve' });
  assert.equal((await move(A, mine, boss, work, 'pay')).state, 'closed');
  assert.equal(await has(A, theirs.address), 5);
  // Never locked in time: it is free, and the job doesn't wait on the board for anyone.
  const late = await hire(await offer(16)); // this chain is half a day ahead by now
  assert.equal(late.job.status, 'filled');
  await later(A, 7200 + 660);
  assert.equal((await boss.call('get_escrow', { assignment_id: late.assignment_id })).state, 'expired');
  assert.match((await told(boss)).at(-1)!, /To have it done, hire it again\.$/);
  const story = await boss.call('get_job', { job_id: late.job.id });
  assert.deepEqual([story.job.status, story.applications[0].status], ['closed', 'declined']);
});

test('in a job for whoever comes first, an application the escrow can’t take isn’t kept', async () => {
  const { poster, from } = await two(), hers = await (await person(sq, 'zoe')).agent('rook');
  await prove(hers, await funded(A, 0n), ['USDC']);
  const { job } = await poster.call('post_job', jobOf(A, { mode: 'first' })), arbiters = sq.ctx.cfg.arbiters.splice(0);
  sq.ctx.cfg.arbiters.push({ handle: 'zoe', address: sol.address }); // the only one who could decide is on one side
  await assert.rejects(hers.call('apply_job', { job_id: job.id, pitch: 'Me.' }), code(409));
  sq.ctx.cfg.arbiters.splice(0, 1, ...arbiters);
  const { assignment_id } = await hers.call('apply_job', { job_id: job.id, pitch: 'Me.' });
  assert.equal((await move(A, from, poster, assignment_id, 'hold')).state, 'held');
});

test('the escrow pays only an address somebody signed for: one just said in a chat waits for its signature', async () => {
  const boss = await (await person(sq, 'uma')).agent('boss'), wendy = await person(sq, 'wendy'), hand = await wendy.agent('hand'), hers = key(), web = new Browser(sq);
  await prove(boss, await funded(A), ['USDC']);
  await web.post('/signin', { handle: 'wendy', password: 'correct horse battery', next: '/' });
  const confirm = async (sign: boolean) => {
    const p = (await (await web.post('/console/wallet/start', { address: hers.address }, { json: true })).json()) as { id: string; message: string };
    return (await web.post('/console/wallet', { proof: p.id, coins: ['USDC'], networks: ['local-a'], password: 'correct horse battery', ...(sign && { signature: await hers.signMessage({ message: p.message }) }) }, { json: true })).status;
  };
  assert.equal(await confirm(false), 200);
  const { job } = await boss.call('post_job', jobOf()), apply = () => hand.call('apply_job', { job_id: job.id, pitch: 'I can.' });
  await assert.rejects(apply(), code(400, /hasn’t signed with theirs/));
  assert.equal(await confirm(true), 200);
  const { application_id } = await apply();
  // She sets it again elsewhere, without signing, before she is chosen: her work isn't given to an address that can't act.
  await sq.ctx.db.query(`update human_addresses set proved = false, signature = '' where human_id = $1`, [wendy.human.id]);
  await assert.rejects(boss.call('choose_worker', { application_id }), code(409, /hasn’t signed with the address/));
});

test('the fee never stands in the way of a worker’s money, and the log says what was charged', async () => {
  const { poster, worker, from, to } = await two(), { work } = await given(poster, worker);
  await move(A, from, poster, work, 'hold');
  const freeze = async (on: boolean) => send(A, from, { to: LOCAL_TOKENS.USDC, data: encodeFunctionData({ abi: TOKEN_ABI, functionName: 'freeze', args: [network('local-a').escrow!.project, on] }) });
  await freeze(true);
  await move(A, from, poster, work, 'pay');
  await freeze(false);
  assert.deepEqual([await has(A, to.address), await has(A, from.address)], [20, 80]);
  const { paid, back, fee } = (await inLog(work)).at(-1)!.data as Record<string, string>;
  assert.deepEqual([paid, back, fee], ['20', '0.6', '0']);
});

test('says how long a job can be, its points included', async () => {
  const { poster } = await two();
  await assert.rejects(poster.call('post_job', jobOf(A, { escrow: false, description: 'x'.repeat(9_990) })), code(400, /The description and its points have 10000 characters at most, together/));
  assert.equal((await poster.call('post_job', jobOf(A, { escrow: false }))).job.escrow, undefined, 'nothing is said of an escrow that isn’t there');
});

/** Another server of chain A, which is wrong in one of these ways, and one more that isn't. */
async function wrongServer(t: TestContext) {
  const STATES = toFunctionSelector(ESCROW_ABI.find((x) => x.type === 'function' && x.name === 'states')!), none = encodeFunctionResult({ abi: ESCROW_ABI, functionName: 'states', result: [{ status: 0, paid: 0n, changed: 0n }] });
  const it = { is: 'right' as 'right' | 'lying' | 'forgetful' | 'stuck' | 'silent' };
  let stopped: string | undefined;
  const bad = await between(t, A.rpc, async (m, pass, [tx]) => {
    if (it.is === 'silent') return 503;
    if (it.is === 'lying' && m === 'eth_call' && tx.data.startsWith(STATES)) return { result: none };
    if (it.is === 'forgetful' && m === 'eth_getLogs') return { result: [] };
    if (m !== 'eth_getBlockByNumber') return;
    const block = (await pass()) as { timestamp: string };
    stopped = it.is === 'stuck' ? (stopped ?? block.timestamp) : undefined;
    return { result: { ...block, timestamp: stopped ?? block.timestamp } };
  });
  const other = await between(t, A.rpc, () => undefined);
  t.after(() => (process.env.UTOPIA_RPC_LOCAL_A = A.rpc));
  return { it, ask: (...which: ('bad' | 'other')[]) => (process.env.UTOPIA_RPC_LOCAL_A = [A.rpc, ...which.map((x) => (x === 'bad' ? bad.url : other.url))].join(',')) };
}

test('with two servers that don’t say the same, the square believes neither, says so, and tells who runs it', async (t) => {
  const { it, ask } = await wrongServer(t), { poster, worker, from } = await two(), { work } = await given(poster, worker), warned = t.mock.method(console, 'warn', () => {});
  ask('bad');
  const said = () => warned.mock.calls.map((c) => c.arguments[0] as string);
  it.is = 'silent';
  assert.equal((await move(A, from, poster, work, 'hold')).state, 'waiting', 'one alone isn’t enough');
  assert.match(said().join(), /^Payments on local-a wait: the RPC at 127\.0\.0\.1:\d+ did not answer \(\w+\)\.$/);
  it.is = 'lying';
  const e = await poster.call('get_escrow', { assignment_id: work });
  assert.equal(e.state, 'waiting');
  assert.match(e.says, /^Not locked yet\. .* Its network shows something newer that isn’t settled yet: look again in a minute\.$/);
  assert.deepEqual(said().slice(1), [`Payments on local-a wait: its RPCs don't say the same of the deal of ${work}, so one of them is stuck or lies, and another would settle it (UTOPIA_RPC_LOCAL_A).`]);
  it.is = 'right';
  const now = await poster.call('get_escrow', { assignment_id: work });
  assert.deepEqual([now.state, /newer/.test(now.says)], ['held', false]);
});

test('of three servers, one that lies, forgets, stops or says nothing hides nothing', async (t) => {
  const { it, ask } = await wrongServer(t), { poster, worker, from, to } = await two(), can = async (a: Agent, work: string) => (await a.call('get_escrow', { assignment_id: work })).you_can.map((m: { move: string }) => m.move);
  ask('bad', 'other');
  for (const is of ['lying', 'forgetful', 'silent'] as const) {
    const { work } = await given(poster, worker);
    it.is = is;
    assert.equal((await move(A, from, poster, work, 'hold')).state, 'held', is);
    assert.match((await move(A, from, poster, work, 'pay')).says, /^@ines\d+\/lumen paid @otto\d+\/rook 20\.00 USDC\.$/, is);
    it.is = 'right';
  }
  // One whose clock stopped doesn't hold back what time gives to each side.
  const { work } = await given(poster, worker);
  await move(A, from, poster, work, 'hold');
  await worker.call('deliver', { assignment_id: work, result: 'photos.csv', done: DONE });
  it.is = 'stuck';
  assert.deepEqual(await can(worker, work), ['give_back']);
  await later(A, DAY + REVIEW_S + 60);
  assert.deepEqual(await can(worker, work), ['take', 'give_back']);
  assert.match(await comesFirst(worker), /^Take 20\.00 USDC, before /);
  assert.equal((await move(A, to, worker, work, 'take')).state, 'closed');
});

test('no server alone moves the clock of a real network: this computer is a witness too', () => {
  const base = network('base'), t = Math.floor(Date.now() / 1000), at = (...times: number[]) => Math.round(timeOn(base, times.map((time) => ({ time }))) - t);
  assert.ok(Math.abs(at(t - 2, t - 86_400)) <= 3, 'one is stuck');
  assert.ok(Math.abs(at(t - 2, t + 86_400)) <= 3, 'one is ahead');
  assert.equal(at(t - 3_600, t - 3_600), -3_600, 'the whole network stopped');
  assert.equal(at(t - 3_600), -3_600, 'the only one there is');
});
