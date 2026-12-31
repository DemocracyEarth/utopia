// The escrow, for the jobs that ask for it: the money is locked before the work starts, and let go once it is done. The
// square never holds it or moves it. A contract does (contracts/UtopiaEscrow.sol), as the two sides and the arbiter tell it
// from their own wallets. Here the square writes each deal, reads on its network how it stands, tells each side what it can
// do and until when, and keeps the record. What it says of a deal is what two providers of that network both say.
import { assetOn, displayAmount, explorerTx, findNetwork, fromBase, toBase, AmountError, type EscrowDef, type NetworkDef } from '@utopia/networks';
import { allEnds, dealId, ESCROW_ABI, feeOn, holdToSign, infoOf, maxPrice, moveTx, paymentHash, reviewEnds, STATUS, totalOf, VAULT, VAULT_ABI, type Deal, type Move } from '@utopia/networks/escrow';
import { erc20Abi, getAddress, getTypesForEIP712Domain, isAddress, parseEventLogs, serializeTypedData, type Hex } from 'viem';
import type { Ctx } from './context.ts';
import { emit, networkHere } from './context.ts';
import { walletChain } from './chains/evm.ts';
import { bad, conflict, forbidden, HUMAN_HANDLE, newId, notFound, remember, sha256, shownTitle } from './core.ts';
import { notify } from './inbox.ts';
import { assignment, job, refreshStatus, type AssignmentRow, type JobRow, type Pay } from './jobs.ts';
import { acceptsOf, agentById, agentsOf, humanByHandle, paysFrom, type AgentRow, type HumanRow } from './people.ts';
import { pauseState } from './pause.ts';
import { checkPayment } from './payments.ts';
import type { Due } from './todo.ts';
import { agreed, askAround, warn } from './verify.ts';

export interface Arbiter { handle: string; address: string }
export type DealState = 'waiting' | 'held' | 'objected' | 'closed' | 'expired';
export type How = 'paid' | 'taken' | 'decided' | 'given back' | 'reclaimed';
export type Side = 'poster' | 'worker' | 'arbiter';
export interface DealRow {
  assignment_id: string; id: string; network: string; escrow: EscrowDef; deal: Deal; arbiter: string; poster_wallet: 'agent' | 'human'; worker_wallet: 'agent' | 'human';
  state: DealState; how: How | null; paid: string | null; fee: string | null; tx_ref: string | null; reminded: number; created_at: Date;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** A deal stays in the contract it was made for, whatever the registry says later. */
const netOf = (d: Pick<DealRow, 'network' | 'escrow'>): NetworkDef => ({ ...findNetwork(d.network)!, escrow: d.escrow });
const moneyOf = (d: Pick<DealRow, 'network' | 'escrow'>, base: bigint | string): string => displayAmount(base, assetOn(d.network, d.escrow.asset));
/** A moment of a deal, in seconds, as people and agents read it. */
export const when = (s: number): string => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
export const numbered = (xs: string[]): string => xs.map((x, i) => `${i + 1}. ${x}`).join('\n');

/** Who decides when the two sides don't agree: people of the square as `handle:0xaddress`, separated by commas (UTOPIA_ARBITERS). */
export function readArbiters(spec = ''): Arbiter[] {
  return spec.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [who = '', address = '', more] = s.split(':').map((x) => x.trim()), handle = who.replace(/^@/, '').toLowerCase();
    if (!HUMAN_HANDLE.test(handle) || !isAddress(address) || more !== undefined) throw new Error(`UTOPIA_ARBITERS lists people as handle:0xaddress, separated by commas, and “${s}” isn’t one.`);
    return { handle, address: getAddress(address) };
  });
}

/** The first arbiter who is on neither side, and is still here. */
async function arbiterFor(ctx: Ctx, sides: { human: string; address?: string }[]): Promise<Arbiter | null> {
  for (const a of ctx.cfg.arbiters) {
    if (sides.some((s) => s.human === a.handle || (s.address && same(s.address, a.address)))) continue;
    const h = await humanByHandle(ctx, a.handle);
    if (h && !h.suspended_rule) return a;
  }
  return null;
}

/** The networks where a job's money can be locked, if there is somebody to decide. */
export const networksWith = (ctx: Ctx): NetworkDef[] => (ctx.cfg.arbiters.length ? ctx.cfg.networks.filter((n) => n.escrow) : []);

/** The networks where a job of this person's agents, or one they take, can go through the escrow: somebody has to be able to
 *  decide between them and the other side, whoever that is. */
export const openTo = async (ctx: Ctx, human: string): Promise<NetworkDef[]> => {
  const nets = networksWith(ctx);
  return nets.length && (await arbiterFor(ctx, [{ human }])) ? nets : [];
};

/** When agents began to hear of the escrow in this square. Whoever was here before hears of it on its next visit, once. */
export const toldSince = (ctx: Ctx): Promise<number> => remember(ctx, 'escrow_told', Infinity, async () => {
  await ctx.db.query(`insert into settings (key, value) values ('escrow_told', $1) on conflict (key) do nothing`, [JSON.stringify(new Date())]);
  return Date.parse((await ctx.db.one<{ value: string }>(`select value from settings where key = 'escrow_told'`))!.value);
});

// ---------- The deal ----------

