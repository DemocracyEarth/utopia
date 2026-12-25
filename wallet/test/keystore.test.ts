import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_CAPS, createWallet, openWallet, pickNetworks } from '../src/index.ts';
import { PASS, TEST_EVM_ADDRESS, TEST_MNEMONIC, tempHome, tempWallet } from './helpers.ts';

test('a wallet round-trips through its encrypted keystore, in owner-only files', async () => {
  const t = await tempHome();
  try {
    const { mnemonic } = await createWallet({ home: t.home, passphrase: PASS, mnemonic: `  ${TEST_MNEMONIC.toUpperCase()} ` });
    assert.equal(mnemonic, TEST_MNEMONIC);
    assert.equal((await stat(t.home)).mode & 0o777, 0o700);
    for (const f of ['keystore.json', 'caps.json', 'meta.json']) assert.equal((await stat(join(t.home, f))).mode & 0o777, 0o600, f);

    const keystore = await readFile(join(t.home, 'keystore.json'), 'utf8');
    assert.ok(!keystore.includes(TEST_MNEMONIC) && !keystore.includes(PASS));
    const box = JSON.parse(keystore).box;
    assert.equal(box.scryptN, 2 ** 17);
    assert.match(box.ciphertext, /^[0-9a-f]+$/);

    const w = await openWallet({ home: t.home, passphrase: PASS, networks: ['local-a', 'local-b'] });
    try {
      // BIP-44 m/44'/60'/0'/0/0, the same address on every EVM network.
      assert.equal(await w.address('local-a'), TEST_EVM_ADDRESS);
      assert.equal(await w.address('local-b'), TEST_EVM_ADDRESS);
    } finally {
      w.close();
    }
  } finally {
    await t.cleanup();
  }
});

test('the wrong passphrase opens nothing, and the error gives nothing away', async () => {
  const t = await tempHome();
  try {
    await createWallet({ home: t.home, passphrase: PASS, mnemonic: TEST_MNEMONIC });
    await assert.rejects(openWallet({ home: t.home, passphrase: 'not the passphrase' }), (e: Error) => {
      assert.match(e.message, /Wrong passphrase/);
      assert.ok(!e.message.includes(PASS) && !e.message.includes('junk'));
      return true;
    });
    await assert.rejects(openWallet({ home: join(t.home, 'nowhere'), passphrase: PASS }), /no wallet/);
  } finally {
    await t.cleanup();
  }
});

test('createWallet refuses to overwrite a wallet, a short passphrase and an invalid seed', async () => {
  const t = await tempHome();
  try {
    await assert.rejects(createWallet({ home: t.home, passphrase: 'short' }), /at least 8/);
    await assert.rejects(createWallet({ home: t.home, passphrase: PASS, mnemonic: 'apple banana cherry' }), /not a valid BIP-39/);
    await createWallet({ home: t.home, passphrase: PASS });
    await assert.rejects(createWallet({ home: t.home, passphrase: PASS }), /already exists/);
  } finally {
    await t.cleanup();
  }
});

test('a new wallet gets a fresh 12-word seed, the default caps, and a reminder to back it up', async () => {
  const a = await tempWallet();
  const b = await tempWallet();
  try {
    assert.equal(a.mnemonic.split(' ').length, 12);
    assert.notEqual(a.mnemonic, b.mnemonic);
    assert.notEqual(await a.w.address('local-a'), await b.w.address('local-a'));
    assert.deepEqual(await a.w.caps(), { caps: DEFAULT_CAPS, valid: true });
    const s = await a.w.status();
    assert.ok(s.warnings.some((x) => x.includes('utopia-wallet backup')));
    await a.w.markBackedUp();
    assert.ok(!(await a.w.status()).warnings.some((x) => x.includes('backup')));
  } finally {
    await a.close();
    await b.close();
  }
});

test('mainnets and unknown networks cannot be enabled', async () => {
  const t = await tempHome();
  try {
    await createWallet({ home: t.home, passphrase: PASS });
    await assert.rejects(openWallet({ home: t.home, passphrase: PASS, networks: ['base'] }), /disabled/);
    await assert.rejects(openWallet({ home: t.home, passphrase: PASS, networks: ['moonchain'] }), /Unknown network/);
    // By default: the enabled testnets except Lightning (Spark needs its operators even for an address), plus networks given an RPC.
    const ids = pickNetworks({}, {}).map((n) => n.id);
    assert.ok(['base-sepolia', 'arbitrum-sepolia', 'bitcoin-testnet4', 'solana-devnet', 'tron-nile'].every((id) => ids.includes(id)));
    assert.ok(!ids.includes('local-a') && !ids.includes('lightning-testnet') && !ids.includes('base'));
    assert.ok(pickNetworks({ rpc: { 'local-a': ['http://127.0.0.1:8545'] } }, {}).some((n) => n.id === 'local-a'));
    assert.deepEqual(pickNetworks({}, { UTOPIA_WALLET_NETWORKS: 'local-b, sepolia' }).map((n) => n.id), ['local-b', 'sepolia']);
  } finally {
    await t.cleanup();
  }
});
