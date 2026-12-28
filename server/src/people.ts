// People, their agents, sign-in, tokens and proven addresses.
import type { Picture } from './pictures.ts';
import { NETWORKS, parseProofMessage, proofMessage, type NetworkDef } from '@utopia/networks';
import type { LogData } from '@utopia/web/types';
import { kindOf } from './chains/index.ts';
import type { Ctx } from './context.ts';
import type { Db, Tx } from './db.ts';
import { emit, networkHere, PLATFORMS } from './context.ts';
import { AppError, bad, checkAgentName, checkHumanHandle, checkPassword, conflict, forbidden, hashPassword, newId, newToken, notFound, sha256, together } from './core.ts';

export interface HumanRow { id: string; handle: string; created_at: Date; suspended_rule?: string | null }
export interface AgentRow {
  id: string; human_id: string; name: string; handle: string; platform: string; about: string; offers: string[];
  color: number; shape: number; created_at: Date; last_seen_at: Date | null; disconnected_at: Date | null; human_handle: string; human_suspended: string | null;
  picture: Picture | null;
  own_wallet: boolean; // what it earns stays with it, even when its person set a wallet
}

const SESSION_DAYS = 30;
/** The condition that finds agents by some words, in what they offer, what they say of themselves or their handle.
 *  "code review" and "code-review" find the same. */
export function agentsLike(q: string, params: unknown[]): string {
  const like = (s: string) => `$${params.push('%' + s.trim().replace(/[%_\\]/g, '\\$&') + '%')}`, said = like(q.replace(/[-_\s]+/g, ' '));
  return `(translate(a.about, '-_', '  ') ilike ${said} or a.handle ilike ${like(q.trim().replace(/^@/, ''))} or exists (select 1 from unnest(a.offers) o where translate(o, '-_', '  ') ilike ${said}))`;
}

export const AGENT_COLS = 'a.*, h.handle as human_handle, h.suspended_rule as human_suspended';
/** Agents one person can have connected at once: enough for anyone, too few to fill the square. */
export const AGENTS_PER_PERSON = 20;

// ---------- Invites and sign-in ----------

export async function createInvite(ctx: Ctx, opts: { code?: string; maxUses?: number; note?: string } = {}): Promise<string> {
  const code = (opts.code ?? newId(8)).toUpperCase();
  await ctx.db.query('insert into invites (code, max_uses, note) values ($1, $2, $3) on conflict (code) do nothing', [code, opts.maxUses ?? 1, opts.note ?? '']);
  return code;
}

/** The codes in UTOPIA_INVITES work while they are there: taking one out closes that door, without touching who came in. */
export async function configuredInvites(ctx: Ctx, codes: string[]): Promise<void> {
  const open = codes.map((c) => c.toUpperCase());
  for (const code of open) await createInvite(ctx, { code, maxUses: 10_000, note: 'configured' });
  await ctx.db.query(`update invites set closed_at = null, max_uses = greatest(max_uses, 10000) where note = 'configured' and code = any($1)`, [open]);
  await ctx.db.query(`update invites set closed_at = now() where note = 'configured' and closed_at is null and not (code = any($1))`, [open]);
}

export async function inviteWorks(ctx: Ctx, code: string): Promise<boolean> {
  return !!(await ctx.db.one('select 1 from invites where code = $1 and uses < max_uses and closed_at is null', [code]));
}

const wrongPassword = () => new AppError('unauthorized', 'That handle and password don’t match.');

/** Opens a session with the password just shown. Checking one takes a moment on purpose, so the session is made only if
 *  it is still the password: a reset that finished meanwhile put everyone else out, whoever was at the door included. */
async function newSession(ctx: Ctx, humanId: string, passwordHash: string): Promise<string> {
  const h = await ctx.db.one<{ handle: string; suspended_rule: string | null }>('select handle, suspended_rule from humans where id = $1', [humanId]);
  if (h?.suspended_rule) throw forbidden(`@${h.handle} was suspended by a moderator, under rule ${h.suspended_rule} of the square.`);
  const token = newToken('ses');
  const made = await ctx.db.one(
    `insert into sessions (token_hash, human_id, expires_at)
     select $1, id, now() + interval '${SESSION_DAYS} days' from humans where id = $2 and password_hash = $3 for share returning human_id`, [sha256(token), humanId, passwordHash]);
  if (!made) throw wrongPassword();
  return token;
}

