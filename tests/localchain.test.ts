import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createPublicClient, http } from 'viem';
import { LOCAL_TOKENS } from '@utopia/networks';
import { startLocalChains, fund, TOKEN_ABI } from '../scripts/localchain/index.ts';

test('local chains start with test USDC and USDT at their fixed addresses', async () => {
  const s = await startLocalChains({ ports: { 'local-a': 18545, 'local-b': 18546 } });
  try {
    const who = '0x000000000000000000000000000000000000bEEF';
    for (const c of s.chains) {
      await fund(c, who, { eth: 10n ** 18n, USDC: 5_000_000n, USDT: 7_000_000n });
      const pub = createPublicClient({ chain: c.chain, transport: http(c.rpc) });
      assert.equal(await pub.getBalance({ address: who }), 10n ** 18n);
      assert.equal(await pub.readContract({ address: LOCAL_TOKENS.USDC, abi: TOKEN_ABI, functionName: 'balanceOf', args: [who] }), 5_000_000n);
      assert.equal(await pub.readContract({ address: LOCAL_TOKENS.USDT, abi: TOKEN_ABI, functionName: 'balanceOf', args: [who] }), 7_000_000n);
    }
  } finally {
    await s.stop();
  }
});

test('a taken port fails at once and leaves no chain running', async () => {
  const taken = createServer((s) => s.destroy());
  await new Promise<void>((r) => taken.listen(18946, '127.0.0.1', r));
  try {
    await assert.rejects(startLocalChains({ ports: { 'local-a': 18945, 'local-b': 18946 } }), /is the port taken\?/);
    // The first chain had started. It has to stop too, or the test run never ends.
    for (let i = 0; await fetch('http://127.0.0.1:18945', { method: 'POST' }).then(() => true, () => false); i++) {
      assert.ok(i < 50, 'the first chain is still running');
      await new Promise((r) => setTimeout(r, 100));
    }
  } finally {
    await new Promise((r) => taken.close(r));
  }
});
