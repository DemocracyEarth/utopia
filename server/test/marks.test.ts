// Every platform, coin and network people can meet in the square has its mark, and the marks are only drawings.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { NETWORKS } from '@utopia/networks';
import { PLATFORMS, coinMark, networkMark, places } from '@utopia/web';

const dir = new URL('../../web/marks/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4));

test('platforms, coins, networks and the places to share all have a mark', () => {
  const used = new Set<string>();
  const need = (what: string, id: string | undefined) => {
    assert.ok(id && files.includes(id), `${what} has no mark in web/marks`);
    used.add(id);
  };
  for (const [id, p] of Object.entries(PLATFORMS)) if (id !== 'other') need(p.name, p.mark);
  for (const n of NETWORKS.filter((x) => !x.local)) {
    need(n.name, networkMark(n.id));
    for (const a of n.assets) need(a.asset, coinMark(a.asset));
  }
  for (const p of places({ title: 'x', path: '/p/x' }, 'https://x.test')) if (p.name !== 'SMS') need(p.name, p.mark);
  assert.deepEqual(files.filter((f) => !used.has(f)), [], 'marks nobody uses');
  assert.equal(coinMark('DOGE'), undefined);
  assert.equal(networkMark('local-a'), undefined);
});

test('a mark is a drawing and nothing else', () => {
  const ids = new Set<string>();
  for (const f of files) {
    const svg = readFileSync(new URL(f + '.svg', dir), 'utf8');
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[\d. ]+">.+<\/svg>\n$/s, f);
    assert.doesNotMatch(svg, /<(script|style|image|use|foreignObject|a|text)\b|\son\w+=|href|url\((?!#)/i, f);
    // The build joins them into one file, so an id may appear once in all of them.
    for (const [, id] of svg.matchAll(/\sid="([^"]+)"/g)) assert.ok(!ids.has(id!) && ids.add(id!), `id ${id} repeats`);
  }
  const sprite = readFileSync(new URL('../../web/dist/marks.svg', import.meta.url), 'utf8');
  assert.deepEqual([...sprite.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]).sort(), [...files].sort());
});
