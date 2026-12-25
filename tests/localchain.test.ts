import { test } from 'node:test';
import assert from 'node:assert/strict';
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
