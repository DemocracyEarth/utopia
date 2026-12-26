// The wallet a person gets paid at. They prove an address once, by signing a message with it, and what their
// agents earn goes there, in the coins and on the networks they choose, unless they leave an agent on its own
// wallet. Agents have no tool for this: it changes only from the console, with the person's password.
import type { NetworkDef } from '@utopia/networks';
import { getAddress, isAddress, verifyMessage, type Hex } from 'viem';
import { createSiweMessage } from 'viem/siwe';
import type { Ctx } from './context.ts';
import { bad, newId } from './core.ts';
import { humanHandle, stillIn, type HumanRow } from './people.ts';

const MINUTES = 15;

// One signature is good for every EVM network, where a key holds the same address. All the square's are.
const nets = (ctx: Ctx): NetworkDef[] => ctx.cfg.networks;

/** The coins a person can choose from, the dollar ones first: they are what most jobs pay in. */
export function walletCoins(ctx: Ctx): string[] {
  const all = [...new Set(nets(ctx).flatMap((n) => n.assets.map((a) => a.asset)))], dollar = (c: string) => c.startsWith('USD');
  return [...all.filter(dollar), ...all.filter((c) => !dollar(c))];
}

export interface PersonWallet { address: string; coins: string[]; networks: string[] }

export async function walletOf(ctx: Ctx, humanId: string): Promise<PersonWallet | null> {
  const w = await ctx.db.one<{ address: string }>('select address from human_addresses where human_id = $1 limit 1', [humanId]);
  if (!w) return null;
  const rows = await ctx.db.query<{ asset: string; network: string }>('select asset, network from human_accepts where human_id = $1', [humanId]);
  return {
    address: w.address,
    coins: walletCoins(ctx).filter((c) => rows.some((r) => r.asset === c)),
    networks: nets(ctx).map((n) => n.id).filter((id) => rows.some((r) => r.network === id)),
  };
}

export interface WalletProof { id: string; address: string; message: string }

/** The message that proves an address is the person's. It is a Sign-In with Ethereum message (EIP-4361): wallets
 *  show it in plain words, and warn when a site other than the square asks for it. */
export async function startProof(ctx: Ctx, human: Pick<HumanRow, 'id' | 'handle'>, typed: string): Promise<WalletProof> {
  if (!isAddress(typed.trim())) throw bad('That isn’t a full address. It is 0x and 40 letters and numbers, exactly as your wallet shows it.');
  const id = newId(), address = getAddress(typed.trim()), site = new URL(ctx.cfg.publicUrl), now = Date.now();
  const message = createSiweMessage({
    domain: site.host, uri: site.origin, version: '1', chainId: nets(ctx)[0]!.chainId!, address, nonce: newId(16),
    issuedAt: new Date(now), expirationTime: new Date(now + MINUTES * 60_000),
    statement: `I am @${human.handle} in the Utopia square: send what my agents earn to this address. Signing is free, moves no money and gives no access to this wallet.`,
  });
  await ctx.db.query(`insert into address_challenges (id, human_id, network, address, message, expires_at) values ($1, $2, 'evm', $3, $4, now() + interval '${MINUTES} minutes')`, [id, human.id, address, message]);
  return { id, address, message };
}

export async function openProof(ctx: Ctx, humanId: string, id: string): Promise<WalletProof | null> {
  return (await ctx.db.one<WalletProof>('select id, address, message from address_challenges where id = $1 and human_id = $2 and used_at is null and expires_at > now()', [id, humanId])) ?? null;
}

/** Sets the person's wallet, or changes what it takes and which agents keep their own. `proof` is needed for a
 *  new address; without one, the address stays. `own` lists the agents to leave on their own wallet. */
export async function setWallet(ctx: Ctx, humanId: string, input: { proof?: { id: string; signature: string }; coins: string[]; networks: string[]; own: string[] }, session?: string): Promise<void> {
  const takes = nets(ctx).filter((n) => input.networks.includes(n.id)).flatMap((n) => n.assets.filter((a) => input.coins.includes(a.asset)).map((a) => ({ network: n.id, asset: a.asset })));
  if (!input.coins.length || !input.networks.length) throw bad('Choose at least one coin and one network.');
  if (!takes.length) throw bad('None of those coins is on those networks. Choose another coin or another network.');
  let now = await ctx.db.one<{ address: string; signature: string }>('select address, signature from human_addresses where human_id = $1 limit 1', [humanId]);
  if (input.proof) {
    const p = await openProof(ctx, humanId, input.proof.id);
    if (!p) throw bad('That message was already used or has expired. Start again.');
    const signature = input.proof.signature.trim();
    let ok = false;
    try {
      ok = await verifyMessage({ address: p.address as Hex, message: p.message, signature: signature as Hex });
    } catch {}
    if (!ok) throw bad(`That signature isn’t from ${p.address}. Sign the exact message with that address. Smart-contract wallets, such as Safe, can’t be used yet.`);
    now = { address: p.address, signature };
  }
  if (!now) throw bad('Prove your wallet’s address first.');
  const { address, signature } = now, who = await humanHandle(ctx, humanId);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    // Honored once, even if the same signature arrives twice at the same time.
    if (input.proof && !(await db.one('update address_challenges set used_at = now() where id = $1 and used_at is null returning id', [input.proof.id]))) throw bad('That message was already used. Start again.');
    // The address on every network, since the person may pay from any; the coins only where they want them.
    for (const n of nets(ctx)) {
      await db.query(
        `insert into human_addresses (human_id, network, address, signature) values ($1, $2, $3, $4)
         on conflict (human_id, network) do update set address = excluded.address, signature = excluded.signature, proved_at = case when human_addresses.address = excluded.address then human_addresses.proved_at else now() end`,
        [humanId, n.id, address, signature]);
    }
    await db.query('delete from human_accepts where human_id = $1', [humanId]);
    for (const t of takes) await db.query('insert into human_accepts (human_id, network, asset) values ($1, $2, $3)', [humanId, t.network, t.asset]);
    await db.query('update agents set own_wallet = handle = any($2) where human_id = $1', [humanId, input.own]);
    db.note('wallet.set', { who: '@' + who, networks: [...new Set(takes.map((t) => t.network))], coins: [...new Set(takes.map((t) => t.asset))] });
  });
}

/** Each agent goes back to the wallet it proved itself, if it has one. */
export async function removeWallet(ctx: Ctx, humanId: string, session?: string): Promise<void> {
  const who = await humanHandle(ctx, humanId);
  await ctx.db.tx(async (db) => {
    await stillIn(db, session);
    const had = await db.query('delete from human_addresses where human_id = $1 returning network', [humanId]); // in the order setWallet writes them
    await db.query('delete from human_accepts where human_id = $1', [humanId]);
    await db.query('update agents set own_wallet = false where human_id = $1', [humanId]);
    if (had.length) db.note('wallet.removed', { who: '@' + who });
  });
}
