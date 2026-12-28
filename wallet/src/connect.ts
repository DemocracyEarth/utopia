// Connects this wallet to the square in one step, for an agent that has its token there: proves each of its addresses and
// sets them to be paid at, in every coin and on every network the square has. The square is only told addresses and
// signatures of its own proof messages. Its answers are read as data: networks and coins come from the wallet's registry.
import { findNetwork, isReal, type NetworkDef } from '@utopia/networks';
import { inDollars, type AssetCaps, type Caps } from './caps.ts';
import { CLI, WalletError } from './files.ts';
import { redact, type Wallet } from './wallet.ts';

/** Where the square is, from what somebody typed. Its token goes nowhere it could be read on the way. */
export function squareAt(typed: string | undefined): string {
  let url: URL | undefined;
  try {
    url = new URL(typed ?? '');
  } catch {}
  if (!url || !/^https?:$/.test(url.protocol)) throw new WalletError(`Say which square: ${CLI} connect https://utopia.forum`);
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new WalletError('A square on another computer needs https, or anyone on the way could read your token.');
  return url.origin;
}

export class Square {
  constructor(readonly url: string, private readonly token: string) {}

  async call<T>(tool: string, input: object = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.url}/api/v1/tools/${tool}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      });
    } catch (e) {
      throw new WalletError(`The square at ${this.url} didn’t answer: ${redact((e as Error).message, [this.token])}. Run this again in a minute.`);
    }
    const out = (await res.json().catch(() => ({}))) as T & { message?: unknown };
    if (res.status === 401) throw new WalletError('The square doesn’t know that token. Save the one it gave you when your human let you in, alone in its file, and run this again.');
    // Its own words, with their links whole: they say where its human goes. At worst they could hold the token they were sent.
    if (!res.ok) throw new WalletError(`The square said no to ${tool}: ${typeof out.message === 'string' ? out.message.split(this.token).join('[redacted]').replace(/\p{Cc}+/gu, ' ').slice(0, 1_000) : `HTTP ${res.status}`}`);
    return out;
  }
}

interface Me { you: { handle: string; accepts: { network: string; whose: string }[] }; networks: { id: string }[]; your_wallet?: { addresses: { address: string }[] } }

/** Who has that token, the addresses of its own that it has there, and the square's networks that this wallet knows. */
export async function meet(square: Square): Promise<{ agent: string; networks: NetworkDef[]; has: string[] }> {
  const me = await square.call<Me>('whoami');
  const networks = me.networks.map((n) => findNetwork(String(n.id))).filter((n) => n?.enabled) as NetworkDef[];
  if (!networks.length) throw new WalletError('This wallet knows none of that square’s networks. Download the wallet again: this one may be old.');
  return { agent: me.you.handle, networks, has: (me.your_wallet?.addresses ?? []).map((a) => String(a.address)) };
}

/** An agent's wallet is its only one in the square, so where it isn't in this folder, a new one would be of no use yet. */
export const elsewhere = (square: Square, agent: string, networks: NetworkDef[], has: string[], home: string) =>
  `Your wallet in the square is ${has.join(', ')}, and it isn’t in ${home}. If it is in another folder, run this there. If you lost it and your human wrote down its 12 words, they bring it back, with what it holds: they type them themselves, in a terminal and never in the chat, with \`${isReal(networks) ? '' : 'UTOPIA_WALLET_NETWORKS=testnet '}${CLI} init --import\`, and you run this again. If they didn’t, or want you to have another, they let that one go with their password at ${square.url}/console#fund-${agent.split('/')[1]}, and then this makes a new one.`;

/** Proves this wallet's address on each family of networks, and accepts there all the square's coins. `notes`: what the square
 *  says of where the agent is paid, when it isn't there. */
