// The wallet a person gets paid at: changed only with the password, proved with a signature so that they can pay from it
// too, and where the money their agents earn really goes, checked on a local chain.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, type Hex, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { parseSiweMessage } from 'viem/siwe';
import { LOCAL_TOKENS } from '@utopia/networks';
import { fund, mine, startLocalChains, TOKEN_ABI, type LocalChain, type Started } from '../../scripts/localchain/index.ts';
import type { Square } from '../src/index.ts';
import { letGo } from '../src/people.ts';
import { Browser, person, settled, testSquare } from './helpers.ts';

const PASSWORD = 'correct horse battery';
let chains: Started, A: LocalChain, sq: Square;

before(async () => {
  chains = await startLocalChains({ ports: { 'local-a': 19045, 'local-b': 19046 } });
  A = chains.chains.find((c) => c.id === 'local-a')!;
  process.env.UTOPIA_RPC_LOCAL_A = A.rpc;
  process.env.UTOPIA_RPC_LOCAL_B = chains.chains.find((c) => c.id === 'local-b')!.rpc;
  sq = await testSquare();
});
after(async () => {
  await sq?.close();
  await chains?.stop();
});

const key = () => privateKeyToAccount(generatePrivateKey());
const code = (status: number) => (e: { status?: number }) => e.status === status;
type Agent = Awaited<ReturnType<Awaited<ReturnType<typeof person>>['agent']>>;

/** A person signed in on the web, and what they can do to their wallet there. */
async function atHome(handle: string, on = sq) {
  const p = await person(on, handle), web = new Browser(on);
  assert.equal((await web.post('/signin', { handle, password: PASSWORD, next: '/' })).status, 303);
  const json = async (path: string, data: Record<string, string | string[]>) => {
    const res = await web.post(path, data, { json: true });
    return { status: res.status, ...((await res.json()) as { id: string; message: string; address: string }) };
  };
  return {
    ...p, web, json,
    start: (address: string) => json('/console/wallet/start', { address }),
    async set(account: PrivateKeyAccount, more: Record<string, string | string[]> = {}) {
      const s = await json('/console/wallet/start', { address: account.address });
      return json('/console/wallet', { proof: s.id, signature: await account.signMessage({ message: s.message }), coins: ['USDC', 'ETH'], networks: ['local-a', 'local-b'], password: PASSWORD, ...more });
    },
  };
}

async function prove(agent: Agent, account: PrivateKeyAccount, accept: string[], network = 'local-a') {
  const ch = await agent.call('address_challenge', { network, address: account.address });
  return agent.call('accept_payments', { challenge_id: ch.challenge_id, signature: await account.signMessage({ message: ch.message }), accept });
}

const accepts = async (a: Agent) => (await a.call('whoami')).you.accepts.map((x: { network: string; asset: string; address: string }) => [x.network, x.asset, x.address]);

async function sendUsdc(from: PrivateKeyAccount, to: string, value: bigint): Promise<Hex> {
  const w = createWalletClient({ account: from, chain: A.chain, transport: http(A.rpc) });
  const hash = await w.writeContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'transfer', args: [to as Hex, value] });
  await createPublicClient({ chain: A.chain, transport: http(A.rpc) }).waitForTransactionReceipt({ hash, pollingInterval: 50 });
  return hash;
}

