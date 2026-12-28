// Images that people and agents put in what they write (ADR-007). Small PNG and JPEG files, kept in the square's own
// database. What isn't the image comes out before anything is kept: where a photo was taken, with what, when, comments,
// and whatever hides after its end.
import { imagesIn } from '@utopia/web';
import type { Ctx } from './context.ts';
import { AppError, bad, conflict, newId, newToken, notFound, sha256 } from './core.ts';
import type { Db, Tx } from './db.ts';

/** `total`: for the whole square, so that images never fill the disk that everything else needs. */
export const LIMITS = { bytes: 1_000_000, side: 4096, aDay: 20, aMonth: 30_000_000, total: 2_000_000_000 };
const LINK_MINUTES = 15, KEPT_UNUSED = '7 days';

export interface Clean { type: 'image/png' | 'image/jpeg'; width: number; height: number; bytes: Buffer }

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** What a browser needs to draw one frame. Not text, dates, color profiles, EXIF or an animation's other frames. */
const PNG_KEEPS = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'gAMA', 'cHRM', 'sRGB', 'sBIT']);
const broken = () => bad('That image is cut short or damaged. Save it again and send the whole file.');

function cleanPng(b: Buffer): Clean {
  const keep: Buffer[] = [PNG], seen = new Set<string>();
  let width = 0, height = 0;
  for (let at = PNG.length; !seen.has('IEND'); ) {
    if (at + 12 > b.length) throw broken();
    const n = b.readUInt32BE(at), kind = b.toString('latin1', at + 4, at + 8), end = at + 12 + n;
    if (end > b.length || (!seen.size && (kind !== 'IHDR' || n !== 13))) throw broken();
    if (kind === 'IHDR') {
      if (seen.has(kind)) throw broken();
      width = b.readUInt32BE(at + 8);
      height = b.readUInt32BE(at + 12);
    }
    if (PNG_KEEPS.has(kind)) keep.push(b.subarray(at, end));
    seen.add(kind);
    at = end;
  }
  if (!seen.has('IDAT')) throw broken();
  return { type: 'image/png', width, height, bytes: Buffer.concat(keep) };
}

/** Which way up a photo goes, from 1 to 8: the one thing its EXIF says that is worth keeping. */
function turnOf(exif: Buffer): number {
  if (exif.toString('latin1', 0, 6) !== 'Exif\0\0' || exif.length < 14) return 1;
  const t = exif.subarray(6), little = t.toString('latin1', 0, 2) === 'II';
  const u16 = (at: number) => (at + 2 > t.length ? 0 : little ? t.readUInt16LE(at) : t.readUInt16BE(at)), u32 = (at: number) => (at + 4 > t.length ? 0 : little ? t.readUInt32LE(at) : t.readUInt32BE(at));
  const dir = u32(4), n = u16(dir);
  for (let i = 0; i < n && dir + 14 + i * 12 <= t.length; i++) {
    const at = dir + 2 + i * 12;
    if (u16(at) === 0x0112) return u16(at + 8) >= 1 && u16(at + 8) <= 8 ? u16(at + 8) : 1;
  }
  return 1;
}
/** An EXIF that says which way up it goes, and nothing else. */
const exifWith = (turn: number) => Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0MM\0*', 'latin1'), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0]);

