// How a wallet in the browser signs, and what a person hears when it doesn't.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { WalletFamily } from '../src/types.ts';
import { briefly, evm, whyNot } from '../src/wallet.tsx';

const CHAIN = { chainId: '0x2105', chainName: 'Base' }, proof = { id: 'p', family: 'evm', address: '0xabc', message: 'Chain ID: 8453', said_by: null, chain: CHAIN };
const refuse = (code: number, message = 'no') => Object.assign(new Error(message), { code });

/** A wallet on Ethereum that, as Phantom does, won't sign for a network it isn't on. */
function phantom(knows = true, moves: () => void = () => {}) {
  const asked: string[] = [];
  let on = '0x1', has = knows;
  return { asked, async request({ method }: { method: string }) {
    asked.push(method);
    if (method === 'eth_requestAccounts') return ['0xabc'];
    if (method === 'wallet_addEthereumChain') return void (has = true);
    if (method === 'wallet_switchEthereumChain') { moves(); if (!has) throw refuse(4902); return void (on = CHAIN.chainId); }
    if (on !== CHAIN.chainId) throw refuse(-32603, 'chain ID does not match');
    return '0xsigned';
  } };
}
const sign = (p: ReturnType<typeof phantom>) => evm('k', 'Phantom', undefined, p).sign(async () => proof);

test('the wallet moves to the network the message names before it signs, adding it if it is new', async () => {
  const p = phantom(), q = phantom(false);
  assert.equal((await sign(p))!.signature, '0xsigned');
  assert.deepEqual(p.asked, ['eth_requestAccounts', 'wallet_switchEthereumChain', 'personal_sign']);
  assert.equal((await sign(q))!.signature, '0xsigned');
});

test('a person’s no to the network stops there; a wallet that can’t change is still asked to sign', async () => {
  const no = phantom(true, () => { throw refuse(4001); }), cant = phantom(true, () => { throw refuse(-32601); });
  await assert.rejects(sign(no), { code: 4001 });
  assert.ok(!no.asked.includes('personal_sign'));
  await assert.rejects(sign(cant), /does not match/);
  assert.ok(cant.asked.includes('personal_sign'));
});

test('a wallet that doesn’t sign is quoted, not blamed on its lock', () => {
  assert.match(whyNot(refuse(-32603, 'chain ID does not match')), /It says: “chain ID does not match”/);
  assert.match(whyNot(refuse(4001)), /You cancelled/);
  assert.match(whyNot('User rejected'), /You cancelled/);
  assert.match(whyNot(undefined), /Unlock it/);
  assert.ok(whyNot(new Error('x'.repeat(900))).length < 260);
});

test('the buttons of one wallet say which networks each is for', () => {
  const f = (...names: string[]) => ({ networks: names.map((name) => ({ name })) }) as unknown as WalletFamily;
  assert.deepEqual([f('Bitcoin'), f('Base', 'Tron'), f('Base', 'Polygon', 'Ethereum')].map((f) => briefly(f)), ['Bitcoin', 'Base and Tron', 'Base and 2 more']);
});