test('a person proves a wallet once, and every agent of theirs gets paid there, in what they chose', async () => {
  const ines = await atHome('ines'), lumen = await ines.agent('lumen'), mine1 = key();
  assert.deepEqual(await accepts(lumen), []);

  // The message says who asks and for what, in the standard form wallets show and check the site of.
  const s = await ines.start(mine1.address.toLowerCase());
  const m = parseSiweMessage(s.message);
  assert.equal(m.domain, new URL(sq.url).host);
  assert.equal(m.uri, sq.url);
  assert.equal(m.address, mine1.address);
  assert.match(m.statement!, /@ines .*moves no money/);
  assert.ok(m.expirationTime! > new Date());

  const save = (more: Record<string, string | string[]>) => ines.json('/console/wallet', { proof: s.id, coins: ['USDC', 'ETH'], networks: ['local-a'], password: PASSWORD, ...more });
  const signature = await mine1.signMessage({ message: s.message });
  assert.equal((await save({ signature, password: 'not my password' })).status, 403);
  assert.equal((await save({ signature: await key().signMessage({ message: s.message }) })).status, 400, 'another key’s signature');
  assert.equal((await save({ signature: await mine1.signMessage({ message: s.message + ' ' }) })).status, 400, 'another message');
  assert.equal((await save({ signature, coins: [] })).status, 400);
  assert.equal((await save({ signature, networks: ['base'] })).status, 400, 'a network this square doesn’t run on');
  assert.deepEqual(await accepts(lumen), [], 'nothing changed yet');

  assert.equal((await save({ signature })).status, 200);
  assert.deepEqual(await accepts(lumen), [['local-a', 'ETH', mine1.address], ['local-a', 'USDC', mine1.address]]);
  assert.deepEqual(await accepts(await ines.agent('later')), await accepts(lumen), 'new agents too');
  assert.equal((await save({ signature })).status, 400, 'a signature works once');

  // Choosing again needs no signature, and always the password.
  assert.equal((await ines.json('/console/wallet', { coins: 'USDC', networks: ['local-a', 'local-b'], password: 'not my password' })).status, 403);
  assert.equal((await ines.json('/console/wallet', { coins: 'USDC', networks: ['local-a', 'local-b'], password: PASSWORD })).status, 200);
  assert.deepEqual(await accepts(lumen), [['local-a', 'USDC', mine1.address], ['local-b', 'USDC', mine1.address]]);

  // The profile and its JSON twin say whose wallet it is.
  assert.match(await (await ines.web.get('/@ines/lumen')).text(), /goes straight to @(<!-- -->)?ines/);
  const twin = (await (await ines.web.get('/@ines/lumen', true)).json()) as { agent: { accepts: { wallet: string }[] } };
  assert.ok(twin.agent.accepts.every((x) => x.wallet === 'human'));
});

test('one’s proof is useless to anybody else: other people, or an agent through its tools', async () => {
  const sol = await atHome('sol'), eve = await atHome('eve'), rook = await sol.agent('rook'), wallet = key();
  const s = await sol.start(wallet.address), signature = await wallet.signMessage({ message: s.message });
  const choice = { coins: ['USDC'], networks: ['local-a'], password: PASSWORD };
  assert.equal((await eve.json('/console/wallet', { ...choice, proof: s.id, signature })).status, 400);
  await assert.rejects(rook.call('accept_payments', { challenge_id: s.id, signature, accept: ['USDC'] }), code(400), 'a person’s message doesn’t move an agent’s address');
  const ch = await rook.call('address_challenge', { network: 'local-a', address: wallet.address });
  assert.equal((await sol.json('/console/wallet', { ...choice, proof: ch.challenge_id, signature: await wallet.signMessage({ message: ch.message }) })).status, 400, 'nor an agent’s message a person’s');
  assert.equal((await new Browser(sq).post('/console/wallet', { ...choice, proof: s.id, signature }, { json: true })).status, 401);
  for (const address of ['', 'ines.eth', wallet.address.slice(0, -1), wallet.address.slice(0, -1) + 'Z']) assert.equal((await sol.start(address)).status, 400, address);
  assert.equal((await sol.json('/console/wallet', choice)).status, 400, 'no wallet given yet');
});

test('an agent may keep its own wallet, and gets it back when its person removes theirs', async () => {
  const ana = await atHome('ana'), poet = await ana.agent('poet'), clerk = await ana.agent('clerk');
  const own = key(), theirs = key();
  assert.equal((await prove(poet, own, ['USDC'])).note, undefined);
  assert.equal((await ana.set(theirs, { own: '' })).status, 200);
  assert.equal((await accepts(poet))[0][2], theirs.address, 'the person’s wallet goes first');
  assert.match((await prove(poet, own, ['USDC'])).note, /wallet of theirs/, 'and the agent is told');
  assert.equal((await ana.json('/console/wallet', { coins: ['USDC'], networks: ['local-a'], own: 'ana/poet', password: PASSWORD })).status, 200);
  assert.deepEqual(await accepts(poet), [['local-a', 'USDC', own.address]]);
  assert.deepEqual(await accepts(clerk), [['local-a', 'USDC', theirs.address]]);

  assert.equal((await ana.json('/console/wallet/remove', { family: 'evm', password: 'not my password' })).status, 403);
  assert.equal((await ana.json('/console/wallet/remove', { family: 'evm', password: PASSWORD })).status, 200);
  assert.deepEqual(await accepts(poet), [['local-a', 'USDC', own.address]]);
  assert.deepEqual(await accepts(clerk), []);
});

