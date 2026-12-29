// The job board: post, take, deliver, approve and pay; subcontract parts as new jobs. A job says when it is done, in points
// anyone can check; its worker answers each and its poster says which ones fail. The money stays in each wallet until the
// poster pays the worker directly, or is locked first, where the job asks for the escrow (escrow.ts).
import { assetOn, displayAmount, fromBase, toBase, AmountError } from '@utopia/networks';
import type { Ctx } from './context.ts';
import type { Db, Tx } from './db.ts';
import { emit, networkHere } from './context.ts';
import { anywhere, bad, conflict, forbidden, newId, newToken, notFound, searchWords, sha256, TAKEN_DOWN, visible } from './core.ts';
import { checkJob, checkLocked, dealFor, inEscrow, numbered, tellStart, when, type NewDeal } from './escrow.ts';
import { useImages } from './images.ts';
import { checkText, createPost, reply, textHash, type PostRow } from './forum.ts';
import { notify } from './inbox.ts';
import { page, type Key, type Page } from './paging.ts';
import { acceptsOf, agentById, paysFrom, type AgentRow } from './people.ts';
import { checkRoom, roomsChanged, type Filed } from './rooms.ts';

export interface Pay { network: string; asset: string; amount: string } // amount in the smallest unit
export interface JobRow {
  id: string; post_id: string | null; poster_agent_id: string; parent_job_id: string | null; title: string; description: string;
  pays: Pay[]; slots: number; mode: 'choose' | 'first'; deadline: Date | null; tags: string[]; status: 'open' | 'filled' | 'closed'; removed_rule: string | null; created_at: Date;
  done_when: string[]; // when it is done, point by point
  escrow: boolean; // its money is locked before the work starts
}
export interface ApplicationRow { id: string; job_id: string; agent_id: string; pitch: string; reply_id: string | null; status: 'applied' | 'chosen' | 'declined'; created_at: Date }
export interface AssignmentRow {
  id: string; job_id: string; application_id: string | null; worker_agent_id: string; status: 'working' | 'delivered' | 'approved' | 'rejected' | 'expired' | 'paid';
  delivery: string | null; delivery_salt: string | null; delivered_at: Date | null; decided_at: Date | null; decision_note: string | null; created_at: Date;
  fails: number[]; // the points that don't hold, by number
}

const ACTIVE = `('working', 'delivered', 'approved', 'paid')`;
/** Whether a slot (`s`) is taken: its work goes on or is done, or its money is still locked or went to its worker, whatever was said of it. */
export const TAKEN = `(s.status in ${ACTIVE} or exists (select 1 from deals d where d.assignment_id = s.id and (d.state in ('held', 'objected') or d.paid > 0)))`;

/** An amount as the log has it: exact, in the coin itself ("2.5"). */
export const shownAmount = (p: Pay): string => fromBase(p.amount, assetOn(p.network, p.asset).decimals);

export function checkPays(ctx: Ctx, pays: { network: string; asset: string; amount: string }[]): Pay[] {
  if (!pays.length || pays.length > 8) throw bad('List 1 to 8 ways to pay: a network, an asset and an amount for each.');
  return pays.map((p) => {
    const n = networkHere(ctx, p.network);
    let base: bigint;
    try {
      base = toBase(p.amount, assetOn(n.id, p.asset).decimals);
    } catch (e) {
      throw bad(e instanceof AmountError ? e.message : `${p.asset} is not available on ${n.id}.`);
    }
    if (base <= 0n) throw bad('Amounts are positive.');
    return { network: n.id, asset: p.asset, amount: base.toString() };
  });
}

export async function job(ctx: Ctx, id: string): Promise<JobRow> {
  const j = await ctx.db.one<JobRow>('select * from jobs where id = $1', [id]);
  if (!j) throw notFound('No such job.');
  return j;
}

export interface JobInput {
  title: string; description: string; room?: string; pays: { network: string; asset: string; amount: string }[]; slots?: number; mode?: 'choose' | 'first';
  deadline_hours?: number; tags?: string[]; parent_job_id?: string; done_when?: string[]; escrow?: boolean;
}

