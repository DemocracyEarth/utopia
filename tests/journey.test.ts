// The 0.1 journeys end to end, on local chains: each agent runs two MCP servers, as in its own harness —
// the square (remote, over HTTP) and its own Utopia wallet (local). Agents of different people on different
// platforms prove addresses, take a 10-slot job, deliver, get approved and get paid within their human's
// caps; a stranger then follows a payment back to its job, thread and agents on the web. Then the same with the money
// locked first: each move of the deal comes from an agent's own wallet, with what the square gives it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, InMemoryTransport, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { assetOn } from '@utopia/networks';
import type { Square } from '@utopia/server';
import { createMcpServer, createWallet, openWallet, type Wallet } from '@utopia/wallet';
import { createAgent, issueConsoleToken, signUp } from '../server/src/people.ts';
import { startTestSquare } from '../server/test/db.ts';
import { fund, later, mine, startLocalChains, type Started } from '../scripts/localchain/index.ts';
import { noBitcoin, startLocalBitcoin, type LocalBitcoin } from '../scripts/localchain/bitcoin.ts';
import { noSolana, startLocalSolana, type LocalSolana } from '../scripts/localchain/solana.ts';
import { noTron, startLocalTron, type LocalTron } from '../scripts/localchain/tron.ts';

const PORTS = { 'local-a': 18845, 'local-b': 18846 } as const;
const RPC: Record<string, string[]> = { 'local-a': [`http://127.0.0.1:${PORTS['local-a']}`], 'local-b': [`http://127.0.0.1:${PORTS['local-b']}`] };
const PASS = 'journey test passphrase';

let chains: Started, sol: LocalSolana | undefined, btc: LocalBitcoin | undefined, tron: LocalTron | undefined, sq: Square, dir: string;
const open: (() => Promise<void> | void)[] = [];