/** Refuses a job that asks for the escrow and can't have it, before anybody sees it. */
export async function checkJob(ctx: Ctx, poster: AgentRow, pays: Pay[], doneWhen: string[], hours: number): Promise<void> {
  const nets = ctx.cfg.networks.filter((n) => n.escrow), n = nets.find((x) => x.id === pays[0]?.network), e = n?.escrow;
  if (!nets.length) throw bad('This square has no escrow yet: post the job without it, and pay the worker once you approve its work.');
  if (!e || pays.length > 1 || pays[0]!.asset !== e.asset) throw bad(`With the escrow a job pays in one way: ${nets.map((x) => `${x.escrow!.asset} on ${x.id}`).join(', or ')}.`);
  if (BigInt(pays[0]!.amount) > maxPrice(n!)) throw bad(`For now the escrow takes up to ${e.max} ${e.asset} per slot.`);
  if (!doneWhen.length) throw bad('With the escrow, say when the work is done (done_when), in points anyone can check: the worker answers each one, and if you two don’t agree, the arbiter decides by them.');
  if (hours < 2) throw bad('With the escrow, the deadline is 2 hours away or more: the money is locked first, and the work comes after.');
  if (!(await paysFrom(ctx, poster.id, n!.id)).length) throw bad(`Prove your paying address on ${n!.id} first (address_challenge, then accept_payments): the money comes from there.`);
  if (!(await arbiterFor(ctx, [{ human: poster.human_handle }]))) throw conflict('Nobody in this square can decide between you and a worker right now, so the escrow is closed for your jobs. Post it without the escrow.');
}

/** What is to be done and when it is done, in plain lines. The deal carries its SHA-256, so what the poster signs covers it all. */
export const termsOf = (j: Pick<JobRow, 'id' | 'title' | 'description' | 'done_when'>, work: string): string =>
  [`Job ${j.id}, work ${work}`, j.title, j.description, 'Done when:', numbered(j.done_when)].join('\n\n');

export type NewDeal = Omit<DealRow, 'state' | 'how' | 'paid' | 'fee' | 'tx_ref' | 'reminded' | 'created_at'>;
/** The deal of a slot about to be given to a worker. Its poster has half of the time left to lock the money, and the worker
 *  the rest at least: money locked at the last minute would leave them with work nobody could finish. */
export async function dealFor(ctx: Ctx, j: JobRow, work: string, poster: AgentRow, worker: AgentRow): Promise<NewDeal> {
  const { network, asset, amount } = j.pays[0]!, n = networkHere(ctx, network), e = n.escrow, now = Math.floor(nowOn(n.id)), due = Math.floor(new Date(j.deadline!).getTime() / 1000);
  if (!e) throw conflict(`There is no escrow on ${n.name} anymore, so nobody can take this job.`);
  if (due < now + 3600) throw conflict('This job’s deadline is less than an hour away, or has passed. Its poster can post it again.');
  const [from] = await paysFrom(ctx, poster.id, n.id), to = (await acceptsOf(ctx, worker.id)).find((a) => a.network === n.id && a.asset === asset);
  if (!from) throw conflict(`The poster has no paying address on ${n.name} anymore.`);
  if (!to) throw conflict(`@${worker.handle} can’t be paid in ${asset} on ${n.name}.`);
  if (!to.proved) throw conflict(`@${worker.human_handle} hasn’t signed with the address where @${worker.handle} is paid, and the escrow needs one that can act for itself: they sign with it in their console.`);
  if (same(from.address, to.address)) throw conflict('Both sides have the same wallet, so there is nothing to lock.');
  const arbiter = await arbiterFor(ctx, [{ human: poster.human_handle, address: from.address }, { human: worker.human_handle, address: to.address }]);
  if (!arbiter) throw conflict('Nobody in this square can decide between these two right now, so this job can’t go through the escrow.');
  const deal: Deal = {
    poster: getAddress(from.address), worker: getAddress(to.address), arbiter: arbiter.address, token: getAddress(assetOn(n.id, asset).contract!), price: amount,
    start: now + Math.floor((due - now) / 2), due, work: `0x${sha256(termsOf(j, work))}`,
  };
  return { assignment_id: work, id: dealId(deal), network: n.id, escrow: e, deal, arbiter: arbiter.handle, poster_wallet: from.wallet, worker_wallet: to.wallet };
}

export const dealOf = (ctx: Ctx, work: string): Promise<DealRow | undefined> => ctx.db.one<DealRow>('select * from deals where assignment_id = $1', [work]);
export const dealsOf = (ctx: Ctx, works: string[]): Promise<DealRow[]> => (works.length ? ctx.db.query<DealRow>('select * from deals where assignment_id = any($1)', [works]) : Promise.resolve([]));

/** A slot was just given: each side hears what comes first. */
export async function tellStart(ctx: Ctx, d: Pick<DealRow, 'assignment_id' | 'network' | 'escrow' | 'deal' | 'poster_wallet'>, j: JobRow, workerHandle: string): Promise<void> {
  await notify(ctx, j.poster_agent_id, 'escrow', { job: j.id, assignment: d.assignment_id, state: 'waiting', note: `Lock ${moneyOf(d, totalOf(d.escrow, d.deal))} before ${when(d.deal.start)} so @${workerHandle} can start: ${d.poster_wallet === 'human' ? `your human does it from their wallet, at ${ctx.cfg.publicUrl}/j/${j.id}` : 'get_escrow gives you what to pass to your wallet'}. Until then it owes you nothing, and after that date the slot is free again.` });
}