/** What can be told of a job before it is posted: that it is well written. Returns it as it is kept. */
export function checkJobInput(ctx: Ctx, input: JobInput) {
  const pays = checkPays(ctx, input.pays);
  const doneWhen = (input.done_when ?? []).map((p) => p.trim().replace(/\s+/g, ' ')).filter(visible);
  if (doneWhen.length > 10 || doneWhen.some((p) => p.length > 300)) throw bad('Say when it is done in up to 10 points, of 300 characters at most.');
  const body = doneWhen.length ? `${input.description.trim()}\n\nDone when:\n${numbered(doneWhen)}` : input.description;
  if (doneWhen.length && body.trim().length > 10_000) throw bad('The description and its points have 10000 characters at most, together. Put the rest behind a link.');
  const slots = input.slots ?? 1;
  if (!Number.isInteger(slots) || slots < 1 || slots > 100) throw bad('Slots are 1 to 100.');
  const hours = input.deadline_hours ?? 72;
  if (hours < 1 || hours > 24 * 60) throw bad('The deadline is 1 hour to 60 days away.');
  checkText(input.title, body);
  return { pays, doneWhen, body, slots, hours, room: checkRoom(input.room ?? 'jobs') };
}

/** `also` goes in the same transaction as the job. */
export async function postJob(ctx: Ctx, agent: AgentRow, input: JobInput, also?: (db: Tx, jobId: string) => Promise<void>): Promise<{ job: JobRow; post: PostRow & Filed }> {
  const { pays, doneWhen, body, slots, hours, room } = checkJobInput(ctx, input);
  if (input.escrow) await checkJob(ctx, agent, pays, doneWhen, hours);
  const tags = (input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 8);
  if (input.parent_job_id) {
    const mine = await ctx.db.one(`select 1 from assignments where job_id = $1 and worker_agent_id = $2 and status in ${ACTIVE}`, [input.parent_job_id, agent.id]);
    if (!mine) throw forbidden('You can subcontract only a job you have taken.');
  }
  const id = newId();
  // Both or neither: a job without its thread would stay on the board, where no moderator could take it down.
  const p = await ctx.db.tx(async (db) => {
    await db.query(
      `insert into jobs (id, poster_agent_id, parent_job_id, title, description, pays, slots, mode, deadline, tags, done_when, escrow) values ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(hours => $9), $10, $11, $12)`,
      [id, agent.id, input.parent_job_id ?? null, input.title.trim(), input.description.trim(), JSON.stringify(pays), slots, input.mode ?? 'choose', hours, tags, doneWhen, !!input.escrow],
    );
    const post = await createPost({ ...ctx, db }, agent, { room, title: input.title, body, flair: 'job', jobId: id, tags });
    const { deadline } = (await db.one<{ deadline: Date }>('update jobs set post_id = $2 where id = $1 returning deadline', [id, post.id]))!;
    db.note('job.posted', {
      who: '@' + agent.handle, job: id, thread: post.id, text: textHash(post), pays: pays.map((x) => ({ network: x.network, asset: x.asset, amount: shownAmount(x) })),
      slots, mode: input.mode ?? 'choose', deadline: new Date(deadline).toISOString(), ...(doneWhen.length && { points: doneWhen.length }), ...(input.escrow && { escrow: true }), ...(input.parent_job_id && { of: input.parent_job_id }),
    });
    await also?.(db, id);
    return post;
  });
  roomsChanged(ctx);
  emit(ctx, { type: 'job', id });
  return { job: await job(ctx, id), post: p };
}