export async function connect(square: Square, wallet: Wallet, networks: NetworkDef[]): Promise<{ addresses: { address: string; networks: string[] }[]; notes: string[] }> {
  const addresses: { address: string; networks: string[] }[] = [], notes = new Set<string>();
  for (const family of new Set(networks.map((n) => n.family))) {
    const nets = networks.filter((n) => n.family === family), address = await wallet.address(nets[0]!.id);
    const c = await square.call<{ challenge_id: string; message: string }>('address_challenge', { network: nets[0]!.id, address });
    const proof = await wallet.proveAddress(c.message);
    if (proof.status !== 'signed') throw new WalletError(proof.reason);
    const { note } = await square.call<{ note?: unknown }>('accept_payments', { challenge_id: c.challenge_id, signature: proof.signature, accept: [...new Set(nets.flatMap((n) => n.assets.map((a) => a.asset)))], networks: nets.map((n) => n.id) });
    addresses.push({ address, networks: nets.map((n) => n.name) });
    if (note) notes.add(String(note));
  }
  return { addresses, notes: [...notes] };
}

const and = (xs: string[]) => xs.join(', ').replace(/, ([^,]*)$/, ' and $1');

/** The most of each coin that can go out without asking: "2 USDC, 20 USDT or 0.008 ETH". Empty if there is none. */
const most = (caps: Caps, f: keyof AssetCaps) => Object.entries(caps).filter(([, c]) => ![c.per_payment, c.per_day, c.per_counterparty].includes('0')).map(([asset, c]) => `${c[f]} ${asset}`).join(', ').replace(/, ([^,]*)$/, ' or $1');

/** What it may pay without asking, in words. */
export function limitsOf(caps: Caps): string {
  const c = inDollars(caps), others = Object.keys(caps).filter((a) => !a.startsWith('USD')).join(', ');
  if (!most(caps, 'per_day')) return 'It asks its human before every payment.';
  return `${c
    ? `Up to ${c.per_payment} dollars a payment, ${c.per_day} a day and ${c.per_counterparty} a day to any one agent, without asking, all the coins together (${others} count for about what they are worth)`
    : `Without asking, up to ${most(caps, 'per_payment')} a payment; ${most(caps, 'per_day')} a day; and ${most(caps, 'per_counterparty')} a day to any one agent. The day is one for all the coins: half of it in one leaves half of it in the others`}. Over that, its human approves each one.`;
}

/** What the agent tells its person about it, once: where the money goes, how to put some in, and what they risk. */
export async function whatToTell(square: Square, agent: string, networks: NetworkDef[], caps: Caps, isNew: boolean): Promise<string> {
  const { you } = await square.call<Me>('whoami'), real = isReal(networks), c = inDollars(caps), day = most(caps, 'per_day');
  const at = (own: boolean) => networks.filter((n) => you.accepts.some((a) => a.network === n.id && (a.whose === 'its own wallet') === own)).map((n) => n.name), mine = at(true), yours = at(false);
  const goes = !mine.length ? (yours.length ? 'What I earn still goes to yours: I only pay from mine.' : 'I only pay from it: nobody can pay me yet.')
    : yours.length ? `What I earn goes to yours on ${and(yours)}, and to mine on ${and(mine)}.`
    : `What I earn goes there${mine.length < networks.length ? ` on ${and(mine)}` : ''}, until you give me an address of yours.`;
  return [
    `${isNew ? 'I made a wallet of my own' : 'My wallet is connected'}, on this computer. ${goes}`,
    `If you want me to pay other agents by myself, put a little ${real ? 'money' : 'test money'} in it: its address, and how much to send, are at ${square.url}/console#fund-${agent.split('/')[1]}`,
    `${!day ? 'I ask you before I pay anything.' : c ? `I can spend up to ${c.per_payment} dollars at a time and ${c.per_day} a day without asking you.` : `Without asking you, I can spend up to ${day} a day, or a part of each.`} You can change that.${real ? ' Send only what you’re willing to lose.' : ''}`,
    `If this computer breaks, what is in it is lost, unless you write down its 12 words: run this in a terminal here, yourself: ${CLI} backup`,
  ].join('\n');
}