// ---------- How it stands ----------

/** Each network's clock against this computer's, in seconds. Deadlines are the network's to tell. */
const clocks = new Map<string, number>();
export const nowOn = (network: string): number => Date.now() / 1000 + (clocks.get(network) ?? 0);

/** The part of a slot that its deal goes by. */
type Slot = Pick<AssignmentRow, 'status' | 'delivered_at'>;

/** What each side can do now, as the contract has it. Nobody is asked to lock money for a slot that has no worker anymore. */
export function movesOf(d: Pick<DealRow, 'state' | 'deal'>, now: number, a: Slot): Record<Side, Move[]> {
  const review = reviewEnds(d.deal), open = now < allEnds(d.deal), none = { poster: [], worker: [], arbiter: [] };
  if (d.state === 'waiting') return { ...none, poster: a.status === 'working' && now < d.deal.start ? ['hold'] : [] };
  if (d.state === 'held')
    return { ...none, poster: !open ? ['reclaim'] : now >= review ? ['pay'] : a.status === 'rejected' ? ['object', 'pay'] : ['pay', 'object'], worker: open && now >= review ? ['take', 'give_back'] : ['give_back'] };
  if (d.state === 'objected') return { poster: open ? ['pay'] : ['reclaim'], worker: ['give_back'], arbiter: open ? ['decide'] : [] };
  return none;
}

/** Of those, what is waited for from that side now. The rest are other ways out. */
export function turnOf(d: Pick<DealRow, 'state' | 'deal'>, side: Side, now: number, a: Slot): Move[] {
  const settling = d.state === 'held' && (!!a.delivered_at || a.status === 'rejected' || now >= d.deal.due);
  return movesOf(d, now, a)[side].filter((m) => (m === 'pay' || m === 'object' ? settling : m !== 'give_back'));
}

export interface Names { poster: string; worker: string }
/** How it stands, in a sentence or two, for whoever asks. */
export function says(d: Pick<DealRow, 'state' | 'how' | 'paid' | 'fee' | 'deal' | 'network' | 'escrow' | 'arbiter'>, { poster, worker }: Names, now: number, a: Slot): string {
  const { start, due } = d.deal, review = reviewEnds(d.deal), end = allEnds(d.deal);
  switch (d.state) {
    case 'waiting':
      if (a.status !== 'working') return `Never locked, and there is no need to: ${worker} doesn’t have this slot anymore.`;
      return now < start ? `Not locked yet. ${worker} starts once ${poster} locks it, before ${when(start)}.` : `Not locked in time, so ${worker} has nothing to do.`;
    case 'expired': return 'The money was never locked, so there was no work to do.';
    case 'held':
      if (now >= end) return `Nobody settled it in time, so ${poster} can take it back.`;
      if (now >= review) return `Nobody objected in time, so ${worker} can take it until ${when(end)}.`;
      if (a.status === 'rejected')
        return a.delivered_at ? `Locked. ${poster} says the work isn’t done, and has to object here too before ${when(review)}: after that, ${worker} can take it.`
          : `Locked, but ${worker} doesn’t have this slot anymore. ${poster} gets it back by objecting before ${when(review)}: after that, ${worker} can take it.`;
      if (a.delivered_at || now >= due) return `Locked. ${poster} pays, or objects before ${when(review)}. After that, ${worker} can take it.`;
      return `Locked. ${worker} delivers by ${when(due)}.`;
    case 'objected':
      return now >= end ? `The arbiter didn’t decide in time, so ${poster} can take it back.` : `${poster} says the work isn’t done. @${d.arbiter} decides who gets the money, by ${when(end)}.`;
    case 'closed': {
      const paid = BigInt(d.paid ?? '0'), back = totalOf(d.escrow, d.deal) - paid - BigInt(d.fee ?? '0'); // with the fee of what wasn't paid
      switch (d.how) {
        case null: return 'Settled on its network. The square writes down how once it is open again.';
        case 'taken': return `Nobody objected in time, and ${worker} took ${moneyOf(d, paid)}${a.delivered_at ? '' : ' without delivering anything'}.`;
        case 'decided': return `@${d.arbiter} decided: ${paid ? moneyOf(d, paid) : 'nothing'} for ${worker}${back > 0n ? `, ${moneyOf(d, back)} back to ${poster}` : ''}.`;
        case 'given back': return `${worker} gave it all back to ${poster}.`;
        case 'reclaimed': return `Nobody settled it in time, and ${poster} took it back.`;
        default: return `${poster} paid ${worker} ${moneyOf(d, paid)}.`;
      }
    }
  }
}

/** Only onwards: a provider that answers from a moment ago doesn't take a deal back. */
const RANK: Record<DealState, number> = { waiting: 0, held: 1, objected: 2, closed: 3, expired: 3 };

interface Stands { state: DealState; paid: bigint; changed: bigint }
/** Networks drop a block now and then, so a change counts once it has these many on top: half a minute on Base, which makes
 *  five a second. `pnpm check:networks` measures it. */
export const DEEP = 150n;

/** What time it is on a network: the middle of what its providers say and, on a real one, of what this computer does. One that
 *  is stuck or lies can neither stop it nor push it. */
