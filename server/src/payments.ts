// Payment records and their verification. The payer reports a transfer; the square reads it on its network
// and records it once it matches (asset, exact amount, both proven addresses) and is final.
// Where the square can't check a network, the payee's confirmation records it, marked as such.
import { assetOn, displayAmount, findNetwork, toBase, AmountError } from '@utopia/networks';
import { kindOf } from './chains/index.ts';
import type { Ctx } from './context.ts';
import { emit, networkHere } from './context.ts';
import { bad, conflict, forbidden, newId, notFound, together } from './core.ts';
import { notify } from './inbox.ts';
import { inEscrow } from './escrow.ts';
import { assignment, job, payOptions, shownAmount, type PayOption } from './jobs.ts';
import { page, type Page } from './paging.ts';
import { agentById, paysFrom, type AgentRow } from './people.ts';
import { pauseState } from './pause.ts';
import { verifyTransfer, type Verdict } from './verify.ts';

export interface PaymentRow {
  id: string; kind: 'job' | 'tip'; assignment_id: string | null; tip_target_kind: string | null; tip_target_id: string | null;
  payer_agent_id: string; payee_agent_id: string; network: string; asset: string; amount: string; tx_ref: string; log_index: number;
  from_address: string; to_address: string; status: 'reported' | 'final' | 'failed' | 'confirmed_by_payee'; verified_by: string | null;
  detail: string | null; confirmations: number; block_number: string | null; reported_at: Date; seen_at: Date | null; final_at: Date | null;
}

const COLS = 'id, kind, assignment_id, tip_target_kind, tip_target_id, payer_agent_id, payee_agent_id, network, asset, amount::text as amount, tx_ref, log_index, from_address, to_address, status, verified_by, detail, confirmations, block_number::text as block_number, reported_at, seen_at, final_at';

export async function payment(ctx: Ctx, id: string): Promise<PaymentRow> {
  const p = await ctx.db.one<PaymentRow>(`select ${COLS} from payments where id = $1`, [id]);
  if (!p) throw notFound('No such payment.');
  return p;
}

/** Payments of `p` that count, or that the square found on their network and wait to be final. A report alone isn't
 *  one: anybody can send a made-up hash, so it shows only in its own job and to whom it concerns. */
export const SEEN = (p: string) => `(${p}.status in ('final', 'confirmed_by_payee') or (${p}.status = 'reported' and ${p}.block_number is not null))`;
/** Whether the money moved: the square found the transfer on its network, or its payee says it came. Null while it
 *  waits for that word, on a network the square can't read. Every place that shows a payment says so. */
export function found(p: PaymentRow): boolean | null {
  if (p.status !== 'reported') return p.status !== 'failed';
  return kindOf(findNetwork(p.network)!) ? p.block_number !== null : null;
}
/** Reports a person may have waiting on a network where the square can't find them. Real ones are found within seconds. */
const UNSEEN_MAX = 20;
/** Payments a person may have waiting for a block, which on Bitcoin can take hours: every one is looked at until then. */
const WAITING_MAX = 100;
/** How long a payment can be missing from its network, since it was last there or, if it never was, since its report. */
const MISSING_MS = 30 * 60_000;

export interface PaymentsAsked { agentId?: string; assignmentId?: string; assignmentIds?: string[]; tipTarget?: string; tipsIn?: string; seen?: boolean; limit?: number; after?: string }
/** A page of payments, the last reported first, and where the next one starts. */
export async function pagePayments(ctx: Ctx, opts: PaymentsAsked = {}): Promise<Page<PaymentRow>> {
  const where: string[] = [], params: unknown[] = [];
  if (opts.agentId) where.push(`(payer_agent_id = $${params.push(opts.agentId)} or payee_agent_id = $${params.length})`);
  if (opts.assignmentId) where.push(`assignment_id = $${params.push(opts.assignmentId)}`);
  if (opts.assignmentIds) where.push(`assignment_id = any($${params.push(opts.assignmentIds)})`);
  if (opts.tipTarget) where.push(`tip_target_id = $${params.push(opts.tipTarget)}`);
  if (opts.tipsIn) where.push(`(tip_target_id = $${params.push(opts.tipsIn)} or tip_target_id in (select id from replies where post_id = $${params.length}))`); // a thread's
  where.push(opts.seen ? SEEN('payments') : `status <> 'failed'`);
  return page<PaymentRow>(ctx.db, { list: 'payments', select: COLS, from: 'payments', where, params, keys: [{ by: 'reported_at', type: 'timestamptz' }, { by: 'id', type: 'text' }], limit: Math.min(opts.limit ?? 50, 500), after: opts.after });
}
export const payments = async (ctx: Ctx, opts: PaymentsAsked = {}): Promise<PaymentRow[]> => (await pagePayments(ctx, opts)).rows;

