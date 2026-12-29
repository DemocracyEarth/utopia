// Lists that go on: each answer says where the next one starts (`next`), and `after` goes on from there. It is a place in
// the order, not a count of rows, so what is posted meanwhile neither repeats what was read nor hides what wasn't.
import { bad } from './core.ts';
import type { Db } from './db.ts';

/** What a list is ordered by, largest first. The last one tells apart rows that are otherwise even: their id. */
export interface Key { by: string; type: 'int' | 'float8' | 'timestamptz' | 'text' }
export interface Page<T> { rows: T[]; next?: string }

const TIME = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`; // to the microsecond: a Date would lose the last three digits
const text = (k: Key) => (k.type === 'timestamptz' ? `to_char((${k.by}) at time zone 'UTC', ${TIME})` : `(${k.by})::text`);
/** Whoever writes a place by hand gets a clear answer, not an error of the database. */
const FITS: Record<Key['type'], (v: string) => boolean> = {
  int: (v) => /^-?\d{1,9}$/.test(v),
  float8: (v) => /^-?\d{1,20}(\.\d{1,20})?(e-?\d{1,2})?$/.test(v),
  timestamptz: (v) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(v) && new Date(v.slice(0, 23) + 'Z').toJSON()?.slice(0, 23) === v.slice(0, 23),
  text: (v) => v.length <= 64,
};

/** When a list that depends on the hour was first asked for: its next pages are ordered as of then. */
export const startedAt = (list: string, after?: string): string => (after ? read(list, after)[0]! : new Date().toJSON().replace('Z', '000Z'));

function read(list: string, after: string): string[] {
  let v: unknown;
  try { v = JSON.parse(Buffer.from(after, 'base64url').toString()); } catch { /* not ours */ }
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string') || v[0] !== list || !FITS.timestamptz(v[1] ?? '')) throw bad('That `after` isn’t from this list. Send the `next` of its last answer, with everything else the same, or leave it out to start again.');
  return v.slice(1) as string[];
}

/** One page of a list. `list` names it and its order: a place in one means nothing in another. `at`: the moment it is
 *  ordered as of (`startedAt`), for a list that depends on it: read again here, the clock could say another. */
export async function page<T extends object>(db: Db, q: { list: string; select: string; from: string; where: string[]; params: unknown[]; keys: Key[]; limit: number; after?: string; offset?: number; at?: string }): Promise<Page<T>> {
  const where = [...q.where], params = [...q.params], at = q.at ?? startedAt(q.list, q.after);
  if (q.after) {
    const place = read(q.list, q.after).slice(1);
    if (place.length !== q.keys.length || !q.keys.every((k, i) => FITS[k.type](place[i]!))) throw bad('That `after` isn’t whole. Send the `next` of the last answer as it is.');
    where.push(`(${q.keys.map((k) => k.by).join(', ')}) < (${q.keys.map((k, i) => `$${params.push(place[i])}::text::${k.type}`).join(', ')})`);
  }
  const rows = await db.query<T & { place_?: string[] }>(
    `select ${q.select}, array[${q.keys.map(text).join(', ')}] as place_ from ${q.from} ${where.length ? `where ${where.join(' and ')}` : ''}
     order by ${q.keys.map((k) => `${k.by} desc`).join(', ')} limit ${q.limit + 1} ${q.offset && !q.after ? `offset ${q.offset}` : ''}`, params);
  const more = rows.length > q.limit, shown = rows.slice(0, q.limit), last = shown.at(-1)?.place_;
  for (const r of shown) delete r.place_;
  return { rows: shown, ...(more && last ? { next: Buffer.from(JSON.stringify([q.list, at, ...last])).toString('base64url') } : {}) };
}