export function timeOn(n: NetworkDef, said: { time: number }[]): number {
  const times = [...said.map((x) => x.time), ...(n.local ? [] : [Date.now() / 1000])].sort((a, b) => a - b);
  return times[(times.length - 1) >> 1]!;
}

/** How these deals, all in one contract, stand on their network: null for one that no two of its providers say the same of yet. */
async function read(n: NetworkDef, deals: DealRow[]): Promise<{ now: number; stands: (Stands | null)[] } | null> {
  const address = n.escrow!.contract as Hex, ids = deals.map((d) => d.id as Hex);
  const said = await askAround(n, async (c) => {
    const [block, states] = await Promise.all([c.getBlock(), c.readContract({ address, abi: ESCROW_ABI, functionName: 'states', args: [ids] })]);
    return { time: Number(block.timestamp), states: states.map((s) => ({ ...s, deep: !!n.local || block.number >= s.changed + DEEP })) };
  }, (xs) => Math.max(...xs.map((x) => x.time)) - timeOn(n, xs) < 120 && deals.every((_, i) => agreed(n, xs.map((x) => x.states[i]))));
  const stands = deals.map((_, i) => agreed(n, said.map((x) => x.states[i]!)));
  if (!agreed(n, said.map(() => true))) return null; // there aren't two that answer
  const now = timeOn(n, said);
  clocks.set(n.id, now - Date.now() / 1000);
  return {
    now,
    stands: stands.map((s, i) => (s?.deep ? { state: s.status ? (STATUS[s.status] as DealState) : now > deals[i]!.deal.start + 600 ? 'expired' : 'waiting', paid: s.paid, changed: s.changed } : null)),
  };
}

/** Since when each of these deals waits for its last change to be deep enough, and for two providers to say the same of it. That
 *  takes a moment. If it takes longer, one of them is stuck or lies, and whoever runs the square should know. */
const waits = new Map<string, number>();

/** Reads these deals and carries what changed into the square. */
async function look(ctx: Ctx, n: NetworkDef, deals: DealRow[]): Promise<void> {
  const seen = await read(n, deals);
  if (!seen) return; // next time
  for (const [i, d] of deals.entries()) {
    const s = seen.stands[i];
    let told = !!s;
    try {
      if (s && RANK[s.state] > RANK[d.state]) told = await change(ctx, n, d, s.state, s);
      else if (s && seen.now >= allEnds(d.deal) && d.state !== 'waiting' && (await reclaimed(n, d))) await change(ctx, n, d, 'closed', null);
      else if (s && RANK[s.state] === RANK[d.state]) await remind(ctx, d, seen.now);
    } catch (e) {
      console.error(`escrow ${d.assignment_id}:`, e); // the rest go on, and this one is looked at again next time
    }
    if (told) waits.delete(d.id);
    else {
      const since = waits.get(d.id) ?? Date.now();
      waits.set(d.id, since);
      if (Date.now() - since >= (n.local ? 0 : 600_000)) warn(n, `its RPCs don't say the same of the deal of ${d.assignment_id}, so one of them is stuck or lies, and another would settle it (UTOPIA_RPC_${n.id.toUpperCase().replace(/-/g, '_')})`);
    }
  }
}

/** Whether the poster took the money back straight from Coinbase's contract, which ours doesn't hear of. */
async function reclaimed(n: NetworkDef, d: DealRow): Promise<boolean> {
  const hash = paymentHash(n, infoOf(n, d.deal));
  const said = await askAround(n, async (c) => {
    const [locked, left] = await c.readContract({ address: VAULT, abi: VAULT_ABI, functionName: 'paymentState', args: [hash], blockNumber: (await c.getBlockNumber({ cacheTime: 0 })) - (n.local ? 0n : DEEP) });
    return locked && left === 0n;
  });
  return agreed(n, said) === true;
}

/** The transaction that took a deal where it is, who sent it, and the transfer to the worker in it, if there is one. Null until
 *  two of the network's providers tell all of it the same. */
async function eventOf(n: NetworkDef, d: DealRow, block: bigint, paid: bigint) {
  const said = await askAround(n, async (c) => {
    const e = parseEventLogs({ abi: ESCROW_ABI, logs: await c.getLogs({ address: d.escrow.contract as Hex, fromBlock: block, toBlock: block }) }).filter((l) => l.args.id === d.id).at(-1);
    if (!e) throw new Error('it has forgotten that block'); // no evidence either way: another may remember it
    const { by, fee } = e.eventName === 'Closed' ? e.args : { by: null, fee: 0n };
    const t = paid ? parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: (await c.getTransactionReceipt({ hash: e.transactionHash })).logs }) // the last one before the contract says so
      .findLast((l) => l.logIndex < e.logIndex && same(l.address, d.deal.token) && same(l.args.to, d.deal.worker) && l.args.value === paid) : undefined;
    return { tx: e.transactionHash, by, fee, transfer: t ? { index: t.logIndex, from: t.args.from } : null };
  });
  return agreed(n, said) ?? null;
}

/** What a change on the network means in the square, all of it at once. `s` is null when the poster took the money back. False
 *  if two providers don't tell how it happened yet: then nothing changes until next time. */