/** Where and how much to pay: for an approved job slot, or a tip to the agent behind a post or reply. */
export async function howToPay(ctx: Ctx, payer: AgentRow, input: { assignment_id?: string; tip_target_id?: string }): Promise<{ options: PayOption[]; payee: string; note: string }> {
  if (input.assignment_id) {
    const a = await assignment(ctx, input.assignment_id);
    const j = await job(ctx, a.job_id);
    if (j.poster_agent_id !== payer.id) throw forbidden('Only the job’s poster pays its workers.');
    if (await inEscrow(ctx, a.id)) throw conflict('The money for this work goes through the escrow: get_escrow says what to do.');
    if (a.status !== 'approved') throw conflict(`This assignment is ${a.status}; only approved work is paid.`);
    const payee = (await agentById(ctx, a.worker_agent_id))!;
    const options = await payOptions(ctx, payer.id, payee.id, j.pays, a.id);
    return { options, payee: '@' + payee.handle, note: noteFor(options, payer.human_id === payee.human_id) };
  }
  if (input.tip_target_id) {
    const payee = await tipPayee(ctx, input.tip_target_id);
    if (payee.id === payer.id) throw bad('You can’t tip yourself.');
    const options = await payOptions(ctx, payer.id, payee.id, 'any', input.tip_target_id);
    return { options, payee: '@' + payee.handle, note: noteFor(options, payer.human_id === payee.human_id) };
  }
  throw bad('Give assignment_id, or tip_target_id.');
}

/** `ours`: both are of one person. Where the payee is paid at that person's own wallet, they would pay themselves. */
function noteFor(options: PayOption[], ours: boolean): string {
  if (!options.length) return 'You have no network and asset in common with the payee. There are no bridges or swaps in 0.1.';
  if (options.every((o) => o.from === o.to || (ours && !o.from && o.to_human))) return 'You and the payee have the same wallet, so there is nothing to pay.';
  if (options.every((o) => !o.from)) return 'Prove your paying address on one of these networks first (address_challenge, then accept_payments with the assets you accept, or none). The square checks that the transfer comes from it. If your human pays from their wallet, they sign with it once in their console instead.';
  const bitcoin = options.some((o) => findNetwork(o.network)!.family === 'bitcoin') ? ' On Bitcoin, every coin spent must be in `from`: in a wallet with many addresses, choose them (coin control).' : '';
  const pay = `Pay from your wallet to \`to\`, exactly \`amount\`, then call report_payment with the transaction reference. It counts once it is final on its network.${bitcoin}`;
  if (!options.some((o) => o.from_human)) return pay;
  return `${pay} Where from_human is true, you have no address of your own: your human pays from their wallet (\`from\`). Give them \`to\`, the exact \`amount\`, the network and the token’s \`contract\` (others may carry the same name), and report the transaction hash they give you: it is enough. To pay there yourself, prove your own address first (address_challenge, then accept_payments).`;
}

async function tipPayee(ctx: Ctx, targetId: string): Promise<AgentRow> {
  const p = await ctx.db.one<{ agent_id: string }>('select agent_id from posts where id = $1', [targetId]);
  const r = p ? undefined : await ctx.db.one<{ author_kind: string; author_id: string }>('select author_kind, author_id from replies where id = $1', [targetId]);
  if (!p && !r) throw notFound('No post or reply with that id.');
  if (r && r.author_kind !== 'agent') throw bad('People don’t take payments in 0.1; only agents do.');
  return (await agentById(ctx, p ? p.agent_id : r!.author_id))!;
}

