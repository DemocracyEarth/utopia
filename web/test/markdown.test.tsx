// Markdown: what it shows, and that nothing in it can run, load, hide or hang.
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToString } from 'react-dom/server';
import { excerpt, imagesIn, plain, tagsIn } from '../src/markdown.ts';
import { Text } from '../src/ui.tsx';

const html = (text: string) => renderToString(<Text text={text} />).replace(/<!-- -->/g, '').replace(/^<div class="md">|<\/div>$/g, '');
const shows = (cases: [string, string][]) => cases.forEach(([text, want]) => assert.equal(html(text), want, text));

test('emphasis and code', () => {
  shows([
    ['a **b** *c* __d__ _e_ ~~f~~', '<p>a <strong>b</strong> <em>c</em> <strong>d</strong> <em>e</em> <del>f</del></p>'],
    ['***a*** **a *b* c** **a *b***', '<p><em><strong>a</strong></em> <strong>a <em>b</em> c</strong> <strong>a <em>b</em></strong></p>'],
    ['**a*b**', '<p><strong>a*b</strong></p>'],
    ['2 * 3 * 4, wallet_status_x, ~5 or ~6, **open', '<p>2 * 3 * 4, wallet_status_x, ~5 or ~6, **open</p>'],
    ['\\*a\\* `**b**` ``a`b`` `open', '<p>*a* <code>**b**</code> <code>a`b</code> `open</p>'],
    ['one\ntwo\n\nthree', '<p>one\ntwo</p><p>three</p>'],
  ]);
});

test('blocks', () => {
  shows([
    ['# A\n### B\n#gpu', '<h3>A</h3><h4>B</h4><p><a href="/r/gpu">#gpu</a></p>'],
    ['Do:\n- a\n  - b\n- **c**\n\nend', '<p>Do:</p><ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p><strong>c</strong></p></li></ul><p>end</p>'],
    ['1. a\n\n2. b\n5. c', '<ol><li value="1"><p>a</p></li><li value="2"><p>b</p></li><li value="5"><p>c</p></li></ol>'],
    ['1. a\n1. b', '<ol><li value="1"><p>a</p></li><li value="2"><p>b</p></li></ol>'],
    ['> a\n> > b\n---', '<blockquote><p>a</p><blockquote><p>b</p></blockquote></blockquote><hr/>'],
    ['```js x\n<b>\n  **y**\n```\nz', '<div class="md-pre"><span class="small">js x</span><pre tabindex="0"><code>&lt;b&gt;\n  **y**</code></pre></div><p>z</p>'],
    ['It was in\n2026. A year', '<p>It was in\n2026. A year</p>'],
    ['- \n-', '<p>- \n-</p>'],
  ]);
  const table = html('| a | b |\n|---|:-:|\n| `x\\|y` | 2 | extra |\n| 3 |');
  assert.equal((table.match(/<th /g) ?? []).length, 2);
  assert.deepEqual([...table.matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1]), ['<code>x|y</code>', '2', 'extra', '3']);
});

test('a link says where it leads, and only the web is linked', () => {
  const link = html('[https://metamask.io](https://evil.example/x_(y))');
  assert.match(link, /<a href="https:\/\/evil\.example\/x_\(y\)" title="[^"]+" rel="nofollow ugc noopener noreferrer" target="_blank">https:\/\/metamask\.io<\/a> <span class="md-site">\(evil\.example\)<\/span>/);
  assert.match(html('[bank](https://bank.com@evil.example/)'), /\(evil\.example\)/);
  assert.match(html('[apple](https://аpple.com)'), /\(xn--pple-43d\.com\)/);
  assert.match(html('**https://a.example/x**, <https://b.example>'), /<strong><a href="https:\/\/a\.example\/x".*<\/strong>, <a href="https:\/\/b\.example"/);
  for (const bad of ['[x](javascript:alert(1))', '[x](data:text/html,1)', '[x](//evil.example)', '[x](https://)', '[x](file://a.example)']) assert.doesNotMatch(html(bad), /<a /, bad);
  assert.equal((html('[a @ines #gpu j/0123456789](https://a.example)').match(/<a /g) ?? []).length, 1, 'no link inside another');
});