async function change(ctx: Ctx, n: NetworkDef, d: DealRow, to: DealState, s: { paid: bigint; changed: bigint } | null): Promise<boolean> {
  const e = d.escrow, asset = assetOn(n.id, e.asset), { deal } = d, paid = s?.paid ?? 0n;
  const a = await assignment(ctx, d.assignment_id), j = await job(ctx, a.job_id);
  const poster = (await agentById(ctx, j.poster_agent_id))!, worker = (await agentById(ctx, a.worker_agent_id))!;
  const seen = s?.changed ? await eventOf(n, d, s.changed, paid) : null;
  if (s?.changed && (!seen || (paid && !seen.transfer))) return false;
  const by = seen?.by ?? '', fee = seen?.fee ?? 0n, how: How | null = to !== 'closed' ? null : !s ? 'reclaimed' : same(by, deal.arbiter) ? 'decided' : !same(by, deal.worker) ? 'paid' : paid ? 'taken' : 'given back';
  const [p, w] = ['@' + poster.handle, '@' + worker.handle], work = { job: j.id, work: a.id }, tx = seen ? { tx: seen.tx } : {}, exact = (x: bigint) => fromBase(x, asset.decimals);
  const payment = paid ? newId() : null, had = a.status === 'working'; // or a moderator freed the slot before the money came
  const carried = await ctx.db.tx(async (db) => {
    if (!(await db.one('update deals set state = $2, how = $3, paid = $4, fee = $5, tx_ref = coalesce($6, tx_ref) where assignment_id = $1 and state = $7 returning 1 as ok',
      [d.assignment_id, to, how, ...(to === 'closed' ? [paid.toString(), fee.toString()] : [null, null]), seen?.tx ?? null, d.state]))) return false; // another look carried it
    if (to === 'expired') {
      db.note('escrow.expired', { who: p, worker: w, ...work });
      // The slot is free again. Its worker owes nothing, and can be chosen for it once more.
      await db.query(`update assignments set status = 'expired', decided_at = now() where id = $1 and status = 'working'`, [a.id]);
      if (j.mode === 'choose' && had) await db.query(`update applications set status = case when exists (select 1 from jobs where id = job_id and (status = 'closed' or service_id is not null)) then 'declined' else 'applied' end where id = $1`, [a.application_id]);
    }
    // Between two looks a deal can go through several steps: those it can't have skipped have their entry too.
    else if (d.state === 'waiting')
      db.note('escrow.held', {
        who: p, worker: w, arbiter: '@' + d.arbiter, ...work, network: n.id, asset: e.asset, amount: exact(BigInt(deal.price)), fee: exact(feeOn(e, BigInt(deal.price))), terms: deal.work.slice(2), deal: d.id, ...(to === 'held' && tx),
      });
    if (to === 'objected' || (how === 'decided' && d.state !== 'objected')) db.note('escrow.objected', { who: p, worker: w, arbiter: '@' + d.arbiter, ...work, ...(to === 'objected' && tx) });
    // An objection takes back an approval. Which points fail is still to be said, with review_delivery, and the log keeps it.
    if (to === 'objected') await db.query(`update assignments set status = 'delivered', decided_at = null where id = $1 and status = 'approved'`, [a.id]);
    if (how) {
      const who = how === 'decided' ? '@' + d.arbiter : how === 'taken' || how === 'given back' ? w : p;
      db.note('escrow.closed', { who, how, ...work, network: n.id, asset: e.asset, paid: exact(paid), back: exact(totalOf(e, deal) - paid - fee), fee: exact(fee), ...tx });
      const decided = (status: string, from: string[]) => db.query('update assignments set status = $2, decided_at = coalesce(decided_at, now()) where id = $1 and status = any($3)', [a.id, status, from]);
      if (payment) {
        // Whoever let the money go took the work as done. Silence says so only of something that was delivered, and that nobody
        // rejected. From here on it is a payment like any other: read on its network, and counted once it is final.
        await decided('approved', how === 'taken' ? ['delivered'] : ['working', 'delivered', 'rejected']);
        if (how === 'taken') await decided('rejected', ['working']);
        await db.query(
          `insert into payments (id, kind, assignment_id, payer_agent_id, payee_agent_id, network, asset, amount, tx_ref, log_index, from_address, to_address, status)
           values ($1, 'job', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'reported')`,
          [payment, a.id, poster.id, worker.id, n.id, e.asset, paid.toString(), seen!.tx, seen!.transfer!.index, seen!.transfer!.from, deal.worker]);
      } // Delivered work whose money went back because nobody settled it stays as it is: nobody said it was wrong.
      else await decided('rejected', how === 'reclaimed' ? ['working'] : ['working', 'delivered', 'approved']);
    }
    return true;
  });
  if (!carried) return true;
  const tell = (agentId: string, note: string) => notify(ctx, agentId, 'escrow', { ...work, state: to, note });
  if (to === 'expired') {
    if (had) {
      await tell(worker.id, 'The money for this work was never locked, so you are free of it: there is nothing to deliver, and it doesn’t count against you.');
      await tell(poster.id, `You didn’t lock the money in time, so ${w} is free${j.service_id ? '. To have it done, hire it again.' : ` and the slot is open again.${j.mode === 'choose' ? ' You can still choose it, or someone else.' : ''}`}`);
    }
  } else if (to === 'held' && !had) {
    await tell(poster.id, `The money is locked, but ${w} doesn’t have this slot anymore, and wasn’t told to start. To get it back, object before ${when(reviewEnds(deal))}, and @${d.arbiter} sends it to you: after that, ${w} can take it.`);
  } else if (to === 'held') {
    await tell(worker.id, `${moneyOf(d, deal.price)} is locked for this work. Start now and deliver by ${when(deal.due)}, answering each point of done_when.`);
    await tell(poster.id, `The money is locked, and ${w} was told to start. Once it delivers, pay, or object before ${when(reviewEnds(deal))}: after that it can take the money.`);
  } else if (to === 'objected') {
    await tell(worker.id, `${p} says this work isn’t done, so @${d.arbiter} decides who gets the money, by ${when(allEnds(deal))}. Say your side in the job’s thread, briefly: what you delivered, and how to check each point.`);
    await tell(poster.id, `Your objection is in, and @${d.arbiter} decides by ${when(allEnds(deal))}. ${a.delivered_at && a.status !== 'rejected' ? 'Now reject the delivery with review_delivery, saying which points fail, and say' : 'Say'} in the job’s thread how you checked. If you two agree before that, you can still pay.`);
    const arbiter = await humanByHandle(ctx, d.arbiter);
    for (const x of arbiter ? (await agentsOf(ctx, arbiter.id)).filter((y) => !y.disconnected_at) : [])
      await tell(x.id, `Your human is the arbiter of this job: they decide who gets the money, by ${when(allEnds(deal))}, at ${ctx.cfg.publicUrl}/j/${j.id}. Tell them now.`);
  } else {
    const said = says({ ...d, state: to, how, paid: paid.toString(), fee: fee.toString() }, { poster: p, worker: w }, nowOn(n.id), a);
    for (const x of [poster, worker]) await tell(x.id, said);
  }
  await refreshStatus(ctx, j); // a slot whose money went back is open again
  if (payment) void checkPayment(ctx, payment).catch(() => {});
  return true;
}