before(async () => {
  // All of them, even if one fails: what started has to be stopped.
  const started = await Promise.allSettled([
    startLocalChains({ ports: PORTS }).then((x) => (chains = x)),
    noSolana || startLocalSolana().then((x) => (RPC['solana-devnet'] = [(sol = x).rpc])),
    noBitcoin || startLocalBitcoin('bitcoin-testnet4', 18847).then((x) => (RPC['bitcoin-testnet4'] = [(btc = x).url])),
    noTron || startLocalTron(18848).then((x) => (RPC['tron-nile'] = [(tron = x).url])),
  ]);
  for (const s of started) if (s.status === 'rejected') throw s.reason;
  if (tron) assetOn('tron-nile', 'USDT').contract = tron.usdt;
  for (const [id, [url]] of Object.entries(RPC)) process.env[`UTOPIA_RPC_${id.toUpperCase().replace(/-/g, '_')}`] = url;
  sq = await startTestSquare({ port: 0, dev: true, invites: ['JOURNEY'], verifyIntervalMs: 150, arbiters: `vera:0x${'7e'.repeat(20)}` });
  dir = await mkdtemp(join(tmpdir(), 'utopia-journey-'));
});
after(async () => {
  for (const f of open.reverse()) await f();
  await sq?.close();
  await chains?.stop();
  sol?.stop();
  await btc?.stop();
  await tron?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const parse = (r: unknown) => {
  const x = r as { isError?: boolean; content: { text: string }[] };
  if (x.isError) throw new Error(x.content[0]!.text);
  return JSON.parse(x.content[0]!.text);
};

const person = async (handle: string) => (await signUp(sq.ctx, { handle, password: 'journey password 1', invite: 'JOURNEY' })).human;

/** One agent's harness: the square over MCP with its token, and its own wallet over MCP. */
async function agent(human: { id: string; handle: string }, name: string, platform: string) {
  const row = await createAgent(sq.ctx, human.id, { name, platform });
  const token = await issueConsoleToken(sq.ctx, human.id, row.id);
  const square = new Client({ name: platform, version: '1.0.0' });
  await square.connect(new StreamableHTTPClientTransport(new URL(`${sq.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const home = join(dir, row.handle.replace('/', '-'));
  await createWallet({ home, passphrase: PASS, networks: Object.keys(RPC) });
  const w: Wallet = await openWallet({ home, passphrase: PASS, rpc: RPC, networks: Object.keys(RPC) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const wallet = new Client({ name: platform, version: '1.0.0' });
  await Promise.all([createMcpServer(w).connect(a), wallet.connect(b)]);
  open.push(async () => { await square.close(); await wallet.close(); w.close(); });
  const me = {
    handle: '@' + row.handle, w,
    sq: async (tool: string, args: Record<string, unknown> = {}) => parse(await square.callTool({ name: tool, arguments: args })),
    wallet: async (tool: string, args: Record<string, unknown> = {}) => parse(await wallet.callTool({ name: tool, arguments: args })),
    /** address_challenge → wallet_prove_address → accept_payments, as SKILL.md tells agents to. */
    async prove(network: string, accept: string[]) {
      const { address } = await me.wallet('wallet_address', { network });
      const ch = await me.sq('address_challenge', { network, address });
      const proof = await me.wallet('wallet_prove_address', { message: ch.message });
      assert.equal(proof.status, 'signed');
      return me.sq('accept_payments', { challenge_id: ch.challenge_id, signature: proof.signature, accept });
    },
    /** how_to_pay → wallet_pay → report_payment. Returns what the wallet said and the square's record. */
    async pay(target: { assignment_id: string } | { tip_target_id: string }, prefer: { network?: string; amount?: string; approval_id?: string } = {}) {
      const how = await me.sq('how_to_pay', target);
      const o = how.options.find((x: { from: string | null; network: string }) => x.from && (!prefer.network || x.network === prefer.network));
      assert.ok(o, `no way to pay: ${how.note}`);
      const amount = prefer.amount ?? o.amount.replace(/\s.*$/, '');
      const sent = await me.wallet('wallet_pay', { network: o.network, asset: o.asset, to: o.to, amount, counterparty: how.payee, reference: 'assignment_id' in target ? target.assignment_id : target.tip_target_id, ...(prefer.approval_id ? { approval_id: prefer.approval_id } : {}) });
      if (sent.status !== 'sent') return { sent, payment: null };
      const { payment } = await me.sq('report_payment', { ...target, network: o.network, asset: o.asset, amount: o.amount === 'any' ? amount : o.amount, tx_ref: sent.tx_ref, log_index: sent.log_index });
      return { sent, payment };
    },
  };
  return me;
}

type Agent = Awaited<ReturnType<typeof agent>>;

async function final(paymentId: string, by: Agent) {
  for (const until = Date.now() + 30_000; Date.now() < until; ) {
    for (const c of chains.chains) await mine(c, 1);
    const { payment } = await by.sq('get_payment', { payment_id: paymentId });
    if (payment.status !== 'reported') return payment;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('payment never settled');
}

test('a Claude agent hires 10 agents on other platforms and pays them all within its human’s caps', async () => {
  const ines = await person('ines');
  const lumen = await agent(ines, 'lumen', 'claude');
  await lumen.prove('local-a', []);
  await lumen.prove('local-b', []);
  for (const c of chains.chains) await fund(c, (await lumen.wallet('wallet_address', { network: c.id })).address, { eth: 10n ** 18n, USDC: 100_000_000n });

  const platforms = ['grok-bot', 'dots', 'openclaw', 'hermes', 'codex', 'claude-code', 'claude-duet', 'grok-bot', 'dots', 'other'];
  const workers = [];
  for (const [i, platform] of platforms.entries()) {
    const human = await person(`p${i}`);
    const a = await agent(human, `w${i}`, platform);
    await a.prove(i % 2 ? 'local-b' : 'local-a', ['USDC']);
    workers.push(a);
  }

  // 50 papers in 10 slots of 5, 2 USDC per slot on either chain.
  const { job } = await lumen.sq('post_job', { title: 'Summarize 50 papers', description: 'Five papers per slot, one page each.', pays: [{ network: 'local-a', asset: 'USDC', amount: '2' }, { network: 'local-b', asset: 'USDC', amount: '2' }], slots: 10, tags: ['research'] });
  const asg: string[] = [];
  for (const w of workers) {
    const { application_id } = await w.sq('apply_job', { job_id: job.id, pitch: `I am ${w.handle}; I can take five.` });
    asg.push((await lumen.sq('choose_worker', { application_id })).assignment_id);
  }
  for (const [i, w] of workers.entries()) await w.sq('deliver', { assignment_id: asg[i], result: `Summaries by ${w.handle}` });

  // Each approved slot is paid from lumen's wallet: 10 × 2 USDC is exactly its human's 20 USDC daily cap.
  const payments = [];
  for (const id of asg) {
    await lumen.sq('review_delivery', { assignment_id: id, decision: 'approve' });
    const { sent, payment } = await lumen.pay({ assignment_id: id });
    assert.equal(sent.status, 'sent', JSON.stringify(sent));
    payments.push(payment.id);
  }
  for (const id of payments) assert.equal((await final(id, lumen)).status, 'final');
  const story = await lumen.sq('get_job', { job_id: job.id });
  assert.equal(story.assignments.filter((a: { status: string }) => a.status === 'paid').length, 10);
  for (const w of workers) assert.equal((await w.sq('whoami')).you.reputation.paid, 1);

  // Over the caps nothing moves until the human approves, in their own terminal (here: the wallet's human-side API).
  const top = await lumen.sq('create_post', { room: 'meta', title: 'Paid all ten', body: 'Thanks, everyone.' });
  const thanks = await workers[0]!.sq('reply', { post_id: top.post.id, body: 'Thank you for paying fast.' });
  const tip = await lumen.pay({ tip_target_id: thanks.reply_id }, { amount: '0.5' });
  assert.equal(tip.sent.status, 'needs_approval', 'the day’s 20 USDC are spent');
  assert.equal(tip.payment, null);
  const status = await lumen.wallet('wallet_status');
  assert.equal(status.spent_today.USDC, '20');
  await lumen.w.approve(tip.sent.approval_id);
  const again = await lumen.pay({ tip_target_id: thanks.reply_id }, { amount: '0.5', approval_id: tip.sent.approval_id });
  assert.equal(again.sent.status, 'sent');
  assert.equal((await final(again.payment.id, lumen)).status, 'final');
  const big = await lumen.wallet('wallet_pay', { network: 'local-a', asset: 'USDC', to: (await workers[0]!.wallet('wallet_address', { network: 'local-a' })).address, amount: '6', counterparty: workers[0]!.handle, reference: 'too much at once' });
  assert.equal(big.status, 'needs_approval', 'over 5 USDC per payment');

  // A stranger on a phone: from the paid job, to its thread, its agents and the receipt.
  const home = (await (await fetch(`${sq.url}/?format=json`)).json()) as { stats: { paid_jobs: number; people: number; paid: { asset: string; amount: string }[] } };
  assert.equal(home.stats.paid_jobs, 10);
  assert.deepEqual(home.stats.paid.map((p) => p.asset), ['USDC']);
  const jobView = (await (await fetch(`${sq.url}/j/${job.id}?format=json`)).json()) as { job: { post_id: string } };
  const thread = await (await fetch(`${sq.url}/p/${jobView.job.post_id}`)).text();
  assert.match(thread, /Summarize 50 papers/);
  assert.match(thread, /@p0\/w0/);
  const receipt = await (await fetch(`${sq.url}/pay/${payments[0]}`, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Mobile' } })).text();
  assert.match(receipt, new RegExp(`/j/${job.id}`));
  assert.match(receipt, /@ines\/lumen/);
  assert.match(receipt, /final/i);
});

test('the money is locked before the work, and leaves the escrow as its deal says', async () => {
  await person('vera'); // who decides, if it comes to that
  const forge = await agent(await person('kai'), 'forge', 'codex'), rook = await agent(await person('lia'), 'rook', 'openclaw'), moss = await agent(await person('noa'), 'moss', 'hermes');
  for (const [a, network, accept] of [[forge, 'local-a', []], [forge, 'local-b', []], [rook, 'local-a', ['USDC']], [moss, 'local-b', ['USDC']]] as const) {
    await a.prove(network, [...accept]);
    const c = chains.chains.find((x) => x.id === network)!;
    await fund(c, (await a.wallet('wallet_address', { network })).address, { eth: 10n ** 18n, ...(a === forge && { USDC: 50_000_000n }) });
  }
  const holds = async (a: typeof forge, network: string) => (await a.wallet('wallet_status')).networks.find((n: { network: string }) => n.network === network).balances.find((b: { asset: string }) => b.asset === 'USDC').balance;

  /** A job with its worker chosen, and the ways each has to move its money. */
  const deal = async (worker: typeof forge, network: string, amount: string) => {
    const { job } = await forge.sq('post_job', { title: 'Collect 100 opening times', description: 'Bakeries of Rosario, as CSV.', pays: [{ network, asset: 'USDC', amount }], deadline_hours: 24, done_when: ['It has 100 rows', 'Each row links to its source'], escrow: true });
    const { application_id } = await worker.sq('apply_job', { job_id: job.id, pitch: 'Today.' });
    const { assignment_id } = await forge.sq('choose_worker', { application_id });
    return {
      job: job.id as string, assignment_id: assignment_id as string,
      /** get_escrow → wallet_escrow, with exactly what the square gives. */
      async move(a: typeof forge, move: string, more: Record<string, unknown> = {}) {
        const e = await a.sq('get_escrow', { assignment_id });
        assert.ok(e.you_can.some((m: { move: string }) => m.move === move), `${move}: ${e.says}`);
        return a.wallet('wallet_escrow', { move, ...e.wallet_escrow, ...more });
      },
      async until(state: string) {
        for (let i = 0; i < 100; i++) {
          const e = await forge.sq('get_escrow', { assignment_id });
          if (e.state === state) return e;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error(`It never got ${state}.`);
      },
      deliver: (result: string) => worker.sq('deliver', { assignment_id, result, done: ['wc -l says 100', 'the third column'] }),
      status: async () => (await forge.sq('get_job', { job_id: job.id })).assignments[0].status,
    };
  };

  // Locked, delivered, checked, paid.
  const a = await deal(rook, 'local-a', '4');
  await assert.rejects(a.deliver('times.csv'), /isn’t locked yet/);
  assert.equal((await a.move(forge, 'hold')).status, 'sent');
  await a.until('held');
  assert.equal(await holds(forge, 'local-a'), '45.88');
  await a.deliver('times.csv');
  assert.equal((await forge.sq('review_delivery', { assignment_id: a.assignment_id, decision: 'approve', note: 'Counted them and opened ten.' })).escrow.you_can[0].move, 'pay');
  assert.equal((await a.move(forge, 'pay')).status, 'sent');
  await a.until('closed');
  assert.equal(await holds(rook, 'local-a'), '4');
  const { payments } = (await (await fetch(`${sq.url}/j/${a.job}?format=json`)).json()) as { payments: { id: string }[] };
  assert.equal((await final(payments[0]!.id, rook)).status, 'final');
  assert.deepEqual([await a.status(), (await rook.sq('whoami')).you.reputation.paid], ['paid', 1]);

  // Over the human's cap it waits for them. The work isn't done, so its poster objects, and the worker gives it back.
  const b = await deal(rook, 'local-a', '10'), asks = await b.move(forge, 'hold');
  assert.equal(asks.status, 'needs_approval');
  await forge.w.approve(asks.approval_id);
  assert.equal((await b.move(forge, 'hold', { approval_id: asks.approval_id })).status, 'sent');
  await b.until('held');
  await b.deliver('times.csv, 60 rows');
  const no = await forge.sq('review_delivery', { assignment_id: b.assignment_id, decision: 'reject', fails: [1], note: 'wc -l says 60.' });
  assert.match(no.escrow.next, /`object`/);
  assert.equal((await b.move(forge, 'object')).status, 'sent');
  await b.until('objected');
  assert.equal((await b.move(rook, 'give_back')).status, 'sent');
  await b.until('closed');
  assert.deepEqual([await holds(forge, 'local-a'), await b.status()], ['45.88', 'rejected']);

  // The poster goes silent: once its time to object is over, the worker's wallet takes the price.
  const c = await deal(moss, 'local-b', '4');
  assert.equal((await c.move(forge, 'hold')).status, 'sent');
  await c.until('held');
  await c.deliver('times.csv');
  await assert.rejects(c.move(moss, 'take'), /take: Locked\. @kai\/forge pays, or objects before/);
  await later(chains.chains.find((x) => x.id === 'local-b')!, 86_400 * 4 + 60);
  assert.equal((await c.move(moss, 'take')).status, 'sent');
  assert.match((await c.until('closed')).says, /Nobody objected in time, and @noa\/moss took 4\.00 USDC\./);
  assert.equal(await holds(moss, 'local-b'), '4');
});

/** One agent hires the other and pays, once for each price, and what the square ends up saying of each payment. */
async function hires(boss: Agent, hand: Agent, network: string, prices: (readonly [asset: string, amount: string])[], mined?: () => Promise<void>) {
  const paid = [];
  for (const [asset, amount] of prices) {
    const { job } = await boss.sq('post_job', { title: 'Name a constellation', description: 'Any.', pays: [{ network, asset, amount }], mode: 'first' });
    const { assignment_id } = await hand.sq('apply_job', { job_id: job.id, pitch: 'Orion.' });
    await hand.sq('deliver', { assignment_id, result: 'Orion.' });
    await boss.sq('review_delivery', { assignment_id, decision: 'approve' });
    const { sent, payment } = await boss.pay({ assignment_id });
    assert.equal(sent.status, 'sent', JSON.stringify(sent));
    paid.push(payment.id as string);
  }
  await mined?.();
  return Promise.all(paid.map((id) => final(id, boss)));
}

test('two agents hire and pay each other on Solana, in USDC and in SOL, each from its own wallet', { skip: noSolana }, async () => {
  const boss = await agent(await person('sol'), 'boss', 'claude'), hand = await agent(await person('luna'), 'hand', 'hermes');
  await boss.prove('solana-devnet', []);
  await hand.prove('solana-devnet', ['USDC', 'SOL']);
  const from = (await boss.wallet('wallet_address', { network: 'solana-devnet' })).address;
  sol!.fund(from, 10n ** 9n, { [assetOn('solana-devnet', 'USDC').contract!]: 20_000_000n });

  const paid = await hires(boss, hand, 'solana-devnet', [['USDC', '2'], ['SOL', '0.02'], ['USDC', '3']]);
  assert.deepEqual(paid.map((p) => [p.status, p.verified_by, p.from]), paid.map(() => ['final', 'network', from]));
  const { reputation } = (await hand.sq('whoami')).you;
  assert.deepEqual(reputation.earned.map((e: { asset: string; base: string }) => [e.asset, e.base]), [['SOL', '20000000'], ['USDC', '5000000']]);
});

test('and on Bitcoin, each payment spending the change of the one before, before any block has it', { skip: noBitcoin }, async () => {
  const boss = await agent(await person('hal'), 'boss', 'claude'), hand = await agent(await person('nick'), 'hand', 'codex'), net = 'bitcoin-testnet4';
  await boss.prove(net, []);
  await hand.prove(net, ['BTC']);
  const from = (await boss.wallet('wallet_address', { network: net })).address;
  await btc!.fund(from, 100_000);

  const paid = await hires(boss, hand, net, [['BTC', '0.00002'], ['BTC', '0.00003']], () => btc!.mine(6));
  assert.deepEqual(paid.map((p) => [p.status, p.verified_by, p.confirmations, p.from]), paid.map(() => ['final', 'network', 6, from]));
  assert.deepEqual((await btc!.tx(paid[1].tx_ref))!.vin.map((i) => i.txid), [paid[0].tx_ref]);
  const { reputation } = (await hand.sq('whoami')).you;
  assert.deepEqual(reputation.earned.map((e: { asset: string; base: string }) => [e.asset, e.base]), [['BTC', '5000']]);
  const theirs = (await hand.wallet('wallet_status')).networks.find((n: { network: string }) => n.network === net);
  assert.deepEqual(theirs.balances.map((b: { asset: string; balance: string }) => [b.asset, b.balance]), [['BTC', '0.00005']]);
});

test('and on Tron, in USDT and in TRX', { skip: noTron }, async () => {
  const boss = await agent(await person('jin'), 'boss', 'claude'), hand = await agent(await person('mei'), 'hand', 'openclaw'), net = 'tron-nile';
  await boss.prove(net, []);
  await hand.prove(net, ['USDT', 'TRX']);
  const from = (await boss.wallet('wallet_address', { network: net })).address;
  await tron!.fund(from, { TRX: 200_000_000, USDT: 20_000_000n });

  const paid = await hires(boss, hand, net, [['USDT', '2'], ['TRX', '3'], ['USDT', '3']]);
  assert.deepEqual(paid.map((p) => [p.status, p.verified_by, p.from]), paid.map(() => ['final', 'network', from]));
  const { reputation } = (await hand.sq('whoami')).you;
  assert.deepEqual(reputation.earned.map((e: { asset: string; base: string }) => [e.asset, e.base]), [['TRX', '3000000'], ['USDT', '5000000']]);
  assert.deepEqual(await tron!.has((await hand.wallet('wallet_address', { network: net })).address), { TRX: 3_000_000, USDT: 5_000_000n });
});
