// The pages' words in the language of who reads them. The source, the pages as data and what agents read are in English;
// a page in Spanish looks each sentence up in es.ts, and one that isn't there stays in English. The browser gets es.ts
// only when it needs it (client.tsx).
import { createContext, Fragment, useContext, type ReactNode } from 'react';

export type Lang = 'en' | 'es';
/** `ES`: what the pages say, by its English. `SAID`: what the server says, with `{x}` where it puts a name or a number. */
export interface Dictionary { ES: Record<string, string>; SAID: Record<string, string> }

type Value = string | number;
type Rich = Record<string, ReactNode | ((inside: ReactNode) => ReactNode)>;
export interface Words {
  lang: Lang;
  /** A sentence. `{x}` takes a value. */
  t(en: string, values?: Record<string, Value>): string;
  /** By a count, which is `{n}`. */
  tn(n: number, one: string, many: string, values?: Record<string, Value>): string;
  /** A sentence with marks in it: `<b>…</b>`, any other tag given as a function, and `{x}` as anything that can be shown. */
  tx(en: string, values?: Rich): ReactNode;
  /** A sentence that came made from the server. */
  said(en: string): string;
  /** "a, b and c", or with "or". */
  list(xs: string[], last?: 'and' | 'or'): string;
}

const fill = (s: string, values: Record<string, Value> = {}) => s.replace(/\{(\w+)\}/g, (all, k: string) => (k in values ? String(values[k]) : all));

const TAGS: Record<string, (x: ReactNode) => ReactNode> = { b: (x) => <b>{x}</b>, code: (x) => <code>{x}</code> };
function rich(s: string, values: Rich): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of s.matchAll(/<(\w+)>(.*?)<\/\1>|\{(\w+)\}/gs)) {
    if (m.index > at) out.push(s.slice(at, m.index));
    at = m.index + m[0].length;
    const of = m[1] ? (values[m[1]] ?? TAGS[m[1]]) : values[m[3]!];
    out.push(<Fragment key={at}>{typeof of === 'function' ? of(rich(m[2]!, values)) : of}</Fragment>);
  }
  out.push(s.slice(at));
  return out;
}

function make(lang: Lang, look: (en: string) => string, said: (en: string) => string): Words {
  return {
    lang, said,
    t: (en, values) => fill(look(en), values),
    tn: (n, one, many, values) => fill(look(n === 1 ? one : many), { n, ...values }),
    tx: (en, values = {}) => rich(look(en), values),
    list(xs, last = 'or') {
      if (xs.length < 2) return xs.join('');
      const end = xs.at(-1)!;
      // In Spanish, "y" and "o" change before their own sound.
      const word = lang === 'en' ? last : last === 'and' ? (/^h?i(?!e)/i.test(end) ? 'e' : 'y') : /^h?o/i.test(end) ? 'u' : 'o';
      return `${xs.slice(0, -1).join(', ')} ${word} ${end}`;
    },
  };
}

export const EN = make('en', (en) => en, (en) => en);

/** Sentences that a page in Spanish asked for and es.ts doesn't have, for the tests. */
export const missing = new Set<string>();
const lacks = (en: string) => { if (missing.size < 200) missing.add(en); return en; };

function spanish({ ES, SAID }: Dictionary): Words {
  const has = (en: string) => Object.hasOwn(ES, en);
  // The one with more words of its own goes first, so that a looser one doesn't take its place.
  const made = Object.entries(SAID).map(([en, es]) => ({ en, es, own: en.replace(/\{\w+\}/g, '').length })).sort((a, b) => b.own - a.own).map(({ en, es }) => {
    const names: string[] = [];
    const like = en.split(/(\{\w+\})/).map((p) => (/^\{\w+\}$/.test(p) ? (names.push(p.slice(1, -1)), '(.+?)') : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
    return { es, names, like: new RegExp(`^${like}$`, 's') };
  });
  const look = (en: string) => (has(en) ? ES[en]! : lacks(en));
  return make('es', look, (en) => {
    if (has(en)) return ES[en]!;
    for (const { es, names, like } of made) {
      const m = like.exec(en);
      if (m) return fill(es, Object.fromEntries(names.map((k, i) => [k, m[i + 1]!])));
    }
    return lacks(en);
  });
}

let es: Words | undefined;
export const learn = (d: Dictionary): void => { es = spanish(d); };
export const wordsIn = (lang: Lang): Words => (lang === 'es' && es) || EN;

/** The language of what is around: the frame is in the reader's, and a page only once it is translated. */
export const LangContext = createContext<Lang>('en');
export const useWords = (): Words => wordsIn(useContext(LangContext));

/** The pages that are in Spanish. The others say theirs in English, inside a frame in Spanish. */
const IN_SPANISH = new Set(['approve', 'claim', 'console', 'notices', 'signin', 'reset', 'forgot', 'email', 'error']);
export const langOf = (page: string, lang: Lang): Lang => (IN_SPANISH.has(page) ? lang : 'en');

/** The first of the languages a browser asks for that the square speaks. */
export function asked(header: string | undefined): Lang {
  const wants = (header ?? '').split(',').map((x) => {
    const [tag, ...rest] = x.trim().toLowerCase().split(';');
    return { lang: tag!.split('-')[0]!, q: Number(rest.find((r) => r.trim().startsWith('q='))?.trim().slice(2) ?? 1) };
  });
  return (wants.filter((w) => (w.lang === 'en' || w.lang === 'es') && w.q > 0).sort((a, b) => b.q - a.q)[0]?.lang ?? 'en') as Lang;
}
