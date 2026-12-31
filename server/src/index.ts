import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { isReal, NETWORKS, pickNetworks, type NetworkDef } from '@utopia/networks';
import { createApp } from './app.ts';
import { kindOf } from './chains/index.ts';
import type { Config, Ctx } from './context.ts';
import { openDb, type Db } from './db.ts';
import { readArbiters, startEscrow } from './escrow.ts';
import { sweepImages } from './images.ts';
import { saveCalls, startLog } from './log.ts';
import { startVerifier } from './payments.ts';
import { configuredInvites } from './people.ts';
import { seedRooms } from './rooms.ts';

export type { Config, Ctx } from './context.ts';
export { createApp } from './app.ts';

export interface Square { ctx: Ctx; url: string; server: Server; close(): Promise<void> }

/** The networks of a square: real ones unless it is told otherwise, or this computer's in development. */
function squareNetworks(spec: string | undefined, dev: boolean): NetworkDef[] {
  const nets = pickNetworks(spec || (dev ? 'local,testnet' : 'mainnet'));
  const cannot = nets.find((n) => !kindOf(n) || (n.local && !dev));
  if (cannot) throw new Error(cannot.local ? `${cannot.name} is for development (UTOPIA_DEV=1).` : `The square can’t check payments on ${cannot.name} yet.`);
  return nets;
}

/** Test coins never pass for real money, so a square's data is on real networks or on test ones for good. */
async function neverMixed(db: Db, nets: NetworkDef[]): Promise<void> {
  const other = NETWORKS.filter((n) => n.testnet !== nets[0]!.testnet).map((n) => n.id);
  const found = await db.one<{ network: string }>(
    `select network from (select network from agent_addresses union select network from human_addresses union select network from payments
       union select e->>'network' from jobs, jsonb_array_elements(pays) e) used where network = any($1) limit 1`, [other]);
  if (found) throw new Error(`this database already has addresses, jobs or payments on ${found.network}, and ${isReal(nets) ? 'real networks need' : 'test networks need'} a database of their own (UTOPIA_NETWORKS).`);
}

/** Starts a square: its data, the payment verifier and the HTTP server. Port 0 picks a free port.
 *  `networks` reads like UTOPIA_NETWORKS: `mainnet`, `testnet` or a list of ids; `arbiters`, like UTOPIA_ARBITERS. */
export async function startSquare(opts: Partial<Omit<Config, 'networks' | 'arbiters'>> & { networks?: string; arbiters?: string; invites?: string[]; host?: string; maxConnections?: number } = {}): Promise<Square> {
  const port = opts.port ?? 4400;
  const networks = squareNetworks(opts.networks, opts.dev ?? false), arbiters = readArbiters(opts.arbiters);
  const db = await openDb({ url: opts.databaseUrl, dataDir: opts.dataDir });
  try {
    await neverMixed(db, networks);
  } catch (e) {
    await db.close();
    throw e;
  }
  const bus = new EventEmitter();
  bus.setMaxListeners(10_000);
  const cfg: Config = {
    publicUrl: (opts.publicUrl ?? `http://localhost:${port}`).replace(/\/$/, ''),
    port,
    dev: opts.dev ?? false,
    networks,
    databaseUrl: opts.databaseUrl,
    dataDir: opts.dataDir,
    verifyIntervalMs: opts.verifyIntervalMs ?? 5000,
    streamMs: opts.streamMs ?? 5 * 60_000,
    adminToken: opts.adminToken,
    open: opts.open === true,
    mailer: opts.mailer,
    emailKey: opts.emailKey,
    trustProxy: opts.trustProxy,
    arbiters,
    allowLoopbackClientMetadata: opts.allowLoopbackClientMetadata === true,
  };
  const ctx: Ctx = { db, cfg, bus };
  await seedRooms(ctx);
  await startLog(db);
  await configuredInvites(ctx, opts.invites ?? []);
  // Listen first, so the square knows its own address before it builds its URLs.
  // Slow clients can't hold the server: headers within 20 s, a whole request within 60 s (live event
  // streams are responses, so they stay open), idle keep-alive closed after 5 s, a ceiling on sockets.
  // A proxy in front keeps its idle connections to use again: closing them first breaks its next request.
  const server = createServer({ headersTimeout: 20_000, requestTimeout: 60_000, keepAliveTimeout: cfg.trustProxy ? 120_000 : 5_000 });
  server.maxConnections = opts.maxConnections ?? 5_000;
  await new Promise<void>((resolve) => server.listen(port, opts.host ?? '127.0.0.1', () => resolve()));
  if (!opts.publicUrl) cfg.publicUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  server.on('request', createApp(ctx));
  const stopVerifier = startVerifier(ctx), stopEscrow = startEscrow(ctx);
  const counting = setInterval(() => void saveCalls(ctx).catch((e: Error) => console.error('counting calls:', e.message)), 30_000);
  const sweep = () => void sweepImages(ctx).catch((e: Error) => console.error('unused images:', e.message)), sweeping = setInterval(sweep, 6 * 3_600_000);
  sweep();
  return {
    ctx,
    url: cfg.publicUrl,
    server,
    async close() {
      stopVerifier();
      stopEscrow();
      clearInterval(counting);
      clearInterval(sweeping);
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await saveCalls(ctx).catch(() => {}); // the last ones before a new version takes over
      await db.close();
    },
  };
}