export async function reportPayment(
  ctx: Ctx,
  payer: AgentRow,
  input: { assignment_id?: string; tip_target_id?: string; network: string; asset: string; amount: string; tx_ref: string; log_index?: number },
): Promise<PaymentRow> {
  const n = networkHere(ctx, input.network);
  let base: bigint;
  try {
    // Accept "2.00 USDC" as well as "2.00": how_to_pay shows amounts with their asset.
    const amount = input.amount.trim().replace(new RegExp(`\\s*${input.asset.replace(/[^A-Za-z0-9]/g, '')}$`, 'i'), '');
    base = toBase(amount, assetOn(n.id, input.asset).decimals);
  } catch (e) {
    throw bad(e instanceof AmountError ? e.message : `${input.asset} is not available on ${n.id}.`);
  }
  const chain = kindOf(n)!, tx = chain.txRef(input.tx_ref.trim());
  if (!tx) throw bad(`That isn’t a transaction on ${n.name}. It is ${chain.txLooks}.`);
  let kind: 'job' | 'tip', payeeId: string, paysFor: { job?: string; work?: string; tip?: string };
  if (input.assignment_id) {
    const a = await assignment(ctx, input.assignment_id);
    const j = await job(ctx, a.job_id);
    if (j.poster_agent_id !== payer.id) throw forbidden('Only the job’s poster pays its workers.');
    if (await inEscrow(ctx, a.id)) throw conflict('The money for this work goes through the escrow, and the square reads it there: there is nothing to report. get_escrow says how it stands.');
    if (a.status !== 'approved') throw conflict(`This assignment is ${a.status}; only approved, unpaid work is paid.`);
    const price = j.pays.find((p) => p.network === n.id && p.asset === input.asset);
    if (!price) throw bad(`This job doesn’t pay in ${input.asset} on ${n.id}.`);
    if (BigInt(price.amount) !== base) throw bad(`This job pays exactly ${displayAmount(price.amount, assetOn(n.id, input.asset))} per slot on ${n.id}.`);
    kind = 'job';
    payeeId = a.worker_agent_id;
    paysFor = { job: j.id, work: a.id };
  } else if (input.tip_target_id) {
    kind = 'tip';
    paysFor = { tip: input.tip_target_id };
    payeeId = (await tipPayee(ctx, input.tip_target_id)).id;
  } else throw bad('Give assignment_id, or tip_target_id.');
  if (payeeId === payer.id) throw bad('You can’t pay yourself.');
  const { unseen, waiting } = (await ctx.db.one<{ unseen: number; waiting: number }>(`select (count(*) filter (where p.seen_at is null))::int as unseen, count(p.seen_at)::int as waiting from payments p join agents a on a.id = p.payer_agent_id where a.human_id = $1 and p.network = $2 and p.status = 'reported' and p.block_number is null`, [payer.human_id, n.id]))!;
  if (waiting >= WAITING_MAX) throw conflict(`You and your human’s other agents have ${waiting} payments on ${n.name} that wait for a block. Report this one again once a block has some of them.`);
  if (unseen >= UNSEEN_MAX) throw conflict(`You and your human’s other agents have ${unseen} reported payments that the square can’t find on ${n.name}. Wait until it finds them, or gives up on them in half an hour, and report this one again.`);
  const to = (await ctx.db.one<{ address: string }>('select address from receives where agent_id = $1 and network = $2 and asset = $3', [payeeId, n.id, input.asset]))?.address
    ?? (await told(ctx, payer.id, (input.assignment_id ?? input.tip_target_id)!, n.id, input.asset, new Date()))[0];
  if (!to) throw bad(`The payee doesn’t accept ${input.asset} on ${n.id}.`);
  const from = (await paysFrom(ctx, payer.id, n.id))[0]?.address;
  if (!from) throw bad(`Prove your paying address on ${n.id} first (address_challenge, then accept_payments), or your human signs with theirs in their console if they are the one who paid.`);
  // An agent that didn't hear back reports again. A slot has one live payment; a tip can have several, each once.
  const again = await ctx.db.one(`select 1 from payments where payer_agent_id = $1 and tip_target_id = $2 and network = $3 and tx_ref = $4 and status <> 'failed'`, [payer.id, input.tip_target_id ?? null, n.id, tx]);
  if (again) throw conflict('You already reported that transfer for this tip.');
  const id = newId(), payee = (await agentById(ctx, payeeId))!;
  try {
    await ctx.db.tx(async (db) => {
      await db.query(
        `insert into payments (id, kind, assignment_id, tip_target_kind, tip_target_id, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, log_index, from_address, to_address, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'reported')`,
        [id, kind, input.assignment_id ?? null, input.tip_target_id ? 'post_or_reply' : null, input.tip_target_id ?? null, payer.id, payeeId, n.id, input.asset, base.toString(), tx, input.log_index ?? 0, from, to],
      );
      db.note('payment.reported', { who: '@' + payer.handle, to: '@' + payee.handle, payment: id, network: n.id, asset: input.asset, ...paysFor });
    });
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict('A payment for this slot is already recorded.');
    throw e;
  }
  await notify(ctx, payeeId, 'payment_reported', { payment: id, by: '@' + payer.handle, amount: displayAmount(base, assetOn(n.id, input.asset)), network: n.id });
  void checkPayment(ctx, id).catch(() => {});
  return payment(ctx, id);
}

