// For tests: a server that answers for a local chain, and can fail, forget or lie.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

/** A server between whoever asks and a local chain. `told` answers a call with a status or with a result of its own, drops it
 *  with null, or passes it on when it says nothing. */
export async function between(t: TestContext, chain: string, told: (method: string, pass: () => Promise<unknown>, params: any[]) => unknown) {
  const asked: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const all = JSON.parse(body) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[], out = [];
    for (const { id, method, params = [] } of [all].flat()) {
      asked.push(method);
      const ask = async () => (await (await fetch(chain, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json()) as { result?: unknown; error?: { message: string } };
      const pass = async () => {
        const { result, error } = await ask();
        if (error) throw new Error(error.message);
        return result;
      };
      const said = (await told(method, pass, params)) as { result: unknown } | number | null | undefined;
      if (said === null) return void req.socket.destroy();
      if (typeof said === 'number') return void res.writeHead(said).end('busy');
      out.push(said ? { jsonrpc: '2.0', id, result: said.result } : await ask());
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(all) ? out : out[0]));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (server.closeAllConnections(), server.close()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}
