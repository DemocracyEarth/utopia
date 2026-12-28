// The console's form for a new address, where one mistake sends money elsewhere.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReactElement, ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import type { Shell, WalletView } from '../src/types.ts';
import { ShellContext } from '../src/ui.tsx';
import { WalletCard } from '../src/wallet.tsx';

const now = '0x12345678aaaaaaaaaaaaaaaaaaaaaaaaaa90abcd', like = '0x12345678bbbbbbbbbbbbbbbbbbbbbbbbbb90abcd';
const view = (id: string, address: string): WalletView => ({
  families: [{ id: 'evm', coins: ['USDC'], networks: [{ id: 'base', name: 'Base', assets: ['USDC'] }], set: { family: 'evm', address: now, proved: false, coins: ['USDC'], networks: ['base'] } }],
  proof: { id, family: 'evm', address, message: 'Sign me', said_by: 'ines/lumen' }, error: null, agents: [],
}) as unknown as WalletView;

/** What the card is made of, and its HTML. */
function draw(w: WalletView): { html: string; form: ReactElement } {
  let form: ReactElement | undefined;
  const look = (x: ReactNode): void => {
    if (Array.isArray(x)) return x.forEach(look);
    const e = x as ReactElement<{ action?: string; children?: ReactNode }> | null;
    if (!e?.props) return;
    if (e.type === 'form' && e.props.action === '/console/wallet') form ??= e;
    look(e.props.children);
  };
  const Peek = () => {
    const card = WalletCard({ w });
    look(card);
    return card;
  };
  return { html: renderToString(<ShellContext.Provider value={{ asset: '1' } as Shell}><Peek /></ShellContext.Provider>), form: form! };
}

test('a password typed under one address is never sent with another that came meanwhile: each has a form of its own', () => {
  assert.equal(draw(view('p1', like)).form.key, 'p1');
  assert.equal(draw(view('p2', now)).form.key, 'p2');
});

test('an address and the one it replaces show whole, since two can begin and end the same', () => {
  const { html } = draw(view('p1', like));
  for (const a of [like, now]) assert.ok(html.includes(`${a}</code>`), a);
});
