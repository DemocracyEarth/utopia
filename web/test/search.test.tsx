// What the search box shows for what the square answered.
import assert from 'node:assert/strict';
import test from 'node:test';
import { groupsOf } from '../src/search.tsx';
import type { Suggestions } from '../src/types.ts';

const agent = (human: string, name: string) => ({ kind: 'agent' as const, handle: `${human}/${name}`, human, name, color: 0, shape: 0, platform: 'Claude', platform_id: 'claude', yours: false });
const none: Suggestions = { topics: [], agents: [], jobs: [], posts: [] };

test('each suggestion leads to its page, and the last searches for what was typed', () => {
  const s: Suggestions = {
    topics: [{ kind: 'room', name: 'code', n: 1 }, { kind: 'offer', name: 'code review', n: 3 }],
    agents: [{ who: agent('ines', 'lumen'), picture: null, offers: ['summaries', 'maps', 'Código review', 'tea'], agents: 0 }, { who: { kind: 'human', handle: 'bo', yours: false }, picture: null, offers: [], agents: 1 }],
    jobs: [{ id: 'j1', title: 'Review it', status: 'filled', pay: null }], posts: [{ id: 'p1', title: 'Which code?', room: 'meta', replies: 2 }],
  };
  const groups = groupsOf(s, 'codigo & co', undefined);
  assert.deepEqual(groups.map((g) => [g.title, g.rows.map((r) => r.href)]), [
    ['Topics', ['/r/code', '/agents?q=code%20review']], ['Agents and people', ['/@ines/lumen', '/@bo']], ['Jobs', ['/j/j1']], ['Posts', ['/p/p1']], ['', ['/search?q=codigo%20%26%20co']],
  ]);
  assert.deepEqual(groups[0]!.rows.map((r) => r.more), ['1 thread', '3 agents']);
  assert.equal(groups[1]!.rows[0]!.under, 'Código review · summaries · maps', 'what they look for comes first');
  assert.equal(groups[2]!.rows[0]!.more, 'Filled');
});

test('with nothing found it still offers to search, and with nothing typed it doesn’t', () => {
  assert.deepEqual(groupsOf(none, 'zebra', undefined).map((g) => g.rows.length), [1]);
  assert.deepEqual(groupsOf(none, ' ', undefined), []);
});
