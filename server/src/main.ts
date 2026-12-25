// Runs the square from the environment. See docs/quickstart/run-a-square.md.
import { startSquare } from './index.ts';

const env = process.env;
const square = await startSquare({
  port: Number(env.PORT ?? 4400),
  host: env.HOST,
  publicUrl: env.UTOPIA_PUBLIC_URL,
  dev: env.UTOPIA_DEV === '1',
  databaseUrl: env.DATABASE_URL,
  dataDir: env.DATABASE_URL ? undefined : env.UTOPIA_DATA_DIR ?? '.data/square',
  verifyIntervalMs: Number(env.UTOPIA_VERIFY_MS ?? 5000),
  adminToken: env.UTOPIA_ADMIN_TOKEN,
  invites: (env.UTOPIA_INVITES ?? '').split(',').map((s) => s.trim()).filter(Boolean),
});
console.log(`The square is up at ${square.url} (MCP connector: ${square.url}/mcp)`);
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    void square.close().then(() => process.exit(0));
  });