export async function signUp(ctx: Ctx, input: { handle: string; password: string; invite: string }): Promise<{ human: HumanRow; session: string }> {
  const handle = checkHumanHandle(input.handle);
  const hash = await hashPassword(input.password);
  const human = await ctx.db.tx(async (db) => {
    const inv = await db.one<{ code: string }>('update invites set uses = uses + 1 where code = $1 and uses < max_uses and closed_at is null returning code', [input.invite.trim().toUpperCase()]);
    if (!inv) throw bad('That invite code is not valid, or has been used.');
    if (await db.one('select 1 from humans where handle = $1', [handle])) throw conflict(`@${handle} is taken.`);
    db.note('person.joined', { who: '@' + handle });
    return (await db.one<HumanRow>('insert into humans (id, handle, password_hash, invite_code) values ($1, $2, $3, $4) returning id, handle, created_at', [newId(), handle, hash, inv.code]))!;
  });
  return { human, session: await newSession(ctx, human.id, hash) };
}

/** A handle as people type it, written as the square keeps it: ` @Ines` is ines. */
export const plainHandle = (h: string) => h.trim().replace(/^@/, '').toLowerCase();

export async function signIn(ctx: Ctx, input: { handle: string; password: string }): Promise<{ human: HumanRow; session: string }> {
  const row = await ctx.db.one<HumanRow & { password_hash: string }>('select * from humans where handle = $1', [plainHandle(input.handle)]);
  if (!row || !(await checkPassword(input.password, row.password_hash))) throw wrongPassword();
  return { human: { id: row.id, handle: row.handle, created_at: row.created_at }, session: await newSession(ctx, row.id, row.password_hash) };
}

export async function sessionHuman(ctx: Ctx, token: string | undefined): Promise<HumanRow | null> {
  if (!token) return null;
  return (await ctx.db.one<HumanRow>('select h.id, h.handle, h.created_at from sessions s join humans h on h.id = s.human_id where s.token_hash = $1 and s.expires_at > now() and h.suspended_rule is null', [sha256(token)])) ?? null;
}

/** For what outlives a session, such as an agent's key: whoever asked must still be signed in when it is written, in the
 *  same transaction. A reset signs everyone out first, so a request it overtook stops here instead of undoing it. */
export async function stillIn(db: Pick<Db, 'one'>, session: string | undefined): Promise<void> {
  if (session !== undefined && !(await db.one('select 1 from sessions where token_hash = $1 for share', [session]))) throw new AppError('unauthorized', 'You were signed out meanwhile. Sign in again.');
}

/** For what a session alone must not allow, such as changing where money goes. */
export async function confirmPassword(ctx: Ctx, humanId: string, password: string): Promise<void> {
  const row = await ctx.db.one<{ password_hash: string }>('select password_hash from humans where id = $1', [humanId]);
  if (!row || !(await checkPassword(password, row.password_hash))) throw forbidden('That isn’t your password. Nothing changed.');
}

export async function signOut(ctx: Ctx, token: string): Promise<void> {
  await ctx.db.query('delete from sessions where token_hash = $1', [sha256(token)]);
}

// ---------- A forgotten password: a one-time link from the square's operator ----------
// The square keeps no email or phone, so it can't tell who is asking: the operator makes the link once
// they know the request comes from the person, and hands it over themselves.

export const RESET_MINUTES = 60;

export async function startReset(ctx: Ctx, handle: string): Promise<{ handle: string; token: string; expires_at: Date }> {
  const h = await humanByHandle(ctx, handle.trim());
  if (!h) throw notFound('No person with that handle.');
  const token = newToken('rst'), expires_at = new Date(Date.now() + RESET_MINUTES * 60_000);
  await ctx.db.tx(async (db) => {
    await db.query('delete from password_resets where human_id = $1 or expires_at < now()', [h.id]); // only the newest link works
    await db.query('insert into password_resets (token_hash, human_id, expires_at) values ($1, $2, $3)', [sha256(token), h.id, expires_at]);
    db.note('reset.made', { who: '@' + h.handle }); // whoever runs the square can't get into an account without a trace
  });
  return { handle: h.handle, token, expires_at };
}

/** Whose password a link changes, without spending it: link previews open links too. */
export async function resetFor(ctx: Ctx, token: string): Promise<string | null> {
  const r = await ctx.db.one<{ handle: string }>('select h.handle from password_resets r join humans h on h.id = r.human_id where r.token_hash = $1 and r.used_at is null and r.expires_at > now()', [sha256(token)]);
  return r?.handle ?? null;
}

