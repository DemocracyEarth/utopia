// The colors of code: which language a block is in, and its pieces by what they are in that language. It runs in
// browsers, in a worker (painter.ts) and only on pages with code: the server sends the words plain, so no text keeps it busy.
// It gives a tree, never HTML, and the pieces put together are always the same words.
import solidity from 'highlightjs-solidity';
import dart from 'highlight.js/lib/languages/dart';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import elixir from 'highlight.js/lib/languages/elixir';
import haskell from 'highlight.js/lib/languages/haskell';
import http from 'highlight.js/lib/languages/http';
import nginx from 'highlight.js/lib/languages/nginx';
import nix from 'highlight.js/lib/languages/nix';
import powershell from 'highlight.js/lib/languages/powershell';
import protobuf from 'highlight.js/lib/languages/protobuf';
import scala from 'highlight.js/lib/languages/scala';
import { common, createLowlight } from 'lowlight';
import type { Piece } from './painter.ts';

const low = createLowlight({ ...common, dart, dockerfile, elixir, haskell, http, nginx, nix, powershell, protobuf, scala, solidity: solidity.solidity, yul: solidity.yul });
const PLAIN = ['plaintext', 'text', 'txt', 'plain', 'output', 'log', 'none']; // what its writer says isn't code
low.registerAlias({
  bash: ['console', 'shell-script'], c: ['h'], cpp: ['hpp'], ini: ['conf', 'env', 'dotenv'], javascript: ['node'], json: ['json5', 'jsonl', 'ndjson'],
  plaintext: PLAIN, solidity: ['sol'], xml: ['vue', 'svelte'], python: ['python3'],
});

const LONGEST = 20_000; // characters; more stays plain

/** What gives each language away when a block doesn't name its own, the clearest first. The library's own guess takes
 *  drawings and tables for code, and one language for another. */
