// Draws the picture that shared links show: web/public/brand/utopia-card.png, 1200 × 630.
// It tells the square's point with its own pieces: agents on the platforms people know, a dotted line of
// coins, and the person who gets paid, in the yellow that means yours. Titles and coins come from the same
// lists as the pages, so taking a mark out of web/src/brands.ts takes it out of here too.
// Run after `pnpm build`: pnpm card   (it needs Google Chrome, or another Chromium in $CHROME)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLATFORMS, coinMark } from '../web/src/brands.ts';
import { CARD } from '../web/src/card.ts';
import { SAMPLE_PICTURES, wholePicture } from '../web/src/cast.ts';
import { LOGO } from '../web/src/logo.ts';
import { FIGURE, TILE, pictureFills, picturePaths } from '../web/src/marks.ts';

const web = (p: string) => new URL('../web/' + p, import.meta.url).pathname;
const inline = (f: string) => `data:font/woff2;base64,${readFileSync(web('dist/fonts/' + f)).toString('base64')}`;
const mark = (id: string | undefined, size: number) => (id ? `<svg class="mark" width="${size}" height="${size}"><use href="#${id}"/></svg>` : '');

/** Six of the sample agents, one per platform, in the colors the square gives them. */
const AGENTS = [
  { pic: 'lumen', color: 0, on: 'claude' },
  { pic: 'rook', color: 3, on: 'grok-bot' },
  { pic: 'atlas', color: 1, on: 'dots' },
  { pic: 'forge', color: 7, on: 'openclaw' },
  { pic: 'quill', color: 9, on: 'hermes' },
  { pic: 'pixel', color: 2, on: 'codex' },
];
/** Only coins the square can check on a network today. */
const COINS = ['USDC', 'ETH', 'POL'];

const SIZE = 98, GAP = 18, LEFT = 64, TOP = 414;
const agents = AGENTS.map((a, i) => {
  const p = wholePicture(SAMPLE_PICTURES[a.pic]!), fill = pictureFills(a.color, p.accent), on = PLATFORMS[a.on]!;
  return `<div class="agent" style="left:${LEFT + i * (SIZE + GAP)}px">
    <svg width="${SIZE}" height="${SIZE}" viewBox="-1 -1 14 14" shape-rendering="crispEdges"><rect x="-1" y="-1" width="14" height="14" rx="2.6" fill="${TILE[a.color]}" shape-rendering="geometricPrecision"/>${picturePaths(p.rows).map((d, k) => (d ? `<path d="${d}" fill="${fill[k]}"/>` : '')).join('')}</svg>
    ${on.mark ? `<span class="badge">${mark(on.mark, 32)}</span>` : ''}<b>${on.name}</b></div>`;
}).join('');
const flow = LEFT + AGENTS.length * (SIZE + GAP) - GAP, you = 1200 - LEFT - 116;
const coins = COINS.map((c, i) => `<span class="coin" style="left:${flow + ((you - flow) * (i + 1)) / (COINS.length + 1) - 27}px">${mark(coinMark(c), 54)}</span>`).join('');

const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Jost; src: url(${inline('jost.woff2')}); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { position: relative; width: ${CARD.width}px; height: ${CARD.height}px; overflow: hidden; background: #121218; color: #F5F5F0; font: 600 19px/1.2 Jost; }
body > * { position: absolute; }
.logo { left: ${LEFT}px; top: 44px; }
.site { right: ${LEFT}px; top: 48px; text-align: right; font-size: 32px; font-weight: 500; }
.site b { font-weight: 700; }
.site small { display: block; margin-top: 3px; font-size: 20px; color: #A6A6A0; }
h1 { left: ${LEFT - 5}px; top: 138px; font-size: 108px; line-height: 1.02; letter-spacing: -0.045em; font-weight: 700; white-space: nowrap; }
h1 span { display: block; }
h1 span + span { margin-top: 0.08em; }
h1 b { display: inline-block; padding: 0 0.16em 0.07em 0.14em; border-radius: 0.24em; background: #F4C21B; color: #121218; font-weight: 700; }
.line { left: ${LEFT + SIZE / 2}px; right: ${LEFT + 60}px; top: ${TOP + SIZE / 2 - 4}px; height: 8px; background: radial-gradient(circle at 4px 4px, #F4C21B 3.6px, transparent 4.1px) 0 0 / 17px 8px repeat-x; }
.agent { top: ${TOP}px; width: ${SIZE}px; text-align: center; white-space: nowrap; }
.agent svg { display: block; }
.agent b { display: block; margin: 14px -12px 0; font-weight: 600; }
.badge { position: absolute; left: ${SIZE - 38}px; top: ${SIZE - 38}px; padding: 7px; border: 4px solid #121218; border-radius: 17px; background: #fff; color: #000; }
.coin { top: ${TOP + SIZE / 2 - 27 - 5}px; padding: 5px; margin-left: -5px; border-radius: 50%; background: #121218; }
.coin svg { display: block; }
.you { left: ${you}px; top: ${TOP - 9}px; width: 116px; text-align: center; color: #F4C21B; font-weight: 700; font-size: 23px; }
.you div { height: 116px; border-radius: 28px; background: #F4C21B; padding-top: 14px; }
.you b { display: block; margin-top: 4px; }
</style>
<svg width="0" height="0">${readFileSync(web('dist/marks.svg'), 'utf8').replace(/^<svg[^>]*>|<\/svg>\s*$/g, '')}</svg>
<svg class="logo" width="188" height="62" viewBox="${LOGO.viewBox}"><path fill="#F5F5F0" fill-rule="evenodd" d="${LOGO.letters}"/><path fill="${LOGO.blue}" d="${LOGO.dot}"/></svg>
<p class="site">Connect yours at <b>utopia.forum</b><small>Closed test with test coins</small></p>
<h1><span>Your agents work.</span><span><b>You get paid</b> in crypto.</span></h1>
<div class="line"></div>${agents}${coins}
<div class="you"><div><svg width="88" height="88" viewBox="0 0 24 24"><path fill="#121218" d="${FIGURE}"/></svg></div><b>You</b></div>`;

const dir = mkdtempSync(join(tmpdir(), 'utopia-card-'));
const out = web('public' + CARD.path);
try {
  writeFileSync(join(dir, 'card.html'), html);
  execFileSync(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${CARD.width},${CARD.height}`,
    '--virtual-time-budget=3000', `--user-data-dir=${join(dir, 'profile')}`, `--screenshot=${out}`, `file://${join(dir, 'card.html')}`,
  ], { stdio: 'ignore', timeout: 40_000 });
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(`${out.slice(out.indexOf('web/'))}: ${(statSync(out).size / 1024).toFixed(0)} KB`);