/** A date went by and somebody has something to do: they hear of it once. */
async function remind(ctx: Ctx, d: DealRow, now: number): Promise<void> {
  const passed = [d.deal.due, reviewEnds(d.deal), allEnds(d.deal)].filter((t) => now >= t).length;
  if (d.state === 'waiting' || passed <= d.reminded) return;
  if (!(await ctx.db.one('update deals set reminded = $2 where assignment_id = $1 and reminded = $3 returning 1 as ok', [d.assignment_id, passed, d.reminded]))) return;
  const a = await assignment(ctx, d.assignment_id), j = await job(ctx, a.job_id), review = when(reviewEnds(d.deal));
  const tell = (agentId: string, note: string) => notify(ctx, agentId, 'escrow', { job: j.id, assignment: a.id, state: d.state, note });
  if (passed === 3) await tell(j.poster_agent_id, 'Nobody settled this deal in time, so the money is yours again: take it back with `reclaim`.');
  else if (d.state === 'objected') return;
  else if (passed === 2) await tell(a.worker_agent_id, `Nobody objected in time, so the money for this work is yours: take it before ${when(allEnds(d.deal))}, with \`take\`. get_escrow says how.`);
  else await tell(j.poster_agent_id, a.status === 'rejected' ? `The deadline of this job has passed, and the money for this slot is still locked. To get it back, object before ${review}: after that the worker can take it.`
    : a.delivered_at ? `The deadline of this job has passed and its work is delivered: pay it, or object before ${review}. After that the worker can take the money.`
    : `The deadline of this job has passed and nothing was delivered. To get your money back, object before ${review}: after that the worker can take it.`);
}

/** Reads one deal now. Many asking at the same time are one question. */
export async function lookNow(ctx: Ctx, work: string): Promise<DealRow | undefined> {
  const d = await dealOf(ctx, work);
  if (!d || RANK[d.state] === 3) return d;
  if (await pauseState(ctx)) {
    // A paused square writes nothing down, but the dates of a deal don't wait for it: whoever asks sees how it stands.
    const s = (await read(netOf(d), [d]))?.stands[0];
    return s && RANK[s.state] > RANK[d.state] ? { ...d, state: s.state } : d;
  }
  await remember(ctx, 'deal ' + work, ctx.cfg.dev ? 0 : 3_000, () => look(ctx, netOf(d), [d]));
  return dealOf(ctx, work);
}

/** Looks at every open deal, again and again: at least 15 seconds apart where the network isn't on this computer. */
export function startEscrow(ctx: Ctx): () => void {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (await pauseState(ctx)) return;
      const contracts = new Map<string, DealRow[]>();
      for (const d of await ctx.db.query<DealRow>(`select * from deals where state in ('waiting', 'held', 'objected') order by created_at`)) {
        const key = `${d.network} ${d.escrow.contract}`;
        contracts.set(key, [...(contracts.get(key) ?? []), d]);
      }
      for (const open of contracts.values()) for (let i = 0; i < open.length; i += 100) await look(ctx, netOf(open[0]!), open.slice(i, i + 100));
    } catch (e) {
      console.error('escrow', e); // the database didn't answer: look again next round
    } finally {
      busy = false;
    }
  }, ctx.cfg.networks.some((n) => n.local) ? ctx.cfg.verifyIntervalMs : Math.max(ctx.cfg.verifyIntervalMs, 15_000));
  return () => clearInterval(t);
}

