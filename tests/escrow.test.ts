// The escrow's rules on a local chain, over the very code Coinbase runs on Base: every way it can end, and everything it refuses.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, decodeErrorResult, http, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { LOCAL_TOKENS, network, NETWORKS } from '@utopia/networks';
import { ARBITRATION_S, dealId, ESCROW_ABI, holdToSign, infoOf, moveTx, paymentHash, readDeal, REVIEW_S, STATUS, totalOf, VAULT, VAULT_ABI, type Deal, type Move } from '@utopia/networks/escrow';
import { compile, contracts, forgeBin } from '../scripts/contracts.ts';
import { deployment, FEE_BPS, serve } from '../scripts/deploy-escrow.ts';
import { DEPLOYER_KEY, fund, later, startLocalChains, TOKEN_ABI, type LocalChain, type Started } from '../scripts/localchain/index.ts';

const n = network('local-a'), rules = n.escrow!, USDC = 1_000_000n, DAY = 86_400;
const anyone = privateKeyToAccount(DEPLOYER_KEY); // has test ETH, and no part in any deal
let s: Started, c: LocalChain, pub: ReturnType<typeof createPublicClient>;
let poster: PrivateKeyAccount, worker: PrivateKeyAccount, arbiter: PrivateKeyAccount;

before(async () => {
  s = await startLocalChains({ ports: { 'local-a': 19145, 'local-b': 19146 } });
  c = s.chains[0]!;
  pub = createPublicClient({ chain: c.chain, transport: http(c.rpc), cacheTime: 0 });
  [poster, worker, arbiter] = [0, 1, 2].map(() => privateKeyToAccount(generatePrivateKey())) as [PrivateKeyAccount, PrivateKeyAccount, PrivateKeyAccount];
  for (const a of [poster, worker, arbiter]) await fund(c, a.address, { eth: 10n ** 18n });
  await fund(c, poster.address, { USDC: 1_000n * USDC });
});
after(() => s?.stop());

const has = (a: string) => pub.readContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'balanceOf', args: [a as Address] }) as Promise<bigint>;
const clock = async () => Number((await pub.getBlock()).timestamp);
let works = 0;
const deal = async (d: Partial<Deal> = {}, now?: number): Promise<Deal> => ({
  poster: poster.address, worker: worker.address, arbiter: arbiter.address, token: LOCAL_TOKENS.USDC, price: String(20n * USDC),
  start: (now ??= await clock()) + DAY / 2, due: now + DAY, work: `0x${(++works).toString(16).padStart(64, '0')}`, ...d,
});
const sign = (d: Deal, by = poster) => by.signTypedData(holdToSign(n, d));

/** Makes a move, or throws the name of the error the contracts answer with. */
async function move(by: PrivateKeyAccount, d: Deal, what: Move, more: { signature?: string; amount?: bigint } = {}): Promise<void> {
  const tx = moveTx(n, d, what, more);
  try {
    await pub.call({ account: by, ...tx });
  } catch (e) {
    const data = (e as { walk(f: (x: unknown) => boolean): { data?: Hex } | null }).walk((x) => typeof (x as { data?: unknown }).data === 'string')?.data;
    let mine: { errorName: string } | undefined; // or else Coinbase's or the coin's, which are only told apart from ours
    try { mine = decodeErrorResult({ abi: ESCROW_ABI, data: data! }); } catch {}
    throw new Error(mine && mine.errorName !== 'Error' ? mine.errorName : `other: ${(e as Error).message.slice(0, 300)}`);
  }
  const hash = await createWalletClient({ account: by, chain: c.chain, transport: http(c.rpc) }).sendTransaction(tx);
  assert.equal((await pub.waitForTransactionReceipt({ hash, pollingInterval: 50 })).status, 'success');
}
const held = async (d: Partial<Deal> = {}): Promise<Deal> => {
  const it = await deal(d);
  await move(anyone, it, 'hold', { signature: await sign(it) });
  return it;
};
const state = async (d: Deal) => {
  const [x] = await pub.readContract({ address: rules.contract as Address, abi: ESCROW_ABI, functionName: 'states', args: [[dealId(d)]] });
  return `${STATUS[x!.status]} ${x!.paid / USDC}`;
};
/** What each one has after, less what they had before: the poster, the worker and the project. */
async function moved(run: () => Promise<unknown>): Promise<string> {
  const all = [poster.address, worker.address, rules.project], was = await Promise.all(all.map(has));
  await run();
  return (await Promise.all(all.map(has))).map((x, k) => Number(x - was[k]!) / 1e6).join(' ');
}

