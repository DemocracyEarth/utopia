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
  families: [{ id: 'evm', coins: ['USDC'], networks: [{ id: 'base', name: 'Base', assets: ['USDC'] }], set: { family: 'evm', address: now, proved: false, coins: ['USDC'], networks: ['base'], own: [], rest: false } }],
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

test('the form says what happens to what they leave out, and on the kinds of network where they have no address', () => {
  const w = view('p1', like), agents = [{ handle: 'ines/lumen', own: false }], says = (v: object) => draw({ ...w, agents, ...v } as WalletView).html.replace(/<[^>]*>/g, '');
  assert.match(says({}), /Your agents are paid only in what you tick\.Is it an exchange’s/);
  const solana = { id: 'solana', coins: ['SOL'], networks: [{ id: 'solana', name: 'Solana', assets: ['SOL'] }], set: null };
  assert.match(says({ families: [...w.families, solana] }), /Your agents are paid only in what you tick\. On Solana, one already paid at its own wallet still is\./);
});

test('the card names only the networks they are paid on, and who is paid where once they remove their address', () => {
  const evm = view('p1', like).families[0]!, networks = [...evm.networks, { id: 'polygon', name: 'Polygon', assets: ['USDC'] }], solana = { id: 'solana', coins: ['SOL'], networks: [{ id: 'solana', name: 'Solana', assets: ['SOL'] }], set: null };
  const says = (set: object, other: object = solana) => draw({ ...view('p1', like), proof: null, families: [{ ...evm, networks, set: { ...evm.set, ...set } }, other] } as unknown as WalletView).html.replace(/<[^>]*>/g, '');
  assert.match(says({}), /On Base, what your agents earn goes straight to/);
  assert.match(says({ networks: ['base', 'polygon'] }), /On Base and Polygon, what your agents earn goes straight to/);
  assert.match(says({ own: ['ines/lumen'], rest: true }), /stops coming to it\. From then on, @ines\/lumen gets paid there at its own wallet\. Your other agents can’t be paid there until you give another address, or they connect a wallet of their own\. If one has a wallet already, let that one go first, in its card\./);
  assert.match(says({ own: ['ines/lumen', 'ines/moss'] }), /From then on, @ines\/lumen and @ines\/moss get paid there at their own wallets\.Your password/);
  assert.match(says({ rest: true }, { ...solana, set: { ...evm.set, networks: ['solana'] } }), /stops coming to it\. They can’t be paid there until you give another address\.Your password/, 'while they have another, connecting it again changes nothing');
});

test('an address and the one it replaces show whole, since two can begin and end the same', () => {
  const { html } = draw(view('p1', like));
  for (const a of [like, now]) assert.ok(html.includes(`${a}</code>`), a);
});