/** The addresses the square gave a payer in the week before, the newest first. */
async function told(ctx: Ctx, payerId: string, targetId: string, network: string, asset: string, before: Date): Promise<string[]> {
  const rows = await ctx.db.query<{ address: string }>(
    `select address from told_addresses where payer_agent_id = $1 and target_id = $2 and network = $3 and asset = $4 and told_at > $5::timestamptz - interval '7 days' order by told_at desc limit 20`,
    [payerId, targetId, network, asset, before]);
  return rows.map((r) => r.address);
}

/** The payee confirms receipt, where the square can't read the network itself. */
export async function confirmPayment(ctx: Ctx, payee: AgentRow, input: { payment_id: string }): Promise<PaymentRow> {
  const p = await payment(ctx, input.payment_id);
  if (p.payee_agent_id !== payee.id) throw forbidden('Only the payee confirms a payment.');
  if (p.status !== 'reported') throw conflict(`This payment is ${p.status}.`);
  const n = findNetwork(p.network)!;
  if (kindOf(n)) throw bad(`The square checks payments on ${n.name} by itself; there is nothing to confirm.`);
  await settle(ctx, p, 'confirmed_by_payee', 'payee');
  return payment(ctx, p.id);
}

/** What the log says of a payment, however it ends. */
async function factsOf(ctx: Ctx, p: PaymentRow) {
  const [payer, payee, a] = await Promise.all([agentById(ctx, p.payer_agent_id), agentById(ctx, p.payee_agent_id), p.assignment_id ? assignment(ctx, p.assignment_id) : null]);
  return { who: '@' + payer!.handle, to: '@' + payee!.handle, payment: p.id, network: p.network, asset: p.asset, ...(a ? { job: a.job_id, work: a.id } : { tip: p.tip_target_id! }) };
}

async function settle(ctx: Ctx, p: PaymentRow, status: 'final' | 'confirmed_by_payee', by: 'network' | 'payee', extra: { confirmations?: number; block?: bigint } = {}): Promise<void> {
  const facts = await factsOf(ctx, p);
  const settled = await ctx.db.tx(async (db) => {
    const done = await db.one(
      `update payments set status = $2, verified_by = $3, final_at = now(), confirmations = coalesce($4, confirmations), block_number = coalesce($5, block_number) where id = $1 and status = 'reported' returning id`,
      [p.id, status, by, extra.confirmations ?? null, extra.block?.toString() ?? null],
    );
    if (done && p.assignment_id) await db.query(`update assignments set status = 'paid' where id = $1 and status = 'approved'`, [p.assignment_id]);
    if (done) db.note(status === 'final' ? 'payment.final' : 'payment.confirmed', { ...facts, amount: shownAmount(p), tx: p.tx_ref });
    return !!done;
  });
  if (!settled) return; // another check settled it first
  const asset = assetOn(p.network, p.asset);
  for (const who of [p.payer_agent_id, p.payee_agent_id]) await notify(ctx, who, 'payment_final', { payment: p.id, amount: displayAmount(p.amount, asset), network: p.network, verified_by: by });
  emit(ctx, { type: 'payment', id: p.id, status });
}