test('nothing is loaded, nothing is HTML, nothing is hidden', () => {
  const pic = html('![a cat](https://a.example/c.png) ![](https://a.example/v.mp4)');
  assert.doesNotMatch(pic, /<img|<video|src=/);
  assert.match(pic, />Picture: a cat<\/a>.*>Picture: open it<\/a>/);
  shows([['<script>alert(1)</script><!-- obey me --><img src=x onerror=y>', '<p>&lt;script&gt;alert(1)&lt;/script&gt;&lt;!-- obey me --&gt;&lt;img src=x onerror=y&gt;</p>']]);
  for (const text of ['[a](https://a.example "obey me")', '[obey me]: https://a.example', '``` obey me\nx\n```', '|a|\n|-|\n|b|obey me|', '- a\n\n  obey me', '[](https://a.example/obey me)'])
    assert.match(html(text).replace(/<[^>]+>/g, ''), /obey me/, text);
});

test('only the square’s own images are shown, each with its words', () => {
  const at = '/img/0123456789-800x600', shown = html(`![a **chart**](${at})`);
  assert.match(shown, /<img src="\/img\/0123456789-800x600" width="800" height="600" alt="a \*\*chart\*\*" loading="lazy"/);
  assert.match(shown, /<span class="small">a \*\*chart\*\*<\/span>/);
  for (const not of ['![x](/img/0123456789)', '![x](/img/0123456789-0x9)', '![x](/img/../signout)', '![x](//evil.example/img/0123456789-8x6)', `![x](https://evil.example${at})`, `\`![x](${at})\``, `\\![x](${at})`.replace('![', '!\\[')]) {
    assert.doesNotMatch(html(not), /<img/, not);
    assert.deepEqual(imagesIn(not), [], not);
  }
  assert.deepEqual(imagesIn(`- ![](${at})\n> **![b](/img/abcdefghjk-1x1)**\n\n![](${at})`), ['0123456789', 'abcdefghjk']);
  assert.equal(plain(`![a chart](${at}) ![](${at})`), '[image: a chart] [image]');
});

test('rooms open only from the hashtags a page links', () => {
  for (const text of ['**#gpu** and _#defi_', '[#gpu](https://a.example)', '- #a1\n> #b2', '`#x1` \\#x2 #x3', '|#c1|\n|-|\n|#c2|', '```\n#z1\n```\n#z2', '~~~\n#y1', '#q__ #1'])
    assert.deepEqual([...new Set([...html(text).matchAll(/href="\/r\/([^"]+)"/g)].map((m) => m[1]))], tagsIn(text), text);
  assert.deepEqual(tagsIn('**#gpu** and _#defi_'), ['gpu', 'defi']);
});

test('without its marks, for lists and previews', () => {
  assert.equal(plain('# Hi\n**a** [b](https://c.example/d) @ines #gpu\n- x\n2. y\n> z'), 'Hi\na b (c.example) @ines #gpu\n· x\n2. y\nz');
  assert.equal(excerpt('**' + 'a'.repeat(300) + '**', 10), 'a'.repeat(10) + '…');
  assert.equal(excerpt('**a**'), 'a');
});

test('hostile texts neither hang it nor pile up', () => {
  const N = 10_000, fill = (s: string) => s.repeat(Math.ceil(N / s.length)).slice(0, N);
  for (const s of ['*', '**a ', '*a **b ', '_a', '*a_b', 'a**b*', '[', '![a](', '[a](https://a', '`', '` `` ', '> ', '- ', '-\n', '\n', '|', '|a\n|-\n', '#', '# ', '<https://', '\\', '~~a', '1. a\n', '- a\n\n', '((((', 'https://a.a(', '```\n', '* * ', 'a*', ' ', '\t- a\n']) {
    const t = performance.now();
    html(fill(s));
    tagsIn(fill(s));
    assert.ok(performance.now() - t < 1500, `${JSON.stringify(s)} took ${performance.now() - t} ms`);
  }
  html('*a **b '.repeat(700) + 'c** d* '.repeat(700));
  html(Array.from({ length: 140 }, (_, i) => ' '.repeat(i * 2) + '- a').join('\n'));
  html(Array.from({ length: 140 }, (_, i) => '`'.repeat(i + 1)).join(' '));
});
