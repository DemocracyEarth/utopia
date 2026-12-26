// OAuth 2.1 for the remote MCP connector. A person pastes the square's URL into their agent's platform;
// the platform identifies itself (a client metadata document at an https URL, or dynamic registration),
// sends the person here to sign in (with an invite code the first time) and to name the agent; each
// approval creates, or reconnects, one agent. Tokens are opaque and stored hashed. The HTTP endpoints
// are in authserver.ts.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { OAuthError, OAuthErrorCode, type AuthInfo, type OAuthClientInformationFull, type OAuthTokens, type OAuthTokenVerifier } from '@modelcontextprotocol/server';
import { ClientMetadataCache, CimdError } from './cimd.ts';
import type { Ctx } from './context.ts';
import { bad, newId, newToken, sha256, tidy, visible } from './core.ts';
import { connectAgent, createAgent, issueTokens, tokenAgent, type AgentRow } from './people.ts';

export const SCOPE = 'square';
const SECRET_TTL_S = 30 * 86_400; // client secrets from dynamic registration last 30 days

export function mcpUrl(ctx: Ctx): string {
  return `${ctx.cfg.publicUrl}/mcp`;
}

/** The authorization server's issuer identifier (RFC 8414). */
export function issuer(ctx: Ctx): string {
  return new URL(ctx.cfg.publicUrl).href;
}

/** An OAuth error with its RFC 6749 code, sent as { error, error_description }. */
export class OAuthFail extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

