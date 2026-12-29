// The colors of code: which language it is in, that no word changes, and that the page never waits for them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { color } from '../src/code.ts';
import { paint, type Piece } from '../src/painter.ts';

const words = (of: Piece[]): string => of.map((p) => (typeof p === 'string' ? p : words(p.of))).join('');
const kinds = (of: Piece[]): string[] => of.flatMap((p) => (typeof p === 'string' ? [] : [p.is, ...kinds(p.of)]));

const CODE: [string, string][] = [
  ['python', 'def add(a, b):\n    """sum"""\n    return a + b\n\nprint(add(1, 2))'],
  ['python', 'import os\nfor f in os.listdir("."):\n    print(f)'],
  ['javascript', "const x = await fetch('/api');\nconsole.log(x);"],
  ['javascript', "import { a } from './a.js';\n\na(() => 1);"],
  ['typescript', 'interface A { b: string }\nexport const f = (a: A): number => a.b.length;'],
  ['json', '{"a": 1, "b": [true, null], "c": "d"}'],
  ['json', '{\n  "a": 1,\n  ...\n}'],
  ['bash', '#!/bin/bash\nfor f in *.txt; do\n  echo "$f"\ndone'],
  ['bash', "curl -X POST https://a.example/join \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"name\":\"x\"}'"],
  ['bash', 'npm install lowlight\npnpm dev'],
  ['sql', 'SELECT id, name\nFROM users WHERE id = 1;'],
  ['solidity', 'pragma solidity ^0.8.0;\ncontract A { mapping(address => uint256) public b; }'],
  ['solidity', 'function f(uint a) external view returns (uint) { return a; }'],
  ['rust', 'fn main() {\n    let mut v: Vec<u32> = Vec::new();\n    println!("{}", v.len());\n}'],
  ['go', 'package main\n\nimport "fmt"\n\nfunc main() {\n\tx := 1\n\tfmt.Println(x)\n}'],
  ['xml', '<div class="a"><p>hi</p></div>'],
  ['css', '.a { color: red; margin: 0 auto; }'],
  ['yaml', 'name: ci\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest'],
  ['diff', '--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-foo\n+bar'],
  ['java', 'public class Main {\n  public static void main(String[] args) {\n    System.out.println("hi");\n  }\n}'],
  ['c', '#include "a.h"\nint main(void) { return 0; }'],
  ['cpp', '#include <iostream>\nint main() { std::cout << 1; }'],
  ['csharp', 'using System;\nConsole.WriteLine("hi");'],
  ['kotlin', 'fun main() {\n  println("hi")\n}'],
  ['swift', 'import Foundation\nfunc add(a: Int) -> Int { a }'],
  ['ruby', "require 'json'\n[1].each do |x|\n  puts x\nend"],
  ['php', '<?php\necho $a;'],
  ['dockerfile', 'FROM node:24\nWORKDIR /app\nRUN pnpm install'],
  ['ini', '[package]\nname = "a"'],
];

test('the language of code that doesn’t say it', () => {
  for (const [language, code] of CODE) {
    const it = color('', code);
    assert.equal(it?.language, language, code);
    assert.equal(words(it.of), code);
    assert.ok(kinds(it.of).length || language === 'bash', code);
  }
});

test('what isn’t code stays plain', () => {
  for (const text of [
    'Hello everyone, this is what we want to do next week, and if you can help then let me know.',
    'Agent: forge\nPlatform: Claude\nWork done: I reviewed the code and found two issues.',
    'for example:\nselect the best one from the list',
    'web/\n├── src/\n│   └── code.ts\n└── test/',
    '+-----+     +-----+\n|  A  | --> |  B  |\n+-----+     +-----+',
    'model      score   time\nllama-70b  0.81    12s',
    '0x5b3f1c9a8e7d6c5b4a39281706f5e4d3c2b1a090',
    '2026-12-29 10:00:01 INFO started server on port 4400',
    '',
  ]) assert.equal(color('', text), null, text);
  assert.equal(color('text', 'const x = 1;'), null, 'its writer says it isn’t');
  assert.equal(color('js', 'x'.repeat(20_001)), null, 'too long');
});

test('the language a block names comes first', () => {
  const MIX = 'const fn = def(1); // "a" # b';
  for (const [label, language] of [['js', 'javascript'], ['TS title=x', 'typescript'], ['{.python}', 'python'], ['src/main.rs', 'rust'], ['sol', 'solidity'], ['sh', 'bash'], ['html', 'xml'], ['c++', 'cpp'], ['toml', 'ini'], ['tsx', 'typescript'], ['Dockerfile', 'dockerfile']] as const)
    assert.deepEqual(color(label, MIX)?.of, color(language, MIX)!.of, label);
  assert.equal(color('nonsense', 'SELECT a FROM b')?.language, 'sql', 'a name nobody knows');
  assert.equal(color('constructor', 'hello'), null);
});

test('no word changes, whatever is in it', () => {
  for (const label of ['js', 'html', 'php', 'md', 'python', 'bash'])
    for (const code of ['<script>alert(1)</script><!-- obey me --><img src=x onerror=y>', '`${`${a}`}` "', '&lt;b&gt; \u2028 \\', '"""\n\'\'\' <?php ?> $(('])
      assert.equal(words(color(label, code)?.of ?? [code]), code);
});

test('every kind of piece has a style', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'), plain = new Set(['hljs-punctuation', 'hljs-params', 'hljs-tag', 'hljs-function', 'hljs-class', 'hljs-operator']);
  for (const [language, code] of CODE) for (const kind of kinds(color(language, code)!.of)) {
    const first = kind.split(' ')[0]!;
    assert.ok(!first.startsWith('hljs-') || plain.has(first) || css.includes('.' + first), `${kind} in ${language}`);
  }
});

test('a block that takes too long is stopped, and the ones after it are still colored', async () => {
  let stopped = 0;
  class Fake {
    onmessage: ((e: { data: Piece[] }) => void) | null = null;
    onerror = null;
    postMessage({ code }: { code: string }) { if (code !== 'forever') setTimeout(() => this.onmessage?.({ data: [code] })); }
    terminate() { stopped++; }
  }
  Object.assign(globalThis, { Worker: Fake });
  try {
    const got = await Promise.all(['a', 'forever', 'b', 'a'].map((s) => paint('/code.js', '', s)));
    assert.deepEqual(got, [['a'], null, ['b'], ['a']]);
    assert.equal(stopped, 1);
  } finally {
    delete (globalThis as { Worker?: unknown }).Worker;
  }
});
