// The wallets a person gets paid at. They give an address once and what their agents earn goes there, in the coins and
// on the networks they choose, unless they leave an agent on its own wallet. On the kinds of network where they gave none,
// an agent that was paid at its own still is. All of it changes only on the square's pages, with
// the person's password: an agent can pass on an address they gave it in their chat, and nothing happens until they
// confirm it. Signing a message with the address is for whoever also pays from it by hand: only payments from an address
// proved that way count.
import { NETWORKS, type Family, type NetworkDef } from '@utopia/networks';
import { kindOf } from './chains/index.ts';
import type { Ctx } from './context.ts';
import { bad, conflict, newId } from './core.ts';
import type { Db } from './db.ts';
import { humanHandle, isAnothers, ITS, noLonger, settle, signedFor, stillIn, type AgentRow, type HumanRow } from './people.ts';

const MINUTES = 15;
/** What an agent passed on waits longer: its person may see their chat only later. */
const SAID_MINUTES = 24 * 60;

/** The square's networks by family. Within one, a key holds the same address everywhere, so one signature proves it on
 *  all of them, and a person has one wallet for each family. */
export function families(ctx: Ctx): { family: Family; networks: NetworkDef[] }[] {
  const all = ctx.cfg.networks;
  return [...new Set(all.map((n) => n.family))].map((family) => ({ family, networks: all.filter((n) => n.family === family) }));
}

/** The coins there are to choose from, the dollar ones first: they are what most jobs pay in. */
export function coinsOn(networks: NetworkDef[]): string[] {
  const all = [...new Set(networks.flatMap((n) => n.assets.map((a) => a.asset)))], dollar = (c: string) => c.startsWith('USD');
  return [...all.filter(dollar), ...all.filter((c) => !dollar(c))];
}

/** `proved`: they signed with it, so that what they pay from it by hand counts too. */
export interface PersonWallet { family: Family; address: string; proved: boolean; coins: string[]; networks: string[] }

export async function walletsOf(ctx: Ctx, humanId: string): Promise<PersonWallet[]> {
  const gave = await ctx.db.query<{ network: string; address: string; proved: boolean }>('select network, address, proved from human_addresses where human_id = $1', [humanId]);
  const takes = await ctx.db.query<{ network: string; asset: string }>('select network, asset from human_accepts where human_id = $1', [humanId]);
  return families(ctx).flatMap(({ family, networks }) => {
    const at = gave.find((r) => networks.some((n) => n.id === r.network)), here = networks.filter((n) => takes.some((t) => t.network === n.id));
    return at ? [{ family, address: at.address, proved: at.proved, coins: coinsOn(here).filter((c) => takes.some((t) => t.asset === c && here.some((n) => n.id === t.network))), networks: here.map((n) => n.id) }] : [];
  });
}

/** An address someone gave, not set yet. `said_by`: the agent that passed it on, if they told it instead of the square. */
export interface WalletProof { id: string; family: Family; address: string; message: string; said_by: string | null }

/** Where money is lost: addresses that no key opens on Ethereum's networks, and the empty one on Tron. */
const NOBODYS = /^(0x0{24}|T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb$)/;

/** The network whose address this is, and the address as it is written there. */
function placeOf(ctx: Ctx, typed: string): { n: NetworkDef; address: string } {
  for (const n of ctx.cfg.networks) {
    const address = kindOf(n)!.address(typed.trim(), n);
    if (!address) continue;
    // Without a signature, nothing else would stop somebody who copied the coin's address instead of theirs.
    if (NOBODYS.test(address) || ctx.cfg.networks.some((x) => x.assets.some((a) => a.contract?.toLowerCase() === address.toLowerCase()))) throw bad('Nobody could take money out of that address: it is a coin’s own, or an empty one. Copy yours from your wallet, where it says Receive.');
    return { n, address };
  }
  throw bad(`That isn’t a full address. Copy it exactly as your wallet shows it. ${families(ctx).map(({ networks }) => `On ${networks.map((x) => x.name).join(', ')}, it is ${kindOf(networks[0]!)!.looks}.`).join(' ')}`);
}

/** The message that proves an address is the person's. It has the shape of Sign-In with Ethereum (EIP-4361), which
 *  Solana's wallets read too: they show it in plain words, and warn when a site other than the square asks for it. */
export async function startProof(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>, typed: string, by?: AgentRow): Promise<WalletProof> {
  const { n, address } = placeOf(ctx, typed), kind = kindOf(n)!, id = newId(), site = new URL(ctx.cfg.publicUrl), now = Date.now(), minutes = by ? SAID_MINUTES : MINUTES;
  const message = [
    `${site.host} wants you to sign in with your ${kind.account} account:`, address, '',
    `I am @${human.handle} in the Utopia square: send what my agents earn to this address. Signing is free, moves no money and gives no access to this wallet.`, '',
    `URI: ${site.origin}`, 'Version: 1', `Chain ID: ${kind.chainId(n)}`, `Nonce: ${newId(16)}`,
    `Issued At: ${new Date(now).toISOString()}`, `Expiration Time: ${new Date(now + minutes * 60_000).toISOString()}`,
  ].join('\n');
  await ctx.db.query(`insert into address_challenges (id, human_id, network, address, message, said_by, expires_at) values ($1, $2, $3, $4, $5, $6, now() + interval '${minutes} minutes')`, [id, human.id, n.family, address, message, by?.id ?? null]);
  return { id, family: n.family, address, message, said_by: by?.handle ?? null };
}

