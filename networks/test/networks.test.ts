// The registry: which networks a square or a wallet may run on, and that real and test money never mix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetOn, findNetwork, isReal, NETWORKS, pickNetworks, toBase, UnknownError } from '../src/index.ts';

const ids = (spec: string) => pickNetworks(spec).map((n) => n.id);

test('groups and ids choose networks: the real ones, the test ones, or a list', () => {
  assert.deepEqual(ids('mainnet'), ['base', 'arbitrum', 'optimism', 'polygon', 'ethereum', 'solana', 'bitcoin', 'tron']);
  assert.ok(isReal(pickNetworks('mainnet')));
  assert.deepEqual(ids(' base, arbitrum ,base'), ['base', 'arbitrum']);
  assert.deepEqual(ids('local'), ['local-a', 'local-b']);
  assert.ok(ids('local,testnet').includes('base-sepolia'));
  assert.ok(!isReal(pickNetworks('local,testnet')));
});

test('real and test networks never mix, and what isn’t supported is refused by name', () => {
  assert.throws(() => pickNetworks('base,base-sepolia'), /never both/);
  assert.throws(() => pickNetworks('mainnet,local'), /never both/);
  assert.throws(() => pickNetworks('moonchain'), (e: Error) => e instanceof UnknownError && /Unknown network: moonchain/.test(e.message));
  assert.throws(() => pickNetworks('lightning'), /Lightning isn’t supported yet/);
  assert.throws(() => pickNetworks(' , '), /No network/);
});

test('every real network has providers from different operators, two at least, a fee limit and official contracts', () => {
  const of = { evm: ['USDC', { kind: 'tag', tag: 'finalized' }], solana: ['USDC', { kind: 'commitment', level: 'finalized' }], bitcoin: ['BTC', { kind: 'confirmations', n: 6 }], tron: ['USDT', { kind: 'commitment', level: 'solidified' }] } as const;
  for (const n of pickNetworks('mainnet')) {
    const hosts = n.rpc.map((u) => new URL(u));
    assert.ok(hosts.length >= 2, n.id);
    assert.equal(new Set(hosts.map((u) => u.hostname.split('.').slice(-2).join('.'))).size, hosts.length, n.id);
    assert.ok(hosts.every((u) => u.protocol === 'https:'), n.id);
    const [coin, finality] = of[n.family as keyof typeof of];
    assert.deepEqual(n.finality, finality, n.id);
    assert.ok(toBase(n.maxFee!, assetOn(n.id, n.feeAsset).decimals) > 0n, n.id);
    assert.ok(n.assets.some((a) => a.asset === coin), n.id);
  }
  // One chain id and one contract per network: a copied line would send money to the wrong place.
  const evm = NETWORKS.filter((n) => n.family === 'evm' && !n.local);
  assert.equal(new Set(evm.map((n) => n.chainId)).size, evm.length);
  const contracts = NETWORKS.filter((n) => !n.local).flatMap((n) => n.assets.flatMap((a) => (a.contract ? [a.contract.toLowerCase()] : [])));
  assert.equal(new Set(contracts).size, contracts.length);
  assert.equal(findNetwork('base')!.chainId, 8453);
});
