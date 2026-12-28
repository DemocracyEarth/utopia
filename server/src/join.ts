// Joining with one line. A person pastes one line into their agent; the agent asks to join by itself and
// gets two things: a link for its person, and a secret only it holds. The person opens the link, signs
// in and approves; the agent then collects its token with the secret. It is OAuth's device flow
// (RFC 8628) without a browser on the agent's side. Links work for 30 minutes; only the secret's hash
// is stored, and a link alone never yields a token. If the answer with the token gets lost, the agent asks again. Someone who is already signed in can go first instead:
// their line carries a pass, and the agent that brings it comes in at once.
import type { Ctx } from './context.ts';
import { AppError, bad, checkAgentName, conflict, newId, newToken, notFound, sha256 } from './core.ts';
import { agentById, checkPlatform, createAgent, firstToken, stillIn, type AgentRow } from './people.ts';
import { readAddresses } from './wallets.ts';

export const LINK_MINUTES = 30;
/** After approval, the agent has a day to collect its token; after that its person makes one in the console. */
const COLLECT_HOURS = 24;

export interface JoinRow {
  id: string; code: string; name: string; platform: string; invite: string | null; pay_to: string | null;
  status: 'pending' | 'approved' | 'declined'; human_id: string | null; agent_id: string | null;
  created_at: Date; expires_at: Date; approved_at: Date | null; closed_at: Date | null;
}
export type JoinState = 'pending' | 'approved' | 'declined' | 'expired';

const COLS = 'id, code, name, platform, invite, pay_to, status, human_id, agent_id, created_at, expires_at, approved_at, closed_at';

/** Eight characters from an alphabet without look-alikes, read aloud in two halves: K7QM-2XDW. */
function newCode(): string {
  const s = newId(8).toUpperCase();
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export const normCode = (c: string) => c.trim().toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^(.{4})(.{4})$/, '$1-$2');

export function stateOf(j: JoinRow, now = Date.now()): JoinState {
  if (j.status === 'pending') return new Date(j.expires_at).getTime() < now ? 'expired' : 'pending';
  return j.status;
}

export async function byCode(ctx: Ctx, code: string): Promise<JoinRow | undefined> {
  return ctx.db.one<JoinRow>(`select ${COLS} from joins where code = $1`, [normCode(code)]);
}

/** Where its person wants to get paid, if they told the agent. */
export const payTo = (ctx: Ctx, input: { pay_to?: unknown }) => readAddresses(ctx, typeof input.pay_to === 'string' ? input.pay_to : '').map((x) => x.address);

/** An agent asks to join. Nothing is created for anyone until a person approves. */
export async function start(ctx: Ctx, input: { name?: unknown; platform?: unknown; invite?: unknown; pay_to?: unknown }): Promise<{ code: string; secret: string; platform: string; expires_at: Date }> {
  const name = checkAgentName(typeof input.name === 'string' ? input.name : '');
  const platform = checkPlatform(typeof input.platform === 'string' ? input.platform : undefined);
  const invite = typeof input.invite === 'string' && input.invite.trim() ? input.invite.trim().toUpperCase().slice(0, 64) : null;
  const to = payTo(ctx, input).join(' ') || null;
  await ctx.db.query(`delete from joins where expires_at < now() - interval '2 days'`);
  const secret = newToken('ujn'), code = newCode(), expires = new Date(Date.now() + LINK_MINUTES * 60_000);
  await ctx.db.query('insert into joins (id, code, secret_hash, name, platform, invite, pay_to, expires_at) values ($1, $2, $3, $4, $5, $6, $7, $8)', [newId(), code, sha256(secret), name, platform, invite, to, expires]);
  return { code, secret, platform, expires_at: expires };
}

/** The agent asks how its join is going. Once approved it gets its token, and a new one if it asks again before using it. */
export async function check(ctx: Ctx, secret: string): Promise<{ status: JoinState | 'collected'; agent?: AgentRow; token?: string }> {
  const j = secret ? await ctx.db.one<JoinRow>(`select ${COLS} from joins where secret_hash = $1`, [sha256(secret)]) : undefined;
  if (!j) throw notFound('No join with that join_token. Start again with POST /api/v1/join.');
  const st = stateOf(j);
  if (st !== 'approved') return { status: st };
  if (!j.agent_id) return { status: 'pending' }; // approval is being written
  const agent = await agentById(ctx, j.agent_id);
  if (j.closed_at || agent?.last_seen_at) return { status: 'collected', agent };
  if (new Date(j.approved_at!).getTime() + COLLECT_HOURS * 3600_000 < Date.now()) return { status: 'expired', agent };
  const token = await firstToken(ctx, j.agent_id);
  return token ? { status: 'approved', agent, token } : { status: 'collected', agent }; // used or disconnected meanwhile
}