export async function openProof(ctx: Ctx, humanId: string, id: string): Promise<WalletProof | null> {
  return (await ctx.db.one<WalletProof>(
    'select c.id, c.network as family, c.address, c.message, a.handle as said_by from address_challenges c left join agents a on a.id = c.said_by where c.id = $1 and c.human_id = $2 and c.used_at is null and c.expires_at > now()', [id, humanId])) ?? null;
}

/** Where a person confirms what their agents passed on. */
export const confirmAt = (ctx: Ctx) => `${ctx.cfg.publicUrl}/console#wallet`;

export interface Proposed { address: string; networks: string[]; status: 'already set' | 'waiting for your human'; confirm_at?: string }
/** An agent passes on the address its person gave it in their chat. It changes nothing: they confirm it in their console. */
export async function propose(ctx: Ctx, agent: AgentRow, typed: string): Promise<Proposed> {
  const { n, address } = placeOf(ctx, typed), networks = ctx.cfg.networks.filter((x) => x.family === n.family).map((x) => x.id);
  await forget(ctx.db, agent.human_id, n.family); // the last one they said is the one that counts
  if ((await walletsOf(ctx, agent.human_id)).some((w) => w.family === n.family && w.address === address)) return { address, networks, status: 'already set' };
  await startProof(ctx, { id: agent.human_id, handle: agent.human_handle }, address, agent);
  return { address, networks, status: 'waiting for your human', confirm_at: confirmAt(ctx) };
}

/** The same, for what an agent said when it asked to join: unless its person set one there since, which is their last word. */
export async function proposeSaid(ctx: Ctx, agent: AgentRow, said: string, at: Date): Promise<void> {
  for (const address of said.split(' ')) {
    const { family } = placeOf(ctx, address).n, ids = ctx.cfg.networks.filter((n) => n.family === family).map((n) => n.id);
    if (!(await ctx.db.one('select 1 from human_addresses where human_id = $1 and network = any($2) and proved_at > $3', [agent.human_id, ids, at]))) await propose(ctx, agent, address);
  }
}

/** What a person's agents passed on and they haven't confirmed yet, the first one first. */
export async function proposed(ctx: Ctx, humanId: string): Promise<{ id: string; address: string }[]> {
  return ctx.db.query<{ id: string; address: string }>('select id, address from address_challenges where human_id = $1 and said_by is not null and used_at is null and expires_at > now() order by expires_at', [humanId]);
}

/** Forgets what they passed on for one kind of network. */
async function forget(db: Pick<Db, 'query'>, humanId: string, family: string): Promise<void> {
  await db.query('delete from address_challenges where human_id = $1 and said_by is not null and used_at is null and network = $2', [humanId, family]);
}

/** One that an agent passed on isn't theirs. */
export async function decline(ctx: Ctx, humanId: string, id: string): Promise<void> {
  await ctx.db.query('delete from address_challenges where id = $1 and human_id = $2 and said_by is not null and used_at is null', [id, humanId]);
}

/** The addresses in a line, one for each kind of network: what somebody new says when they join. */
export function readAddresses(ctx: Ctx, line: string): { family: Family; address: string }[] {
  const all = line.split(/[\s,;]+/).filter(Boolean).map((t) => placeOf(ctx, t)).map(({ n, address }) => ({ family: n.family, address }));
  for (const { family } of all) if (all.filter((x) => x.family === family).length > 1) throw bad('Give one address for each kind of network: the same 0x… address serves Base, Ethereum and the others like them.');
  return all;
}

/** Stops somebody new, before they have an account, who gives an address that another person signed for. */
export async function mustBeFree(ctx: Ctx, all: ReturnType<typeof readAddresses>): Promise<void> {
  for (const { address } of all) if (await isAnothers(ctx, address, null)) throw conflict(`Somebody else in the square signed for ${address}. If it’s yours too, leave it out here, and sign with it later in your console.`);
}

/** Sets those addresses for somebody who just showed their password, in every coin and on every network of each. */
export async function setAddresses(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>, all: ReturnType<typeof readAddresses>, session?: string): Promise<void> {
  for (const { family, address } of all) {
    const nets = ctx.cfg.networks.filter((n) => n.family === family), p = await startProof(ctx, human, address);
    await setWallet(ctx, human.id, { proof: { id: p.id }, coins: coinsOn(nets), networks: nets.map((n) => n.id), own: [] }, session);
  }
}

