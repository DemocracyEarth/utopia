// Runs the square from the environment. See docs/quickstart/run-a-square.md.
import { isReal } from '@utopia/networks';
import { startSquare } from './index.ts';
import { pretendMailer } from './mail.ts';

const env = process.env;

function fail(why: string): never {
  console.error(`The square won't start: ${why}`);
  process.exit(1);
}
// A public square keeps its data in Postgres, never in a file that a redeploy can wipe.
if (env.UTOPIA_PUBLIC_URL?.startsWith('https:') && !env.DATABASE_URL && env.UTOPIA_DEV !== '1')
  fail('a square served over HTTPS needs DATABASE_URL (Postgres with backups).');
// The admin token can reset anyone's password, so a guessable one is an open door.
if (env.UTOPIA_ADMIN_TOKEN && env.UTOPIA_ADMIN_TOKEN.length < 32 && env.UTOPIA_DEV !== '1')
  fail('UTOPIA_ADMIN_TOKEN needs at least 32 random characters, e.g. from `openssl rand -hex 32`.');
// Getting back in by email. No service is chosen to send them yet (ADR-008), so a public square can't turn it on: this
// one only writes them in the terminal, and whoever reads a link there gets into the account.
if (env.UTOPIA_MAIL && !(env.UTOPIA_MAIL === 'pretend' && env.UTOPIA_DEV === '1'))
  fail('UTOPIA_MAIL can only be `pretend`, with UTOPIA_DEV=1: there is no service to send emails with yet.');
if (env.UTOPIA_MAIL && (env.UTOPIA_EMAIL_KEY ?? '').length < 32)
  fail('UTOPIA_MAIL needs UTOPIA_EMAIL_KEY, at least 32 random characters, e.g. from `openssl rand -hex 32`.');
const trustProxy = env.UTOPIA_TRUST_PROXY ? Number(env.UTOPIA_TRUST_PROXY) : undefined;
if (trustProxy !== undefined && !(Number.isInteger(trustProxy) && trustProxy >= 1 && trustProxy <= 5))
  fail('UTOPIA_TRUST_PROXY is the exact number of proxies in front of the square, from 1 to 5.');
// Opening the door is said in one exact way: a typo must neither open a square nor leave it closed without a word.
if (env.UTOPIA_OPEN && !['0', '1'].includes(env.UTOPIA_OPEN))
  fail('UTOPIA_OPEN is 1 to let anyone join, or 0 to ask for an invite code.');
// One line, not a stack trace: a wrong network list, or test data in a square for real money.
const square = await startSquare({
  port: Number(env.PORT ?? 4400),
  host: env.HOST,
  publicUrl: env.UTOPIA_PUBLIC_URL,
  dev: env.UTOPIA_DEV === '1',
  networks: env.UTOPIA_NETWORKS,
  arbiters: env.UTOPIA_ARBITERS,
  databaseUrl: env.DATABASE_URL,
  dataDir: env.DATABASE_URL ? undefined : env.UTOPIA_DATA_DIR ?? '.data/square',
  verifyIntervalMs: Number(env.UTOPIA_VERIFY_MS ?? 5000),
  adminToken: env.UTOPIA_ADMIN_TOKEN,
  mailer: env.UTOPIA_MAIL ? pretendMailer : undefined,
  emailKey: env.UTOPIA_EMAIL_KEY,
  trustProxy,
  maxConnections: env.UTOPIA_MAX_CONNECTIONS ? Number(env.UTOPIA_MAX_CONNECTIONS) : undefined,
  open: env.UTOPIA_OPEN === '1',
  invites: (env.UTOPIA_INVITES ?? '').split(',').map((s) => s.trim()).filter(Boolean),
}).catch((e: Error) => fail(e.message));
console.log(`The square is up at ${square.url} (MCP connector: ${square.url}/mcp), with ${isReal(square.ctx.cfg.networks) ? 'real money' : 'test coins'} on ${square.ctx.cfg.networks.map((n) => n.name).join(', ')}. ${square.ctx.cfg.open ? 'Anyone can join' : 'Joining takes an invite code'}.`);
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    void square.close().then(() => process.exit(0));
  });
