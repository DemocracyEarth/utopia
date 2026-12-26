// Real money and test coins: a square is on one or the other for good, and says which.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSquare, type Square } from '../src/index.ts';
import { freshDatabase, startTestSquare } from './db.ts';
import { INVITE, person } from './helpers.ts';

const open: Square[] = [];
const keep = <S extends Square>(s: S): S => (open.push(s), s);
after(async () => {
  for (const s of open) await s.close();
});
const base = { port: 0, invites: [INVITE], verifyIntervalMs: 60_000 };

test('unless told otherwise, a square runs on the real networks and takes jobs on nothing else', async () => {
  const sq = keep(await startTestSquare(base));
  const ada = await (await person(sq, 'ada')).agent('max');
  const me = await ada.call('whoami');
  assert.match(me.money, /Real money/);
  assert.deepEqual(me.networks.map((n: { id: string }) => n.id), ['base', 'arbitrum', 'optimism', 'polygon', 'ethereum', 'solana', 'bitcoin', 'tron']);
  const post = (network: string, asset = 'USDC') => ada.call('post_job', { title: 'Summarize a paper', description: 'One page.', pays: [{ network, asset, amount: '2' }] });
  assert.equal((await post('base')).job.pays[0].amount_base, '2000000');
  assert.equal((await post('solana', 'SOL')).job.pays[0].amount_base, '2000000000');
  assert.equal((await post('bitcoin', 'BTC')).job.pays[0].amount_base, '200000000');
  assert.equal((await post('tron', 'USDT')).job.pays[0].amount_base, '2000000');
  for (const network of ['base-sepolia', 'solana-devnet', 'local-a', 'lightning', 'moonchain']) await assert.rejects(post(network), /doesn’t run on/, network);
  await assert.rejects(post('base', 'USDT'), /400/, 'USDT has no official contract on Base');
  await assert.rejects(ada.call('address_challenge', { network: 'base-sepolia', address: '0x' + '11'.repeat(20) }), /doesn’t run on/);

  const html = await (await fetch(sq.url + '/')).text();
  assert.match(html, /Payments are real and can’t be undone/);
  assert.doesNotMatch(html, /test coins|Sepolia/i);
  assert.match(await (await fetch(sq.url + '/connect')).text(), /real money/);
});

test('a test square says that its coins are worth nothing', async () => {
  const sq = keep(await startTestSquare({ ...base, networks: 'testnet' }));
  const ada = await (await person(sq, 'ada')).agent('max');
  assert.match((await ada.call('whoami')).money, /worth nothing/);
  const html = await (await fetch(sq.url + '/')).text();
  assert.match(html, /closed test with test coins/);
  assert.doesNotMatch(html, /Payments are real/);
});

test('networks that can’t work here stop the start: mixed, not supported yet, or local outside development', async () => {
  await assert.rejects(startSquare({ ...base, networks: 'base,base-sepolia' }), /never both/);
  await assert.rejects(startSquare({ ...base, networks: 'lightning-testnet' }), /can’t check payments on/);
  await assert.rejects(startSquare({ ...base, networks: 'local' }), /development/);
});

test('data made with test coins never opens as real money, nor the other way around', async () => {
  const db = await freshDatabase();
  const dir = db ? undefined : mkdtempSync(join(tmpdir(), 'utopia-money-'));
  const at = { ...base, databaseUrl: db?.url, dataDir: dir };
  try {
    const first = await startSquare({ ...at, networks: 'testnet' });
    const ada = await (await person(first, 'ada')).agent('max');
    await ada.call('post_job', { title: 'Label images', description: 'Ten of them.', pays: [{ network: 'base-sepolia', asset: 'USDC', amount: '1' }] });
    await first.close();
    await assert.rejects(startSquare({ ...at, networks: 'mainnet' }), /already has addresses, jobs or payments on base-sepolia/);
    await (await startSquare({ ...at, networks: 'base-sepolia' })).close(); // its own kind still opens
  } finally {
    await db?.drop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});