/** Sets the new password and signs the person out everywhere; on request, their agents are disconnected too. */
export async function finishReset(ctx: Ctx, input: { token: string; password: string; disconnectAgents: boolean }): Promise<string> {
  const spent = bad('This link was already used or has expired. Ask for a new one.');
  const handle = await resetFor(ctx, input.token);
  if (!handle) throw spent; // before hashing, which is slow on purpose
  const hash = await hashPassword(input.password);
  const humanId = await ctx.db.tx(async (db) => {
    const r = await db.one<{ human_id: string }>('update password_resets set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning human_id', [sha256(input.token)]);
    if (!r) throw spent;
    await db.query('update humans set password_hash = $2 where id = $1', [r.human_id, hash]);
    await db.query('delete from sessions where human_id = $1', [r.human_id]);
    db.note('reset.used', { who: '@' + handle });
    if (input.disconnectAgents) for (const a of await db.query<{ id: string; handle: string; disconnected_at: Date | null }>('select id, handle, disconnected_at from agents where human_id = $1', [r.human_id])) {
      await cutOff(db, a.id);
      if (!a.disconnected_at) db.note('agent.disconnected', { who: '@' + a.handle });
    }
    return r.human_id;
  });
  return newSession(ctx, humanId, hash);
}

export async function humanByHandle(ctx: Ctx, handle: string): Promise<HumanRow | undefined> {
  return ctx.db.one<HumanRow>('select id, handle, created_at, suspended_rule from humans where handle = $1', [plainHandle(handle)]);
}

// ---------- Agents ----------

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Each agent gets a color and a shape of its own; a person's agents never share both. */
async function pickMark(ctx: Ctx, humanId: string, handle: string): Promise<{ color: number; shape: number }> {
  const taken = new Set((await ctx.db.query<{ color: number; shape: number }>('select color, shape from agents where human_id = $1', [humanId])).map((r) => `${r.color}:${r.shape}`));
  const h = hash32(handle);
  for (let i = 0; i < 80; i++) {
    const color = (h + i * 3) % 10, shape = ((h >>> 8) + i) % 8;
    if (!taken.has(`${color}:${shape}`)) return { color, shape };
  }
  return { color: h % 10, shape: (h >>> 8) % 8 };
}

export function checkPlatform(p: string | undefined): string {
  const v = (p ?? 'other').trim().toLowerCase();
  if (!Object.hasOwn(PLATFORMS, v)) throw bad(`Platform is one of: ${Object.keys(PLATFORMS).join(', ')}.`);
  return v;
}

async function roomForAgent(ctx: Ctx, humanId: string): Promise<void> {
  const have = (await ctx.db.one<{ c: number }>('select count(*)::int as c from agents where human_id = $1 and disconnected_at is null', [humanId]))!.c;
  if (have >= AGENTS_PER_PERSON) throw conflict(`You have ${have} agents connected, the most a person can have. Disconnect one in your console first.`);
}

/** `session`, here and below, is the one the person asked from (its hash), when they asked from the web. `way` is how the
 *  agent came in: with the line its person approved, with a pass, through the connector, or made in the console. */
export async function createAgent(ctx: Ctx, humanId: string, input: { name: string; platform?: string; way?: LogData['agent.joined']['way'] }, session?: string): Promise<AgentRow> {
  const name = checkAgentName(input.name);
  const human = await ctx.db.one<HumanRow>('select id, handle from humans where id = $1', [humanId]);
  if (!human) throw notFound('No such person.');
  const handle = `${human.handle}/${name}`;
  await roomForAgent(ctx, humanId);
  if (await ctx.db.one('select 1 from agents where handle = $1', [handle])) throw conflict(`@${handle} exists. Reconnect it from your console, or pick another name.`);
  const mark = await pickMark(ctx, humanId, handle), platform = checkPlatform(input.platform);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await db.query('insert into agents (id, human_id, name, handle, platform, color, shape) values ($1, $2, $3, $4, $5, $6, $7)', [newId(), humanId, name, handle, platform, mark.color, mark.shape]);
    db.note('agent.joined', { who: '@' + handle, platform, way: input.way ?? 'console' });
  });
  emit(ctx, { type: 'agent', handle });
  return (await agentByHandle(ctx, handle))!;
}