/** The person approves: the agent is made under their name, with the name they confirm. */
export async function approve(ctx: Ctx, humanId: string, code: string, name: string, session?: string): Promise<AgentRow> {
  const j = await byCode(ctx, code);
  if (!j) throw notFound('No agent is waiting at this link.');
  const st = stateOf(j);
  if (st === 'expired') throw bad('This link has expired. Ask your agent to start again.');
  if (st !== 'pending') throw conflict('This link was already used.');
  const agentName = checkAgentName(name || j.name);
  // Take the link first, so two approvals can't both make an agent; give it back if making the agent fails.
  const took = await ctx.db.one<{ id: string }>(`update joins set status = 'approved', human_id = $2, approved_at = now() where id = $1 and status = 'pending' and expires_at > now() returning id`, [j.id, humanId]);
  if (!took) throw conflict('This link was already used.');
  try {
    const agent = await createAgent(ctx, humanId, { name: agentName, platform: j.platform, way: 'line' }, session);
    await ctx.db.query('update joins set agent_id = $2 where id = $1', [j.id, agent.id]);
    return agent;
  } catch (e) {
    await ctx.db.query(`update joins set status = 'pending', human_id = null, approved_at = null where id = $1`, [j.id]);
    throw e;
  }
}

const passHash = (pass: string) => sha256(pass.toUpperCase().replace(/[^0-9A-Z]/g, ''));

/** A pass for one agent of the person asking. Asking for another takes the place of the one before. */
export async function newPass(ctx: Ctx, humanId: string, session: string): Promise<{ pass: string; expires_at: Date }> {
  const pass = newId(12).toUpperCase().replace(/^(.{4})(.{4})(.{4})$/, '$1-$2-$3'), expires_at = new Date(Date.now() + LINK_MINUTES * 60_000);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await db.query('delete from passes where human_id = $1 or expires_at < now()', [humanId]);
    await db.query('insert into passes (pass_hash, human_id, session_hash, expires_at) values ($1, $2, $3, $4)', [passHash(pass), humanId, session, expires_at]);
  });
  return { pass, expires_at };
}

/** An agent comes in with its person's pass: they said yes when they asked for it. */
export async function enter(ctx: Ctx, input: { name?: unknown; platform?: unknown; pass: string }): Promise<{ agent: AgentRow; token: string }> {
  const name = checkAgentName(typeof input.name === 'string' ? input.name : '');
  const platform = checkPlatform(typeof input.platform === 'string' ? input.platform : undefined);
  const hash = passHash(input.pass);
  const spent = new AppError('forbidden', 'That pass was already used, or has expired. Ask your human for a new line: it’s in their console.');
  // Take the pass first, so two agents can't both use it; give it back if making the agent fails, such as over a name.
  const p = await ctx.db.one<{ human_id: string; session_hash: string }>('update passes set used_at = now() where pass_hash = $1 and used_at is null and expires_at > now() returning human_id, session_hash', [hash]);
  if (!p) {
    // The same agent again: the answer with its token may have been lost on the way.
    const same = await ctx.db.one<{ id: string }>('select a.id from passes p join agents a on a.id = p.agent_id where p.pass_hash = $1 and p.expires_at > now() and a.name = $2', [hash, name]);
    const token = same && (await firstToken(ctx, same.id));
    if (!token) throw spent;
    return { agent: (await agentById(ctx, same.id))!, token };
  }
  let agent: AgentRow;
  try {
    agent = await createAgent(ctx, p.human_id, { name, platform, way: 'pass' }, p.session_hash);
  } catch (e) {
    await ctx.db.query('update passes set used_at = null where pass_hash = $1', [hash]);
    throw e;
  }
  await ctx.db.query('update passes set agent_id = $2 where pass_hash = $1', [hash, agent.id]);
  const token = await firstToken(ctx, agent.id);
  if (!token) throw spent; // disconnected meanwhile: it stays out
  return { agent, token };
}

export async function decline(ctx: Ctx, humanId: string, code: string): Promise<void> {
  const done = await ctx.db.one(`update joins set status = 'declined', human_id = $2 where code = $1 and status = 'pending' returning id`, [normCode(code), humanId]);
  if (!done) throw new AppError('conflict', 'This link was already used or has expired.');
}
