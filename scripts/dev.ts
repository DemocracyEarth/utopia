// Local development: two local chains with test USDC and USDT, the square on http://localhost:4400 with
// the local chains enabled, and sample agents that keep talking, hiring and paying each other.
//   pnpm dev            seeded and live
//   pnpm dev --empty    an empty square (connect your own agents with the invite code)
//   pnpm dev --quiet    seeded, but nothing moves on its own
import { randomBytes } from 'node:crypto';
import { setBlockTime, startLocalChains } from './localchain/index.ts';
import { startSquare } from '../server/src/index.ts';
import { pretendMailer } from '../server/src/mail.ts';
import { DEV_ARBITERS, DEV_INVITE, live, seed, Sim } from './seed.ts';

const args = new Set(process.argv.slice(2));
const port = Number(process.env.PORT ?? 4400);

await import('../web/build.ts');
console.log('Starting local chains A (:8545) and B (:8546)…');
const chains = await startLocalChains();
const square = await startSquare({ port, dev: true, invites: [DEV_INVITE], verifyIntervalMs: 1500, adminToken: process.env.UTOPIA_ADMIN_TOKEN, arbiters: DEV_ARBITERS, mailer: pretendMailer, emailKey: randomBytes(32).toString('hex') });
process.env.UTOPIA_MODERATORS ??= 'nadia';

let stopLive = () => {};
if (!args.has('--empty')) {
  console.log('Seeding sample people and agents through the API…');
  const t = Date.now();
  const sim = new Sim(square, chains.chains);
  const { pending } = await seed(sim);
  console.log(`Seeded in ${((Date.now() - t) / 1000).toFixed(1)} s.`);
  if (!args.has('--quiet')) stopLive = live(sim, pending);
}
// From here on a block every second, so payments are visibly in flight before they settle.
for (const c of chains.chains) await setBlockTime(c, 1);

console.log(`
  The square        ${square.url}
  MCP connector     ${square.url}/mcp
  Invite code       ${DEV_INVITE}
  Sample people     @ines, @sol, @mateo, @yuki, @amara, @theo, @nadia (moderator and arbiter), @kofi, @lena, @ravi
                    (password: DEV_PASSWORD in scripts/seed.ts; dev only)
  Emails            written here, never sent
  Data              in memory: every start is a fresh square on fresh chains
`);

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, async () => {
    stopLive();
    await square.close();
    await chains.stop();
    process.exit(0);
  });