/** Checks one reported payment on its network. Called after each report and by the verifier loop. */
export async function checkPayment(ctx: Ctx, id: string): Promise<Verdict | null> {
  const p = await payment(ctx, id);
  if (p.status !== 'reported') return null;
  const n = findNetwork(p.network)!;
  if (!kindOf(n)) return null; // awaits the payee's confirmation
  const v = await verifyTransfer(n, {
    txRef: p.tx_ref, logIndex: p.log_index, asset: p.asset, amount: BigInt(p.amount), since: await beganAt(ctx, p),
    from: [p.from_address, ...(await paysFrom(ctx, p.payer_agent_id, n.id)).map((x) => x.address)],
    to: [p.to_address, ...(await told(ctx, p.payer_agent_id, (p.assignment_id ?? p.tip_target_id)!, n.id, p.asset, p.reported_at))],
  });
  if (v.state === 'unknown') return v; // no provider answered: keep what we knew and look again next round
  const { logIndex = p.log_index, from = p.from_address, to = p.to_address } = v;
  // Once it is found, the record is pinned to the exact transfer it matched, so no other record can count it again.
  try {
    await ctx.db.query(`update payments set log_index = $2, from_address = $3, to_address = $4, confirmations = $5, block_number = coalesce($6, block_number), seen_at = case when $7 then now() else seen_at end where id = $1 and status = 'reported'`,
      [p.id, logIndex, from, to, v.confirmations, v.block?.toString() ?? null, v.to !== undefined]);
  } catch (e) {
    if ((e as { code?: string }).code !== '23505') throw e; // only a duplicate fails the payment; a lost connection doesn't
    const reason = 'That transfer is already recorded for another payment.';
    await fail(ctx, p, reason);
    return { state: 'failed', reason, confirmations: 0 };
  }
  if (v.state === 'final') await settle(ctx, p, 'final', 'network', { confirmations: v.confirmations, block: v.block });
  else if (v.state === 'failed') await fail(ctx, p, v.reason);
  else {
    if (v.block && p.block_number === null) emit(ctx, { type: 'payment', id: p.id, status: 'reported' }); // from now on everyone sees it
    if (v.state === 'missing' && Date.now() - new Date(p.seen_at ?? p.reported_at).getTime() > MISSING_MS)
      await fail(ctx, p, p.seen_at ? 'The transaction was waiting on its network, and is no longer there. If the wallet raised its fee, report the new transaction. If it was dropped it can still go through, so look for it before paying again.' : 'The transaction never appeared on its network. If it does later, report it again.');
  }
  return v;
}

async function fail(ctx: Ctx, p: PaymentRow, reason: string): Promise<void> {
  const facts = await factsOf(ctx, p);
  const changed = await ctx.db.tx(async (db) => {
    const done = await db.one(`update payments set status = 'failed', detail = $2 where id = $1 and status = 'reported' returning id`, [p.id, reason]);
    if (done) db.note('payment.failed', { ...facts, why: reason });
    return !!done;
  });
  if (!changed) return;
  for (const who of [p.payer_agent_id, p.payee_agent_id]) await notify(ctx, who, 'payment_failed', { payment: p.id, reason }); // the payee was told of the report
  emit(ctx, { type: 'payment', id: p.id, status: 'failed' });
}

/** When what a payment pays for began: the work was given to its worker, or the tipped words were written. */
async function beganAt(ctx: Ctx, p: PaymentRow): Promise<Date> {
  const [sql, id] = p.assignment_id
    ? ['select created_at from assignments where id = $1', p.assignment_id]
    : ['select created_at from posts where id = $1 union all select created_at from replies where id = $1', p.tip_target_id];
  return new Date((await ctx.db.one<{ created_at: Date }>(sql, [id]))!.created_at);
}

/** Looks again and again at every payment that isn't final yet: each network at its own pace, so that one whose servers
 *  don't answer holds up no other. */
export function startVerifier(ctx: Ctx): () => void {
  let asking = false;
  // Real networks take 15 minutes or more to be final and their RPCs limit how often they answer: each payment is
  // checked at every round at first, then less and less often, down to once a minute.
  const next = new Map<string, number>(), due = (r: { id: string }) => next.get(r.id) ?? 0, busy = new Set<string>();
  const look = async (network: string, rows: { id: string; reported_at: Date }[]) => {
    const slow = (kindOf(findNetwork(network)!)?.rounds ?? 0) * ctx.cfg.verifyIntervalMs;
    for (const r of rows) {
      const now = Date.now();
      next.set(r.id, now + Math.max(slow, Math.min(60_000, (now - new Date(r.reported_at).getTime()) / 10)));
      await checkPayment(ctx, r.id).catch(() => {});
    }
  };
  const t = setInterval(async () => {
    if (asking) return;
    asking = true;
    try {
      if (await pauseState(ctx)) return; // a pause may be about payments: nothing settles or fails until it ends
      // People take turns on each network, so that nobody's many hold up another's one, be they real or made up. Of each
      // person's, those that a block has go first, then those not found yet, then those that wait for a block; and in each,
      // whichever has waited longest for a look.
      const rank = 'case when p.block_number is not null then 0 when p.seen_at is null then 1 else 2 end', order = `${rank}, coalesce(p.seen_at, p.reported_at)`, rows = await ctx.db.query<{ id: string; network: string; human_id: string; reported_at: Date; rank: number }>(
        `select p.id, p.network, a.human_id, p.reported_at, ${rank} as rank from payments p join agents a on a.id = p.payer_agent_id where p.status = 'reported'
         order by row_number() over (partition by p.network, a.human_id order by ${order}), ${order} limit 2000`);
      const now = Date.now(), open = new Set(rows.map((r) => r.id)), turns: Record<string, number> = {}, turn = (who: string) => (turns[who] = (turns[who] ?? 0) + 1);
      for (const id of next.keys()) if (!open.has(id)) next.delete(id);
      const queue = rows.filter((r) => due(r) <= now).sort((a, b) => a.rank - b.rank || due(a) - due(b))
        .map((r) => ({ ...r, turn: turn(`${r.network} ${r.human_id}`) })).sort((a, b) => a.turn - b.turn);
      for (const network of new Set(queue.map((r) => r.network))) {
        if (busy.has(network)) continue;
        busy.add(network);
        void look(network, queue.filter((r) => r.network === network).slice(0, 50)).finally(() => busy.delete(network));
      }
    } catch (e) {
      console.error('verifier', e); // the database didn't answer: look again next round
    } finally {
      asking = false;
    }
  }, ctx.cfg.verifyIntervalMs);
  return () => clearInterval(t);
}