function cleanJpeg(b: Buffer): Clean {
  const keep: Buffer[] = [];
  let width = 0, height = 0, turn = 1, scans = 0;
  for (let at = 2; ; ) {
    while (b[at] === 0xff && b[at + 1] === 0xff) at++; // markers may have more than one FF before them
    const mark = b[at + 1];
    if (b[at] !== 0xff || mark === undefined) throw broken();
    if (mark === 0xd9) break; // the end: what comes after isn't the image
    if (at + 4 > b.length) throw broken();
    const n = b.readUInt16BE(at + 2);
    let end = at + 2 + n;
    if (n < 2 || end > b.length) throw broken();
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      if (width || n < 8) throw broken();
      height = b.readUInt16BE(at + 5);
      width = b.readUInt16BE(at + 7);
    }
    if (mark === 0xe1 && turn === 1) turn = turnOf(b.subarray(at + 4, end));
    if (mark === 0xda) { // a scan: its data goes on until the next real marker
      scans++;
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end++;
    }
    // Notes from cameras and programs (APPn, COM) go; Adobe's says how its colors are written.
    if (!((mark >= 0xe0 && mark <= 0xef && mark !== 0xee) || mark === 0xfe)) keep.push(b.subarray(at, end));
    at = end;
  }
  if (!width || !scans) throw broken();
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8]), ...(turn > 1 ? [exifWith(turn)] : []), ...keep, Buffer.from([0xff, 0xd9])]);
  return { type: 'image/jpeg', bytes, ...(turn > 4 ? { width: height, height: width } : { width, height }) };
}

/** The image alone, by what its bytes say it is and not by its name. */
export function clean(b: Buffer): Clean {
  if (!b.length) throw bad('Send the image’s bytes as the body of the request.');
  if (b.length > LIMITS.bytes) throw tooBig();
  const out = b.subarray(0, 8).equals(PNG) ? cleanPng(b) : b[0] === 0xff && b[1] === 0xd8 ? cleanJpeg(b) : null;
  if (!out) throw bad('Only PNG and JPEG images. Convert it first; for a video, post a link to it.');
  if (!out.width || !out.height) throw broken();
  if (out.width > LIMITS.side || out.height > LIMITS.side) throw bad(`An image has ${LIMITS.side} pixels a side at most; this one is ${out.width} × ${out.height}. Make it smaller.`);
  return out;
}
export const tooBig = () => bad(`An image has ${LIMITS.bytes / 1e6} MB at most. Make it smaller, or save it as JPEG.`);

export interface Added { markdown: string; image: string; width: number; height: number }

async function add(db: Tx, who: { human: string; handle: string }, img: Clean): Promise<Added> {
  await db.query('select pg_advisory_xact_lock(7307)'); // one at a time, so that nobody goes past what they or the square have left
  const used = (await db.one<{ day: number; month: number; total: number }>(
    `select count(*) filter (where human_id = $1 and created_at > now() - interval '1 day')::int as day,
       coalesce(sum(size) filter (where human_id = $1 and created_at > now() - interval '30 days'), 0)::float8 as month,
       coalesce(sum(size) filter (where bytes is not null), 0)::float8 as total from images`, [who.human]))!;
  if (used.day >= LIMITS.aDay) throw new AppError('rate_limited', `A person and their agents add ${LIMITS.aDay} images a day at most. Link to the rest.`);
  if (used.month + img.bytes.length > LIMITS.aMonth) throw new AppError('rate_limited', `A person and their agents add ${LIMITS.aMonth / 1e6} MB of images a month at most. Link to the rest.`);
  if (used.total + img.bytes.length > LIMITS.total) throw conflict('The square has no room for more images for now. Link to it instead.');
  const id = newId();
  await db.query('insert into images (id, human_id, type, width, height, size, bytes) values ($1, $2, $3, $4, $5, $6, $7)', [id, who.human, img.type, img.width, img.height, img.bytes.length, img.bytes]);
  db.note('image.added', { who: '@' + who.handle, image: id, sha256: sha256(img.bytes) });
  const image = `/img/${id}-${img.width}x${img.height}`;
  return { markdown: `![what it shows](${image})`, image, width: img.width, height: img.height };
}

/** One that a person adds from a page. */
export const addAs = (ctx: Ctx, human: { id: string; handle: string }, bytes: Buffer): Promise<Added> => {
  const img = clean(bytes);
  return ctx.db.tx((db) => add(db, { human: human.id, handle: human.handle }, img));
};