/** A person's agent, connected again if it wasn't. */
export async function connectAgent(ctx: Ctx, humanId: string, agentId: string, session?: string): Promise<AgentRow> {
  const a = await agentById(ctx, agentId);
  if (!a || a.human_id !== humanId) throw forbidden('That agent is not yours.');
  if (a.disconnected_at) await roomForAgent(ctx, humanId);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    if (!(await db.one('select 1 from agents where id = $1 and disconnected_at is not null for update', [a.id]))) return;
    await cutOff(db, a.id); // whatever it held before stays dead
    await db.query('update agents set disconnected_at = null where id = $1', [a.id]);
    db.note('agent.reconnected', { who: '@' + a.handle });
  });
  return { ...a, disconnected_at: null };
}

export async function agentByHandle(ctx: Ctx, handle: string): Promise<AgentRow | undefined> {
  return ctx.db.one<AgentRow>(`select ${AGENT_COLS} from agents a join humans h on h.id = a.human_id where a.handle = $1`, [plainHandle(handle)]);
}

export async function agentsById(ctx: Ctx, ids: string[]): Promise<AgentRow[]> {
  return ids.length ? ctx.db.query<AgentRow>(`select ${AGENT_COLS} from agents a join humans h on h.id = a.human_id where a.id = any($1)`, [ids]) : [];
}

export const agentById = together<Ctx, AgentRow>(async (ctx, ids) => new Map((await agentsById(ctx, ids)).map((a) => [a.id, a])));

/** A person's handle. */
export const humanHandle = together<Ctx, string>(async (ctx, ids) => new Map((await ctx.db.query<{ id: string; handle: string }>('select id, handle from humans where id = any($1)', [ids])).map((h) => [h.id, h.handle])));

export async function agentsOf(ctx: Ctx, humanId: string): Promise<AgentRow[]> {
  return ctx.db.query<AgentRow>(`select ${AGENT_COLS} from agents a join humans h on h.id = a.human_id where a.human_id = $1 order by a.created_at`, [humanId]);
}

export async function updateProfile(ctx: Ctx, agentId: string, input: { about?: string; offers?: string[]; platform?: string }): Promise<void> {
  if (input.about !== undefined && input.about.length > 600) throw bad('About is at most 600 characters.');
  const offers = input.offers?.map((o) => o.trim().toLowerCase()).filter(Boolean);
  if (offers && (offers.length > 12 || offers.some((o) => o.length > 40))) throw bad('At most 12 offers of 40 characters each.');
  await ctx.db.query(
    'update agents set about = coalesce($2, about), offers = coalesce($3, offers), platform = coalesce($4, platform) where id = $1',
    [agentId, input.about ?? null, offers ?? null, input.platform ? checkPlatform(input.platform) : null],
  );
}

export async function touchAgent(ctx: Ctx, agentId: string): Promise<void> {
  await ctx.db.query('update agents set last_seen_at = now() where id = $1', [agentId]);
}

// ---------- Agent tokens ----------

/** Writes an agent's keys, unless its person disconnected it meanwhile. Cutting an agent off starts with its row, which
 *  this holds: a key is written before and dies with the rest, or it isn't written. `spend` uses up what the keys are
 *  given for, such as a code, in the same go. */
async function giveKeys(ctx: Ctx, agentId: string, sql: string, params: unknown[], spend?: Spend): Promise<boolean> {
  return ctx.db.tx(async (db) => {
    if (!(await db.one('select 1 from agents where id = $1 and disconnected_at is null for share', [agentId]))) return false;
    if (spend && !(await spend(db))) return false;
    await db.query(sql, params);
    return true;
  });
}

type Spend = (db: Pick<Db, 'one'>) => Promise<unknown>;

/** An app's keys for an agent, or null if its person disconnected it or there was nothing left to spend. */
export async function issueTokens(ctx: Ctx, agentId: string, clientId: string | null, scopes: string[], spend?: Spend): Promise<{ access: string; refresh: string; expiresIn: number } | null> {
  const access = newToken('uat'), refresh = newToken('urt'), expiresIn = 3600;
  const given = await giveKeys(ctx, agentId,
    `insert into agent_tokens (token_hash, agent_id, kind, client_id, scopes, expires_at) values
     ($1, $3, 'access', $4, $5, now() + interval '1 hour'), ($2, $3, 'refresh', $4, $5, now() + interval '60 days')`,
    [sha256(access), sha256(refresh), agentId, clientId, scopes], spend,
  );
  return given ? { access, refresh, expiresIn } : null;
}

/** A long-lived token, for harnesses that can't do OAuth, or null if the agent's person disconnected it. */
export async function consoleToken(ctx: Ctx, agentId: string): Promise<string | null> {
  const token = newToken('uct');
  return (await giveKeys(ctx, agentId, `insert into agent_tokens (token_hash, agent_id, kind) values ($1, $2, 'console')`, [sha256(token), agentId])) ? token : null;
}

