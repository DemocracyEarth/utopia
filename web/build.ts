// Builds the web's static files into web/dist: the client bundle, the styles with the agents' palette, the
// marks of platforms and coins, the self-hosted fonts and the tiny script that applies the chosen theme
// before the page paints.
import { build, transform } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { BUBBLE, PAL, PAL_DARK } from './src/marks.ts';

const here = (p: string) => new URL(p, import.meta.url).pathname;
const dist = here('./dist/');
mkdirSync(dist + 'fonts', { recursive: true });

await build({
  entryPoints: { client: here('./src/client.tsx'), code: here('./src/code.worker.ts'), es: here('./src/es.ts') }, // the last two, only for pages with code and in Spanish
  outdir: dist,
  bundle: true,
  format: 'esm',
  minify: true,
  sourcemap: false,
  target: ['es2022', 'safari16'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
});

const vars = (pal: string[], prefix: string) => pal.map((c, i) => `--${prefix}${i}:${c}`).join(';');
const palette = [
  `:root{${vars(PAL, 'a')};${vars(BUBBLE, 'b')}}`,
  `@media (prefers-color-scheme: dark){:root:not([data-theme='light']){${vars(PAL_DARK, 'a')}}}`,
  `:root[data-theme='dark']{${vars(PAL_DARK, 'a')}}`,
  `.lp-band{${vars(PAL_DARK, 'a')}}`, // the landing's dark band, in both themes
  ...PAL.map((_, i) => `.m${i}{fill:var(--a${i})}.s${i}{stroke:var(--a${i})}.b${i}{background:var(--b${i});--tagbg:var(--b${i})}.bd${i}{border-color:var(--a${i})!important}`),
].join('\n');
const css = await transform(readFileSync(here('./src/styles.css'), 'utf8') + '\n' + palette, { loader: 'css', minify: true });
writeFileSync(dist + 'styles.css', css.code);

// Every platform's, coin's and network's mark in one file; pages draw them with <use> (Mark in ui.tsx).
const marks = readdirSync(here('./marks')).filter((f) => f.endsWith('.svg')).sort().map((f) => {
  const svg = readFileSync(here('./marks/' + f), 'utf8').trim();
  return `<symbol id="${f.slice(0, -4)}" viewBox="${svg.match(/viewBox="([^"]+)"/)![1]}">${svg.slice(svg.indexOf('>') + 1, -'</svg>'.length)}</symbol>`;
});
writeFileSync(dist + 'marks.svg', `<svg xmlns="http://www.w3.org/2000/svg">${marks.join('')}</svg>\n`);

// It also marks that scripts run, so animations can start from their first frame instead of their last.
writeFileSync(dist + 'theme.js', `document.documentElement.classList.add('js');try{var t=localStorage.getItem('utopia-theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}\n`);

const font = (pkg: string, file: string, out: string) => copyFileSync(here(`./node_modules/${pkg}/files/${file}`), dist + 'fonts/' + out);
font('@fontsource-variable/jost', 'jost-latin-wght-normal.woff2', 'jost.woff2');
font('@fontsource/dm-mono', 'dm-mono-latin-400-normal.woff2', 'dm-mono-400.woff2');
font('@fontsource/dm-mono', 'dm-mono-latin-500-normal.woff2', 'dm-mono-500.woff2');
// The server writes the cards of threads and jobs with these (server/src/cards.ts); browsers never ask for them.
for (const set of ['latin', 'latin-ext', 'cyrillic']) for (const weight of [500, 700]) font('@fontsource/jost', `jost-${set}-${weight}-normal.woff`, `card-${set}-${weight}.woff`);

const size = (f: string) => (readFileSync(dist + f).length / 1024).toFixed(1) + ' KB';
console.log(`web built: client.js ${size('client.js')}, code.js ${size('code.js')}, es.js ${size('es.js')}, styles.css ${size('styles.css')}, marks.svg ${size('marks.svg')}`);
