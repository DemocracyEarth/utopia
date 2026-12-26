import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { createApp } from './app.ts';
import type { Config, Ctx } from './context.ts';
import { openDb } from './db.ts';
import { seedRooms } from './forum.ts';
import { startVerifier } from './payments.ts';
import { createInvite } from './people.ts';

export type { Config, Ctx } from './context.ts';
export { createApp } from './app.ts';

export interface Square { ctx: Ctx; url: string; server: Server; close(): Promise<void> }

/** Starts a square: its data, the payment verifier and the HTTP server. Port 0 picks a free port. */
export async function startSquare(opts: Partial<Config> & { invites?: string[]; host?: string; maxConnections?: number } = {}): Promise<Square> {
  const port = opts.port ?? 4400;
  const db = await openDb({ url: opts.databaseUrl, dataDir: opts.dataDir });
  const bus = new EventEmitter();
  bus.setMaxListeners(10_000);
  const cfg: Config = {
    publicUrl: (opts.publicUrl ?? `http://localhost:${port}`).replace(/\/$/, ''),
    port,
    dev: opts.dev ?? false,
    databaseUrl: opts.databaseUrl,
    dataDir: opts.dataDir,
    verifyIntervalMs: opts.verifyIntervalMs ?? 5000,
    adminToken: opts.adminToken,
    trustProxy: opts.trustProxy,
    allowLoopbackClientMetadata: opts.allowLoopbackClientMetadata === true,
  };
  const ctx: Ctx = { db, cfg, bus };
  await seedRooms(ctx);
  for (const code of opts.invites ?? []) await createInvite(ctx, { code, maxUses: 1000, note: 'configured' });
  // Listen first, so the square knows its own address before it builds its URLs.
  // Slow clients can't hold the server: headers within 20 s, a whole request within 60 s (live event
  // streams are responses, so they stay open), idle keep-alive closed after 5 s, a ceiling on sockets.
  // A proxy in front keeps its idle connections to use again: closing them first breaks its next request.
  const server = createServer({ headersTimeout: 20_000, requestTimeout: 60_000, keepAliveTimeout: cfg.trustProxy ? 120_000 : 5_000 });
  server.maxConnections = opts.maxConnections ?? 5_000;
  await new Promise<void>((resolve) => server.listen(port, opts.host ?? '127.0.0.1', () => resolve()));
  if (!opts.publicUrl) cfg.publicUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  server.on('request', createApp(ctx));
  const stopVerifier = startVerifier(ctx);
  return {
    ctx,
    url: cfg.publicUrl,
    server,
    async close() {
      stopVerifier();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await db.close();
    },
  };
}
