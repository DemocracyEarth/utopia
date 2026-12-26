// The square's OAuth authorization server, for the MCP connector: discovery metadata (RFC 8414 and
// RFC 9728), the authorization endpoint (PKCE S256 only), the token endpoint (authorization_code and
// refresh_token), dynamic client registration (RFC 7591) and revocation (RFC 7009). Clients may also
// identify themselves with a client metadata document at an https URL (see cimd.ts).
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from './context.ts';
import { AppError, fromAddress, Limiter } from './core.ts';
import { pauseState } from './pause.ts';
import {
  authenticateClient, exchangeCode, exchangeRefresh, getClient, issuer, mcpUrl, OAuthFail, redirectUriMatches,
  registerClient, revoke, SCOPE, startAuthorization,
} from './oauth.ts';

export function authorizationServerMetadata(ctx: Ctx) {
  const base = ctx.cfg.publicUrl;
  return {
    issuer: issuer(ctx),
    service_documentation: `${base}/connect`,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    revocation_endpoint: `${base}/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [SCOPE, 'offline_access'],
    client_id_metadata_document_supported: true,
  };
}

export function protectedResourceMetadata(ctx: Ctx) {
  return {
    resource: mcpUrl(ctx),
    authorization_servers: [issuer(ctx)],
    scopes_supported: [SCOPE, 'offline_access'],
    resource_name: 'Utopia square',
    resource_documentation: `${ctx.cfg.publicUrl}/connect`,
  };
}

/** Metadata and the token, registration and revocation endpoints are called from anywhere, browsers included. */
function cors(methods: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method !== 'OPTIONS') return next();
    res.setHeader('Access-Control-Allow-Methods', methods);
    res.setHeader('Access-Control-Allow-Headers', String(req.headers['access-control-request-headers'] ?? 'Content-Type, Authorization, MCP-Protocol-Version'));
    res.setHeader('Access-Control-Max-Age', '86400');
    res.status(204).end();
  };
}

function only(methods: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (methods.includes(req.method)) return next();
    res.status(405).set('Allow', methods.join(', ')).json({ error: 'method_not_allowed', error_description: `The method ${req.method} is not allowed for this endpoint.` });
  };
}

function limit(l: Limiter, what: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      l.take(fromAddress(req.ip));
      next();
    } catch (e) {
      if (!(e instanceof AppError)) return next(e);
      res.status(429).set('Retry-After', '900').json({ error: 'too_many_requests', error_description: `You have exceeded the rate limit for ${what}.` });
    }
  };
}

function sendError(res: Response, e: unknown): void {
  if (e instanceof OAuthFail) {
    res.status(e.status).json({ error: e.code, error_description: e.message });
    return;
  }
  console.error('oauth', e);
  res.status(500).json({ error: 'server_error', error_description: 'Something went wrong in the square.' });
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const params = (req: Request): Record<string, unknown> => (req.method === 'POST' ? (req.body ?? {}) : req.query);
const safeUrl = z.string().max(2048).refine((s) => URL.canParse(s) && !['javascript:', 'data:', 'vbscript:'].includes(new URL(s).protocol), 'must be a valid http(s) or app URL');

// RFC 7591 client metadata, as the SDK's own schema reads it; unknown fields are dropped.
const ClientMetadata = z.object({
  redirect_uris: z.array(safeUrl).max(20),
  token_endpoint_auth_method: z.string().max(64).optional(),
  grant_types: z.array(z.string().max(128)).max(10).optional(),
  response_types: z.array(z.string().max(64)).max(10).optional(),
  application_type: z.string().max(64).optional(),
  client_name: z.string().max(200).optional(),
  client_uri: safeUrl.optional(),
  logo_uri: safeUrl.optional().or(z.literal('').transform(() => undefined)),
  scope: z.string().max(1000).optional(),
  contacts: z.array(z.string().max(320)).max(10).optional(),
  tos_uri: safeUrl.optional().or(z.literal('').transform(() => undefined)),
  policy_uri: z.string().max(2048).optional(),
  jwks_uri: safeUrl.optional(),
  jwks: z.any().optional(),
  software_id: z.string().max(200).optional(),
  software_version: z.string().max(200).optional(),
  software_statement: z.string().max(8192).optional(),
}).strip();

/** client_secret_post or client_secret_basic, or just a client_id for public clients. */
function clientCredentials(req: Request): { id: string; secret?: string } {
  const auth = req.headers.authorization ?? '';
  if (/^basic /i.test(auth)) {
    const raw = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
    const i = raw.indexOf(':');
    try {
      if (i < 0) throw new Error('no colon');
      return { id: decodeURIComponent(raw.slice(0, i)), secret: decodeURIComponent(raw.slice(i + 1)) };
    } catch {
      throw new OAuthFail('invalid_client', 'Malformed Basic credentials.');
    }
  }
  const id = str(req.body?.client_id);
  if (!id) throw new OAuthFail('invalid_request', 'client_id is required.');
  return { id, secret: str(req.body?.client_secret) };
}

function errorRedirect(redirectUri: string, e: OAuthFail, state?: string): string {
  const u = new URL(redirectUri);
  u.searchParams.set('error', e.code);
  u.searchParams.set('error_description', e.message);
  if (state) u.searchParams.set('state', state);
  return u.href;
}

export function authRouter(ctx: Ctx): express.Router {
  const r = express.Router();
  const form = express.urlencoded({ extended: false, limit: '64kb' });
  const json = express.json({ limit: '64kb' });
  // Per address. People come to /authorize from their own; the rest is called by the hosted platforms, each from a
  // few addresses for everyone who uses it, so those budgets fit a platform's worth of agents. They only bound the
  // work: codes, tokens and client secrets are far too long to guess.
  const authorizeLimit = new Limiter(100, 15 * 60_000), tokenLimit = new Limiter(5_000, 15 * 60_000);
  const registerLimit = new Limiter(1_000, 60 * 60_000), revokeLimit = new Limiter(1_000, 15 * 60_000);
  const noStore = (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };

  // ----- Discovery -----
  const meta = (doc: () => object) => [cors('GET, OPTIONS'), only(['GET', 'HEAD', 'OPTIONS']), (_req: Request, res: Response) => void res.json(doc())];
  r.all('/.well-known/oauth-authorization-server', ...meta(() => authorizationServerMetadata(ctx)));
  r.all('/.well-known/oauth-protected-resource/mcp', ...meta(() => protectedResourceMetadata(ctx)));
  r.all('/.well-known/oauth-protected-resource', ...meta(() => protectedResourceMetadata(ctx)));

  // ----- Authorization: errors before the redirect URI is known are answered here, later ones go to it -----
  r.all('/authorize', only(['GET', 'POST']), form, limit(authorizeLimit, 'authorization requests'), noStore, async (req, res) => {
    const p = params(req);
    let redirectUri: string;
    let client: Awaited<ReturnType<typeof getClient>>;
    try {
      const clientId = str(p.client_id);
      if (!clientId) throw new OAuthFail('invalid_request', 'client_id is required.');
      const asked = str(p.redirect_uri);
      if (asked !== undefined && !URL.canParse(asked)) throw new OAuthFail('invalid_request', 'redirect_uri must be a valid URL.');
      client = await getClient(ctx, clientId);
      if (!client) throw new OAuthFail('invalid_client', 'Invalid client_id.');
      if (asked !== undefined) {
        if (!client.redirect_uris.some((reg) => redirectUriMatches(asked, reg))) throw new OAuthFail('invalid_request', 'Unregistered redirect_uri.');
        redirectUri = asked;
      } else if (client.redirect_uris.length === 1) {
        redirectUri = client.redirect_uris[0]!;
      } else {
        throw new OAuthFail('invalid_request', 'redirect_uri must be specified when the client has several registered.');
      }
    } catch (e) {
      return sendError(res, e);
    }
    const state = str(p.state);
    try {
      const responseType = str(p.response_type);
      if (!responseType) throw new OAuthFail('invalid_request', 'response_type is required.');
      if (responseType !== 'code') throw new OAuthFail('unsupported_response_type', 'Only the code response type is supported.');
      const challenge = str(p.code_challenge);
      if (!challenge || !/^[A-Za-z0-9._~-]{43,128}$/.test(challenge)) throw new OAuthFail('invalid_request', 'A PKCE code_challenge is required.');
      if (str(p.code_challenge_method) !== 'S256') throw new OAuthFail('invalid_request', 'code_challenge_method must be S256.');
      if (state !== undefined && state.length > 4096) throw new OAuthFail('invalid_request', 'state is too long.');
      const resource = str(p.resource);
      if (resource !== undefined && !URL.canParse(resource)) throw new OAuthFail('invalid_target', 'resource must be a URL.');
      const scope = str(p.scope);
      const to = await startAuthorization(ctx, client!, { redirectUri, codeChallenge: challenge, state, scopes: scope ? scope.split(' ').filter(Boolean).slice(0, 20) : [], resource });
      res.redirect(302, to);
    } catch (e) {
      const fail = e instanceof OAuthFail ? e : new OAuthFail('server_error', 'Something went wrong in the square.', 500);
      if (!(e instanceof OAuthFail)) console.error('oauth authorize', e);
      res.redirect(302, errorRedirect(redirectUri, fail, state));
    }
  });

  // ----- Tokens -----
  r.all('/token', cors('POST, OPTIONS'), only(['POST', 'OPTIONS']), form, json, limit(tokenLimit, 'token requests'), noStore, async (req, res) => {
    try {
      const { id, secret } = clientCredentials(req);
      const client = await authenticateClient(ctx, id, secret);
      const b = (req.body ?? {}) as Record<string, unknown>;
      switch (str(b.grant_type)) {
        case 'authorization_code': {
          // Connected agents keep refreshing while the square is paused; no new one gets in.
          const pause = await pauseState(ctx);
          if (pause) throw new OAuthFail('temporarily_unavailable', pause.message, 503);
          const code = str(b.code), verifier = str(b.code_verifier);
          if (!code || !verifier) throw new OAuthFail('invalid_request', 'code and code_verifier are required.');
          return void res.json(await exchangeCode(ctx, client, { code, verifier, redirectUri: str(b.redirect_uri), resource: str(b.resource) }));
        }
        case 'refresh_token': {
          const refresh = str(b.refresh_token);
          if (!refresh) throw new OAuthFail('invalid_request', 'refresh_token is required.');
          return void res.json(await exchangeRefresh(ctx, client, { refreshToken: refresh, resource: str(b.resource) }));
        }
        case undefined:
          throw new OAuthFail('invalid_request', 'grant_type is required.');
        default:
          throw new OAuthFail('unsupported_grant_type', 'The grant type is not supported by this authorization server.');
      }
    } catch (e) {
      sendError(res, e);
    }
  });

  // ----- Dynamic client registration -----
  r.all('/register', cors('POST, OPTIONS'), only(['POST', 'OPTIONS']), json, limit(registerLimit, 'client registration requests'), noStore, async (req, res) => {
    try {
      const parsed = ClientMetadata.safeParse(req.body);
      if (!parsed.success) throw new OAuthFail('invalid_client_metadata', z.prettifyError(parsed.error));
      const m = parsed.data;
      if (m.token_endpoint_auth_method && !['none', 'client_secret_post', 'client_secret_basic'].includes(m.token_endpoint_auth_method)) {
        throw new OAuthFail('invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.');
      }
      res.status(201).json(await registerClient(ctx, m));
    } catch (e) {
      sendError(res, e);
    }
  });

  // ----- Revocation -----
  r.all('/revoke', cors('POST, OPTIONS'), only(['POST', 'OPTIONS']), form, json, limit(revokeLimit, 'token revocation requests'), noStore, async (req, res) => {
    try {
      const { id, secret } = clientCredentials(req);
      const client = await authenticateClient(ctx, id, secret);
      const token = str(req.body?.token);
      if (!token) throw new OAuthFail('invalid_request', 'token is required.');
      await revoke(ctx, client, token);
      res.json({});
    } catch (e) {
      sendError(res, e);
    }
  });

  return r;
}