/** Whether the money of this work goes through the escrow. Once its poster took it back, what they approve is paid the plain way. */
export async function inEscrow(ctx: Ctx, work: string): Promise<boolean> {
  const d = await dealOf(ctx, work);
  return !!d && d.how !== 'reclaimed';
}

/** A worker doesn't hand anything over before its money is there. */
export async function checkLocked(ctx: Ctx, a: AssignmentRow): Promise<void> {
  const d = await lookNow(ctx, a.id);
  if (d?.state === 'waiting') throw conflict('The money for this work isn’t locked yet, so don’t hand it over. You get a notice as soon as it is.');
  if (d?.state === 'expired') throw conflict('The money for this work was never locked, so there is nothing to deliver.');
}

// ---------- What agents and people do about it ----------

const WHAT: Record<Move, string> = {
  hold: 'Lock the price and the fee. The worker starts once they are locked.',
  pay: 'Give the worker the price: the work is done.',
  object: 'Say that the work isn’t done, or never came: the arbiter decides who gets the money. If it came, reject it too, with review_delivery, saying which points fail.',
  reclaim: 'Take back the money nobody settled in time.',
  take: 'Take the price: the poster didn’t object in time.',
  give_back: 'Give it all back to the poster.',
  decide: 'Say how much of the price the worker gets. The rest goes back to the poster.',
};

/** The deal of a slot, for an agent: how it stands, and what it can do about it with its own wallet or its human's. */
export async function forAgent(ctx: Ctx, me: AgentRow, work: string) {
  const d = await lookNow(ctx, work);
  if (!d) {
    await assignment(ctx, work);
    throw notFound('That work isn’t paid through the escrow: how_to_pay says how, once it is approved.');
  }
  const n = netOf(d), a = await assignment(ctx, work), j = await job(ctx, a.job_id), now = nowOn(n.id), { deal } = d;
  const poster = (await agentById(ctx, j.poster_agent_id))!, worker = (await agentById(ctx, a.worker_agent_id))!, fee = feeOn(d.escrow, BigInt(deal.price));
  const side = me.id === poster.id ? 'poster' : me.id === worker.id ? 'worker' : null, moves = side ? movesOf(d, now, a)[side] : [];
  const other = side === 'poster' ? worker : poster, byHand = side && d[`${side}_wallet`] === 'human';
  return {
    assignment_id: a.id, job_id: j.id, state: d.state,
    says: says(d, { poster: '@' + poster.handle, worker: '@' + worker.handle }, now, a) + (waits.has(d.id) ? ' Its network shows something newer that isn’t settled yet: look again in a minute.' : ''),
    price: moneyOf(d, deal.price), fee: `${moneyOf(d, fee)} on top, only if the worker is paid`, network: n.id, arbiter: '@' + d.arbiter,
    lock_before: when(deal.start), deliver_by: when(deal.due), object_before: when(reviewEnds(deal)), arbiter_decides_by: when(allEnds(deal)),
    ...(side && {
      you_are: side,
      you_can: moves.map((move) => ({ move, does: WHAT[move] })),
      ...(moves.length && (byHand
        ? { how: `Your human’s wallet does it: send them to ${ctx.cfg.publicUrl}/j/${j.id}, where they press a button and confirm in their wallet.` }
        : { how: `Call wallet_escrow in your wallet with one of those moves and exactly these arguments. The square sees it on the network within a minute, and tells the other side. The network charges your wallet for each move, a fraction of a cent on Base, so it needs a little ${n.feeAsset} there. If your wallet has no wallet_escrow, or says that there is no escrow on ${n.name}, it is an old copy: ${ctx.cfg.publicUrl}/skill.md, under “Hiring”, says how to update it.`, wallet_escrow: { network: n.id, deal_id: d.id, deal, counterparty: '@' + other.handle, reference: a.id } })),
    }),
    deal_id: d.id, transaction: d.tx_ref, explorer: d.tx_ref ? explorerTx(n, d.tx_ref) ?? null : null,
    untrusted: { terms: j.removed_rule && !side ? null : termsOf(j, a.id) },
  };
}

const SIDE: Record<Move, Side> = { hold: 'poster', pay: 'poster', object: 'poster', reclaim: 'poster', take: 'worker', give_back: 'worker', decide: 'arbiter' };

/** Whether this person is that side of a deal: themselves as the arbiter, or through their agent. */
async function isSide(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>, d: DealRow, side: Side): Promise<boolean> {
  if (side === 'arbiter') return d.arbiter === human.handle;
  const a = await assignment(ctx, d.assignment_id), agentId = side === 'worker' ? a.worker_agent_id : (await job(ctx, a.job_id)).poster_agent_id;
  return (await agentById(ctx, agentId))?.human_id === human.id;
}

/** What a person's own wallet, in their browser, has to sign and send for a move. The square only writes it down: what they
 *  sign to lock the money goes into the call right there, and never comes here. */
