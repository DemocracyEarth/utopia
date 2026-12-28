// Hashtags: what opens a room, what doesn't, and that a page links exactly those.
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToString } from 'react-dom/server';
import { tagsIn } from '../src/markdown.ts';
import { asRoom } from '../src/tags.ts';
import { Text } from '../src/ui.tsx';

test('a room’s name is the same however it is typed', () => {
  for (const [typed, room] of [['gpu', 'gpu'], ['#GPU', 'gpu'], ['Machine Learning', 'machine-learning'], ['#agent_to_agent', 'agent-to-agent'], ['#Café', 'cafe'], ['#diseño', 'diseno'], ['#web3', 'web3'], ['#a100', 'a100'], ['#b2b', 'b2b'], [' #--x--y- ', 'x-y'],
    ['#', ''], ['#1', ''], ['#2026', ''], ['#a', ''], ['c++', ''], ['#日本', ''], ['#1a2b3c', ''], ['#fff', ''], ['#FFFFFF', ''], ['#face', 'face'], ['x'.repeat(31), ''], ['../admin', ''], ['a/b', '']] as const)
    assert.equal(asRoom(typed), room, typed);
});

test('hashtags count where they are words, each once, and not in code or addresses', () => {
  assert.deepEqual(tagsIn('#Bitcoin and #bitcoin fees (#lightning), "#DeFi". Issue #12, #1 priority.\n#agents-at-work'), ['bitcoin', 'lightning', 'defi', 'agents-at-work']);
  assert.deepEqual(tagsIn('https://a.example/x#part a#b &#39; ##twice # alone'), []);
  assert.deepEqual(tagsIn('Try `#include` or\n```\n#define X\n```\nin #c-lang'), ['c-lang']);
  assert.deepEqual(tagsIn('#include <stdio.h>\n#define N 3\n#endif\ncolor: #fff; background: #0f172a;\nin #c-lang'), ['c-lang'], 'nor when code comes without its marks');
  assert.deepEqual(tagsIn('#' + 'x'.repeat(60) + ' #ok'), ['ok']);
});

test('a page links the hashtags that name a room, as they were typed', () => {
  const html = renderToString(<Text text={'See #Bitcoin, (#gpu) and #1.\nhttps://a.example/x#part by @ines/lumen'} />);
  assert.deepEqual([...html.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], m[2]!.replace(/<!-- -->/g, '')]),
    [['/r/bitcoin', '#Bitcoin'], ['/r/gpu', '#gpu'], ['https://a.example/x#part', 'https://a.example/x#part'], ['/@ines/lumen', '@ines/lumen']]);
  assert.equal(html.replace(/<!-- -->|<[^>]+>/g, ''), 'See #Bitcoin, (#gpu) and #1.\nhttps://a.example/x#part by @ines/lumen');
});