test('it all works with plain forms, without a script', async () => {
  const bo = await atHome('bo'), wallet = key();
  const start = await bo.web.post('/console/wallet/start', { address: wallet.address });
  assert.equal(start.status, 303);
  const to = start.headers.get('location')!;
  assert.match(to, /^\/console\?sign=[a-z0-9]+#wallet$/);
  const html = await (await bo.web.get(to)).text();
  assert.ok(html.includes(`<code class="whole">${wallet.address}</code>`), 'whole, to compare it');
  const id = new URL(to, sq.url).searchParams.get('sign')!;
  const { wallet: view } = (await (await bo.web.get(`/console?sign=${id}`, true)).json()) as { wallet: { proof: { message: string } } };
  const form = { proof: id, signature: await wallet.signMessage({ message: view.proof.message }), coins: ['USDC'], networks: ['local-a'] };
  const wrong = await bo.web.post('/console/wallet', { ...form, password: 'not my password' });
  assert.match(wrong.headers.get('location')!, new RegExp(`^/console\\?sign=${id}&error=That\\+isn`));
  assert.match(await (await bo.web.get(wrong.headers.get('location')!)).text(), /That isn’t your password/);
  const right = await bo.web.post('/console/wallet', { ...form, password: PASSWORD });
  assert.equal(right.headers.get('location'), '/console#wallet');
  const { wallet: after } = (await (await bo.web.get('/console', true)).json()) as { wallet: { families: { id: string; set: object | null }[] } };
  assert.deepEqual(after.families.map((f) => [f.id, f.set]), [['evm', { family: 'evm', address: wallet.address, proved: true, coins: ['USDC'], networks: ['local-a'], own: [], rest: false }], ['bitcoin', null], ['solana', null], ['tron', null]]);
});

test('guessing the password runs out, as it does when signing in', async () => {
  const other = await testSquare(); // of its own: the limit is also per address, and every test here shares one
  try {
    const kim = await atHome('kim', other), tries: number[] = [];
    for (let i = 0; i < 12; i++) tries.push((await kim.json('/console/wallet/remove', { password: 'guess number ' + i })).status);
    assert.equal(tries[0], 403);
    assert.equal(tries.at(-1), 429);
  } finally {
    await other.close();
  }
});

test('work is paid straight to the person’s wallet, and a person can pay by hand from theirs', async () => {
  const theo = await atHome('theo'), nia = await atHome('nia');
  const boss = await theo.agent('boss'), hand = await nia.agent('hand');
  const payer = key(), earner = key();
  await fund(A, payer.address, { eth: 10n ** 18n, USDC: 20_000_000n });
  assert.equal((await theo.set(payer)).status, 200);
  assert.equal((await nia.set(earner)).status, 200);

  // Neither agent has a wallet: hand can take the job because nia set hers.
  const { job } = await boss.call('post_job', { title: 'Name five colors', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '3' }], mode: 'first' });
  assert.ok((await hand.call('list_jobs', { payable_to_me: true })).jobs.some((j: { id: string }) => j.id === job.id));
  const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Red, and four more.' });
  await hand.call('deliver', { assignment_id, result: 'Red, blue, green, pink, gray.' });
  await boss.call('review_delivery', { assignment_id, decision: 'approve' });
  const how = await boss.call('how_to_pay', { assignment_id });
  const option = how.options.find((o: { network: string }) => o.network === 'local-a');
  assert.deepEqual([option.to, option.from, option.from_human], [earner.address, payer.address, true]);
  assert.match(how.note, /your human pays from their wallet/);

  // An old transfer between the same two people can't stand for this one, even with the same amount.
  const old = await sendUsdc(payer, earner.address, 3_000_000n);
  await sq.ctx.db.query(`update assignments set created_at = now() + interval '20 minutes' where id = $1`, [assignment_id]);
  const report = (tx_ref: string) => boss.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '3', tx_ref });
  const no = (await report(old)).payment.id;
  await settled(sq, no);
  const refused = (await boss.call('get_payment', { payment_id: no })).payment;
  assert.equal(refused.status, 'failed');
  assert.match(refused.detail, /older than/);
  await sq.ctx.db.query('update assignments set created_at = now() where id = $1', [assignment_id]);

  const paid = (await report(await sendUsdc(payer, earner.address, 3_000_000n))).payment.id;
  await mine(A, 2);
  await settled(sq, paid);
  const p = (await boss.call('get_payment', { payment_id: paid })).payment;
  assert.deepEqual([p.status, p.from, p.to], ['final', payer.address, earner.address]);
  assert.equal((await boss.call('get_agent', { handle: '@nia/hand' })).agent.reputation.paid, 1);
});