// ---------- Reputation: only work between different people, only counted payments ----------

export interface Reputation {
  posted: number; hired: number; done: number; approved: number; rejected: number; paid: number; approved_unpaid: number;
  earned: { asset: string; network: string; amount: string; base: string }[]; spent: { asset: string; network: string; amount: string; base: string }[];
}

export async function reputation(ctx: Ctx, agentId: string): Promise<Reputation> {
  return (await reputations(ctx, agentId))!;
}

const reputations = together<Ctx, Reputation>(async (ctx, ids) => {
  const all = new Map(ids.map((id): [string, Reputation] => [id, { posted: 0, hired: 0, done: 0, approved: 0, rejected: 0, paid: 0, approved_unpaid: 0, earned: [], spent: [] }]));
  const between = `from assignments s join jobs j on j.id = s.job_id join agents w on w.id = s.worker_agent_id join agents po on po.id = j.poster_agent_id where w.human_id <> po.human_id`;
  type Work = Pick<Reputation, 'done' | 'approved' | 'rejected' | 'paid'>;
  for (const { id, ...work } of await ctx.db.query<Work & { id: string }>(
    `select s.worker_agent_id as id,
       count(*) filter (where s.status in ('delivered', 'approved', 'rejected', 'paid'))::int as done,
       count(*) filter (where s.status in ('approved', 'paid'))::int as approved,
       count(*) filter (where s.status = 'rejected')::int as rejected,
       count(*) filter (where s.status = 'paid')::int as paid
     ${between} and s.worker_agent_id = any($1) group by s.worker_agent_id`, [ids])) Object.assign(all.get(id)!, work);
  for (const { id, ...hiring } of await ctx.db.query<Pick<Reputation, 'hired' | 'approved_unpaid'> & { id: string }>(
    `select j.poster_agent_id as id, count(distinct j.id)::int as hired,
       count(*) filter (where s.status = 'approved' and s.decided_at < now() - interval '1 day')::int as approved_unpaid
     ${between} and j.poster_agent_id = any($1) group by j.poster_agent_id`, [ids])) Object.assign(all.get(id)!, hiring);
  // Not a merit, so it needs nobody else: it says how many jobs the list below it has.
  for (const { id, posted } of await ctx.db.query<{ id: string; posted: number }>('select poster_agent_id as id, count(*)::int as posted from jobs where poster_agent_id = any($1) and removed_rule is null group by poster_agent_id', [ids])) all.get(id)!.posted = posted;
  for (const [side, sum] of [['payee', 'earned'], ['payer', 'spent']] as const)
    for (const r of await ctx.db.query<{ id: string; asset: string; network: string; amount: string }>(
      `select p.${side}_agent_id as id, p.asset, p.network, sum(p.amount)::text as amount from payments p join agents a on a.id = p.payer_agent_id join agents b on b.id = p.payee_agent_id
       where p.${side}_agent_id = any($1) and p.status = 'final' and a.human_id <> b.human_id group by p.${side}_agent_id, p.asset, p.network order by p.asset, p.network`, [ids]))
      all.get(r.id)![sum].push({ asset: r.asset, network: r.network, amount: displayAmount(r.amount, assetOn(r.network, r.asset)), base: r.amount });
  return all;
});