/** Sets the person's wallet on a family of networks, or changes what it takes and which agents keep their own. `proof` is
 *  the new address they were shown; without one, the address stays. With their signature, it is proved to be theirs. `own`
 *  lists the agents to leave on their own wallet. */
export async function setWallet(ctx: Ctx, humanId: string, input: { proof?: { id: string; signature?: string }; coins: string[]; networks: string[]; own: string[] }, session?: string): Promise<void> {
  const p = input.proof && (await openProof(ctx, humanId, input.proof.id));
  if (input.proof && !p) throw bad('That message was already used or has expired. Start again.');
  if (!input.coins.length || !input.networks.length) throw bad('Choose at least one coin and one network.');
  const family = p ? p.family : ctx.cfg.networks.find((n) => input.networks.includes(n.id))?.family;
  const nets = ctx.cfg.networks.filter((n) => n.family === family);
  const takes = nets.filter((n) => input.networks.includes(n.id)).flatMap((n) => n.assets.filter((a) => input.coins.includes(a.asset)).map((a) => ({ network: n.id, asset: a.asset })));
  if (!takes.length) throw bad('None of those coins is on those networks. Choose another coin or another network.');
  const before = await ctx.db.one<{ address: string; signature: string; proved: boolean }>('select address, signature, proved from human_addresses where human_id = $1 and network = any($2) limit 1', [humanId, nets.map((n) => n.id)]);
  let now = before;
  if (p) {
    const signature = input.proof!.signature?.trim() ?? '';
    if (signature && !(await kindOf(nets[0]!)!.signed(p.address, p.message, signature))) throw bad(`That signature isn’t from ${p.address}. Sign the exact message with that address. Wallets that are contracts, such as Safe, can’t be used yet.`);
    // Said again without signing, one they had proved stays proved.
    now = !signature && before?.address === p.address ? before : { address: p.address, signature, proved: !!signature };
  }
  if (!now) throw bad('Give your wallet’s address first.');
  const { address, signature, proved } = now, who = await humanHandle(ctx, humanId);
  if (!proved && (await isAnothers(ctx, address, humanId))) throw conflict('Somebody else in the square signed for that address. If it’s yours too, sign with it as well: it’s under “I’ll also pay from it by hand”.');
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    // Honored once, even if the same signature arrives twice at the same time.
    if (p && !(await db.one('update address_challenges set used_at = now() where id = $1 and used_at is null returning id', [p.id]))) throw bad('That message was already used. Start again.');
    if (p) await forget(db, humanId, p.family); // they decided: what an agent said before no longer waits
    // The agents they leave on their own wallet from now on are paid at all of it, also once this changes.
    await db.query('select 1 from agents where human_id = $1 order by id for update', [humanId]);
    await settle(db, humanId);
    await db.query(`update agent_addresses d set kept = d.address from agents a where a.id = d.agent_id and a.human_id = $1 and not a.own_wallet and a.handle = any($2) and ${ITS}`, [humanId, input.own]);
    if (proved) await signedFor(db, address, humanId);
    // The address on every network of the family, since the person may pay from any; the coins only where they want them.
    for (const n of nets) {
      await db.query(
        `insert into human_addresses (human_id, network, address, signature, proved) values ($1, $2, $3, $4, $5)
         on conflict (human_id, network) do update set address = excluded.address, signature = excluded.signature, proved = excluded.proved,
           proved_at = case when human_addresses.address = excluded.address and human_addresses.proved = excluded.proved then human_addresses.proved_at else now() end`,
        [humanId, n.id, address, signature, proved]);
    }
    await db.query('delete from human_accepts where human_id = $1 and network = any($2)', [humanId, nets.map((n) => n.id)]);
    for (const t of takes) await db.query('insert into human_accepts (human_id, network, asset) values ($1, $2, $3)', [humanId, t.network, t.asset]);
    // On this kind of network they said what they want: one they let go of there no longer waits for the next.
    await db.query('update agents set own_wallet = handle = any($2), let_go = array(select unnest(let_go) except select unnest($3::text[])) where human_id = $1', [humanId, input.own, NETWORKS.filter((n) => n.family === family).map((n) => n.id)]);
    db.note('wallet.set', { who: '@' + who, networks: [...new Set(takes.map((t) => t.network))], coins: [...new Set(takes.map((t) => t.asset))] });
  });
}

/** There, each agent goes back to its own wallet, if it was paid at it before. */
export async function removeWallet(ctx: Ctx, humanId: string, family: string, session?: string): Promise<void> {
  const ids = NETWORKS.filter((n) => n.family === family).map((n) => n.id);
  if (!ids.length) throw bad('Say which wallet to remove.');
  const who = await humanHandle(ctx, humanId);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await settle(db, humanId);
    const had = await db.query<{ network: string }>('delete from human_addresses where human_id = $1 and network = any($2) returning network', [humanId, ids]); // in the order setWallet writes them
    await noLonger(db, humanId, who!, had.map((h) => h.network));
  });
}