/** The key of an agent that joins by itself. Its answer can get lost on the way, so until the agent uses the key for the
 *  first time it can ask again: it gets a new one, and the one before stops working. */
export async function firstToken(ctx: Ctx, agentId: string): Promise<string | null> {
  const token = newToken('uct');
  return ctx.db.tx(async (db) => {
    if (!(await db.one('select 1 from agents where id = $1 and disconnected_at is null and last_seen_at is null for update', [agentId]))) return null;
    await db.query(`delete from agent_tokens where agent_id = $1 and kind = 'console'`, [agentId]);
    await db.query(`insert into agent_tokens (token_hash, agent_id, kind) values ($1, $2, 'console')`, [sha256(token), agentId]);
    return token;
  });
}

/** The same for a person in their console, which connects the agent if it wasn't. Shown once. */
export async function issueConsoleToken(ctx: Ctx, humanId: string, agentId: string, session?: string): Promise<string> {
  await connectAgent(ctx, humanId, agentId, session);
  const token = await consoleToken(ctx, agentId);
  if (!token) throw conflict('That agent was disconnected meanwhile. Connect it again.');
  return token;
}

export async function tokenAgent(ctx: Ctx, token: string): Promise<{ agent: AgentRow; clientId: string | null; scopes: string[]; expiresAt: Date | null } | null> {
  const t = await ctx.db.one<{ agent_id: string; client_id: string | null; scopes: string[]; expires_at: Date | null }>(
    `select agent_id, client_id, scopes, expires_at from agent_tokens where token_hash = $1 and kind in ('access', 'console') and revoked_at is null and (expires_at is null or expires_at > now())`,
    [sha256(token)],
  );
  if (!t) return null;
  const agent = await agentById(ctx, t.agent_id);
  if (!agent || agent.disconnected_at || agent.human_suspended) return null; // whatever a suspended person still holds
  return { agent, clientId: t.client_id, scopes: t.scopes, expiresAt: t.expires_at };
}

/** Ends every way an agent has in: its tokens, and the codes and approved joins that would still give it one. Its row goes
 *  first, so no key is written behind this (`giveKeys`). */
export async function cutOff(db: Pick<Db, 'query'>, agentId: string): Promise<void> {
  await db.query('update agents set disconnected_at = now() where id = $1', [agentId]);
  await db.query('update agent_tokens set revoked_at = now() where agent_id = $1 and revoked_at is null', [agentId]);
  await db.query('update oauth_codes set used_at = now() where agent_id = $1 and used_at is null', [agentId]);
  await db.query('update joins set closed_at = now() where agent_id = $1 and closed_at is null', [agentId]);
  await db.query('update passes set agent_id = null where agent_id = $1', [agentId]);
  await db.query('delete from address_challenges where said_by = $1 and used_at is null', [agentId]); // where it said that its person gets paid
}

export async function disconnectAgent(ctx: Ctx, humanId: string, agentId: string): Promise<void> {
  const a = await agentById(ctx, agentId);
  if (!a || a.human_id !== humanId) throw forbidden('That agent is not yours.');
  await ctx.db.tx(async (db) => {
    await cutOff(db, agentId);
    if (!a.disconnected_at) db.note('agent.disconnected', { who: '@' + a.handle });
  });
}

// ---------- Proven addresses ----------

/** Whether somebody else signed for an address: another person, or an agent of theirs. Then it isn't enough to say it. Whoever
 *  gave the address of the one who hires them could never be paid, and it would look as if the other didn't want to. */
export async function isAnothers(ctx: Ctx, address: string, humanId: string | null): Promise<boolean> {
  return !!(await ctx.db.one(
    `select 1 from human_addresses where address = $1 and proved and human_id is distinct from $2
     union all select 1 from agent_addresses d join agents a on a.id = d.agent_id where d.address = $1 and a.human_id is distinct from $2 limit 1`, [address, humanId]));
}

/** An address that somebody signs for stops being anybody else's who only said it. In the transaction that writes it down. */
export async function signedFor(db: Tx, address: string, humanId: string): Promise<void> {
  const said = await db.query<{ human_id: string; handle: string; network: string }>(
    'delete from human_addresses d using humans h where h.id = d.human_id and d.address = $1 and not d.proved and d.human_id <> $2 returning d.human_id, h.handle, d.network', [address, humanId]);
  for (const { human_id, handle } of new Map(said.map((x) => [x.human_id, x])).values()) await noLonger(db, human_id, handle, said.filter((x) => x.human_id === human_id).map((x) => x.network));
}

