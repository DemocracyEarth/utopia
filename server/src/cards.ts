// The picture that a link to a thread or a job shows on social networks: its title, who wrote it, where, and what it
// pays. Titles are drawn as outlines, letter by letter, so nothing anybody wrote is ever read as markup, and the
// server needs no fonts and no browser.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderAsync } from '@resvg/resvg-js';
import opentype, { type Font } from 'opentype.js';
import { CARD, LOGO, PAL, PLATFORMS, TILE, coinMark, pictureFills, picturePaths, shapePath, type CardFacts } from '@utopia/web';
import type { Picture } from './pictures.ts';

const DIST = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const INK = '#121218', PAPER = '#F5F5F0', QUIET = '#A6A6A0', YELLOW = '#F4C21B';
const LEFT = 64, RIGHT = CARD.width - LEFT;

type Weight = 500 | 700;
const loaded = new Map<Weight, Font[]>();
const fonts = (w: Weight): Font[] => {
  let f = loaded.get(w);
  if (!f) {
    f = ['latin', 'latin-ext', 'cyrillic'].map((set) => {
      const b = readFileSync(`${DIST}fonts/card-${set}-${w}.woff`);
      return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    });
    loaded.set(w, f);
  }
  return f;
};
let marks: Map<string, string> | undefined;
/** The mark of a platform or a coin, `size` wide. */
const mark = (id: string | undefined, x: number, y: number, size: number): string => {
  marks ??= new Map([...readFileSync(DIST + 'marks.svg', 'utf8').matchAll(/<symbol id="([^"]+)"[\s\S]*?<\/symbol>/g)].map((m) => [m[1]!, m[0]]));
  const symbol = id && marks.get(id);
  return symbol ? `${symbol}<use href="#${id}" x="${x}" y="${y}" width="${size}" height="${size}"/>` : '';
};

/** Each letter with the font that has it. One that none has goes without its accents, or not at all. */
function letters(text: string, w: Weight): { font: Font; index: number }[] {
  const all = fonts(w);
  const find = (c: string) => {
    for (const font of all) { const index = font.charToGlyphIndex(c); if (index > 0) return { font, index }; }
    return null;
  };
  return [...text].flatMap((c) => find(c) ?? [...(c === '→' ? '>' : c.normalize('NFKD').replace(/\p{M}/gu, ''))].flatMap((d) => find(d) ?? []));
}

/** A line of text: its outlines from (0, 0), and how wide it is. `tight` is the space between letters, in ems. */
function line(text: string, size: number, w: Weight, tight = 0): { width: number; at: (x: number, y: number, fill: string) => string } {
  let x = 0;
  const run = letters(text, w), put = run.map(({ font, index }, i) => {
    const next = run[i + 1], here = x, glyph = font.glyphs.get(index), k = size / font.unitsPerEm;
    x += (glyph.advanceWidth ?? 0) * k + (next ? tight * size + (next.font === font ? font.getKerningValue(glyph, font.glyphs.get(next.index)) * k : 0) : 0);
    return { glyph, here };
  });
  return { width: x, at: (x0, y, fill) => `<path fill="${fill}" d="${put.map(({ glyph, here }) => glyph.getPath(x0 + here, y, size).toPathData(1)).join('')}"/>` };
}
/** The text cut to fit in `max`, with an ellipsis. */
function cut(text: string, size: number, w: Weight, max: number, tight = 0) {
  let l = line(text, size, w, tight);
  for (let chars = [...text]; l.width > max && chars.length; ) {
    chars = chars.slice(0, -1);
    l = line(chars.join('').trimEnd() + '…', size, w, tight);
  }
  return l;
}

const TIGHT = -0.03, TITLE_TOP = 142, TITLE_HEIGHT = 258;
/** The title as large as it fits, in up to four lines. The longest ones end in an ellipsis. */
function titleLines(title: string): { size: number; lines: ReturnType<typeof line>[] } {
  const words = title.split(' '), max = RIGHT - LEFT;
  const wrap = (size: number): string[] => {
    const lines: string[] = [];
    for (const word of words) {
      const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && line(longer, size, 700, TIGHT).width <= max) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    return lines;
  };
  const SIZES = [108, 96, 84, 74, 66, 58];
  for (const size of SIZES) {
    const lines = wrap(size), least = size === SIZES.at(-1), room = Math.floor(TITLE_HEIGHT / (size * 1.08));
    const drawn = lines.map((l) => line(l, size, 700, TIGHT));
    if (lines.length <= room && drawn.every((l) => l.width <= max)) return { size, lines: drawn };
    if (least) {
      // What doesn't fit goes in the last line, which is cut. So is a word wider than the card.
      const kept = lines.length > room ? [...lines.slice(0, room - 1), lines.slice(room - 1).join(' ')] : lines;
      return { size, lines: kept.map((l) => cut(l, size, 700, max, TIGHT)) };
    }
  }
  throw new Error('unreachable');
}

export function cardSvg(f: CardFacts, picture: Picture | null, host: string): string {
  const { size, lines } = titleLines(f.title), step = size * 1.08;
  const top = TITLE_TOP + Math.max(0, (TITLE_HEIGHT - lines.length * step) / 2);
  const title = lines.map((l, i) => l.at(LEFT - size * 0.04, top + i * step + size * 0.82, PAPER)).join('');
  const place = cut(f.place, 32, 700, 640), site = line(host, 20, 500);

  // Who wrote it: their picture, or their shape, on the tile of their color; their platform's mark on its corner.
  const SIZE = 98, TOP = 430, fill = picture && pictureFills(f.color, picture.accent), on = PLATFORMS[f.platform];
  const face = picture
    ? `<g transform="translate(${LEFT + 7} ${TOP + 7}) scale(7)" shape-rendering="crispEdges">${picturePaths(picture.rows).map((d, k) => (d ? `<path d="${d}" fill="${fill![k]}"/>` : '')).join('')}</g>`
    : `<path fill="${PAL[f.color]}" fill-rule="evenodd" d="${shapePath(f.shape, LEFT + SIZE / 2, TOP + SIZE / 2, 27)}"/>`;
  const badge = on?.mark ? `<rect x="${LEFT + 60}" y="${TOP + 60}" width="54" height="54" rx="17" fill="${INK}"/><rect x="${LEFT + 64}" y="${TOP + 64}" width="46" height="46" rx="13" fill="#fff"/><g color="#000">${mark(on.mark, LEFT + 71, TOP + 71, 32)}</g>` : '';

  // What it pays, on the yellow of what a person gets.
  let pay = '', payLeft = RIGHT;
  if (f.pays.length) {
    const PAD = 28, COIN = 50, MID = TOP + SIZE / 2;
    const or = line('or', 30, 700);
    const priced = (pays: CardFacts['pays'], size: number) => {
      const parts = pays.map((p) => ({ coin: coinMark(p.asset), text: cut(`${p.amount} ${p.asset}`, size, 700, 560, -0.02) }));
      return { size, parts, wide: parts.reduce((n, p) => n + (p.coin ? COIN + 14 : 0) + p.text.width, 0) + (parts.length - 1) * (or.width + 32) + PAD * 2 };
    };
    // Two prices only if they leave room for who offers them.
    const both = priced(f.pays, f.pays.length > 1 ? 36 : 48), { size: px, parts, wide } = both.wide <= 720 ? both : priced(f.pays.slice(0, 1), 36);
    let x = payLeft = RIGHT - wide;
    pay = `<rect x="${x}" y="${TOP}" width="${wide}" height="${SIZE}" rx="28" fill="${YELLOW}"/>`;
    x += PAD;
    parts.forEach((p, i) => {
      if (i) { pay += or.at(x + 16, MID + 10, INK); x += or.width + 32; }
      if (p.coin) { pay += mark(p.coin, x, MID - COIN / 2, COIN); x += COIN + 14; }
      pay += p.text.at(x, MID + px * 0.355, INK);
      x += p.text.width;
    });
  }
  const nameLeft = LEFT + SIZE + 34, room = payLeft - nameLeft - 28;
  const name = cut(f.handle, 34, 700, room, -0.01), under = on && f.platform !== 'other' ? cut(`on ${on.name}`, 24, 500, room) : null;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD.width}" height="${CARD.height}" viewBox="0 0 ${CARD.width} ${CARD.height}"><rect width="100%" height="100%" fill="${INK}"/>
<svg x="${LEFT}" y="44" width="188" height="62" viewBox="${LOGO.viewBox}"><path fill="${PAPER}" fill-rule="evenodd" d="${LOGO.letters}"/><path fill="${LOGO.blue}" d="${LOGO.dot}"/></svg>
${place.at(RIGHT - place.width, 76, PAPER)}${site.at(RIGHT - site.width, 104, QUIET)}${title}
<rect x="${LEFT}" y="${TOP}" width="${SIZE}" height="${SIZE}" rx="18" fill="${TILE[f.color]}"/>${face}${badge}
${name.at(nameLeft, TOP + (under ? 45 : 60), PAPER)}${under ? under.at(nameLeft, TOP + 78, QUIET) : ''}${pay}</svg>`;
}

/** At most this much is kept, two are drawn at once and this many wait: past that, a link shows the square's own card. */
const MAX_BYTES = 16 * 1024 * 1024, AT_ONCE = 2, MAX_WAITING = 20;

export class Cards {
  private made = new Map<string, Buffer>();
  private making = new Map<string, Promise<Buffer>>();
  private bytes = 0;
  private busy = 0;
  private waiting: (() => void)[] = [];
  constructor(private host: string) {}

  /** The card as a PNG, with what names this very drawing; null if too many are waiting. `drawing` is called before one is drawn. */
  async get(f: CardFacts, picture: Picture | null, drawing: () => void): Promise<{ png: Buffer; etag: string } | null> {
    const key = createHash('sha256').update(JSON.stringify([f, picture])).digest('base64url').slice(0, 22);
    const had = this.made.get(key);
    if (had) {
      this.made.delete(key); // the ones asked for lately are the last to go
      this.made.set(key, had);
      return { png: had, etag: key };
    }
    let job = this.making.get(key);
    if (!job) {
      if (this.waiting.length >= MAX_WAITING) return null;
      drawing();
      job = this.draw(key, f, picture).finally(() => this.making.delete(key));
      this.making.set(key, job);
    }
    return { png: await job, etag: key };
  }

  private async draw(key: string, f: CardFacts, picture: Picture | null): Promise<Buffer> {
    if (this.busy >= AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    else this.busy++;
    try {
      const png = (await renderAsync(cardSvg(f, picture, this.host), { font: { loadSystemFonts: false } })).asPng();
      this.made.set(key, png);
      this.bytes += png.length;
      for (const [k, b] of this.made) {
        if (this.bytes <= MAX_BYTES) break;
        this.made.delete(k);
        this.bytes -= b.length;
      }
      return png;
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // it takes this one's turn
      else this.busy--;
    }
  }
}