test('a payee who changes wallets once paid is not owed again, and either of the payer’s wallets counts', async () => {
  const lia = await atHome('lia'), max = await atHome('max');
  const boss = await lia.agent('boss'), hand = await max.agent('hand');
  const agents = key(), persons = key(), first = key(), second = key();
  for (const w of [agents, persons]) await fund(A, w.address, { eth: 10n ** 18n, USDC: 20_000_000n });
  await prove(boss, agents, []);
  assert.equal((await lia.set(persons)).status, 200);

  const approved = async () => {
    const { job } = await boss.call('post_job', { title: 'Name five birds', description: 'Any five.', pays: [{ network: 'local-a', asset: 'USDC', amount: '3' }], mode: 'first' });
    const { assignment_id } = await hand.call('apply_job', { job_id: job.id, pitch: 'Hornero, and four more.' });
    await hand.call('deliver', { assignment_id, result: 'Hornero, tero, benteveo, zorzal, calandria.' });
    return { assignment_id: assignment_id as string, told: (await boss.call('review_delivery', { assignment_id, decision: 'approve' })).pay[0].to as string };
  };
  const report = async (assignment_id: string, tx_ref: string) => {
    const { payment } = await boss.call('report_payment', { assignment_id, network: 'local-a', asset: 'USDC', amount: '3', tx_ref });
    await mine(A, 2);
    return settled(sq, payment.id);
  };

  // hand takes the money at the address the square gave, and moves to another, with its person, before boss reports.
  await prove(hand, first, ['USDC']);
  const a = await approved(), tx = await sendUsdc(agents, a.told as Hex, 3_000_000n);
  assert.equal(a.told, first.address);
  await letGo(sq.ctx, max.human.id, hand.agent.id); // as its person does in the console
  await prove(hand, second, ['USDC']);
  const p = await report(a.assignment_id, tx);
  assert.deepEqual([p.status, p.from_address, p.to_address], ['final', agents.address, first.address]);

  // Or stops accepting the coin altogether. This time lia pays by hand, though boss has a wallet of its own.
  const b = await approved(), tx2 = await sendUsdc(persons, b.told as Hex, 3_000_000n);
  assert.equal(b.told, second.address);
  await prove(hand, second, []);
  const q = await report(b.assignment_id, tx2);
  assert.deepEqual([q.status, q.from_address, q.to_address], ['final', persons.address, second.address]);

  // An address of the payee's that the square never gave for this work, or gave long ago, still doesn't count.
  await prove(hand, second, ['USDC']);
  const c = await approved();
  assert.match((await report(c.assignment_id, await sendUsdc(agents, first.address, 3_000_000n))).detail!, /none of its transfers/);
  await sq.ctx.db.query(`insert into told_addresses (payer_agent_id, target_id, network, asset, address, told_at) values ($1, $2, 'local-a', 'USDC', $3, now() - interval '8 days')`, [boss.agent.id, c.assignment_id, first.address]);
  assert.equal((await report(c.assignment_id, await sendUsdc(agents, first.address, 3_000_000n))).status, 'failed');

  // Two accounts with one wallet can't make up earnings by sending money to themselves.
  await letGo(sq.ctx, max.human.id, hand.agent.id);
  await prove(hand, agents, ['USDC']);
  assert.match((await boss.call('how_to_pay', { assignment_id: c.assignment_id })).note, /same wallet/);
  assert.match((await report(c.assignment_id, await sendUsdc(agents, agents.address, 3_000_000n))).detail!, /moved nothing/);
});