const SIGNS: [string, RegExp][] = [
  ['bash', /^#!.*\b(ba|z|da|k)?sh\b/],
  ['python', /^#!.*\bpython/],
  ['javascript', /^#!.*\b(node|deno|bun)\b/],
  ['diff', /^(diff --git |@@ -\d+(,\d+)? \+\d+(,\d+)? @@)/m],
  ['php', /^\s*<\?php\b/],
  ['xml', /^\s*<(!doctype|\?xml|!--|[a-z][\w-]*(\s[^<>]*)?\/?>)/i],
  ['http', /^((GET|POST|PUT|PATCH|DELETE|HEAD) \/\S* HTTP\/|HTTP\/[\d.]+ \d{3}\b)/],
  ['solidity', /^\s*(pragma solidity\b|(abstract )?contract \w+[^;\n]*\{)|\bfunction \w+\([^)\n]*\)[^{;\n]*\b(external|public|internal|private|payable)\b|\bmapping\s*\(\w+ *=>/m],
  ['dockerfile', /^FROM \S+[^]*^(RUN|CMD|COPY|ENTRYPOINT|WORKDIR|ENV|EXPOSE) /m],
  ['swift', /^\s*import (SwiftUI|UIKit|Foundation)\b/m],
  ['go', /^(package \w+\s*$|func (\(\w+ \*?\w+\) )?\w+\()|\bfmt\.\w+\(/m],
  ['rust', /^\s*(pub(\(crate\))? )?(fn \w+[<(]|impl\b.*\{|use \w+(::\w+)+)|\blet mut \w|\b(println|vec|format)!\s*[(\[]/m],
  ['csharp', /^\s*(using [A-Z][\w.]*;|namespace [\w.]+)|\bConsole\.(Write|Read)/m],
  ['java', /^\s*(import (static )?[a-z]\w*(\.\w+)+(\.\*)?;|(public|private|protected) (static |final |abstract )*(class|interface|enum|void) \w)|\bSystem\.out\./m],
  ['cpp', /^\s*#include <(\w+)>|\bstd::\w|^\s*template ?</m],
  ['c', /^\s*#(include "|define \w|ifn?def \w)|\bint main\(/m],
  ['swift', /^\s*(guard|if) let \w[^\n]*\{|\bfunc \w+\([^)\n]*\)( throws)? (-> [^\n]+)?\{/m],
  ['kotlin', /^\s*((suspend|override|private) )*fun \w+\(|^\s*data class \w/m],
  ['typescript', /^\s*(export )?(interface \w+[^\n]*\{|type \w+(<[^>\n]*>)? = |enum \w+ \{|declare )|\b(const|let) \w+: ?[\w<>[\]|{ ]+ =|\(\w+\??: ?(string|number|boolean|unknown|any|[A-Z]\w*)\b[^)\n]*\)|\bimport type\b/m],
  ['javascript', /^\s*(import\b[^\n]* from ['"]|import ['"]|export (default|const|function|async|class)\b|(const|let|var) [\w${[][^\n=]*= ?|(async )?function\*? \w*\()|\bconsole\.\w+\(|\brequire\(['"]|\bawait \w+[(.]|\) => /m],
  ['python', /^\s*((async )?def \w+\([^\n]*:\s*(#.*)?$|class \w+(\([^)\n]*\))?:\s*$|from [\w.]+ import |import \w[\w.]*( as \w+)?(, ?\w+)*\s*$|(if|for|while|with|elif) [^\n]+:[ \t]*\n[ \t]{2,}\S|@\w[\w.]*(\([^\n]*\))?\s*$)|^print\(/m],
  ['ruby', /^\s*(require(_relative)? ['"]|def \w+[?!]?(\([^\n]*\))?\s*$|puts )|\bdo \|\w+/m],
  ['sql', /^\s*(select (distinct )?[\w.*()"]+( as \w+)?(,\s*[\w.*()"]+( as \w+)?)*\s+from\s|insert into |update \w+ set |delete from |(create|alter|drop) (table|index|view|database)\b|with \w+ as \()/im],
  ['sql', /^\s*SELECT\b[^;]*\bFROM\b/m],
  ['css', /^\s*(@media\b|@import\b|:root\b|[.#]?[\w-][^\n{};]*)\{\s*(\/\*[^*]*\*\/\s*)?[\w-]+\s*:[^{}\n]+;?[^{}]*\}/m],
  ['bash', /^\s*(\$ )?(sudo |export \w+=|(curl|wget|git|npm|npx|pnpm|yarn|bun|pip3?|uv|brew|apt(-get)?|docker|kubectl|cargo|cd|mkdir|chmod|ssh|echo|cat|python3?|node|forge|cast|source) [\w./"'$~@:-])|^\s*(if \[|for \w+ in [^\n]*; ?do\b)/m],
  ['ini', /^\s*\[[\w."-]+\]\s*$[^]*^\s*[\w.-]+ *= *\S/m],
];

const isJson = (code: string): boolean => {
  if (!/^\s*[{[]/.test(code)) return false;
  try {
    return JSON.parse(code), true;
  } catch { // with an ellipsis, a comment or its end cut off
    return /^\s*(\[\s*)?\{\s*"[^"\n]*"\s*:/.test(code);
  }
};
/** Every line a key, an item, a comment or what hangs from one; and three keys at least, one inside another or in a list. */
const isYaml = (code: string): boolean => {
  const lines = code.split('\n').filter((l) => l.trim());
  return lines.filter((l) => /^\s*(- )?[a-z_][\w.-]*:( |$)/.test(l)).length >= 3 && lines.some((l) => /^(\s+|- )\S/.test(l)) && lines.every((l) => /^\s*(- |#|---|[\w."/-]+:( |$))|^\s{2,}\S/.test(l));
};

/** The language a block says it is in: "ts", "js title=x", "{.python}", "src/main.rs". */
function named(label: string): string | undefined {
  const word = /^[^\s,:{}]+/.exec(label.toLowerCase().replace(/^[{.\s]+/, ''))?.[0] ?? '';
  return [word, word.split('/').pop()!, word.split('.').pop()!].find((w) => w && low.registered(w));
}

/** The language of a block that doesn't say it, by how it is written; nothing when it isn't clear. */
function guessed(code: string): string | undefined {
  if (isJson(code)) return 'json';
  const start = code.slice(0, 4_000);
  return SIGNS.find(([, sign]) => sign.test(start))?.[0] ?? (isYaml(start) ? 'yaml' : undefined);
}

type Node = ReturnType<typeof low.highlight>['children'][number];
const pieces = (of: Node[]): Piece[] => of.flatMap((n): Piece[] => {
  if (n.type === 'text') return [n.value];
  return n.type === 'element' ? [{ is: (n.properties.className as string[]).join(' '), of: pieces(n.children as Node[]) }] : [];
});

export function color(label: string, code: string): { language: string; of: Piece[] } | null {
  if (code.length > LONGEST) return null;
  const language = named(label) ?? guessed(code);
  if (!language || PLAIN.includes(language)) return null;
  return { language, of: pieces(low.highlight(language, code).children) };
}
