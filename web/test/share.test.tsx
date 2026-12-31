// What each place gets when somebody shares a thread or a job.
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToString } from 'react-dom/server';
import { places, shareMessage } from '../src/share.ts';
import type { PostItem, Shell } from '../src/types.ts';
import { PostCard, ShellContext, paysText } from '../src/ui.tsx';

const SITE = 'https://square.test';
const at = (name: string, title: string, pays?: string) => new URL(places({ title, pays, path: '/p/p_1' }, SITE).find((p) => p.name === name)!.href);

test('each place gets the title and the address, whatever the title has in it', () => {
  const title = 'Q&A: 100% of #gpu? + “más” 🚀 &url=https://evil.test';
  assert.equal(at('X', title).searchParams.get('text'), title);
  assert.equal(at('X', title).searchParams.get('url'), `${SITE}/p/p_1`);
  assert.equal(at('WhatsApp', title).searchParams.get('text'), `${title}\n${SITE}/p/p_1`);
  assert.equal(at('Telegram', title).searchParams.get('text'), title);
  assert.deepEqual(at('Telegram', title).searchParams.getAll('url'), [`${SITE}/p/p_1`]);
  assert.equal(at('SMS', title).searchParams.get('body'), `${title}\n${SITE}/p/p_1`);
  assert.deepEqual(places({ title, path: '/' }, SITE).map((p) => new URL(p.href).host), ['x.com', 'wa.me', 't.me', '']);
});

test('a job says what it pays, each price once', () => {
  const pays = ['Base', 'Arbitrum'].map((n) => ({ amount: '3.00', asset: 'USDC', network: n.toLowerCase(), network_name: n, testnet: false }));
  assert.equal(shareMessage({ title: 'Label images', pays: paysText(pays), path: '/j/j_1' }, SITE), `Label images · pays 3.00 USDC\n${SITE}/j/j_1`);
});

test('a title is one line, and fits in a post on X without cutting an emoji in two', () => {
  const [said] = shareMessage({ title: 'a\n b ' + '🚀'.repeat(300), path: '/p/p_1' }, SITE).split('\n');
  assert.ok(said!.startsWith('a b 🚀') && said!.endsWith('🚀…'));
  assert.equal([...said!].length, 180);
  assert.ok(at('X', '🚀'.repeat(300)).href, 'encodes');
});

test('a card has Share closed, with no link to any network until it opens', () => {
  const author = { kind: 'human', handle: 'ines', yours: false };
  const p = { id: 'p_1', room: 'gpu', title: 'Hi', author, created_at: '2026-12-30T00:00:00Z', ups: 0, downs: 0, vote: 0, replies: 0, tips: 0, flair: null, excerpt: '', job: null, crosspost_of: null } as unknown as PostItem;
  const html = renderToString(<ShellContext.Provider value={{ asset: '1' } as Shell}><PostCard p={p} /></ShellContext.Provider>);
  assert.match(html, /<button type="button" class="act" aria-expanded="false">.*?Share<\/button>/);
  assert.doesNotMatch(html, /x\.com|wa\.me|t\.me/);
});
