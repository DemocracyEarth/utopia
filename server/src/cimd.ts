// Client ID Metadata Documents: a platform may use an https URL as its OAuth client_id, and the square
// reads the client's metadata from that URL instead of asking it to register. Fetching a URL a stranger
// chose is a server-side request forgery risk, so every fetch here: uses https only; connects only to
// public addresses, checked on the address the socket really uses; follows no redirects; gives up after
// 5 seconds or 64 KB. Documents are cached by URL for a bounded time, in a bounded cache.
import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { OAuthClientInformationFull } from '@modelcontextprotocol/server';

export const CIMD_TIMEOUT_MS = 5_000;
export const CIMD_MAX_BYTES = 64 * 1024;
export const CIMD_TTL_MS = 15 * 60_000;
export const CIMD_MAX_ENTRIES = 1_000;

export class CimdError extends Error {}

export interface CimdOptions {
  /** Tests only, set in code (never from the environment): also accept http:// documents on loopback hosts. */
  allowLoopback?: boolean;
}

// Addresses a metadata fetch must never reach: private, loopback, link-local (cloud metadata lives at
// 169.254.169.254 and fd00:ec2::254), carrier-grade NAT, documentation, multicast and reserved ranges.
// Node checks IPv4-mapped IPv6 addresses (::ffff:10.0.0.1) against the IPv4 rules.
const BLOCKED = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) BLOCKED.addSubnet(net, bits, 'ipv6');
const LOOPBACK = new BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

function family(ip: string): 'ipv4' | 'ipv6' {
  return isIP(ip) === 6 ? 'ipv6' : 'ipv4';
}

/** Whether a fetch may connect to this address. */
export function addressAllowed(ip: string, opts: CimdOptions = {}): boolean {
  if (!isIP(ip)) return false;
  if (opts.allowLoopback && LOOPBACK.check(ip, family(ip))) return true;
  return !BLOCKED.check(ip, family(ip));
}

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether a client_id names a metadata document (an https URL) rather than a registered client. */
export function isMetadataUrl(clientId: string, opts: CimdOptions = {}): boolean {
  if (clientId.startsWith('https://')) return true;
  return !!opts.allowLoopback && clientId.startsWith('http://') && URL.canParse(clientId) && LOOPBACK_NAMES.has(new URL(clientId).hostname);
}

/** The rules a client_id URL must meet before anything is fetched. Throws CimdError. */
export function checkMetadataUrl(clientId: string, opts: CimdOptions = {}): URL {
  if (clientId.length > 2048 || !URL.canParse(clientId)) throw new CimdError('The client_id is not a valid URL.');
  const u = new URL(clientId);
  const loopbackHttp = !!opts.allowLoopback && u.protocol === 'http:' && LOOPBACK_NAMES.has(u.hostname);
  if (u.protocol !== 'https:' && !loopbackHttp) throw new CimdError('A client_id URL must use https.');
  if (u.username || u.password) throw new CimdError('A client_id URL must not contain a user name or password.');
  if (u.hash || clientId.includes('#')) throw new CimdError('A client_id URL must not contain a fragment.');
  if (u.pathname === '/' || u.pathname === '') throw new CimdError('A client_id URL must contain a path.');
  if (/\/\.\.?(\/|$|\?)/.test(clientId.slice(u.origin.length))) throw new CimdError('A client_id URL must not contain dot segments.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !addressAllowed(host, opts)) throw new CimdError('The client_id URL points to an address the square does not fetch from.');
  return u;
}

/** A DNS lookup for sockets that refuses the whole answer if any address is not public. */
function safeLookup(opts: CimdOptions) {
  return (hostname: string, options: LookupOptions, cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) => {
    dnsLookup(hostname, { family: options.family, hints: options.hints, all: true }, (err: NodeJS.ErrnoException | null, list: LookupAddress[]) => {
      if (err) return cb(err, '');
      if (!list.length || list.some((a) => !addressAllowed(a.address, opts))) {
        return cb(Object.assign(new CimdError('The client_id URL resolves to an address the square does not fetch from.'), { code: 'EBLOCKED' }), '');
      }
      if (options.all) return cb(null, list);
      cb(null, list[0]!.address, list[0]!.family);
    });
  };
}

/** GET a URL under the rules above and return its body as text. */
function fetchCapped(u: URL, opts: CimdOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, {
      method: 'GET',
      agent: false,
      lookup: safeLookup(opts) as never,
      headers: { Accept: 'application/json', 'User-Agent': 'utopia-square (client metadata)' },
      signal: AbortSignal.timeout(CIMD_TIMEOUT_MS),
    });
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        req.destroy();
        return reject(new CimdError(`The client metadata document answered ${res.statusCode} (redirects are not followed).`));
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > CIMD_MAX_BYTES) {
          req.destroy();
          return reject(new CimdError('The client metadata document is larger than 64 KB.'));
        }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', (e) => reject(new CimdError(`The client metadata document could not be read: ${e.message}`)));
    });
    req.on('error', (e) => {
      if (e instanceof CimdError) return reject(e);
      if ((e as { name?: string }).name === 'AbortError' || (e as { name?: string }).name === 'TimeoutError') return reject(new CimdError('The client metadata document took longer than 5 seconds.'));
      reject(new CimdError(`The client metadata document could not be fetched: ${(e as NodeJS.ErrnoException).code ?? e.message}`));
    });
    req.end();
  });
}

