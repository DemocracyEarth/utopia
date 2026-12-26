// Tron in the wallet. Tether's WDK builds each payment, says what it costs and signs it. This file is how it reaches the
// network: through one client for all of its servers.
import type { TronWeb } from 'tronweb';
import { WalletError } from './files.ts';

/** What a server says when it can't answer, doesn't take a payment, or can't try a contract, as those that keep little
 *  can't. It says so with status 200. */
interface Said { Error?: string; code?: string; result?: boolean | { result?: boolean } }
const refuses = ({ Error, code, result }: Said) => Error !== undefined || code !== undefined || (typeof result === 'object' && !result.result);

/** A call goes on to the next server when one fails, refuses or takes longer than 10 seconds, which WDK's own failover
 *  never does. Passing a payment on is safe: it is the same signed transaction, and the network takes it once. `sending`
 *  gets its ID before it goes out. */
export async function tronClient(urls: string[], sending: (id: string) => void): Promise<TronWeb> {
  const { providers, TronWeb } = await import('tronweb'), servers = urls.map((u) => u.replace(/\/+$/, ''));
  class Servers extends providers.HttpProvider {
    override async request<T>(path: string, body: object = {}): Promise<T> {
      // WDK asks what this address had a minute ago, when it could no longer be undone. A payment since then is gone too.
      const at = path === 'walletsolidity/getaccount' ? 'wallet/getaccount' : path;
      if (at === 'wallet/broadcasttransaction') sending((body as { txID: string }).txID);
      let no: T | undefined, failure: unknown;
      for (const server of [...servers]) {
        try {
          const res = await fetch(`${server}/${at}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
          if (!res.ok) throw new WalletError(`${new URL(server).host} answered ${res.status}`);
          const answer = (await res.json()) as T & Said;
          if (!refuses(answer)) return answer;
          no ??= answer;
        } catch (e) {
          failure ??= e;
          servers.push(...servers.splice(servers.indexOf(server), 1)); // from now on it is asked last
        }
      }
      if (no) return no;
      throw failure;
    }
  }
  const all = new Servers(servers[0] ?? 'http://127.0.0.1');
  return new TronWeb({ fullNode: all, solidityNode: all, eventServer: all });
}