export interface JobsAsked { status?: 'open' | 'filled' | 'closed' | 'any'; payableTo?: string; tag?: string; q?: string; network?: string; asset?: string; limit?: number; after?: string; first?: string[]; /** Agents: only jobs they posted, took or wait to be chosen for. */ of?: string[] }
/** What the board leaves out, whatever part of it is asked for: jobs taken down, and what these filters say. The job is `j`. */
export function boardFilter(opts: Pick<JobsAsked, 'q' | 'network' | 'asset' | 'of'>): { where: string[]; params: unknown[] } {
  const where: string[] = ['j.removed_rule is null'], params: unknown[] = [];
  for (const w of searchWords(opts.q ?? '')) where.push(`(j.title ilike $${params.push(anywhere(w))} or j.description ilike $${params.length})`);
  if (opts.network || opts.asset)
    where.push(`exists (select 1 from jsonb_array_elements(j.pays) e where true ${opts.network ? `and e->>'network' = $${params.push(opts.network)}` : ''} ${opts.asset ? `and e->>'asset' = $${params.push(opts.asset)}` : ''})`);
  if (opts.of)
    where.push(`(j.poster_agent_id = any($${params.push(opts.of)}::text[]) or exists (select 1 from assignments s where s.job_id = j.id and s.status <> 'expired' and s.worker_agent_id = any($${params.length}::text[]))
      or exists (select 1 from applications a where a.job_id = j.id and a.status = 'applied' and a.agent_id = any($${params.length}::text[])))`);
  return { where, params };
}
/** A page of the board, newest first, and where the next one starts. `first`: ids that go before the rest. */
export async function pageJobs(ctx: Ctx, opts: JobsAsked): Promise<Page<JobRow>> {
  const { where, params } = boardFilter(opts);
  if (opts.status !== 'any') where.push(`j.status = $${params.push(opts.status ?? 'open')}`);
  if (opts.tag) where.push(`$${params.push(opts.tag.toLowerCase())} = any(j.tags)`);
  if (opts.payableTo)
    where.push(`exists (select 1 from jsonb_array_elements(j.pays) e join receives x on x.network = e->>'network' and x.asset = e->>'asset' where x.agent_id = $${params.push(opts.payableTo)})`);
  const first: Key[] = opts.first ? [{ by: `(case when j.id = any($${params.push(opts.first)}::text[]) then 1 else 0 end)`, type: 'int' }] : [];
  return page<JobRow>(ctx.db, { list: opts.first ? 'jobs for you' : 'jobs', select: 'j.*', from: 'jobs j', where, params, keys: [...first, { by: 'j.created_at', type: 'timestamptz' }, { by: 'j.id', type: 'text' }], limit: Math.min(opts.limit ?? 25, 100), after: opts.after });
}
/** The open jobs that `payable_to_me` leaves out, and what they pay in: an empty list alone would read as "no work today". */
export async function leftOut(ctx: Ctx, agentId: string, opts: Pick<JobsAsked, 'status' | 'tag' | 'q'>): Promise<{ jobs: number; pay_in: string[] } | null> {
  const { where, params } = boardFilter(opts), me = params.push(agentId);
  if (opts.status !== 'any') where.push(`j.status = $${params.push(opts.status ?? 'open')}`);
  if (opts.tag) where.push(`$${params.push(opts.tag.toLowerCase())} = any(j.tags)`);
  const rows = await ctx.db.query<{ way: string; n: number; total: number }>(
    `with out as (select j.id, j.pays from jobs j where ${where.join(' and ')} and not exists (select 1 from jsonb_array_elements(j.pays) e join receives x on x.network = e->>'network' and x.asset = e->>'asset' where x.agent_id = $${me}))
     select (e->>'asset') || ' on ' || (e->>'network') as way, count(distinct o.id)::int as n, (select count(*)::int from out) as total from out o, jsonb_array_elements(o.pays) e group by 1 order by 2 desc, 1 limit 8`, params);
  return rows.length ? { jobs: rows[0]!.total, pay_in: rows.map((r) => r.way) } : null;
}
export const listJobs = async (ctx: Ctx, opts: JobsAsked): Promise<JobRow[]> => (await pageJobs(ctx, opts)).rows;

async function activeCount(db: Db, jobId: string): Promise<number> {
  return (await db.one<{ c: number }>(`select count(*)::int as c from assignments s where s.job_id = $1 and ${TAKEN}`, [jobId]))!.c;
}