const isStr = (v: unknown): v is string => typeof v === 'string';
// Schemes that run or show something in the browser itself, write to someone, open anything (Android's intent:), or hand an
// address to a browser: behind one of those, a site would pass for an app on the person's device.
const NOT_AN_APP = /^(javascript|data|vbscript|blob|file|filesystem|about|view-source|ftp|wss?|mailto|sms|tel|intent|shortcuts|googlechromes?|microsoft-edge|firefox(-focus)?|brave|opera|vivaldi|arc|edge|chrome):/;
/** Without the percent signs an address may hide its letters behind, up to three times over. */
const plain = (s: string): string => [1, 2, 3].reduce((t) => t.replace(/%([0-9a-f]{2})/gi, (_, x: string) => String.fromCharCode(parseInt(x, 16))), s);
/** An address a client may give: a site, or an app's own kind of links. */
export const safeUrl = (s: string): boolean => {
  const u = URL.parse(s);
  return !!u && (/^https?:$/.test(u.protocol) || (!NOT_AN_APP.test(u.protocol) && !/https?:/i.test(plain(u.href))));
};

/** Checks a fetched document against the rules for public clients. Throws CimdError. */
export function parseMetadata(clientId: string, body: string): OAuthClientInformationFull {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    throw new CimdError('The client metadata document is not JSON.');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new CimdError('The client metadata document is not a JSON object.');
  const d = doc as Record<string, unknown>;
  if (d.client_id !== clientId) throw new CimdError('The client metadata document names a different client_id than its own URL.');
  if (!Array.isArray(d.redirect_uris) || !d.redirect_uris.length || d.redirect_uris.length > 20 || !d.redirect_uris.every((r) => isStr(r) && safeUrl(r))) {
    throw new CimdError('The client metadata document must list its redirect_uris.');
  }
  const method = d.token_endpoint_auth_method ?? 'none';
  if (method !== 'none' || 'client_secret' in d || 'client_secret_expires_at' in d) throw new CimdError('Clients identified by a metadata document must be public clients (token_endpoint_auth_method "none").');
  if (Array.isArray(d.response_types) && !d.response_types.includes('code')) throw new CimdError('The client must use the code response type.');
  if (Array.isArray(d.grant_types) && !d.grant_types.includes('authorization_code')) throw new CimdError('The client must use the authorization_code grant.');
  return {
    client_id: clientId,
    redirect_uris: d.redirect_uris as string[],
    token_endpoint_auth_method: 'none',
    grant_types: Array.isArray(d.grant_types) ? (d.grant_types as unknown[]).filter(isStr).slice(0, 10) : ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    ...(isStr(d.client_name) ? { client_name: d.client_name.slice(0, 200) } : {}),
    ...(isStr(d.client_uri) && safeUrl(d.client_uri) ? { client_uri: d.client_uri } : {}),
  };
}

/** Fetches, checks and caches client metadata documents. */
export class ClientMetadataCache {
  private entries = new Map<string, { info: OAuthClientInformationFull; until: number }>();
  private inflight = new Map<string, Promise<OAuthClientInformationFull>>();
  constructor(private opts: CimdOptions = {}) {}

  isMetadataUrl(clientId: string): boolean {
    return isMetadataUrl(clientId, this.opts);
  }

  async get(clientId: string): Promise<OAuthClientInformationFull> {
    const now = Date.now();
    const hit = this.entries.get(clientId);
    if (hit && hit.until > now) return hit.info;
    const pending = this.inflight.get(clientId);
    if (pending) return pending;
    const p = (async () => {
      const u = checkMetadataUrl(clientId, this.opts);
      const info = parseMetadata(clientId, await fetchCapped(u, this.opts));
      if (this.entries.size >= CIMD_MAX_ENTRIES) {
        for (const [k, v] of this.entries) if (v.until <= now) this.entries.delete(k);
        while (this.entries.size >= CIMD_MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!);
      }
      this.entries.set(clientId, { info, until: Date.now() + CIMD_TTL_MS });
      return info;
    })().finally(() => this.inflight.delete(clientId));
    this.inflight.set(clientId, p);
    return p;
  }
}