let forge = true;
try { execFileSync(forgeBin(), ['--version'], { stdio: 'ignore' }); } catch { forge = false; }

test('what is kept compiled is what the source gives', { skip: !forge && 'no forge here' }, () => {
  for (const x of contracts) assert.deepEqual(compile(x), JSON.parse(readFileSync(x.kept, 'utf8')), `${x.name}: run pnpm build:contracts`);
});

test('whatever anybody does, in any order, at any time and with any gas, each one gets what the rules say', { skip: !forge && 'no forge here' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'utopia-rules-')), root = fileURLToPath(new URL('../contracts', import.meta.url));
  try {
    execFileSync(forgeBin(), ['test', '--root', root, '--out', join(tmp, 'out'), '--cache-path', join(tmp, 'cache')], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, SEQS: '300' } });
  } catch (e) {
    assert.fail((e as { stdout: string }).stdout);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('whoever deploys it signs one transaction in their browser, and it can only go to the address its code gives', async () => {
  const fees = '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720', page = await serve(n, 0, c.rpc), ask = async (path: string) => (await fetch(page.url + path)).json() as Promise<{ address: Address; to: Address; data: Hex; there: boolean; enough: boolean; error?: string }>;
  try {
    const plan = () => ask(`/plan?fees=${fees}&from=${anyone.address}`), { address, to, data, there, enough } = await plan();
    assert.deepEqual([address, there, enough], [deployment(fees, FEE_BPS).address, false, true]);
    await createWalletClient({ account: anyone, chain: c.chain, transport: http(c.rpc) }).sendTransaction({ to, data });
    assert.deepEqual(await ask(`/wait?fees=${fees}`), {});
    assert.equal((await plan()).there, true);
    const read = (functionName: 'PROJECT' | 'FEE_BPS') => pub.readContract({ address, abi: ESCROW_ABI, functionName });
    assert.deepEqual([await read('PROJECT'), await read('FEE_BPS')], [fees, 300]);
    for (const wrong of ['', '0x12', '0x' + '0'.repeat(40), fees.replace('0xa0Ee', '0xa0EE')]) assert.match((await ask(`/plan?fees=${wrong}&from=${anyone.address}`)).error!, /isn’t an address/);
    assert.equal((await ask(`/plan?fees=${fees.toLowerCase()}&from=${worker.address}`)).address, address);
  } finally {
    page.close();
  }
  // So what the registry says of a real network is this code, with that fee for that project, or nothing at all.
  for (const { id, escrow: e } of NETWORKS.filter((x) => x.escrow && !x.local)) assert.equal(e!.contract, deployment(e!.project, e!.feeBps).address, id);
});

test('the square and the wallet see a deal exactly as the contracts do', async () => {
  const d = await deal({ price: '1234567' }), at = rules.contract as Address, arg = { ...d, price: BigInt(d.price) } as never;
  const read = (functionName: 'idOf' | 'infoOf') => pub.readContract({ address: at, abi: ESCROW_ABI, functionName, args: [arg] });
  assert.equal(await read('idOf'), dealId(d));
  assert.deepEqual(await read('infoOf'), infoOf(n, d));
  assert.equal(await pub.readContract({ address: VAULT, abi: VAULT_ABI, functionName: 'getHash', args: [infoOf(n, d)] }), paymentHash(n, infoOf(n, d)));
  assert.equal(await pub.readContract({ address: at, abi: ESCROW_ABI, functionName: 'FEE_BPS' }), rules.feeBps);
  assert.equal(await pub.readContract({ address: at, abi: ESCROW_ABI, functionName: 'PROJECT' }), rules.project);
  assert.equal(totalOf(rules, d), 1_271_604n); // 1.234567 and its 3%, down to the last unit
});

test('the poster locks the price and the fee with a signature, and pays', async () => {
  const d = await deal(), signature = await sign(d);
  assert.equal(await moved(() => move(anyone, d, 'hold', { signature })), '-20.6 0 0'); // the poster needs no ETH for this
  assert.equal(await state(d), 'held 0');
  assert.equal(await moved(() => move(poster, d, 'pay')), '0 20 0.6');
  assert.equal(await state(d), 'closed 20');
  for (const [by, what] of [[poster, 'pay'], [poster, 'object'], [worker, 'give_back'], [worker, 'take']] as const) await assert.rejects(move(by, d, what), /NotNow/);
  await assert.rejects(move(anyone, d, 'hold', { signature }), /NotNow/); // the same signature locks nothing again
});

test('if the poster says nothing for three days after the deadline, the worker takes the money', async () => {
  const d = await held();
  await assert.rejects(move(worker, d, 'take'), /NotNow/);
  await later(c, DAY + REVIEW_S - 60);
  await assert.rejects(move(worker, d, 'take'), /NotNow/);
  await later(c, 60);
  await assert.rejects(move(anyone, d, 'take'), /NotYours/);
  await assert.rejects(move(arbiter, d, 'take'), /NotYours/);
  await assert.rejects(move(poster, d, 'object'), /NotNow/); // too late to object
  assert.equal(await moved(() => move(worker, d, 'take')), '0 20 0.6');
});

test('if the poster objects, the arbiter says how much each one gets', async () => {
  const d = await held();
  await assert.rejects(move(arbiter, d, 'decide', { amount: 0n }), /NotNow/); // nobody asked them
  await assert.rejects(move(worker, d, 'object'), /NotYours/);
  await move(poster, d, 'object');
  assert.equal(await state(d), 'objected 0');
  for (const by of [poster, worker, anyone]) await assert.rejects(move(by, d, 'decide', { amount: 20n * USDC }), /NotYours/);
  await assert.rejects(move(arbiter, d, 'decide', { amount: 20n * USDC + 1n }), /BadDeal/);
  await later(c, DAY + REVIEW_S);
  await assert.rejects(move(worker, d, 'take'), /NotNow/); // not while it is in the arbiter's hands
  assert.equal(await moved(() => move(arbiter, d, 'decide', { amount: 12n * USDC })), '8.24 12 0.36');
  assert.equal(await state(d), 'closed 12');

  const none = await held(), all = await held(), dust = await held();
  for (const x of [none, all, dust]) await move(poster, x, 'object');
  assert.equal(await moved(() => move(arbiter, none, 'decide', { amount: 0n })), '20.6 0 0');
  assert.equal(await moved(() => move(arbiter, all, 'decide', { amount: 20n * USDC })), '0 20 0.6');
  assert.equal(await moved(() => move(arbiter, dust, 'decide', { amount: 1n })), '20.599999 0.000001 0');
});

test('either side can settle it at any time: the poster by paying, the worker by giving it back', async () => {
  const a = await held(), b = await held(), peace = await held();
  await assert.rejects(move(poster, a, 'give_back'), /NotYours/);
  assert.equal(await moved(() => move(worker, a, 'give_back')), '20.6 0 0');
  await move(poster, b, 'object');
  assert.equal(await moved(() => move(worker, b, 'give_back')), '20.6 0 0');
  await move(poster, peace, 'object');
  assert.equal(await moved(() => move(poster, peace, 'pay')), '0 20 0.6');
  await assert.rejects(move(arbiter, peace, 'decide', { amount: 0n }), /NotNow/);
});

test('if the arbiter says nothing for two weeks, the poster takes the money back without asking anyone', async () => {
  const d = await held();
  await move(poster, d, 'object');
  await later(c, DAY + REVIEW_S + ARBITRATION_S - 60);
  await assert.rejects(move(poster, d, 'reclaim'), /other/);
  await later(c, 60);
  await assert.rejects(move(worker, d, 'reclaim'), /other/);
  assert.equal(await moved(() => move(poster, d, 'reclaim')), '20.6 0 0');
  // And from then on nobody moves anything: there is nothing left there.
  await assert.rejects(move(arbiter, d, 'decide', { amount: 20n * USDC }), /other/);
  await assert.rejects(move(poster, d, 'pay'), /other/);
  await assert.rejects(move(worker, d, 'give_back'), /other/);
});

test('nobody goes unpaid because the coin froze an address that isn’t theirs', async () => {
  const freeze = async (who: string, on: boolean) => {
    const hash = await createWalletClient({ account: anyone, chain: c.chain, transport: http(c.rpc) }).writeContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'freeze', args: [who, on] });
    await pub.waitForTransactionReceipt({ hash, pollingInterval: 50 });
  };
  const paid = await held(), split = await held(), all = await held(), taken = await held();
  for (const x of [split, all]) await move(poster, x, 'object');
  await freeze(rules.project, true); // the same in every deal: without a way around it, no worker would ever be paid again
  assert.equal(await moved(() => move(poster, paid, 'pay')), '0.6 20 0'); // the fee goes back to whoever put it there
  assert.equal(await moved(() => move(arbiter, split, 'decide', { amount: 12n * USDC })), '8.6 12 0');
  assert.equal(await moved(() => move(arbiter, all, 'decide', { amount: 20n * USDC })), '0.6 20 0');
  await later(c, DAY + REVIEW_S);
  assert.equal(await moved(() => move(worker, taken, 'take')), '0.6 20 0');
  assert.equal(await state(taken), 'closed 20');
  // The poster's: the worker is paid all the same, and what was left waits for them at Coinbase's contract.
  const half = await held(), whole = await held(), none = await held();
  for (const x of [half, none]) await move(poster, x, 'object');
  await freeze(poster.address, true);
  assert.equal(await moved(() => move(poster, whole, 'pay')), '0 20 0');
  await freeze(rules.project, false);
  assert.equal(await moved(() => move(arbiter, half, 'decide', { amount: 12n * USDC })), '0 12 0.36');
  assert.deepEqual([await state(whole), await state(half)], ['closed 20', 'closed 12']);
  await assert.rejects(move(arbiter, none, 'decide', { amount: 0n }), /other/); // nothing would move, so nothing is settled
  await later(c, DAY + REVIEW_S + ARBITRATION_S);
  await assert.rejects(move(poster, half, 'reclaim'), /other/);
  await freeze(poster.address, false);
  for (const [x, left] of [[half, '8.24 0 0'], [whole, '0.6 0 0'], [none, '20.6 0 0']] as const) assert.equal(await moved(() => move(poster, x, 'reclaim')), left);
  // The worker's own address is another matter: nobody can be paid there, and it all goes back in time.
  const lost = await held();
  await freeze(worker.address, true);
  await assert.rejects(move(poster, lost, 'pay'), /other/);
  assert.equal(await state(lost), 'held 0');
  await later(c, DAY + REVIEW_S + ARBITRATION_S);
  assert.equal(await moved(() => move(poster, lost, 'reclaim')), '20.6 0 0');
  await freeze(worker.address, false);
});

