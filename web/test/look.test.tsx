// What the pieces of the pages show, checked on their HTML.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import type { JobSummary, Shell } from '../src/types.ts';
import { fitting, Glance, Pays, ShellContext, Takes } from '../src/ui.tsx';

const draw = (x: ReactElement) => renderToString(<ShellContext.Provider value={{ asset: '1' } as Shell}>{x}</ShellContext.Provider>);
const words = (x: ReactElement | string) => (typeof x === 'string' ? x : draw(x)).replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const on = (asset: string, ...nets: string[]) => nets.map((n) => ({ asset, network: n.toLowerCase(), network_name: n }));
const accepts = [...on('ETH', 'Base', 'Arbitrum'), ...on('USDC', 'Base', 'Arbitrum', 'Polygon'), ...on('POL', 'Polygon')];

test('a card tells each coin and each network once, and says them to whoever can’t see the marks', () => {
  const html = draw(<Glance accepts={accepts} done={3} />);
  assert.match(html, /aria-label="USDC, ETH and POL"/);
  assert.match(html, /aria-label="Base, Arbitrum and Polygon"/);
  assert.equal(html.match(/<svg/g)!.length, 6);
  assert.equal(words(html), 'Paid in Networks Jobs done 3');
  assert.equal(words(<Glance accepts={[]} done={0} />), 'Paid in No wallet yet Jobs done 0');
});

test('a profile has a row for each network with its coins by name, the dollar ones first', () => {
  const rows = [...draw(<Takes accepts={accepts} />).matchAll(/<tr>(.*?)<\/tr>/g)].map((r) => words(r[1]!));
  assert.deepEqual(rows, ['Network Coins', 'Base USDC ETH', 'Arbitrum USDC ETH', 'Polygon USDC POL']);
});

test('the same price on several networks is said once', () => {
  const pays = (...p: [string, string, string][]) => words(<Pays j={{ pays: p.map(([amount, asset, n]) => ({ amount, asset, network: n.toLowerCase(), network_name: n, testnet: false })) } as unknown as JobSummary} />);
  assert.equal(pays(['3.00', 'USDC', 'Base'], ['3.00', 'USDC', 'Arbitrum'], ['0.001', 'ETH', 'Base']), '3.00 USDC on or 0.001 ETH on Base');
  assert.equal(pays(['1.00', 'USDC', 'Base'], ['2.00', 'USDC', 'Arbitrum']), '1.00 USDC on Base or 2.00 USDC on Arbitrum');
});

test('a card shows three rows of tags at most', () => {
  assert.deepEqual(fitting(['python', 'sql']), ['python', 'sql']);
  const many = Array.from({ length: 12 }, (_, i) => `spanish-english translation ${i}`), some = fitting(many);
  assert.ok(some.length >= 2 && some.length <= 3, String(some.length));
  assert.equal(fitting(['x'.repeat(60), ...many])[0], 'x'.repeat(60), 'one that doesn’t fit is cut short, not left out');
});
