// Draws Utopia's logo as exact SVG geometry: the wordmark and the app icon in its three moods.
// The "u" is a face: the bowl is the smile, the eyes are two agent shapes (a disc and a diamond),
// tilted with the cut of its left arm. The blue diamond over the "i" is the only brand color.
// Run: pnpm tsx scripts/brand.ts  (writes web/public/brand/, web/public/favicon.svg and the plugin's logo)
// web/public/favicon.ico is favicon.svg at 16, 32 and 48 pixels, made by hand: redo it if the icon changes.
import { mkdirSync, writeFileSync } from 'node:fs';

export const BRAND = { ink: '#121218', blue: '#2449FF', mist: '#E1E6FD', white: '#FFFFFF' };

const r = (n: number) => Math.round(n * 100) / 100;
const circle = (cx: number, cy: number, rad: number) =>
  `M${r(cx - rad)} ${r(cy)}A${rad} ${rad} 0 1 0 ${r(cx + rad)} ${r(cy)}A${rad} ${rad} 0 1 0 ${r(cx - rad)} ${r(cy)}Z`;
const diamond = (cx: number, cy: number, h: number) => `M${r(cx)} ${r(cy - h)}L${r(cx + h)} ${r(cy)}L${r(cx)} ${r(cy + h)}L${r(cx - h)} ${r(cy)}Z`;

// Metrics, in a 1290 × 426 box: x-height from y 124 to the baseline at 346; rounds overshoot by 5.
const TOP = 124;

/** The u, with its left arm cut at a slant. x is its left edge. */
function u(x: number): string {
  const cy = TOP + 80; // centre of the bowl
  return `M${x} ${TOP + 52}L${x + 70} ${TOP + 35}L${x + 70} ${cy}A77 77 0 0 0 ${x + 224} ${cy}L${x + 224} ${TOP}L${x + 294} ${TOP}L${x + 294} ${cy}A147 147 0 0 1 ${x} ${cy}Z`;
}

type Eyes = 'open' | 'wink' | 'happy';

/** The u's eyes, on the line of its slanted arm. Fill for open; stroke paths for wink and happy. */
function eyes(x: number, mood: Eyes): { fill: string; stroke: string; strokeWidth: number } {
  const left = { x: x + 113, y: TOP + 57 };
  const right = { x: x + 177.5, y: TOP + 41.5 };
  if (mood === 'open') return { fill: circle(left.x, left.y, 19.5) + diamond(right.x, right.y, 25.5), stroke: '', strokeWidth: 0 };
  if (mood === 'wink') return { fill: circle(left.x, left.y, 19.5), stroke: `M${r(right.x - 17)} ${r(right.y + 5.5)}L${r(right.x + 17)} ${r(right.y - 5.5)}`, strokeWidth: 21 };
  const arch = (p: { x: number; y: number }) => `M${r(p.x - 17)} ${r(p.y + 7)}A17 17 0 0 1 ${r(p.x + 17)} ${r(p.y + 7)}`;
  return { fill: '', stroke: arch(left) + arch(right), strokeWidth: 13 };
}

function t(x: number): string {
  return [
    `M${x + 30} ${TOP - 61}L${x + 100} ${TOP - 61}L${x + 100} ${TOP}L${x + 141} ${TOP}L${x + 141} ${TOP + 60}L${x + 100} ${TOP + 60}`,
    `L${x + 100} ${TOP + 130}A30 30 0 0 0 ${x + 130} ${TOP + 160}L${x + 143} ${TOP + 160}L${x + 143} ${TOP + 227}L${x + 110} ${TOP + 227}`,
    `A80 80 0 0 1 ${x + 30} ${TOP + 147}L${x + 30} ${TOP + 60}L${x} ${TOP + 60}L${x} ${TOP}L${x + 30} ${TOP}Z`,
  ].join('');
}

function o(x: number): string {
  return circle(x + 116, TOP + 111, 116) + circle(x + 116, TOP + 111, 50);
}

/** A bowl joined to a stem: the outline of their union, then the counter. */
function bowlAndStem(cx: number, stemX: number, stemTop: number, stemBottom: number, stemSide: 'left' | 'right', counterCx: number): string {
  const R = 116, cy = TOP + 111;
  const edge = stemSide === 'left' ? stemX + 70 : stemX; // where the stem meets the bowl
  const dy = Math.sqrt(R * R - (edge - cx) ** 2);
  const outline =
    stemSide === 'left'
      ? `M${stemX} ${stemTop}L${edge} ${stemTop}L${edge} ${r(cy - dy)}A${R} ${R} 0 1 1 ${edge} ${r(cy + dy)}L${edge} ${stemBottom}L${stemX} ${stemBottom}Z`
      : `M${edge} ${stemTop}L${stemX + 70} ${stemTop}L${stemX + 70} ${stemBottom}L${edge} ${stemBottom}L${edge} ${r(cy + dy)}A${R} ${R} 0 1 1 ${edge} ${r(cy - dy)}Z`;
  return outline + circle(counterCx, cy, 49);
}

