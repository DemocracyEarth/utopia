import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_CAPS, createWallet, openWallet, pickNetworks, type Wallet } from '../src/index.ts';
import { recordKey } from '../src/keystore.ts';
import { Records } from '../src/records.ts';
import { PASS, TEST_EVM_ADDRESS, TEST_MNEMONIC, payArgs, tempHome, tempWallet } from './helpers.ts';

test('a wallet round-trips through its encrypted keystore, in owner-only files', async () => {
  const t = await tempHome();
  try {
    const { mnemonic } = await createWallet({ home: t.home, passphrase: PASS, mnemonic: `  ${TEST_MNEMONIC.toUpperCase()} `, networks: ['local-a'] });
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

test('a wallet is for real money or for test coins, from its first day and for good', async () => {
  const real = await tempHome(), play = await tempHome();
  const open = async <T>(home: string, networks: string[] | undefined, fn: (w: Wallet) => Promise<T>): Promise<T> => {
    const w = await openWallet({ home, passphrase: PASS, networks });
    try {
      return await fn(w);
    } finally {
      w.close();
    }
  };
  try {
    // With nothing said it is for real money, with the usual limits: over them it asks.
    assert.equal((await createWallet({ home: real.home, passphrase: PASS })).money, 'real');
    await open(real.home, undefined, async (w) => {
      assert.deepEqual(w.networks.map((n) => n.id), ['base', 'arbitrum', 'optimism', 'polygon', 'ethereum', 'solana', 'bitcoin', 'tron']);
      assert.deepEqual(await w.caps(), { caps: DEFAULT_CAPS, valid: true });
      const r = await w.pay(payArgs({ network: 'base', amount: '5.01' })); // decided before the network is asked anything
      assert.equal(r.status, 'needs_approval');
      assert.match('reason' in r ? r.reason : '', /5\.01 USDC is over the per-payment cap of 5\.00 USDC/);
    });
    await assert.rejects(open(real.home, ['base-sepolia'], async () => {}), /for real money, and Base Sepolia are test networks/);
    await assert.rejects(open(real.home, ['base', 'base-sepolia'], async () => {}), /never both/);

    const { mnemonic } = await createWallet({ home: play.home, passphrase: PASS, networks: ['local-a'] });
    await assert.rejects(open(play.home, ['base'], async () => {}), /for test coins, and Base move real money.*UTOPIA_WALLET_HOME/);
    assert.ok((await open(play.home, undefined, async (w) => w.networks)).every((n) => n.testnet && !n.local));

    // A wallet from before real networks says nothing: it was for test coins.
    const records = new Records(play.home, recordKey(mnemonic), () => new Date());
    await records.saveMeta({ version: 1, created: new Date().toISOString(), backed_up: true });
    await assert.rejects(open(play.home, ['base'], async () => {}), /for test coins/);

    // Changing the kind by hand breaks the seal: nothing is paid until the human fixes it with the CLI.
    await writeFile(join(play.home, 'meta.json'), JSON.stringify({ ...(await records.meta()).meta, money: 'real' }));
    await open(play.home, ['base'], async (w) => {
      const r = await w.pay(payArgs({ network: 'base', amount: '0.01' }));
      assert.equal(r.status, 'refused');
      assert.match('reason' in r ? r.reason : '', /meta\.json/);
    });
    await open(play.home, ['local-a'], async (w) => {
      await w.resetAgent();
      assert.equal((await records.meta()).meta!.money, 'test');
    });
  } finally {
    await real.cleanup();
    await play.cleanup();
  }
});

test('networks come from the option, then the environment, then the wallet’s kind of money', () => {
  const ids = (...a: Parameters<typeof pickNetworks>) => pickNetworks(...a).map((n) => n.id);
  assert.deepEqual(ids(['local-b'], 'test', { UTOPIA_WALLET_NETWORKS: 'local-a' }), ['local-b']);
  assert.deepEqual(ids(undefined, 'real', { UTOPIA_WALLET_NETWORKS: 'base, arbitrum' }), ['base', 'arbitrum']);
  assert.deepEqual(ids(undefined, 'real', { UTOPIA_WALLET_NETWORKS: '' })[0], 'base');
  const test = ids(undefined, 'test', {});
  assert.ok(test.includes('base-sepolia') && test.includes('tron-nile') && !test.includes('local-a') && !test.includes('lightning-testnet'), 'those the square checks');
  assert.throws(() => pickNetworks(['moonchain']), /Unknown network/);
  assert.throws(() => pickNetworks(['lightning']), /isn’t supported yet/);
});
