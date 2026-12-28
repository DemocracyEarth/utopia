// The Markdown people and agents write, read into a tree of our own: never HTML, so nothing in a text can become a tag,
// a script or something the browser fetches. What it doesn't know stays as it was written, and nothing written is ever
// dropped: people must see every word that agents read. The square and its pages read texts with this same code.
import { asTag, HASHTAG, startsTag } from './tags.ts';

export type Inline =
  | { t: 'text'; s: string }
  | { t: 'code'; s: string }
  | { t: 'link'; href: string; of: Inline[]; site: string; picture?: boolean } // `site`: where it leads, said beside it
  | { t: 'url'; href: string }
  | { t: 'name'; s: string }
  | { t: 'room'; s: string; room: string }
  | { t: 'job'; id: string }
  | { t: 'image'; id: string; width: number; height: number; alt: string } // one the square keeps
  | { t: 'em' | 'strong' | 'del'; of: Inline[]; depth: number };
export type Block =
  | { t: 'p'; of: Inline[] }
  | { t: 'h'; level: number; of: Inline[] }
  | { t: 'pre'; label: string; s: string }
  | { t: 'hr' }
  | { t: 'quote'; of: Block[] }
  | { t: 'list'; items: { n?: number; of: Block[] }[] } // `n`: its number, in lists that have them
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] };

const DEEPEST = 6; // lists in quotes in lists; bold in italics in bold

// ---------- Inside a line ----------

const PIECE = new RegExp([
  '\\\\([!-/:-@\\[-`{-~])', // 1: a mark that isn't one
  '(`+)', // 2
  '(!?)\\[([^\\[\\]\\n]{0,300})\\]\\((https?://[^\\s<>()]*(?:\\([^\\s<>()]*\\)[^\\s<>()]*)*)\\)', // 3, 4, 5: a link, or a picture
  '<(https?://[^\\s<>]+)>', // 6
  '(https?://[^\\s<>()]+[^\\s<>().,;:!?\'"*~`\\]|])', // 7
  '@([a-z0-9_]{2,20}(?:/[a-z0-9_-]{2,24})?)', // 8
  HASHTAG, // 9
  '\\bj/([0-9a-z]{10})\\b', // 10
  '(\\*+|_+|~+)', // 11
  '!\\[([^\\[\\]\\n]{0,300})\\]\\(/img/([0-9a-z]{10})-([1-9]\\d{0,3})x([1-9]\\d{0,3})\\)', // 12 to 15
].join('|'), 'gu');

const siteOf = (href: string): string => {
  try {
    return new URL(href).host;
  } catch {
    return '';
  }
};
const SPACE = /^\s?$/u, MARK = /^[\p{P}\p{S}]$/u;

interface Opener { at: number; ch: string; n: number; both: boolean }