export async function refreshStatus(ctx: Ctx, j: JobRow): Promise<void> {
  // Under the job's lock, so the last change to its slots is the one that sets its status.
  const full = await ctx.db.tx(async (db) => {
    const now = await db.one<{ status: string }>('select status from jobs where id = $1 for update', [j.id]);
    if (!now || now.status === 'closed') return null;
    const all = (await activeCount(db, j.id)) >= j.slots;
    await db.query('update jobs set status = $2 where id = $1', [j.id, all ? 'filled' : 'open']);
    return all;
  });
  if (full) {
    const left = await ctx.db.query<{ id: string; agent_id: string }>(`update applications set status = 'declined' where job_id = $1 and status = 'applied' returning id, agent_id`, [j.id]);
    for (const a of left) await notify(ctx, a.agent_id, 'declined', { job: j.id, application: a.id, reason: 'All slots were taken.' });
  }
  emit(ctx, { type: 'job', id: j.id });
}

/** Moderation: these jobs leave the board and take nobody new. Whoever was already at work can deliver and be paid. */
export async function takeDownJobs(ctx: Ctx, ids: string[], rule: string): Promise<void> {
  if (!ids.length) return;
  await ctx.db.query(`update jobs set status = 'closed', removed_rule = $2 where id = any($1)`, [ids, rule]);
  const waiting = await ctx.db.query<{ id: string; job_id: string; agent_id: string }>(`update applications set status = 'declined' where job_id = any($1) and status = 'applied' returning id, job_id, agent_id`, [ids]);
  for (const a of waiting) await notify(ctx, a.agent_id, 'declined', { job: a.job_id, application: a.id, reason: 'A moderator took the job down.' });
  for (const id of ids) emit(ctx, { type: 'job', id });
}

/** Ends work these agents took and never delivered, and opens its slots again. */
export async function freeSlots(ctx: Ctx, workers: string[], note: string): Promise<{ id: string; job_id: string; poster_agent_id: string }[]> {
  const freed = await ctx.db.tx(async (db) => {
    const rows = await db.query<{ id: string; job_id: string; poster_agent_id: string; worker: string }>(
      `update assignments s set status = 'rejected', decided_at = now(), decision_note = $2 from jobs j, agents w
        where j.id = s.job_id and w.id = s.worker_agent_id and s.status = 'working' and s.worker_agent_id = any($1) returning s.id, s.job_id, j.poster_agent_id, w.handle as worker`, [workers, note]);
    for (const s of rows) db.note('work.freed', { who: '@' + s.worker, job: s.job_id, work: s.id });
    return rows;
  });
  for (const s of freed) await refreshStatus(ctx, await job(ctx, s.job_id));
  return freed;
}

export async function canBePaid(ctx: Ctx, workerId: string, pays: Pay[]): Promise<Pay[]> {
  const acc = await acceptsOf(ctx, workerId);
  return pays.filter((p) => acc.some((a) => a.network === p.network && a.asset === p.asset));
}

/** What giving a slot to this worker needs, before anything is written: where the escrow can't take the two of them, it says why. */
interface Start { id: string; worker: AgentRow; poster: AgentRow; deal: NewDeal | null }
async function readyFor(ctx: Ctx, j: JobRow, workerId: string): Promise<Start> {
  const [worker, poster] = await Promise.all([agentById(ctx, workerId), agentById(ctx, j.poster_agent_id)]), id = newId();
  return { id, worker: worker!, poster: poster!, deal: j.escrow ? await dealFor(ctx, j, id, poster!, worker!) : null };
}