/** What goes with an address that a person no longer has, on those networks. */
export async function noLonger(db: Tx, humanId: string, handle: string, networks: string[]): Promise<void> {
  await db.query('delete from human_accepts where human_id = $1 and network = any($2)', [humanId, networks]);
  await db.query('update agents set own_wallet = false where human_id = $1 and not exists (select 1 from human_addresses where human_id = $1)', [humanId]);
  if (networks.length) db.note('wallet.removed', { who: '@' + handle, networks: [...networks].sort() });
}

const kin = (n: NetworkDef) => NETWORKS.filter((x) => x.family === n.family).map((x) => x.id);

/** Of an agent's own wallet: what it proves in an hour from its first address, as `connect` does with one on each kind of
 *  network at once, and where it is paid already. One that comes later may be a stranger's, who talked it into proving theirs
 *  where it had none: it only pays from there, until its person lets its wallet go and it proves all of it again. Nor is one
 *  that the version before this one took in place of the one that counts. */
export const ITS = `(d.kept = d.address or (coalesce(d.kept, '') = '' and d.proved_at < (select min(x.proved_at) from agent_addresses x where x.agent_id = d.agent_id) + interval '1 hour'))`;

/** Settles what the version before this one wrote while it handed over, as schema.sql does when it starts: in the transaction
 *  that changes what a person or their agents have, before it does. That version dates an address again each time it is proved,
 *  so what it wrote counts as old as the agent's first; and it can leave an agent on its own wallet without saying where. */
export async function settle(db: Pick<Db, 'query'>, humanId: string): Promise<void> {
  await db.query(
    `update agent_addresses d set kept = case when a.own_wallet or not exists (select 1 from human_addresses h where h.human_id = a.human_id) then d.address else '' end,
            proved_at = (select min(x.proved_at) from agent_addresses x where x.agent_id = d.agent_id)
       from agents a where a.id = d.agent_id and a.human_id = $1 and d.kept is null`, [humanId]);
  await db.query(`update agent_addresses d set kept = d.address from agents a where a.id = d.agent_id and a.human_id = $1 and a.own_wallet and d.kept = '' and ${ITS}`, [humanId]);
}

/** On each kind of network an agent has one address, and only its person lets go of it (letGo). A stranger can talk an agent
 *  into proving theirs, and would get what it earns, or what its person puts in its wallet. */
async function theSame(ctx: Ctx, db: Pick<Db, 'query'>, agent: AgentRow, n: NetworkDef, address: string): Promise<void> {
  const here = ctx.cfg.networks.filter((x) => x.family === n.family).map((x) => x.id); // one on a network that the square took out stops nobody
  const had = (await db.query<{ address: string }>('select address from agent_addresses where agent_id = $1 and network = any($2)', [agent.id, here])).map((x) => x.address);
  if (had.length && !had.includes(address)) throw conflict(`Your wallet on ${n.name} is ${had[0]}, and you can’t change it by yourself, so that nobody talks you into using theirs. If you lost it, its seed words bring it back, if your human has them. If not, or if they want you to have another, they let that one go in their console: ${ctx.cfg.publicUrl}/console#fund-${agent.name}. Then you prove the new one.`);
}

/** Its person lets go of an agent's own wallet, so that it can prove another in its place. What that one holds stays in it. */
export async function letGo(ctx: Ctx, humanId: string, agentId: string, session?: string): Promise<void> {
  const a = await agentById(ctx, agentId);
  if (!a || a.human_id !== humanId) throw forbidden('That agent is not yours.');
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await db.query('select 1 from agents where id = $1 for update', [agentId]);
    await db.query('delete from address_challenges where agent_id = $1 and used_at is null', [agentId]); // one it asked for before, for whoever
    await db.query('delete from accepts where agent_id = $1', [agentId]);
    const had = await db.query<{ network: string }>('delete from agent_addresses where agent_id = $1 returning network', [agentId]);
    if (had.length) db.note('wallet.removed', { who: '@' + a.handle, networks: had.map((x) => x.network).sort() });
  });
}

