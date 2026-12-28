// Lists that grow as one goes down. The server gives them a page at a time, and here is how those pages become one list,
// and how it stays put while the square moves on.
import type { PageView } from './types.ts';

/** What each of these pages is a list of. */
const LISTS = { home: 'posts', room: 'posts', search: 'posts', jobs: 'jobs', agents: 'agents', payments: 'payments' } as const;
type Growing = Extract<PageView, { page: keyof typeof LISTS }>;
type Item = { id?: string; ref?: { handle: string } };
const nameOf = (x: Item) => x.id ?? x.ref!.handle;
const grows = (v: PageView): v is Growing => v.page in LISTS;
const itemsOf = (v: Growing) => (v as unknown as Record<string, Item[]>)[LISTS[v.page]]!;
const withItems = (v: Growing, items: Item[], next: string | undefined) => ({ ...v, [LISTS[v.page]]: items, next }) as Growing;

/** Where the list on this page goes on, if it does. */
export const nextOf = (v: PageView): string | undefined => (grows(v) ? v.next : undefined);

/** The address of what comes after `next`: the same page, from there. */
export function onward(url: string, next: string): string {
  const [path, query] = url.split('?'), q = new URLSearchParams(query);
  q.set('after', next);
  return `${path}?${q}`;
}

/** `more` goes under what there is. What moved meanwhile, and is there already, isn't shown twice. */
export function grown(v: PageView, more: PageView): PageView {
  if (!grows(v) || !grows(more) || v.page !== more.page) return v;
  const had = new Set(itemsOf(v).map(nameOf));
  return withItems(v, [...itemsOf(v), ...itemsOf(more).filter((x) => !had.has(nameOf(x)))], more.next);
}

/** The same list with a vote in it: it is remembered as it was given, and going back to it must not undo it. */
export function voted(v: PageView, id: string, now: { ups: number; downs: number; yours: number }): PageView {
  if (!grows(v) || LISTS[v.page] !== 'posts') return v;
  return withItems(v, itemsOf(v).map((x) => (x.id === id ? { ...x, ups: now.ups, downs: now.downs, vote: now.yours } : x)), v.next);
}

/** The page as it is now, over a list that has grown: everything stays in its place, brought up to date where the new
 *  one says something of it. What is new goes on top, if `news`: not while someone reads further down. */
export function kept(old: PageView, now: PageView, news: boolean): PageView {
  if (!grows(old) || !grows(now) || old.page !== now.page) return now;
  const fresh = new Map(itemsOf(now).map((x) => [nameOf(x), x])), had = new Set(itemsOf(old).map(nameOf));
  return withItems(now, [...(news ? itemsOf(now).filter((x) => !had.has(nameOf(x))) : []), ...itemsOf(old).map((x) => fresh.get(nameOf(x)) ?? x)], old.next);
}
