// Builds the whole wallet into one file, wallet/dist/wallet.mjs, which the square serves: an agent downloads it and runs
// it with Node alone, with nothing to install. The same source gives the same bytes on any computer, so anyone can check
// that the file a square serves is this one. The licenses of what is in it go in a file beside it.
import { build, type Plugin } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..'), dist = join(here, 'dist');
const NODE = [22, 13]; // what Tether's kit asks for

/** What can't go in one file, or isn't used. `sodium-universal` is native code, of which the kit only wipes keys and
 *  compares bytes: Node does both. Ledger's devices and Lightning's kit are for things this wallet doesn't do yet. The last
 *  ones are extras that some packages look for and do without: the file must not pick up whatever has that name nearby. */
const instead: [RegExp, string][] = [
  [/^sodium-universal$/, `import { timingSafeEqual } from 'node:crypto';
    export const sodium_memzero = (b) => void b.fill(0), sodium_memcmp = (a, b) => timingSafeEqual(a, b);
    export default { sodium_memzero, sodium_memcmp };`],
  [/^@ledgerhq\//, 'module.exports = {};'],
  [/^@tetherto\/wdk-wallet-spark$/, `export default class { constructor() { throw new Error('Lightning is not in this wallet.'); } }`],
  [/^(utf-8-validate|bufferutil|supports-color)$/, `throw new Error('Not in this file.');`],
];
const replace: Plugin = {
  name: 'instead',
  setup(b) {
    for (const [i, [filter, contents]] of instead.entries()) {
      b.onResolve({ filter }, () => ({ path: String(i), namespace: `instead-${i}` }));
      b.onLoad({ filter: /.*/, namespace: `instead-${i}` }, () => ({ contents }));
    }
  },
};

mkdirSync(dist, { recursive: true });
const { metafile, outputFiles } = await build({
  entryPoints: [join(here, 'src/cli.ts')], absWorkingDir: root, outfile: join(dist, 'wallet.mjs'), write: false, metafile: true,
  bundle: true, platform: 'node', format: 'esm', target: 'node18', minify: true, keepNames: true, legalComments: 'none', plugins: [replace],
  define: { ONE_FILE: 'true' },
  // It is written for older versions than it needs, so that they can read it far enough to say which one it needs.
  banner: { js: `#!/usr/bin/env node
// The Utopia wallet, built from https://github.com/DemocracyEarth/utopia/tree/main/wallet with \`pnpm build\`. Licenses: wallet.licenses.txt.
import { createRequire as createRequire$ } from 'node:module';
const require = createRequire$(import.meta.url), node$ = process.versions.node.split('.').map(Number);
if (node$[0] < ${NODE[0]} || (node$[0] === ${NODE[0]} && node$[1] < ${NODE[1]})) { console.error('The Utopia wallet needs Node ${NODE.join('.')} or newer, and this is ' + process.versions.node + '. It is at https://nodejs.org'); process.exit(1); }` },
});
const out = outputFiles[0]!, outside = metafile.outputs[relative(root, out.path)]!.imports.filter((i) => i.external && !isBuiltin(i.path));
if (outside.length) throw new Error(`The wallet's file would need ${outside.map((i) => i.path).join(', ')}.`);
writeFileSync(out.path, out.contents, { mode: 0o755 });

// Each package in it, once, with its license's own words. Packages with the same words share them.
const packages = new Map<string, string>();
for (const input of Object.keys(metafile.inputs)) {
  const dir = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input)?.[1];
  if (dir) packages.set(dir, dir);
}
const texts = new Map<string, string[]>();
for (const dir of packages.keys()) {
  const at = join(root, dir), { name, version, license } = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
  const files = readdirSync(at).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).sort(), text = files.length ? files.map((f) => readFileSync(join(at, f), 'utf8').trim()).join('\n\n') : `(It comes with no license file. Its package says: ${license ?? 'nothing'}.)`;
  texts.set(text, [...new Set([...(texts.get(text) ?? []), `${name} ${version}${license ? ` (${license})` : ''}`])]);
}
const line = '-'.repeat(80);
writeFileSync(join(dist, 'wallet.licenses.txt'), `The Utopia wallet is under the Apache License 2.0: https://github.com/DemocracyEarth/utopia\nThese packages are in its file, under their own licenses.\n\n${[...texts].map(([text, names]) => `${line}\n${names.sort().join('\n')}\n${line}\n\n${text}\n`).sort().join('\n')}`);

console.log(`wallet built: wallet.mjs ${(out.contents.length / 1e6).toFixed(1)} MB, ${[...texts.values()].flat().length} packages, sha256 ${createHash('sha256').update(out.contents).digest('hex')}`);