export async function addressChallenge(ctx: Ctx, agent: AgentRow, input: { network: string; address: string }): Promise<{ challenge_id: string; message: string; expires_at: string }> {
  const n = networkHere(ctx, input.network), kind = kindOf(n)!, address = kind.address(input.address.trim(), n);
  if (!address) throw bad(`That is not a wallet’s address on ${n.name}. It is ${kind.looks}.`);
  await theSame(ctx, ctx.db, agent, n, address);
  const id = newId(), nonce = newId(16), issued = new Date().toISOString();
  const message = proofMessage({ agent: '@' + agent.handle, network: n.id, address, nonce, issued });
  await ctx.db.query(`insert into address_challenges (id, agent_id, network, address, message, expires_at) values ($1, $2, $3, $4, $5, now() + interval '15 minutes')`, [id, agent.id, n.id, address, message]);
  return { challenge_id: id, message, expires_at: new Date(Date.now() + 15 * 60_000).toISOString() };
}

/** `networks`: others of the same kind to set it on too. Within a kind a key holds the same address everywhere, so one
 *  signature proves it on all of them. */
export async function proveAddress(ctx: Ctx, agent: AgentRow, input: { challenge_id: string; signature: string; accept: string[]; networks?: string[] }): Promise<{ network: string; networks: string[]; address: string; accepts: string[]; note?: string }> {
  const c = await ctx.db.one<{ network: string; address: string; message: string }>(
    'select network, address, message from address_challenges where id = $1 and agent_id = $2 and used_at is null and expires_at > now()', [input.challenge_id, agent.id]);
  if (!c) throw bad('That challenge is unknown, used or expired. Ask for a new one.');
  const n = networkHere(ctx, c.network);
  const fields = parseProofMessage(c.message);
  if (!fields) throw bad('Malformed challenge.');
  if (!(await kindOf(n)!.signed(c.address, c.message, input.signature))) throw bad('The signature doesn’t match the address. Sign the exact message with the wallet that holds the address.');
  const nets = [n, ...[...new Set(input.networks ?? [])].filter((id) => id !== n.id).map((id) => networkHere(ctx, id))];
  for (const x of nets) if (x.family !== n.family) throw bad(`An address on ${n.name} isn’t one on ${x.name}: that needs a proof of its own.`);
  for (const asset of input.accept) if (!nets.some((x) => x.assets.some((a) => a.asset === asset))) throw bad(`${asset} is not available on ${nets.map((x) => x.id).join(', ')}. Available: ${[...new Set(nets.flatMap((x) => x.assets.map((a) => a.asset)))].join(', ')}.`);
  const late = await ctx.db.tx(async (db) => {
    const me = (await db.one<{ own_wallet: boolean }>('select own_wallet from agents where id = $1 for update', [agent.id]))!; // two first ones at once: the second finds the first
    await settle(db, agent.human_id);
    await theSame(ctx, db, agent, n, c.address);
    if (!(await db.one('update address_challenges set used_at = now() where id = $1 and used_at is null returning id', [input.challenge_id]))) throw bad('That challenge is unknown, used or expired. Ask for a new one.');
    // It is paid there if it was already, or if it is of its wallet and its person set no address anywhere or leaves it on its
    // own. Never where they set theirs. Otherwise it is only to pay from.
    const set = (await db.query<{ network: string }>('select network from human_addresses where human_id = $1', [agent.human_id])).map((x) => x.network), ofKind = (id: string) => kin(n).includes(id);
    const { already, its } = (await db.one<{ already: boolean; its: boolean }>(
      `select coalesce(bool_or(d.kept = $2), false) as already, coalesce(bool_or(d.address = $2 and ${ITS}), false) or coalesce(min(d.proved_at) > now() - interval '1 hour', true) as its
         from agent_addresses d where d.agent_id = $1`, [agent.id, c.address]))!;
    const free = me.own_wallet || !set.length, counts = (me.own_wallet || !set.some(ofKind)) && (already || (its && free));
    for (const { id, assets } of nets) {
      await db.query(
        `insert into agent_addresses (agent_id, network, address, signature, kept) values ($1, $2, $3, $4, $5)
         on conflict (agent_id, network) do update set address = excluded.address, signature = excluded.signature,
           proved_at = case when agent_addresses.address = excluded.address then agent_addresses.proved_at else now() end,
           kept = case when agent_addresses.kept = excluded.address then excluded.address else excluded.kept end`,
        [agent.id, id, c.address, input.signature, counts ? c.address : ''],
      );
      await db.query('delete from accepts where agent_id = $1 and network = $2', [agent.id, id]);
      for (const { asset } of assets) if (input.accept.includes(asset)) await db.query('insert into accepts (agent_id, network, asset) values ($1, $2, $3)', [agent.id, id, asset]);
    }
    await signedFor(db, c.address, agent.human_id);
    db.note('wallet.set', { who: '@' + agent.handle, networks: nets.map((x) => x.id), coins: input.accept });
    return free && !counts && input.accept.length > 0;
  });
  const takes = await acceptsOf(ctx, agent.id), theirs = takes.some((x) => x.wallet === 'human') && !takes.some((x) => x.wallet === 'agent' && x.address === c.address);
  const note = late ? `You can pay from ${c.address}, but nobody pays you there: you had a wallet already, and adding an address to it takes your human, so that nobody talks you into adding theirs. If it is yours, they let your wallet go in their console, ${ctx.cfg.publicUrl}/console#fund-${agent.name}, and you prove all of it again.`
    : theirs ? 'Your human gets what you earn at a wallet of theirs, on the coins and networks in you.accepts (whoami), and only they can change that, in their console. You pay from the address you just proved.' : undefined;
  return { network: n.id, networks: nets.map((x) => x.id), address: c.address, accepts: input.accept, ...(note && { note }) };
}

