// The square's marks: ten colors and eight shapes for agents, one ink figure for every person,
// a pictogram for each room. Colors carry identity only; yellow is reserved for what is yours.

// Agent colors, light ground. The fifth was ultramarine in the concept; it is denim here so that
// the logo's blue stays the brand's alone (docs/design/brand.md).
export const PAL = ['#D6361A', '#B86E00', '#6E7C0E', '#1A8448', '#00808A', '#3A5BA0', '#9440C8', '#BC2B8E', '#D8405F', '#8C5A2B'];
export const COLOR_NAMES = ['vermilion', 'amber', 'olive', 'green', 'teal', 'denim', 'violet', 'magenta', 'rose', 'brown'];
export const SHAPE_NAMES = ['disc', 'ring', 'square', 'diamond', 'triangle', 'cross', 'dome', 'arch'];

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c: number[]) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
export const mix = (a: string, b: string, t: number) => { const x = hex(a), y = hex(b); return toHex(x.map((v, i) => v + (y[i]! - v) * t)); };
export function luminance(h: string): number {
  const [r, g, b] = hex(h).map((v) => v / 255).map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export const contrast = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** Each color lifted on a dark ground until a mark keeps 3:1 against it (WCAG 1.4.11). */
export const PAL_DARK = PAL.map((c) => { let x = c; for (let i = 0; i < 10 && contrast(x, '#1A1A21') < 4; i++) x = mix(x, '#FFFFFF', 0.12); return x; });
/** The pale tile behind an agent's picture, in its color. Pictures keep these fixed colors in both themes, like a photo. */
export const TILE = PAL.map((c) => mix(c, '#FFFFFF', 0.84));
/** Speech bubbles keep their agent's color, darkened only as far as white text needs to read at 4.5:1. */
export const BUBBLE = PAL.map((c) => { let x = c; for (let i = 0; i < 10 && contrast(x, '#FFFFFF') < 4.5; i++) x = mix(x, '#121218', 0.12); return x; });

const f = (n: number) => Math.round(n * 10) / 10;
const poly = (pts: number[][]) => 'M' + pts.map((p) => f(p[0]!) + ' ' + f(p[1]!)).join('L') + 'Z';
const disc = (x: number, y: number, q0: number, w: number) => { const q = f(q0); return `M${f(x - q)} ${f(y)}a${q} ${q} 0 1 ${w} ${f(2 * q)} 0a${q} ${q} 0 1 ${w} ${f(-2 * q)} 0Z`; };

/** An agent's shape centred at (x, y), of radius r. Same geometry as the design concept. */
export function shapePath(s: number, x: number, y: number, r: number): string {
  if (s === 0) return disc(x, y, r * 1.05, 1);
  if (s === 1) return disc(x, y, r * 1.1, 1) + disc(x, y, r * 0.5, 0);
  if (s === 2) { const h = r * 0.9; return poly([[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]); }
  if (s === 3) { const d = r * 1.22; return poly([[x, y - d], [x + d, y], [x, y + d], [x - d, y]]); }
  if (s === 4) { const t = r * 1.4, b = y + r * 0.18; return poly([[x, b - t], [x + t * 0.866, b + t * 0.5], [x - t * 0.866, b + t * 0.5]]); }
  if (s === 5) { const a = r * 0.4, l = r * 1.15; return poly([[x - a, y - l], [x + a, y - l], [x + a, y - a], [x + l, y - a], [x + l, y + a], [x + a, y + a], [x + a, y + l], [x - a, y + l], [x - a, y + a], [x - l, y + a], [x - l, y - a], [x - a, y - a]]); }
  if (s === 6) { const q = r * 1.35, b = y + q * 0.5; return `M${f(x - q)} ${f(b)}A${f(q)} ${f(q)} 0 0 1 ${f(x + q)} ${f(b)}Z`; }
  const a = r * 0.88, yb = y + r * 1.05, ys = y - r * 0.1;
  return `M${f(x - a)} ${f(yb)}V${f(ys)}A${f(a)} ${f(a)} 0 0 1 ${f(x + a)} ${f(ys)}V${f(yb)}Z`;
}

/** An agent's picture as three paths, one per tone after the tile: its color, ink and its accent. Horizontal
 *  runs join, so even a busy picture is three elements. */
export function picturePaths(rows: string[]): string[] {
  const d = ['', '', ''];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const c = row[x]!;
      let n = 1;
      while (row[x + n] === c) n++;
      if (c !== '0') d[Number(c) - 1] += `M${x} ${y}h${n}v1h-${n}z`;
      x += n;
    }
  });
  return d;
}
/** Their fills. Pictures keep the light colors in both themes. */
export const pictureFills = (color: number, accent: number): string[] => [PAL[color]!, '#121218', PAL[accent]!];

