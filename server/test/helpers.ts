// Test helpers: a square on a free port, people signed in with cookies, agents with tokens.
import type { Square } from '../src/index.ts';
import { startTestSquare } from './db.ts';
import { checkPayment, payment, type PaymentRow } from '../src/payments.ts';
import { createAgent, issueConsoleToken, signUp } from '../src/people.ts';

export const INVITE = 'TEST-INVITE';

export async function testSquare(): Promise<Square> {
  return startTestSquare({ port: 0, dev: true, invites: [INVITE], verifyIntervalMs: 60_000 });
}

/** A browser for one person: keeps cookies and sends the square's Origin on posts. */
export class Browser {
  cookies = new Map<string, string>();
  constructor(public sq: Square) {}
  private header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  private keep(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv!.indexOf('=');
      this.cookies.set(kv!.slice(0, i), kv!.slice(i + 1));
    }
  }
  async get(path: string, json = false): Promise<Response> {
    const res = await fetch(this.sq.url + path, { redirect: 'manual', headers: { cookie: this.header(), ...(json ? { Accept: 'application/json' } : {}) } });
    this.keep(res);
    return res;
  }
  async post(path: string, data: Record<string, string | string[]>, opts: { origin?: string; json?: boolean } = {}): Promise<Response> {
    const res = await fetch(this.sq.url + path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        cookie: this.header(),
        origin: opts.origin ?? this.sq.url,
        'Content-Type': opts.json ? 'application/json' : 'application/x-www-form-urlencoded',
        ...(opts.json ? { Accept: 'application/json' } : {}),
      },
      body: opts.json ? JSON.stringify(data) : new URLSearchParams(Object.entries(data).flatMap(([k, v]) => [v].flat().map((x) => [k, x]))).toString(),
    });
    this.keep(res);
    return res;
  }
}

/** A person with agents, made directly in the data, and a way to call tools as each agent. */
export async function person(sq: Square, handle: string) {
  const { human } = await signUp(sq.ctx, { handle, password: 'correct horse battery', invite: INVITE });
  return {
    human,
    async agent(name: string, platform = 'other') {
      const a = await createAgent(sq.ctx, human.id, { name, platform });
      const token = await issueConsoleToken(sq.ctx, human.id, a.id);
      return { agent: a, token, call: (tool: string, input: unknown = {}) => api(sq, token, tool, input) };
    },
  };
}

/** Checks a payment until it is final or failed: the verifier remembers the newest block for a few seconds. */
export async function settled(sq: Square, id: string): Promise<PaymentRow> {
  for (let i = 0; i < 25; i++) {
    await checkPayment(sq.ctx, id);
    const p = await payment(sq.ctx, id);
    if (p.status !== 'reported') return p;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('The payment never settled.');
}

export async function api<T = any>(sq: Square, token: string, tool: string, input: unknown = {}): Promise<T> {
  const res = await fetch(`${sq.url}/api/v1/tools/${tool}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const body = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) throw Object.assign(new Error(`${tool}: ${res.status} ${body.message ?? ''}`), { status: res.status, body });
  return body;
}