test('a signature is good for one deal only, by whoever pays, while there is time to do the work', async () => {
  const d = await deal(), signature = await sign(d);
  for (const [what, changed] of Object.entries({
    worker: { worker: anyone.address }, arbiter: { arbiter: anyone.address }, price: { price: String(19n * USDC) }, start: { start: d.start + 1 }, due: { due: d.due + 1 }, work: { work: `0x${'ff'.repeat(32)}` },
  })) await assert.rejects(move(anyone, { ...d, ...changed }, 'hold', { signature }), /other/, what);
  await assert.rejects(move(anyone, d, 'hold', { signature: await sign(d, worker) }), /other/);
  for (const [what, bad] of Object.entries({
    'the arbiter pays': { arbiter: poster.address }, 'the arbiter gets paid': { arbiter: worker.address }, 'pays itself': { worker: poster.address },
    'no arbiter': { arbiter: `0x${'0'.repeat(40)}` }, 'no price': { price: '0' }, 'no time to work': { start: d.due + 1 },
  })) {
    const x = { ...d, ...bad };
    await assert.rejects(move(anyone, x, 'hold', { signature: await sign(x) }), /BadDeal/, what);
  }
  const rich = await deal({ price: String(5_000n * USDC) });
  await assert.rejects(move(anyone, rich, 'hold', { signature: await sign(rich) }), /other/); // more than the poster has
  await later(c, DAY / 2);
  await assert.rejects(move(anyone, d, 'hold', { signature }), /other/); // half of the time is gone: too late to lock it
  assert.equal(await state(d), 'none 0');
});

test('a deal someone hands over is read strictly', async () => {
  const d = await deal();
  assert.deepEqual(readDeal(JSON.parse(JSON.stringify(d))), d);
  assert.deepEqual(readDeal({ ...d, poster: d.poster.toLowerCase(), extra: 'ignored' }), d);
  assert.equal(readDeal({ ...d, worker: '0x90F79bf6EB2c4f870365E785982E1f101E93b907' }), null, 'a digit was copied wrong: the capitals no longer fit');
  for (const bad of [null, 'x', [], {}, { ...d, price: 20 }, { ...d, price: '-1' }, { ...d, price: '0x10' }, { ...d, due: '1' }, { ...d, due: 1.5 }, { ...d, start: undefined }, { ...d, start: d.due + 1 }, { ...d, work: '0x12' }, { ...d, token: 'USDC' }, { ...d, worker: undefined }])
    assert.equal(readDeal(bad), null, JSON.stringify(bad));
});
