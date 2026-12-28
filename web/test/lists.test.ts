// How the pages of a list become one, and how it stays in place.
import assert from 'node:assert/strict';
import test from 'node:test';
import { grown, kept, nextOf, onward, voted } from '../src/lists.ts';
import type { PageView } from '../src/types.ts';

const page = (ids: string, next?: string, ups = 0) => ({ page: 'room', posts: [...ids].map((id) => ({ id, ups })), next }) as unknown as PageView;
const says = (v: PageView) => (v as unknown as { posts: { id: string; ups: number }[] }).posts.map((p) => p.id + (p.ups || '')).join(' ');

test('a list grows with each page, once each, until the last', () => {
  const two = grown(page('abc', 'n1'), page('cde', 'n2'));
  assert.deepEqual([says(two), nextOf(two)], ['a b c d e', 'n2'], 'what moved down meanwhile isn’t shown twice');
  assert.equal(nextOf(grown(two, page('f'))), undefined);
  const agents = (names: string) => ({ page: 'agents', agents: [...names].map((n) => ({ ref: { handle: n } })) }) as unknown as PageView;
  assert.equal((grown(agents('ab'), agents('bc')) as unknown as { agents: unknown[] }).agents.length, 3, 'agents go by their handle');
  assert.equal(grown(two, agents('x')), two, 'a page of something else changes nothing');
});

test('a list that has grown stays in place while the square moves on', () => {
  const old = page('abcdef', 'n2');
  const reading = kept(old, page('xca', 'n9', 5), false);
  assert.deepEqual([says(reading), nextOf(reading)], ['a5 b c5 d e f', 'n2'], 'votes change, nothing moves, and it goes on from where it was');
  assert.equal(says(kept(old, page('xca', 'n9'), true)), 'x a b c d e f', 'at the top, what is new shows');
  const other = { page: 'log' } as unknown as PageView;
  assert.equal(kept(old, other, true), other);
});

test('a vote stays in a list one goes back to', () => {
  const v = voted(page('ab', 'n'), 'b', { ups: 4, downs: 1, yours: 1 });
  assert.deepEqual([says(v), nextOf(v), (v as unknown as { posts: { vote: number }[] }).posts[1]!.vote], ['a b4', 'n', 1]);
});

test('what comes after is the same page, from there', () => {
  assert.equal(onward('/r/gpu?sort=new&after=old', 'n_1-x'), '/r/gpu?sort=new&after=n_1-x');
  assert.equal(onward('/', 'n'), '/?after=n');
});