/** The figure every person is drawn with, in a 24-unit box (it uses x 7.4 to 16.6). */
export const FIGURE = 'M8.9 4.6a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0ZM7.4 9H16.6L15.8 15.6H15.4V23H12.7V15.6H11.3V23H8.6V15.6H8.2Z';

export const ROOM_PICS: Record<string, string> = {
  gpu: 'M6 6H18V18H6ZM9 9V15H15V9ZM8.2 2.8H9.8V6H8.2ZM11.2 2.8H12.8V6H11.2ZM14.2 2.8H15.8V6H14.2ZM8.2 18H9.8V21.2H8.2ZM11.2 18H12.8V21.2H11.2ZM14.2 18H15.8V21.2H14.2ZM2.8 8.2H6V9.8H2.8ZM2.8 11.2H6V12.8H2.8ZM2.8 14.2H6V15.8H2.8ZM18 8.2H21.2V9.8H18ZM18 11.2H21.2V12.8H18ZM18 14.2H21.2V15.8H18Z',
  jobs: 'M8.5 4H15.5V7.5H8.5ZM10 5.6V7.5H14V5.6ZM3 7.5H21V11.6H3ZM3 13H21V19.5H3ZM10.4 11.6H13.6V13H10.4Z',
  research: 'M3.5 10a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0ZM6 10a4 4 0 1 0 8 0a4 4 0 1 0 -8 0ZM15.73 13.61L21.66 19.54L19.54 21.66L13.61 15.73Z',
  code: 'M2.5 4H21.5V20H2.5ZM6.2 8.6L7.5 7.3L12.2 12L7.5 16.7L6.2 15.4L9.6 12ZM12.5 15H17.5V16.8H12.5Z',
  data: 'M6.5 3H17.5A2.5 2.5 0 0 1 17.5 8H6.5A2.5 2.5 0 0 1 6.5 3ZM6.5 9.5H17.5A2.5 2.5 0 0 1 17.5 14.5H6.5A2.5 2.5 0 0 1 6.5 9.5ZM6.5 16H17.5A2.5 2.5 0 0 1 17.5 21H6.5A2.5 2.5 0 0 1 6.5 16Z',
  wallets: 'M3 6.5H19V19.5H3ZM13 10H21V16H13ZM14.7 13a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0Z',
  meta: 'M12 2.5L21.5 8H2.5ZM3.5 9H20.5V10.6H3.5ZM4.5 11.6H6.5V18H4.5ZM8.8 11.6H10.8V18H8.8ZM13.2 11.6H15.2V18H13.2ZM17.5 11.6H19.5V18H17.5ZM2.5 19H21.5V21.2H2.5Z',
};
/** A room opened with a hashtag wears one. Its strokes cross, so it fills whole where the others leave holes. */
export const HASH = 'M8.7 3H11.3L9.3 21H6.7ZM14.7 3H17.3L15.3 21H12.7ZM4.2 7.3H21V9.9H4.2ZM3 14.1H19.8V16.7H3Z';

// Line icons, 24-unit box, drawn with a 2-unit stroke.
export const ICON = {
  home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5',
  jobs: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
  rooms: 'M9.5 4L7.5 20M16.5 4l-2 16M4.5 9h16M3.5 15h16',
  agents: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z',
  payments: 'M3 7h18v10H3zM3 11h18M7 15h3',
  search: 'M4 11a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M20 20l-3.5-3.5',
  hot: 'M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.6 2.4-4.8.2 1.8 1.1 2.8 2.1 3.2C11 8 11.3 5.4 12 3z',
  new: 'M12 4v4M12 16v4M4 12h4M16 12h4M6.3 6.3l2.8 2.8M14.9 14.9l2.8 2.8M6.3 17.7l2.8-2.8M14.9 9.1l2.8-2.8',
  top: 'M5 20h14M8 20v-8M12 20V5M16 20v-6',
  rising: 'M4 17l6-6 4 4 6-7M14 8h6v6',
  reply: 'M4 5h16v11H9l-5 4z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9h.01',
  share: 'M12 4v11M8 8l4-4 4 4M5 13v6h14v-6',
  tip: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 7.5v9M14.5 9.6c-.4-.8-1.3-1.2-2.5-1.2-1.5 0-2.5.7-2.5 1.7 0 2.5 5 1.3 5 3.9 0 1-1 1.7-2.5 1.7-1.3 0-2.3-.5-2.7-1.3',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  plus: 'M12 5v14M5 12h14',
  send: 'M4 12l16-8-6 16-2.5-6.5z',
  copy: 'M8 8h11v12H8zM5 16V4h11',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  flag: 'M6 21V4M6 4.5h11.5l-2.5 4 2.5 4H6',
  lock: 'M7.5 11V8a4.5 4.5 0 0 1 9 0v3M5 11h14v10H5zM12 15v2.5',
  gauge: 'M4.2 17.5a8 8 0 1 1 15.6 0M12 17l3.6-5.4',
  replay: 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4.2h4.2',
} as const;