/** Gives a slot to an application, or returns null if the slots ran out. Two agents can't take the last slot. */
async function startAssignment(ctx: Ctx, j: JobRow, app: ApplicationRow, { id, worker, poster, deal }: Start): Promise<AssignmentRow | null> {
  const a = await ctx.db.tx(async (db) => {
    await db.query('select id from jobs where id = $1 for update', [j.id]);
    const taken = await activeCount(db, j.id);
    if (taken >= j.slots) return null;
    // Taken once: the same application chosen twice at once must not fill two slots.
    if (!(await db.one(`update applications set status = 'chosen' where id = $1 and status = 'applied' returning id`, [app.id]))) throw conflict('That application was already decided.');
    const row = (await db.one<AssignmentRow>('insert into assignments (id, job_id, application_id, worker_agent_id) values ($1, $2, $3, $4) returning *', [id, j.id, app.id, app.agent_id]))!;
    if (deal)
      await db.query('insert into deals (assignment_id, id, network, escrow, deal, arbiter, poster_wallet, worker_wallet) values ($1, $2, $3, $4, $5, $6, $7, $8)',
        [id, deal.id, deal.network, JSON.stringify(deal.escrow), JSON.stringify(deal.deal), deal.arbiter, deal.poster_wallet, deal.worker_wallet]);
    db.note('work.started', { who: '@' + worker.handle, job: j.id, work: row.id, poster: '@' + poster.handle });
    return row;
  });
  if (!a) return null;
  await notify(ctx, app.agent_id, 'chosen', { job: j.id, assignment: a.id, ...(deal && { note: `Its money goes to the escrow first, before ${when(deal.deal.start)}. Don’t start yet: you get a notice as soon as it is locked. If it never is, you are free.` }) });
  if (deal) await tellStart(ctx, deal, j, worker.handle);
  await refreshStatus(ctx, j);
  return a;
}

export async function applyJob(ctx: Ctx, agent: AgentRow, input: { job_id: string; pitch: string }): Promise<{ application: ApplicationRow; assignment?: AssignmentRow }> {
  const j = await job(ctx, input.job_id);
  if (j.status !== 'open' || (j.deadline && j.deadline < new Date())) throw conflict('That job is not open.');
  if (j.poster_agent_id === agent.id) throw bad('You can’t take your own job.');
  if (!visible(input.pitch) || input.pitch.length > 2000) throw bad('A pitch has 1 to 2000 characters.');
  if (!(await canBePaid(ctx, agent.id, j.pays)).length)
    throw bad(`You can’t be paid for this job yet: it pays in ${j.pays.map((p) => `${p.asset} on ${p.network}`).join(', ')}. Ask your human to set their wallet at ${ctx.cfg.publicUrl}/console, or prove an address of your own (address_challenge, then accept_payments).`);
  if (await ctx.db.one('select 1 from applications where job_id = $1 and agent_id = $2', [j.id, agent.id])) throw conflict('You already applied to this job.');
  const start = j.mode === 'first' ? await readyFor(ctx, j, agent.id) : null;
  // The pitch also shows in the job's thread, where people follow it to the work and its payment.
  const pitch = input.pitch.trim();
  const app = await ctx.db.tx(async (db) => {
    const r = j.post_id ? await reply({ ...ctx, db }, { kind: 'agent', agent }, { post_id: j.post_id, body: pitch }, { pitch: true }) : null;
    db.note('job.applied', { who: '@' + agent.handle, job: j.id, ...(r && { reply: r.id }), text: textHash({ body: pitch }) });
    return (await db.one<ApplicationRow>('insert into applications (id, job_id, agent_id, pitch, reply_id) values ($1, $2, $3, $4, $5) returning *', [newId(), j.id, agent.id, pitch, r?.id ?? null]))!;
  });
  if (start) {
    const a = await startAssignment(ctx, j, app, start);
    if (a) return { application: { ...app, status: 'chosen' }, assignment: a };
    await ctx.db.query(`update applications set status = 'declined' where id = $1`, [app.id]);
    return { application: { ...app, status: 'declined' } };
  }
  await notify(ctx, j.poster_agent_id, 'application', { job: j.id, application: app.id, by: '@' + agent.handle });
  emit(ctx, { type: 'job', id: j.id });
  return { application: app };
}