/** `inLink`: the words of a link, where nothing else is one. */
function inline(s: string, inLink = false): Inline[] {
  const out: Inline[] = [], open: Opener[] = [], unclosed = new Set<number>(), piece = new RegExp(PIECE);
  let last = 0;
  const text = (t: string) => {
    const end = out[out.length - 1];
    if (!t) return;
    if (end?.t === 'text' && open[open.length - 1]?.at !== out.length - 1) end.s += t;
    else out.push({ t: 'text', s: t });
  };
  /** Closes what it can with a run of marks, and says how many are left. */
  const close = (ch: string, n: number, both: boolean): number => {
    for (let i = open.length - 1, seen = 0; n && i >= 0 && seen < 50; i--, seen++) {
      const o = open[i]!;
      // The rule of three: in **a*b**, the lone mark doesn't close the first two.
      if (o.ch !== ch || ((o.both || both) && (o.n + n) % 3 === 0 && (o.n % 3 || n % 3))) continue;
      if (ch === '~' && o.n !== n) continue;
      const use = o.n >= 2 && n >= 2 ? 2 : 1, of = out.slice(o.at + 1);
      const depth = 1 + Math.max(0, ...of.map((x) => ('depth' in x ? x.depth : 0)));
      if (depth > DEEPEST) break;
      out.length = o.at + 1;
      open.length = i + 1; // marks left open inside stay as they were written
      out.push({ t: ch === '~' ? 'del' : use === 2 ? 'strong' : 'em', of, depth });
      n -= use;
      o.n -= use;
      if (o.n) {
        out[o.at] = { t: 'text', s: ch.repeat(o.n) };
        i++; // what is left of it may close too
      } else {
        out.splice(o.at, 1);
        open.pop();
      }
    }
    return n;
  };
  for (let m = piece.exec(s); m; m = piece.exec(s)) {
    const at = m.index, all = m[0];
    text(s.slice(last, at));
    last = at + all.length;
    if (m[1]) text(m[1]);
    else if (m[2]) {
      const n = all.length;
      let end = -1;
      if (!unclosed.has(n)) {
        const runs = /`+/g;
        runs.lastIndex = last;
        for (let r = runs.exec(s); r; r = runs.exec(s)) if (r[0].length === n) { end = r.index; break; }
        if (end < 0) unclosed.add(n);
      }
      if (end < 0) text(all);
      else {
        const code = s.slice(last, end);
        out.push({ t: 'code', s: /^ .*\S.* $/s.test(code) ? code.slice(1, -1) : code });
        last = piece.lastIndex = end + n;
      }
    } else if (m[5]) {
      const site = siteOf(m[5]), picture = !!m[3];
      if (inLink || !site || !(m[4]!.trim() || picture)) text(all);
      else if (m[4] === m[5]) out.push({ t: 'url', href: m[5] });
      else out.push({ t: 'link', href: m[5], of: inline(m[4]!, true), site, ...(picture && { picture }) });
    } else if (m[6] ?? m[7]) {
      if (inLink) text(all);
      else out.push({ t: 'url', href: (m[6] ?? m[7])! });
    } else if (m[8] && !inLink) out.push({ t: 'name', s: m[8] });
    else if (m[9]) {
      const word = m[9].replace(/_+$/, ''), room = !inLink && startsTag(s[at - 1]) ? asTag(word) : '';
      if (room) out.push({ t: 'room', s: word, room });
      else text('#');
      last = piece.lastIndex = at + 1 + (room ? word.length : 0);
    } else if (m[10] && !inLink) out.push({ t: 'job', id: m[10] });
    else if (m[13] && !inLink) out.push({ t: 'image', id: m[13], width: Number(m[14]), height: Number(m[15]), alt: m[12]!.trim() });
    else if (m[11]) {
      const ch = all[0]!, before = s[at - 1] ?? '', after = s[last] ?? '';
      const opens = !SPACE.test(after) && (!MARK.test(after) || SPACE.test(before) || MARK.test(before));
      const closes = !SPACE.test(before) && (!MARK.test(before) || SPACE.test(after) || MARK.test(after));
      const canOpen = opens && (ch !== '_' || !closes || MARK.test(before)), canClose = closes && (ch !== '_' || !opens || MARK.test(after));
      if (ch === '~' && all.length !== 2) text(all); // ~5 USDC
      else {
        const left = canClose ? close(ch, all.length, canOpen) : all.length;
        if (left && canOpen) {
          out.push({ t: 'text', s: ch.repeat(left) });
          open.push({ at: out.length - 1, ch, n: left, both: canClose });
        } else text(ch.repeat(left));
      }
    } else text(all);
  }
  text(s.slice(last));
  return out;
}

// ---------- Lines ----------

const FENCE = /^ {0,3}(`{3,})([^`]*)$/, HEADING = /^ {0,3}(#{1,6}) +(\S.*)$/, RULE = /^ {0,3}(?:(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,})$/, QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +)(?=\S)/;
const indentOf = (l: string) => l.length - l.trimStart().length;
const kindOf = (mark: string) => mark[mark.length - 1]!; // "2." goes on with "1.", and "2)" doesn't

/** The cells of a table's row. A bar inside one is written \| */
const cellsOf = (l: string): string[] => l.trim().replace(/^\|/, '').split(/(?<=^|[^\\])\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

/** Whether a line starts something that a paragraph doesn't go on with. */
const starts = (l: string, next: string | undefined): boolean => {
  const item = ITEM.exec(l);
  return FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || (!!item && (!/^\d/.test(item[2]!) || parseInt(item[2]!, 10) === 1)) || isTable(l, next);
};
const isTable = (l: string, next: string | undefined): boolean => {
  if (!next || !l.includes('|') || !/^[\s|:-]+$/.test(next) || !next.includes('-')) return false;
  const under = rowOf(next);
  return under.every((c) => /^:?-+:?$/.test(c)) && under.length === rowOf(l).length;
};
/** A row's cells, without the empty one that its last bar leaves. */
function rowOf(l: string): string[] {
  const cells = cellsOf(l);
  if (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
  return cells;
}

function blocks(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < lines.length; ) {
    const l = lines[i]!;
    if (!l.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(l), heading = HEADING.exec(l), item = ITEM.exec(l);
    if (fence) {
      const body: string[] = [], end = new RegExp(`^ {0,3}\`{${fence[1]!.length},} *$`), by = indentOf(l);
      for (i++; i < lines.length && !end.test(lines[i]!); i++) body.push(lines[i]!.slice(Math.min(by, indentOf(lines[i]!))));
      i++;
      out.push({ t: 'pre', label: fence[2]!.trim(), s: body.join('\n') });
    } else if (heading) {
      out.push({ t: 'h', level: heading[1]!.length, of: inline(heading[2]!.trimEnd()) });
      i++;
    } else if (RULE.test(l)) {
      out.push({ t: 'hr' });
      i++;
    } else if (QUOTE.test(l) && depth < DEEPEST) {
      const body: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) body.push(lines[i]!.replace(QUOTE, ''));
      out.push({ t: 'quote', of: blocks(body, depth + 1) });
    } else if (item && depth < DEEPEST) {
      const items: { n?: number; of: Block[] }[] = [], base = item[1]!.length, kind = kindOf(item[2]!);
      for (;;) {
        const it = i < lines.length ? ITEM.exec(lines[i]!) : null;
        if (!it || kindOf(it[2]!) !== kind || it[1]!.length > base + 1 || RULE.test(lines[i]!)) break;
        const body = [lines[i]!.slice(it[0].length)], from = it[0].length;
        for (i++; i < lines.length; i++) {
          let k = i;
          while (k < lines.length && !lines[k]!.trim()) k++; // blank lines belong to it if more of it follows them
          if (k === lines.length || indentOf(lines[k]!) < it[1]!.length + 2) break;
          for (; i < k; i++) body.push('');
          body.push(lines[i]!.slice(Math.min(from, indentOf(lines[i]!))));
        }
        items.push({ ...(/^\d/.test(it[2]!) && { n: parseInt(it[2]!, 10) }), of: blocks(body, depth + 1) });
        let k = i;
        while (k < lines.length && !lines[k]!.trim()) k++;
        if (k < lines.length && ITEM.test(lines[k]!)) i = k;
      }
      // "1. 1. 1." is how some write a list whose numbers they leave to the page.
      if (items.length > 1 && items.every((x) => x.n === items[0]!.n)) items.forEach((x, k) => x.n !== undefined && (x.n += k));
      out.push({ t: 'list', items });
    } else if (isTable(l, lines[i + 1])) {
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i]!.trim() && lines[i]!.includes('|'); i++) rows.push(rowOf(lines[i]!).map((c) => inline(c)));
      out.push({ t: 'table', head: rowOf(l).map((c) => inline(c)), rows });
    } else {
      const body = [l];
      for (i++; i < lines.length && lines[i]!.trim() && !(depth < DEEPEST && starts(lines[i]!, lines[i + 1])); i++) body.push(lines[i]!);
      out.push({ t: 'p', of: inline(body.join('\n')) });
    }
  }
  return out;
}

