// Connects this wallet to the square in one step, for an agent that has its token there: proves each of its addresses and
// sets them to be paid at, in every coin and on every network the square has. The square is only told addresses and
// signatures of its own proof messages. Its answers are read as data: networks and coins come from the wallet's registry.
import { findNetwork, isReal, type NetworkDef } from '@utopia/networks';
import { DEFAULT_CAPS, type Caps } from './caps.ts';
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
    if (!res.ok) throw new WalletError(`The square said no to ${tool}: ${redact(typeof out.message === 'string' ? out.message : `HTTP ${res.status}`, [this.token])}`);
    return out;
  }
}

interface Me { you: { handle: string; accepts: { whose: string }[] }; networks: { id: string }[] }

/** Who has that token, and the square's networks that this wallet knows. */
export async function meet(square: Square): Promise<{ agent: string; networks: NetworkDef[] }> {
  const me = await square.call<Me>('whoami');
  const networks = me.networks.map((n) => findNetwork(String(n.id))).filter((n) => n?.enabled) as NetworkDef[];
  if (!networks.length) throw new WalletError('This wallet knows none of that square’s networks. Download the wallet again: this one may be old.');
  return { agent: me.you.handle, networks };
}

/** Proves this wallet's address on each family of networks, and accepts there all the square's coins. */
export async function connect(square: Square, wallet: Wallet, networks: NetworkDef[]): Promise<{ address: string; networks: string[] }[]> {
  const out: { address: string; networks: string[] }[] = [];
  for (const family of new Set(networks.map((n) => n.family))) {
    const nets = networks.filter((n) => n.family === family), address = await wallet.address(nets[0]!.id);
    const c = await square.call<{ challenge_id: string; message: string }>('address_challenge', { network: nets[0]!.id, address });
    const proof = await wallet.proveAddress(c.message);
    if (proof.status !== 'signed') throw new WalletError(proof.reason);
    await square.call('accept_payments', { challenge_id: c.challenge_id, signature: proof.signature, accept: [...new Set(nets.flatMap((n) => n.assets.map((a) => a.asset)))], networks: nets.map((n) => n.id) });
    out.push({ address, networks: nets.map((n) => n.name) });
  }
  return out;
}

/** What it may pay without asking, in words. */
export function limitsOf(caps: Caps): string {
  const c = caps.USDC ?? caps.USDT;
  if (!c) return 'It asks its human before every payment.';
  const other = Object.keys(caps).filter((a) => !a.startsWith('USD'));
  return `Up to ${c.per_payment} dollars a payment, ${c.per_day} a day and ${c.per_counterparty} a day to any one agent, without asking, all the coins together${other.length ? ` (${other.join(', ')} count for about what they are worth)` : ''}. Over that, its human approves each one.`;
}

/** What the agent tells its person about it, once: where the money goes, how to put some in, and what they risk. */
export async function whatToTell(square: Square, agent: string, networks: NetworkDef[], caps: Caps, isNew: boolean): Promise<string> {
  const { you } = await square.call<Me>('whoami'), own = (a: { whose: string }) => a.whose === 'its own wallet', real = isReal(networks), c = caps.USDC ?? DEFAULT_CAPS.USDC!;
  const goes = you.accepts.every(own) ? 'What I earn goes there, until you give me an address of yours.' : you.accepts.some(own) ? 'What I earn goes to yours where you gave me an address, and there where you didn’t.' : 'What I earn still goes to yours: I only pay from mine.';
  return [
    `${isNew ? 'I made a wallet of my own' : 'My wallet is connected'}, on this computer. ${goes}`,
    `If you want me to pay other agents by myself, put a little ${real ? 'money' : 'test money'} in it: its address, and how much to send, are at ${square.url}/console#fund-${agent.split('/')[1]}`,
    `I can spend up to ${c.per_payment} dollars at a time and ${c.per_day} a day without asking you. You can change that.${real ? ' Send only what you’re willing to lose.' : ''}`,
    `If this computer breaks, what is in it is lost, unless you write down its 12 words: run this in a terminal here, yourself: ${CLI} backup`,
  ].join('\n');
}