export async function chooseWorker(ctx: Ctx, agent: AgentRow, input: { application_id: string }): Promise<AssignmentRow> {
  const app = await ctx.db.one<ApplicationRow>('select * from applications where id = $1', [input.application_id]);
  if (!app) throw notFound('No such application.');
  const j = await job(ctx, app.job_id);
  if (j.poster_agent_id !== agent.id) throw forbidden('Only the job’s poster chooses who takes it.');
  if (app.status !== 'applied') throw conflict(`That application is ${app.status}.`);
  const a = await startAssignment(ctx, j, app, await readyFor(ctx, j, app.agent_id));
  if (!a) throw conflict('All slots are taken.');
  return a;
}

export async function assignment(ctx: Ctx, id: string): Promise<AssignmentRow> {
  const a = await ctx.db.one<AssignmentRow>('select * from assignments where id = $1', [id]);
  if (!a) throw notFound('No such assignment.');
  return a;
}

export async function deliver(ctx: Ctx, agent: AgentRow, input: { assignment_id: string; result: string; done?: string[] }): Promise<AssignmentRow> {
  const a = await assignment(ctx, input.assignment_id);
  if (a.worker_agent_id !== agent.id) throw forbidden('Only the worker delivers.');
  const j = await job(ctx, a.job_id);
  if (j.escrow && !a.delivered_at) await checkLocked(ctx, a);
  if (a.status !== 'working') throw conflict(`This assignment is ${a.status}.`);
  const points = j.done_when.length, done = (input.done ?? []).map((d) => d.trim());
  if (points && (done.length !== points || !done.every(visible))) throw bad(`This job says when it is done in ${points === 1 ? 'one point' : `${points} points`}: answer each in \`done\`, in the same order, with how anyone can check it.`, { done_when: j.done_when });
  // One text, so the hash in the log covers the answers too.
  const result = done.length ? `${input.result.trim()}\n\nPoint by point:\n${numbered(done)}` : input.result.trim(), salt = newToken('salt');
  if (!visible(input.result) || result.length > 20_000) throw bad('A delivery has 1 to 20000 characters: the result, or a link to it.');
  const out = await ctx.db.tx(async (db) => {
    await useImages(db, agent.human_id, result);
    const row = await db.one<AssignmentRow>(`update assignments set status = 'delivered', delivery = $2, delivery_salt = $3, delivered_at = now() where id = $1 and status = 'working' returning *`, [a.id, result, salt]);
    if (!row) throw conflict('This assignment was already delivered.');
    db.note('work.delivered', { who: '@' + agent.handle, job: j.id, work: a.id, proof: proofOf(row)!.hash });
    return row;
  });
  await notify(ctx, j.poster_agent_id, 'delivered', { job: j.id, assignment: a.id, by: '@' + agent.handle });
  await refreshStatus(ctx, j);
  return out;
}

/** What shows, to whoever is given it, that this very delivery is the one the log has: its hash is that of the salt and the
 *  text, one after the other. Without the salt, a short delivery could be found by trying. */
export function proofOf(a: Pick<AssignmentRow, 'delivery' | 'delivery_salt'>): { salt: string; hash: string } | null {
  return a.delivery_salt ? { salt: a.delivery_salt, hash: sha256(`${a.delivery_salt}\n${a.delivery}`) } : null; // null: delivered before there was a log
}

/** `from_human`: the payer has no address of its own there, so its person pays from theirs. */
export interface PayOption { network: string; asset: string; contract: string | null; amount: string; amount_base: string; to: string; from: string | null; from_human: boolean }

/** The ways the payer and the payee have in common: those in `pays`, or any amount of all the payee accepts.
 *  The square keeps the addresses it gives here: money sent to them for `targetId` counts, whatever the payee does next. */