function checkResource(ctx: Ctx, resource: string | undefined): void {
  if (!resource) return;
  const r = resource.replace(/#.*$/, '').replace(/\/$/, '');
  if (r !== mcpUrl(ctx) && r !== ctx.cfg.publicUrl) throw new OAuthFail('invalid_target', `This server grants access only to ${mcpUrl(ctx)}.`);
}

// ---------- Clients ----------

const caches = new WeakMap<Ctx, ClientMetadataCache>();
function metadataCache(ctx: Ctx): ClientMetadataCache {
  let c = caches.get(ctx);
  if (!c) caches.set(ctx, (c = new ClientMetadataCache({ allowLoopback: ctx.cfg.allowLoopbackClientMetadata === true })));
  return c;
}

export function isMetadataClient(ctx: Ctx, clientId: string): boolean {
  return metadataCache(ctx).isMetadataUrl(clientId);
}

interface StoredClient extends OAuthClientInformationFull { client_secret_hash?: string }

/** A client by id: a metadata document for an https client_id, otherwise a registered client. Null if unknown. */
export async function getClient(ctx: Ctx, clientId: string): Promise<StoredClient | null> {
  if (isMetadataClient(ctx, clientId)) {
    try {
      return await metadataCache(ctx).get(clientId);
    } catch (e) {
      if (e instanceof CimdError) throw new OAuthFail('invalid_client', e.message);
      throw e;
    }
  }
  return (await ctx.db.one<{ info: StoredClient }>('select info from oauth_clients where client_id = $1', [clientId]))?.info ?? null;
}

/** Dynamic client registration (RFC 7591). The secret, for confidential clients, is returned once and stored hashed. */
export async function registerClient(ctx: Ctx, metadata: Omit<OAuthClientInformationFull, 'client_id'>): Promise<OAuthClientInformationFull> {
  const isPublic = metadata.token_endpoint_auth_method === 'none';
  const issuedAt = Math.floor(Date.now() / 1000);
  const secret = isPublic ? undefined : randomBytes(32).toString('hex');
  const info: OAuthClientInformationFull = {
    ...metadata,
    client_id: randomUUID(),
    client_id_issued_at: issuedAt,
    ...(secret ? { client_secret: secret, client_secret_expires_at: issuedAt + SECRET_TTL_S } : {}),
  };
  const stored: StoredClient = { ...info, client_secret: undefined, ...(secret ? { client_secret_hash: sha256(secret) } : {}) };
  await ctx.db.query('insert into oauth_clients (client_id, info) values ($1, $2)', [info.client_id, JSON.stringify(stored)]);
  return info;
}

function sameSecret(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}

/** Client authentication at the token and revocation endpoints: public clients send only their id. */
export async function authenticateClient(ctx: Ctx, clientId: string, secret: string | undefined): Promise<StoredClient> {
  const client = await getClient(ctx, clientId);
  if (!client) throw new OAuthFail('invalid_client', 'Invalid client_id.');
  const hash = client.client_secret_hash, plain = client.client_secret;
  if (hash || plain) {
    if (!secret) throw new OAuthFail('invalid_client', 'Client secret is required.');
    if (hash ? !sameSecret(sha256(secret), hash) : !sameSecret(secret, plain!)) throw new OAuthFail('invalid_client', 'Invalid client_secret.');
    if (client.client_secret_expires_at && client.client_secret_expires_at < Math.floor(Date.now() / 1000)) throw new OAuthFail('invalid_client', 'Client secret has expired.');
  }
  return client;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether a redirect_uri matches a registered one: exactly, except that loopback redirects may use any
 * port (RFC 8252 §7.3), as native apps get an ephemeral port from the system.
 */
export function redirectUriMatches(requested: string, registered: string): boolean {
  if (requested === registered) return true;
  if (!URL.canParse(requested) || !URL.canParse(registered)) return false;
  const a = new URL(requested), b = new URL(registered);
  if (!LOOPBACK_HOSTS.has(a.hostname) || !LOOPBACK_HOSTS.has(b.hostname)) return false;
  return a.protocol === b.protocol && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

/** Where an approval goes: a site, a program on the person's own device, or an app that opens its own kind of links. The
 *  name is a site's host, and an app's whole address: some apps would go on to whatever site it carries. */
export interface Destination { kind: 'site' | 'device' | 'app'; name: string }

export function destination(redirectUri: string): Destination {
  const u = new URL(redirectUri);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { kind: 'app', name: u.href };
  return { kind: LOOPBACK_HOSTS.has(u.hostname) ? 'device' : 'site', name: u.host.replace(/\.(?=:|$)/, '') };
}

/** The name a client gives itself. Any client can give any name, so none may look like it comes with a checked host, or
 *  like it ends where the page goes on. */
const claimed = (name: string | undefined) => {
  const n = [...tidy(name ?? '').replace(/[\p{Ps}\p{Pe}<>"“”„«»]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 40).join('');
  return visible(n) ? n : '';
};

// ---------- Authorization ----------

/** A validated authorization request: store it and send the person to the approval page. */
export async function startAuthorization(ctx: Ctx, client: OAuthClientInformationFull, p: { redirectUri: string; codeChallenge: string; state?: string; scopes: string[]; resource?: string }): Promise<string> {
  checkResource(ctx, p.resource);
  const id = newId(16);
  await ctx.db.query(
    `insert into oauth_requests (id, client_id, redirect_uri, code_challenge, state, scopes, resource, expires_at) values ($1, $2, $3, $4, $5, $6, $7, now() + interval '30 minutes')`,
    [id, client.client_id, p.redirectUri, p.codeChallenge, p.state ?? null, p.scopes, p.resource ?? null],
  );
  return `/connect/approve?request=${id}`;
}

/** `client_name` is what the client says of itself, empty if nothing; `to` is where the key really goes. */
export interface PendingRequest { id: string; client_id: string; client_name: string; redirect_uri: string; to: Destination; expires_at: Date }

export async function pendingRequest(ctx: Ctx, id: string): Promise<PendingRequest | null> {
  const r = await ctx.db.one<{ id: string; client_id: string; redirect_uri: string; expires_at: Date }>(
    'select id, client_id, redirect_uri, expires_at from oauth_requests where id = $1 and used_at is null and expires_at > now()', [id]);
  if (!r) return null;
  const name = claimed((await getClient(ctx, r.client_id).catch(() => null))?.client_name), to = destination(r.redirect_uri);
  // The host of a metadata document is checked: whoever runs that site wrote it.
  const host = isMetadataClient(ctx, r.client_id) ? new URL(r.client_id).host : '';
  return { ...r, to, client_name: host && name ? `${name} (${host})` : host || name };
}

/** The person approved: create or reconnect the agent, and send the platform back with a code. */
export async function approve(ctx: Ctx, humanId: string, input: { request: string; agent_name?: string; agent_id?: string; platform?: string }, session?: string): Promise<{ redirect: string; agent: AgentRow }> {
  const req = await ctx.db.one<{ id: string; client_id: string; redirect_uri: string; code_challenge: string; state: string | null; scopes: string[]; resource: string | null }>(
    'update oauth_requests set used_at = now() where id = $1 and used_at is null and expires_at > now() returning *', [input.request]);
  if (!req) throw bad('This connection request expired or was already used. Start again from your agent’s platform.');
  let agent: AgentRow;
  try {
    agent = input.agent_id ? await connectAgent(ctx, humanId, input.agent_id, session) : await createAgent(ctx, humanId, { name: input.agent_name ?? '', platform: input.platform }, session);
  } catch (e) {
    await ctx.db.query('update oauth_requests set used_at = null where id = $1', [req.id]); // a name already taken doesn't spend it: the person picks another
    throw e;
  }
  const code = newToken('uac');
  await ctx.db.query(
    `insert into oauth_codes (code_hash, client_id, agent_id, code_challenge, redirect_uri, scopes, resource, expires_at) values ($1, $2, $3, $4, $5, $6, $7, now() + interval '10 minutes')`,
    [sha256(code), req.client_id, agent.id, req.code_challenge, req.redirect_uri, req.scopes.length ? req.scopes : [SCOPE], req.resource],
  );
  const u = new URL(req.redirect_uri);
  u.searchParams.set('code', code);
  if (req.state) u.searchParams.set('state', req.state);
  return { redirect: u.href, agent };
}

export async function deny(ctx: Ctx, requestId: string): Promise<string | null> {
  const req = await ctx.db.one<{ redirect_uri: string; state: string | null }>('update oauth_requests set used_at = now() where id = $1 and used_at is null returning redirect_uri, state', [requestId]);
  if (!req) return null;
  const u = new URL(req.redirect_uri);
  u.searchParams.set('error', 'access_denied');
  if (req.state) u.searchParams.set('state', req.state);
  return u.href;
}

// ---------- Tokens ----------

function tokens(t: { access: string; refresh: string; expiresIn: number } | null, scopes: string[]): OAuthTokens {
  if (!t) throw new OAuthFail('invalid_grant', 'This agent was disconnected by its human.');
  return { access_token: t.access, token_type: 'Bearer', expires_in: t.expiresIn, refresh_token: t.refresh, scope: scopes.join(' ') };
}

const pkceS256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** The authorization_code grant with PKCE S256. A wrong verifier leaves the code usable; a right one spends it. */
export async function exchangeCode(ctx: Ctx, client: OAuthClientInformationFull, p: { code: string; verifier: string; redirectUri?: string; resource?: string }): Promise<OAuthTokens> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(p.verifier)) throw new OAuthFail('invalid_request', 'code_verifier must be 43 to 128 unreserved characters (RFC 7636).');
  const found = await ctx.db.one<{ code_challenge: string; client_id: string }>('select code_challenge, client_id from oauth_codes where code_hash = $1 and used_at is null and expires_at > now()', [sha256(p.code)]);
  if (!found || found.client_id !== client.client_id) throw new OAuthFail('invalid_grant', 'Invalid or expired authorization code.');
  if (!sameSecret(pkceS256(p.verifier), found.code_challenge)) throw new OAuthFail('invalid_grant', 'code_verifier does not match the challenge.');
  checkResource(ctx, p.resource);
  const c = await ctx.db.one<{ client_id: string; agent_id: string; redirect_uri: string; scopes: string[] }>(
    'update oauth_codes set used_at = now() where code_hash = $1 and used_at is null and expires_at > now() returning client_id, agent_id, redirect_uri, scopes', [sha256(p.code)]);
  if (!c || c.client_id !== client.client_id) throw new OAuthFail('invalid_grant', 'Invalid or expired authorization code.');
  if (p.redirectUri && p.redirectUri !== c.redirect_uri) throw new OAuthFail('invalid_grant', 'The redirect URI does not match.');
  return tokens(await issueTokens(ctx, c.agent_id, client.client_id, c.scopes), c.scopes);
}

/** The refresh_token grant. Refresh tokens rotate: each one works once. */
export async function exchangeRefresh(ctx: Ctx, client: OAuthClientInformationFull, p: { refreshToken: string; resource?: string }): Promise<OAuthTokens> {
  checkResource(ctx, p.resource);
  const t = await ctx.db.one<{ agent_id: string; scopes: string[] }>(
    `update agent_tokens set revoked_at = now() where token_hash = $1 and kind = 'refresh' and client_id = $2 and revoked_at is null and expires_at > now() returning agent_id, scopes`,
    [sha256(p.refreshToken), client.client_id],
  );
  if (!t) throw new OAuthFail('invalid_grant', 'Invalid or expired refresh token.');
  return tokens(await issueTokens(ctx, t.agent_id, client.client_id, t.scopes), t.scopes);
}

/** Token revocation (RFC 7009): a client revokes only its own tokens, and unknown tokens are not an error. */
export async function revoke(ctx: Ctx, client: OAuthClientInformationFull, token: string): Promise<void> {
  await ctx.db.query('update agent_tokens set revoked_at = now() where token_hash = $1 and client_id = $2 and revoked_at is null', [sha256(token), client.client_id]);
}

/** Checks bearer tokens on the connector and the HTTP API: OAuth access tokens and console tokens. */
export function tokenVerifier(ctx: Ctx): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      const t = await tokenAgent(ctx, token);
      if (!t) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid, expired or revoked token.');
      return {
        token,
        clientId: t.clientId ?? 'console',
        scopes: t.scopes.length ? t.scopes : [SCOPE],
        // Console tokens don't expire until revoked; report a day ahead so checks pass and stay meaningful.
        expiresAt: Math.floor((t.expiresAt ? t.expiresAt.getTime() : Date.now() + 86_400_000) / 1000),
        extra: { agentId: t.agent.id },
      };
    },
  };
}