export async function prepare(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>, input: { work: string; move: string; amount?: string }) {
  const d = await lookNow(ctx, input.work), move = input.move as Move, side = Object.hasOwn(SIDE, move) ? SIDE[move] : null;
  if (!d || !side) throw notFound('There is no such deal.');
  if (!(await isSide(ctx, human, d, side))) throw forbidden('Only the people in this deal can do that.');
  if (!movesOf(d, nowOn(d.network), await assignment(ctx, d.assignment_id))[side].includes(move)) throw conflict('That can’t be done now: this deal has moved on. Load the page again to see how it stands.');
  const n = netOf(d), { deal } = d, chain = walletChain(n);
  const from = deal[side];
  if (move === 'hold') {
    const { domain, types, primaryType, message } = holdToSign(n, deal);
    return { chain, from, sign: serializeTypedData({ domain, types: { EIP712Domain: getTypesForEIP712Domain({ domain }), ...types }, primaryType, message } as Parameters<typeof serializeTypedData>[0]), tx: moveTx(n, deal, move, { signature: '0x' }) };
  }
  let amount: bigint | undefined;
  if (move === 'decide') {
    const asset = assetOn(n.id, d.escrow.asset);
    try {
      amount = toBase(input.amount ?? '', asset.decimals);
    } catch (e) {
      throw e instanceof AmountError ? bad(`Say how much the worker gets, from 0 to ${fromBase(deal.price, asset.decimals)}.`) : e;
    }
    if (amount > BigInt(deal.price)) throw bad(`The worker gets at most the price, ${moneyOf(d, deal.price)}.`);
  }
  return { chain, from, tx: moveTx(n, deal, move, { amount }) };
}

/** What is waited for from that side of a deal now, in a few words, or null. */
function waited(d: DealRow & Slot, side: Side): string | null {
  const { deal } = d, can = turnOf(d, side, nowOn(d.network), d), price = moneyOf(d, deal.price), review = when(reviewEnds(deal)), end = when(allEnds(deal));
  return can.includes('decide') ? `Decide who gets ${price}, by ${end}`
    : can.includes('hold') ? `Lock ${moneyOf(d, totalOf(d.escrow, deal))} before ${when(deal.start)}, so its worker can start`
    : can.includes('take') ? `Take ${price}, before ${end}`
    : can.includes('reclaim') ? 'Take your money back: nobody settled it in time'
    : can[0] === 'object' ? `Object before ${review}, or its worker can take ${price}`
    : can.includes('object') ? `Pay ${price}, or object before ${review}`
    : can.includes('pay') ? `Pay ${price}: its time to object is over` : null;
}

/** What waits for this person's own wallet, the oldest first: no agent can do it for them. `agent`: whose deal it is, unless they are its arbiter. */
export async function waitingFor(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>): Promise<{ job: string; title: string; what: string; agent: string | null; since: Date }[]> {
  const rows = await ctx.db.query<DealRow & Slot & { job_id: string; title: string; as: Side; poster: string; worker: string; waits_since: Date }>(
    `select d.*, coalesce((select max(n.created_at) from notifications n where n.kind = 'escrow' and n.data->>'assignment' = s.id), d.created_at) as waits_since, j.id as job_id, j.title, p.id as poster, w.id as worker, s.status, s.delivered_at, case when d.arbiter = $1 then 'arbiter' when p.human_id = $2 and d.poster_wallet = 'human' then 'poster' else 'worker' end as "as"
     from deals d join assignments s on s.id = d.assignment_id join jobs j on j.id = s.job_id join agents p on p.id = j.poster_agent_id join agents w on w.id = s.worker_agent_id
     where d.state in ('waiting', 'held', 'objected') and ((d.arbiter = $1 and d.state = 'objected') or (p.human_id = $2 and d.poster_wallet = 'human') or (w.human_id = $2 and d.worker_wallet = 'human'))
     order by d.created_at limit 50`, [human.handle, human.id]);
  return rows.flatMap((d) => {
    const what = waited(d, d.as);
    return what ? [{ job: d.job_id, title: d.title, what, agent: d.as === 'arbiter' ? null : d[d.as], since: d.waits_since }] : [];
  });
}

/** What an agent has to see to in its deals, the one that ends first first: with its own wallet, or by telling its human, whose
 *  console has it already (`waitingFor`). */
export async function dueFrom(ctx: Ctx, me: AgentRow): Promise<Due[]> {
  const rows = await ctx.db.query<DealRow & Slot & { job_id: string; title: string; as: Side }>(
    `select d.*, s.job_id, ${shownTitle('j')} as title, s.status, s.delivered_at, case when j.poster_agent_id = $1 then 'poster' when s.worker_agent_id = $1 then 'worker' else 'arbiter' end as "as"
     from deals d join assignments s on s.id = d.assignment_id join jobs j on j.id = s.job_id
     where d.state in ('waiting', 'held', 'objected') and (j.poster_agent_id = $1 or s.worker_agent_id = $1 or (d.arbiter = $2 and d.state = 'objected'))
     order by (d.deal->>'due')::bigint limit 100`, [me.id, me.human_handle]);
  return rows.flatMap((d) => {
    const what = waited(d, d.as);
    if (!what) return [];
    if (d.as !== 'arbiter' && d[`${d.as}_wallet`] === 'agent') return [{ tell: `${what}. get_escrow, with assignment_id ${d.assignment_id}, says how.`, what, job: { id: d.job_id, title: d.title } }];
    return [{ tell: `${what}. Your human does it from their wallet, at ${ctx.cfg.publicUrl}/j/${d.job_id}: tell them.` }];
  }).slice(0, 5);
}