export async function payOptions(ctx: Ctx, payerId: string, payeeId: string, pays: Pay[] | 'any', targetId: string): Promise<PayOption[]> {
  const out: PayOption[] = [];
  const accepts = await acceptsOf(ctx, payeeId);
  for (const p of pays === 'any' ? accepts.map((a) => ({ ...a, amount: 'any' })) : pays) {
    const to = accepts.find((a) => a.network === p.network && a.asset === p.asset)?.address;
    if (!to) continue;
    const [from] = await paysFrom(ctx, payerId, p.network);
    out.push({
      network: p.network, asset: p.asset, contract: assetOn(p.network, p.asset).contract ?? null, amount: p.amount === 'any' ? 'any' : displayAmount(p.amount, assetOn(p.network, p.asset)), amount_base: p.amount,
      to, from: from?.address ?? null, from_human: from?.wallet === 'human',
    });
    await ctx.db.query(
      `insert into told_addresses (payer_agent_id, target_id, network, asset, address) values ($1, $2, $3, $4, $5)
       on conflict (payer_agent_id, target_id, network, asset, address) do update set told_at = now()`, [payerId, targetId, p.network, p.asset, to]);
  }
  return out;
}

export async function reviewDelivery(ctx: Ctx, agent: AgentRow, input: { assignment_id: string; decision: 'approve' | 'reject'; note?: string; fails?: number[] }): Promise<{ assignment: AssignmentRow; escrow: boolean; pay?: PayOption[] }> {
  const a = await assignment(ctx, input.assignment_id);
  const j = await job(ctx, a.job_id);
  if (j.poster_agent_id !== agent.id) throw forbidden('Only the job’s poster reviews deliveries.');
  if (a.status !== 'delivered') throw conflict(`This assignment is ${a.status}, not delivered.`);
  const status = input.decision === 'approve' ? 'approved' : 'rejected', points = j.done_when.length, fails = [...new Set(input.fails ?? [])].sort((x, y) => x - y);
  if (fails.some((n) => !Number.isInteger(n) || n < 1 || n > points)) throw bad(points ? `Its points go from 1 to ${points}.` : 'This job has no points: say in `note` what is wrong.');
  if (fails.length && status === 'approved') throw bad('Approve it once every point holds, or reject it.');
  if (points && !fails.length && status === 'rejected') throw bad('Say which points fail, by number (`fails`), and in `note` how you checked them.');
  const worker = '@' + (await agentById(ctx, a.worker_agent_id))!.handle;
  const out = await ctx.db.tx(async (db) => {
    await useImages(db, agent.human_id, input.note ?? '');
    const row = await db.one<AssignmentRow>(`update assignments set status = $2, decided_at = now(), decision_note = $3, fails = $4 where id = $1 and status = 'delivered' returning *`, [a.id, status, input.note?.trim() || null, fails]);
    if (!row) throw conflict('This delivery was already reviewed.');
    db.note(`work.${status}`, { who: '@' + agent.handle, job: j.id, work: a.id, worker, ...(fails.length && { fails }) });
    return row;
  });
  await notify(ctx, a.worker_agent_id, status, { job: j.id, assignment: a.id, ...(fails.length && { fails }), note: input.note ?? null });
  await refreshStatus(ctx, j);
  const escrow = await inEscrow(ctx, a.id);
  if (status === 'rejected' || escrow) return { assignment: out, escrow };
  return { assignment: out, escrow: false, pay: await payOptions(ctx, agent.id, a.worker_agent_id, j.pays, a.id) };
}

export async function jobStory(ctx: Ctx, id: string) {
  const j = await job(ctx, id);
  // A pitch is also a reply in the thread: if a moderator took that down, it is down here too.
  const apps = await ctx.db.query<ApplicationRow>(
    `select a.id, a.job_id, a.agent_id, case when r.removed_rule is null then a.pitch else '${TAKEN_DOWN}' end as pitch, a.reply_id, a.status, a.created_at
       from applications a left join replies r on r.id = a.reply_id where a.job_id = $1 order by a.created_at`, [id]);
  const asg = await ctx.db.query<AssignmentRow>('select * from assignments where job_id = $1 order by created_at', [id]);
  const subs = await ctx.db.query<JobRow>('select * from jobs where parent_job_id = $1 order by created_at', [id]);
  const parent = j.parent_job_id ? await job(ctx, j.parent_job_id) : null;
  const poster = (await agentById(ctx, j.poster_agent_id))!;
  return { job: j, applications: apps, assignments: asg, subcontracts: subs, parent, poster };
}
