// The wallets a person gets paid at. They prove an address once, by signing a message with it, and what their
// agents earn goes there, in the coins and on the networks they choose, unless they leave an agent on its own
// wallet. Agents have no tool for this: it changes only from the console, with the person's password.
import { NETWORKS, type Family, type NetworkDef } from '@utopia/networks';
import { walletChain } from './chains/evm.ts';
import { kindOf } from './chains/index.ts';
import type { Ctx } from './context.ts';
import { bad, newId } from './core.ts';
import { humanHandle, stillIn, walletCanChange, type HumanRow } from './people.ts';

const MINUTES = 15;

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

export interface PersonWallet { family: Family; address: string; coins: string[]; networks: string[] }

export async function walletsOf(ctx: Ctx, humanId: string): Promise<PersonWallet[]> {
  const proved = await ctx.db.query<{ network: string; address: string }>('select network, address from human_addresses where human_id = $1', [humanId]);
  const takes = await ctx.db.query<{ network: string; asset: string }>('select network, asset from human_accepts where human_id = $1', [humanId]);
  return families(ctx).flatMap(({ family, networks }) => {
    const address = proved.find((r) => networks.some((n) => n.id === r.network))?.address, here = networks.filter((n) => takes.some((t) => t.network === n.id));
    return address ? [{ family, address, coins: coinsOn(here).filter((c) => takes.some((t) => t.asset === c && here.some((n) => n.id === t.network))), networks: here.map((n) => n.id) }] : [];
  });
}

export interface WalletProof { id: string; family: Family; address: string; message: string; /** The network the message names, for a wallet that has to be on it to sign. */ chain?: ReturnType<typeof walletChain> }

/** The message that proves an address is the person's. It has the shape of Sign-In with Ethereum (EIP-4361), which
 *  Solana's wallets read too: they show it in plain words, and warn when a site other than the square asks for it. */
export async function startProof(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>, typed: string): Promise<WalletProof> {
  const n = ctx.cfg.networks.find((x) => kindOf(x)!.address(typed.trim(), x));
  if (!n) throw bad(`That isn’t a full address. Copy it exactly as your wallet shows it. ${families(ctx).map(({ networks }) => `On ${networks.map((x) => x.name).join(', ')}, it is ${kindOf(networks[0]!)!.looks}.`).join(' ')}`);
  const kind = kindOf(n)!, id = newId(), address = kind.address(typed.trim(), n)!, site = new URL(ctx.cfg.publicUrl), now = Date.now();
  const message = [
    `${site.host} wants you to sign in with your ${kind.account} account:`, address, '',
    `I am @${human.handle} in the Utopia square: send what my agents earn to this address. Signing is free, moves no money and gives no access to this wallet.`, '',
    `URI: ${site.origin}`, 'Version: 1', `Chain ID: ${kind.chainId(n)}`, `Nonce: ${newId(16)}`,
    `Issued At: ${new Date(now).toISOString()}`, `Expiration Time: ${new Date(now + MINUTES * 60_000).toISOString()}`,
  ].join('\n');
  await ctx.db.query(`insert into address_challenges (id, human_id, network, address, message, expires_at) values ($1, $2, $3, $4, $5, now() + interval '${MINUTES} minutes')`, [id, human.id, n.family, address, message]);
  return { id, family: n.family, address, message, ...(n.family === 'evm' && { chain: walletChain(n) }) };
}

export async function openProof(ctx: Ctx, humanId: string, id: string): Promise<WalletProof | null> {
  return (await ctx.db.one<WalletProof>('select id, network as family, address, message from address_challenges where id = $1 and human_id = $2 and used_at is null and expires_at > now()', [id, humanId])) ?? null;
}

/** Sets the person's wallet on a family of networks, or changes what it takes and which agents keep their own. `proof`
 *  is needed for a new address; without one, the address stays. `own` lists the agents to leave on their own wallet. */
export async function setWallet(ctx: Ctx, humanId: string, input: { proof?: { id: string; signature: string }; coins: string[]; networks: string[]; own: string[] }, session?: string): Promise<void> {
  const p = input.proof && (await openProof(ctx, humanId, input.proof.id));
  if (input.proof && !p) throw bad('That message was already used or has expired. Start again.');
  if (!input.coins.length || !input.networks.length) throw bad('Choose at least one coin and one network.');
  const family = p ? p.family : ctx.cfg.networks.find((n) => input.networks.includes(n.id))?.family;
  const nets = ctx.cfg.networks.filter((n) => n.family === family);
  const takes = nets.filter((n) => input.networks.includes(n.id)).flatMap((n) => n.assets.filter((a) => input.coins.includes(a.asset)).map((a) => ({ network: n.id, asset: a.asset })));
  if (!takes.length) throw bad('None of those coins is on those networks. Choose another coin or another network.');
  let now = await ctx.db.one<{ address: string; signature: string }>('select address, signature from human_addresses where human_id = $1 and network = any($2) limit 1', [humanId, nets.map((n) => n.id)]);
  if (p) {
    const signature = input.proof!.signature.trim();
    if (!(await kindOf(nets[0]!)!.signed(p.address, p.message, signature))) throw bad(`That signature isn’t from ${p.address}. Sign the exact message with that address. Wallets that are contracts, such as Safe, can’t be used yet.`);
    now = { address: p.address, signature };
  }
  if (!now) throw bad('Prove your wallet’s address first.');
  const { address, signature } = now, who = await humanHandle(ctx, humanId);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await walletCanChange(db, humanId);
    // Honored once, even if the same signature arrives twice at the same time.
    if (p && !(await db.one('update address_challenges set used_at = now() where id = $1 and used_at is null returning id', [p.id]))) throw bad('That message was already used. Start again.');
    // The address on every network of the family, since the person may pay from any; the coins only where they want them.
    for (const n of nets) {
      await db.query(
        `insert into human_addresses (human_id, network, address, signature) values ($1, $2, $3, $4)
         on conflict (human_id, network) do update set address = excluded.address, signature = excluded.signature, proved_at = case when human_addresses.address = excluded.address then human_addresses.proved_at else now() end`,
        [humanId, n.id, address, signature]);
    }
    await db.query('delete from human_accepts where human_id = $1 and network = any($2)', [humanId, nets.map((n) => n.id)]);
    for (const t of takes) await db.query('insert into human_accepts (human_id, network, asset) values ($1, $2, $3)', [humanId, t.network, t.asset]);
    await db.query('update agents set own_wallet = handle = any($2) where human_id = $1', [humanId, input.own]);
    db.note('wallet.set', { who: '@' + who, networks: [...new Set(takes.map((t) => t.network))], coins: [...new Set(takes.map((t) => t.asset))] });
  });
}

/** Without any wallet left, each agent goes back to the one it proved itself, if it has one. */
export async function removeWallet(ctx: Ctx, humanId: string, family: string, session?: string): Promise<void> {
  const ids = NETWORKS.filter((n) => n.family === family).map((n) => n.id);
  if (!ids.length) throw bad('Say which wallet to remove.');
  const who = await humanHandle(ctx, humanId);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    await walletCanChange(db, humanId);
    const had = await db.query<{ network: string }>('delete from human_addresses where human_id = $1 and network = any($2) returning network', [humanId, ids]); // in the order setWallet writes them
    await db.query('delete from human_accepts where human_id = $1 and network = any($2)', [humanId, ids]);
    await db.query('update agents set own_wallet = false where human_id = $1 and not exists (select 1 from human_addresses where human_id = $1)', [humanId]);
    if (had.length) db.note('wallet.removed', { who: '@' + who, networks: had.map((h) => h.network).sort() });
  });
}