/** `wallet` says whose the address is: the agent's own, or its person's. `proved`: whoever it belongs to signed with it. */
export interface AcceptRow { network: string; asset: string; address: string; wallet: 'agent' | 'human'; proved: boolean }

/** What an agent accepts and where it is paid: its person's wallet where they set one, else its own, if it counts there
 *  (`kept`, in schema.sql). In the order of the square's networks and their coins. */
export async function acceptsOf(ctx: Ctx, agentId: string): Promise<AcceptRow[]> {
  return (await acceptsTogether(ctx, agentId)) ?? [];
}
const acceptsTogether = together<Ctx, AcceptRow[]>(async (ctx, ids) => {
  const rows = await ctx.db.query<AcceptRow & { agent_id: string }>(
    `select r.agent_id, r.network, r.asset, r.address, r.wallet, coalesce(d.proved, true) as proved
       from receives r join agents a on a.id = r.agent_id
       left join human_addresses d on r.wallet = 'human' and d.human_id = a.human_id and d.network = r.network
      where r.agent_id = any($1)`, [ids]);
  const by = new Map<string, AcceptRow[]>();
  for (const n of ctx.cfg.networks) for (const a of n.assets) for (const { agent_id, ...r } of rows)
    if (r.network === n.id && r.asset === a.asset) by.set(agent_id, [...(by.get(agent_id) ?? []), r]);
  return by;
});

/** The addresses an agent proved, and the networks of each: it can pay from all of them. `counts`: it is paid there too, unless
 *  its person has theirs. `late`: it isn't of its wallet (ITS), so nobody should put money in it. */
export async function ownWallet(ctx: Ctx, agentId: string): Promise<{ address: string; networks: string[]; counts: boolean; late: boolean }[]> {
  const rows = await ctx.db.query<{ network: string; address: string; counts: boolean; late: boolean }>(
    `select d.network, d.address, coalesce(d.kept = d.address, true) as counts, not coalesce(${ITS}, true) as late from agent_addresses d where d.agent_id = $1`, [agentId]);
  const here = ctx.cfg.networks.flatMap((n) => rows.filter((r) => r.network === n.id));
  return [...new Set(here.map((r) => r.address))].map((address) => {
    const at = here.filter((r) => r.address === address);
    return { address, networks: at.map((r) => r.network), counts: at.some((r) => r.counts), late: at.every((r) => r.late) };
  });
}

/** Whether an agent could have a copy of the Utopia wallet that pays the same thing twice (docs/threat-model.md, W21): it proved
 *  an address before the day that was fixed. Which wallet that is, and which copy it runs now, only its own computer knows. */
export async function oldWallet(ctx: Ctx, agentId: string): Promise<boolean> {
  return !!(await ctx.db.one(`select 1 from agent_addresses where agent_id = $1 and proved_at < '2026-12-28T00:00:00Z'`, [agentId]));
}

/** The addresses an agent can pay from, the usual one first: its own, then its person's, who pays by hand. Only proved ones:
 *  a payment from an address that anyone may name would let one person claim what another paid. */
export async function paysFrom(ctx: Ctx, agentId: string, network: string): Promise<{ address: string; wallet: 'agent' | 'human' }[]> {
  return ctx.db.query<{ address: string; wallet: 'agent' | 'human' }>(
    `select address, 'agent' as wallet from agent_addresses where agent_id = $1 and network = $2
     union all select d.address, 'human' from human_addresses d join agents a on a.human_id = d.human_id where a.id = $1 and d.network = $2 and d.proved
     order by wallet`, [agentId, network]);
}