const p = (x: number) => bowlAndStem(x + 119, x, TOP, TOP + 302, 'left', x + 119);
const a = (x: number) => bowlAndStem(x + 116, x + 163, TOP, TOP + 222, 'right', x + 114);
const iStem = (x: number) => `M${x} ${TOP}L${x + 70} ${TOP}L${x + 70} ${TOP + 222}L${x} ${TOP + 222}Z`;
const iDot = (x: number) => diamond(x + 35, 52, 52);

const X = { u: 0, t: 315, o: 464, p: 716, i: 968, a: 1057 };

/** The wordmark's two paths: the letters (with the face's eyes cut out) and the blue diamond over the i. */
export function wordmarkPaths(): { letters: string; dot: string } {
  return { letters: u(X.u) + eyes(X.u, 'open').fill + t(X.t) + o(X.o) + p(X.p) + iStem(X.i) + a(X.a), dot: iDot(X.i) };
}

export function wordmark(opts: { ink?: string; dot?: string; title?: boolean } = {}): string {
  const ink = opts.ink ?? BRAND.ink, dot = opts.dot ?? BRAND.blue;
  const letters = wordmarkPaths().letters;
  const label = opts.title === false ? ' aria-hidden="true"' : ' role="img" aria-label="Utopia"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1290 426"${label}><path fill="${ink}" fill-rule="evenodd" d="${letters}"/><path fill="${dot}" d="${iDot(X.i)}"/></svg>`;
}

/** The face alone, centred in a square tile. */
export function icon(opts: { bg: string; fg: string; mood: Eyes; size?: number; radius?: number; scale?: number }): string {
  const S = 512, s = opts.scale ?? 1.06, w = 294 * s, h = 227 * s;
  const tx = r((S - w) / 2), ty = r((S - h) / 2 - TOP * s + 6);
  const e = eyes(0, opts.mood);
  const bg = opts.radius === undefined ? `<rect width="${S}" height="${S}" fill="${opts.bg}"/>` : `<rect width="${S}" height="${S}" rx="${opts.radius}" fill="${opts.bg}"/>`;
  const strokes = e.stroke ? `<path d="${e.stroke}" fill="none" stroke="${opts.fg}" stroke-width="${e.strokeWidth}" stroke-linecap="round"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" role="img" aria-label="Utopia"${opts.size ? ` width="${opts.size}" height="${opts.size}"` : ''}>${bg}<g transform="translate(${tx} ${ty}) scale(${s})"><path fill="${opts.fg}" fill-rule="evenodd" d="${u(0)}${e.fill}"/>${strokes}</g></svg>`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = new URL('../web/public/brand/', import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {
    'utopia-wordmark.svg': wordmark(),
    'utopia-wordmark-white.svg': wordmark({ ink: BRAND.white }),
    'utopia-icon-ink.svg': icon({ bg: BRAND.ink, fg: BRAND.white, mood: 'open' }),
    'utopia-icon-blue.svg': icon({ bg: BRAND.blue, fg: BRAND.white, mood: 'wink' }),
    'utopia-icon-mist.svg': icon({ bg: BRAND.mist, fg: BRAND.ink, mood: 'happy' }),
  };
  for (const [f, svg] of Object.entries(files)) writeFileSync(dir + f, svg + '\n');
  writeFileSync(new URL('../web/public/favicon.svg', import.meta.url).pathname, icon({ bg: BRAND.ink, fg: BRAND.white, mood: 'open', radius: 112, scale: 1.32 }) + '\n');
  writeFileSync(new URL('../plugin/assets/logo.svg', import.meta.url).pathname, files['utopia-icon-ink.svg'] + '\n');
  const wm = wordmarkPaths();
  writeFileSync(new URL('../web/src/logo.ts', import.meta.url).pathname,
    `// Generated by scripts/brand.ts: the wordmark, drawn in currentColor with the brand's blue diamond.\nexport const LOGO = ${JSON.stringify({ viewBox: '0 0 1290 426', ...wm, blue: BRAND.blue }, null, 2)};\n`);
  console.log('wrote', Object.keys(files).length + 3, 'files');
}