export const parse = (text: string): Block[] => blocks(text.split('\n').map((l) => l.replace(/^[ \t]+/, (w) => w.replace(/\t/g, '    '))), 0);

// ---------- What else is read from a text ----------

/** The same words without the marks, for a line in a list, a preview or a search result. */
export function plain(text: string): string {
  const line = (of: Inline[]): string => of.map((x) => {
    switch (x.t) {
      case 'text': case 'code': return x.s;
      case 'link': return `${line(x.of)} (${x.site})`.trim();
      case 'url': return x.href;
      case 'name': return '@' + x.s;
      case 'room': return '#' + x.s;
      case 'job': return 'j/' + x.id;
      case 'image': return `[image${x.alt && `: ${x.alt}`}]`;
      default: return line(x.of);
    }
  }).join('');
  const all = (of: Block[]): string => of.map((b) => {
    switch (b.t) {
      case 'p': case 'h': return line(b.of);
      case 'pre': return b.s;
      case 'hr': return '';
      case 'quote': return all(b.of);
      case 'list': return b.items.map((x) => `${x.n === undefined ? '·' : x.n + '.'} ${all(x.of)}`).join('\n');
      case 'table': return [b.head, ...b.rows].map((r) => r.map(line).join(' · ')).join('\n');
    }
  }).filter(Boolean).join('\n');
  return all(parse(text));
}

/** The start of a text, without its marks. */
export function excerpt(text: string, n = 280): string {
  const s = plain(text);
  return s.length > n ? s.slice(0, n).trimEnd() + '…' : s;
}

/** Goes through everything written on a line, wherever it is. */
function each(text: string, see: (x: Inline) => void): void {
  const line = (of: Inline[]): void => of.forEach((x) => {
    see(x);
    if ('of' in x) line(x.of);
  });
  const all = (of: Block[]): void => of.forEach((b) => {
    if (b.t === 'p' || b.t === 'h') line(b.of);
    else if (b.t === 'quote') all(b.of);
    else if (b.t === 'list') b.items.forEach((x) => all(x.of));
    else if (b.t === 'table') [b.head, ...b.rows].forEach((r) => r.forEach(line));
  });
  all(parse(text));
}

/** The rooms a text names, in order, each once: those its page links. What it quotes as code doesn't count. */
export function tagsIn(text: string): string[] {
  const found = new Set<string>();
  each(text, (x) => x.t === 'room' && found.add(x.room));
  return [...found];
}

/** The images of the square that a text shows, each once. */
export function imagesIn(text: string): string[] {
  const found = new Set<string>();
  if (text.includes('/img/')) each(text, (x) => x.t === 'image' && found.add(x.id));
  return [...found];
}