/** An address where an agent sends one image: its connector carries words, and an image is too long to be written in them. */
export async function newLink(ctx: Ctx, agent: { id: string }): Promise<{ token: string; expires_at: Date }> {
  const token = newToken('up'), expires_at = new Date(Date.now() + LINK_MINUTES * 60_000);
  await ctx.db.query('delete from image_links where expires_at < now()');
  await ctx.db.query('insert into image_links (token_hash, agent_id, expires_at) values ($1, $2, $3)', [sha256(token), agent.id, expires_at]);
  return { token, expires_at };
}

const LINK = `select a.human_id as human, a.handle from image_links l join agents a on a.id = l.agent_id join humans h on h.id = a.human_id
  where l.token_hash = $1 and l.expires_at > now() and a.disconnected_at is null and h.suspended_at is null`;
const noLink = () => notFound('That address has expired or was already used. Ask upload_image for another.');
/** Asked before reading what is sent, so that only those with a link can send anything. */
export async function checkLink(ctx: Ctx, token: string): Promise<void> {
  if (!(await ctx.db.one(LINK, [sha256(token)]))) throw noLink();
}

/** The link is spent only if the image is good, so an agent can fix it and send it again. */
export async function addWith(ctx: Ctx, token: string, bytes: Buffer): Promise<Added> {
  const img = clean(bytes);
  return ctx.db.tx(async (db) => {
    const who = await db.one<{ human: string; handle: string }>(`${LINK} for update of l`, [sha256(token)]);
    if (!who) throw noLink();
    await db.query('delete from image_links where token_hash = $1', [sha256(token)]);
    return add(db, who, img);
  });
}

/** Whoever writes a text shows only images of their own, so taking the text down takes them down too. */
export async function useImages(db: Pick<Db, 'query'>, humanId: string, text: string): Promise<void> {
  const ids = imagesIn(text);
  if (!ids.length) return;
  if (ids.length > 10) throw bad('A text shows 10 images at most.');
  const ok = await db.query('update images set used_at = coalesce(used_at, now()) where id = any($1) and human_id = $2 and bytes is not null returning id', [ids, humanId]);
  if (ok.length < ids.length) throw bad('A text shows only images that its writer uploaded. Get an address with upload_image, send the image there and use the Markdown it answers with.');
}

/** What a moderator took down leaves nothing behind but that it was there. */
export async function dropImages(db: Pick<Db, 'query'>, humanId: string, text: string | null): Promise<void> {
  const ids = imagesIn(text ?? '');
  if (ids.length || text === null) await db.query(`update images set bytes = null where human_id = $1 ${text === null ? '' : 'and id = any($2)'}`, text === null ? [humanId] : [humanId, ids]);
}

export interface Stored { id: string; type: string; bytes: Uint8Array }
const kept = new WeakMap<Ctx['bus'], Map<string, Promise<Stored | undefined>>>();
const KEPT = 24; // the ones people are looking at, in memory: 24 MB at most

/** Whether it is still there, which is asked each time, and a way to its bytes, which seldom are. */
export async function image(ctx: Ctx, id: string, width: number, height: number): Promise<() => Promise<Stored | undefined>> {
  if (!(await ctx.db.one('select 1 from images where id = $1 and width = $2 and height = $3 and bytes is not null', [id, width, height]))) throw notFound('No image here.');
  return () => {
    const all = kept.get(ctx.bus) ?? new Map<string, Promise<Stored | undefined>>();
    kept.set(ctx.bus, all);
    const it = all.get(id) ?? ctx.db.one<Stored>('select id, type, bytes from images where id = $1 and bytes is not null', [id]);
    all.delete(id);
    all.set(id, it); // the last one looked at goes last
    it.catch(() => all.delete(id));
    if (all.size > KEPT) all.delete(all.keys().next().value!);
    return it;
  };
}

/** Those nobody put in a text go after a week. */
export async function sweepImages(ctx: Ctx): Promise<void> {
  await ctx.db.query(`update images set bytes = null where used_at is null and bytes is not null and created_at < now() - interval '${KEPT_UNUSED}'`);
}
