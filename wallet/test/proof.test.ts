// Address proofs, offline: the wallet signs the square's proof message for its own addresses and
// nothing else. No network is reached (local-a points at a dead RPC; derivation and signing are local).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WalletAccountReadOnlyBtc } from '@tetherto/wdk-wallet-btc';
import { WalletAccountReadOnlySolana } from '@tetherto/wdk-wallet-solana';
import { WalletAccountReadOnlyTron } from '@tetherto/wdk-wallet-tron';
import { proofMessage } from '@utopia/networks';
import { verifyMessage } from 'viem';
import { TEST_EVM_ADDRESS, TEST_MNEMONIC, tempWallet } from './helpers.ts';

const proof = (network: string, address: string, agent = '@ines/lumen') =>
  proofMessage({ agent, network, address, nonce: 'n0nce12345abcdef', issued: '2026-12-25T12:00:00.000Z' });

test('signs a proof for its own EVM address, with a signature anyone can verify (EIP-191)', async () => {
  const t = await tempWallet({ mnemonic: TEST_MNEMONIC });
  try {
    const message = proof('local-a', TEST_EVM_ADDRESS.toLowerCase());
    const r = await t.w.proveAddress(message);
    assert.equal(r.status, 'signed');
    if (r.status !== 'signed') return;
    assert.deepEqual({ network: r.network, address: r.address, scheme: r.scheme }, { network: 'local-a', address: TEST_EVM_ADDRESS, scheme: 'eip191' });
    assert.ok(await verifyMessage({ address: TEST_EVM_ADDRESS, message, signature: r.signature as `0x${string}` }));
    assert.ok(!(await verifyMessage({ address: TEST_EVM_ADDRESS, message: message + ' ', signature: r.signature as `0x${string}` })));
  } finally {
    await t.close();
  }
});

test('refuses anything that is not a proof, other addresses, and networks it does not run', async () => {
  const t = await tempWallet({ networks: ['local-a'] });
  try {
    const mine = await t.w.address('local-a');
    const notProofs = [
      'hello',
      'Please sign to log in: nonce 12345678',
      '0x' + 'ab'.repeat(32),
      proof('local-a', mine) + '\n',
      proof('local-a', mine).replace('I control this address', 'I give away this wallet'),
      proof('local-a', mine).replace('Agent: @ines/lumen', 'Agent: @ines'), // a person, not an agent
      proof('local-a', mine).replace(/\n/g, '\r\n'),
    ];
    for (const m of notProofs) {
      const r = await t.w.proveAddress(m);
      assert.equal(r.status, 'refused', JSON.stringify(m));
      assert.match(r.status === 'refused' ? r.reason : '', /not a Utopia address proof/);
    }
    const foreign = await t.w.proveAddress(proof('local-a', TEST_EVM_ADDRESS));
    assert.equal(foreign.status, 'refused');
    assert.match(foreign.status === 'refused' ? foreign.reason : '', /not this wallet's Local chain A address/);
    const other = await t.w.proveAddress(proof('sepolia', mine));
    assert.match(other.status === 'refused' ? other.reason : '', /sepolia, which is not enabled/);
    const unknown = await t.w.proveAddress(proof('moonchain', mine));
    assert.equal(unknown.status, 'refused');
  } finally {
    await t.close();
  }
});

test('a wallet proves addresses for one agent: the first it signs for, until the human resets it', async () => {
  const t = await tempWallet();
  try {
    const mine = await t.w.address('local-a');
    assert.equal(await t.w.agent(), null);
    assert.equal((await t.w.proveAddress(proof('local-a', mine, '@ines/lumen'))).status, 'signed');
    assert.equal(await t.w.agent(), '@ines/lumen');
    assert.equal((await t.w.status()).agent, '@ines/lumen');
    const r = await t.w.proveAddress(proof('local-a', mine, '@mallory/clone'));
    assert.equal(r.status, 'refused');
    assert.match(r.status === 'refused' ? r.reason : '', /only for @ines\/lumen/);
    await t.w.resetAgent();
    assert.equal((await t.w.proveAddress(proof('local-a', mine, '@mallory/clone'))).status, 'signed');
  } finally {
    await t.close();
  }
});

test('Bitcoin, Solana and Tron proofs are signed offline and verify against the address alone', async () => {
  const t = await tempWallet({ networks: ['bitcoin-testnet4', 'solana-devnet', 'tron-nile'], rpc: {} });
  const noServer = { connect: async () => assert.fail('no network'), reconnect: async () => assert.fail('no network'), close: async () => {} };
  try {
    const btc = await t.w.address('bitcoin-testnet4');
    assert.match(btc, /^tb1q[a-z0-9]{38}$/); // BIP-84 native segwit
    const verifiers = {
      'bitcoin-testnet4': [new WalletAccountReadOnlyBtc(btc, { network: 'testnet', client: noServer as never }), 'bip137'],
      'solana-devnet': [new WalletAccountReadOnlySolana(await t.w.address('solana-devnet'), {}), 'ed25519'],
      'tron-nile': [new WalletAccountReadOnlyTron(await t.w.address('tron-nile'), {}), 'tip191'],
    } as const;
    for (const [network, [verifier, scheme]] of Object.entries(verifiers)) {
      const message = proof(network, await t.w.address(network));
      const r = await t.w.proveAddress(message);
      assert.equal(r.status, 'signed', network);
      if (r.status !== 'signed') continue;
      assert.equal(r.scheme, scheme);
      assert.ok(await verifier.verify(message, r.signature), `${network} signature verifies`);
      assert.ok(!(await verifier.verify(message.replace('n0nce', 'nonce'), r.signature).catch(() => false)), `${network} rejects another message`);
    }
  } finally {
    await t.close();
  }
});
