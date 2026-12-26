// One copy of each page for everyone who isn't signed in: they all see the same. A link shared widely brings
// hundreds of people at once, and without this every visit would build its page again from dozens of queries.
import { createHash } from 'node:crypto';
import type { EventEmitter } from 'node:events';

export interface PageCopy { type: 'html' | 'json'; body: Buffer; etag: string }

/** A copy lasts ten seconds while nothing happens. Once something does, only its first three: pages follow the
 *  square's life, and however much is going on, each is built at most once every three seconds. */
const QUIET_MS = 10_000, BUSY_MS = 3_000;
/** A page still being built after this long is stuck, and the next visitor builds it again. */
const STUCK_MS = 15_000;
/** Together they are at most this big, and this many: each one takes some memory of its own, however small it is. */
const MAX_BYTES = 32 * 1024 * 1024, MAX_COPIES = 5_000;

export class PageCache {
  /** `bytes` is 0 while the page is being built. */
  private copies = new Map<string, { at: number; events: number; bytes: number; copy: Promise<PageCopy> }>();
  private events = 0;
  private bytes = 0;

  constructor(bus: EventEmitter) {
    bus.on('live', () => this.events++);
  }

  /** Whether `get` would answer without building the page: there is a fresh copy, or someone is building it. */
  has(key: string): boolean {
    const had = this.copies.get(key);
    return !!had && Date.now() - had.at < (!had.bytes ? STUCK_MS : had.events === this.events ? QUIET_MS : BUSY_MS);
  }

  /** The page under `key`, built by `make` if there is no fresh copy. People who ask while it is being built wait for
   *  that one: when the database is slow, building it twice would only make it slower. */
  async get(key: string, type: PageCopy['type'], make: () => Promise<string>): Promise<PageCopy> {
    if (this.has(key)) return this.copies.get(key)!.copy;
    this.drop(key);
    const copy = make().then((text) => {
      const body = Buffer.from(text);
      return { type, body, etag: `W/"${createHash('sha1').update(body).digest('base64url')}"` };
    });
    const entry = { at: Date.now(), events: this.events, bytes: 0, copy };
    this.copies.set(key, entry);
    try {
      const made = await copy;
      if (this.copies.get(key) === entry) {
        entry.bytes = made.body.length + key.length;
        this.bytes += entry.bytes;
        for (const oldest of this.copies.keys()) {
          if ((this.bytes <= MAX_BYTES && this.copies.size <= MAX_COPIES) || oldest === key) break;
          this.drop(oldest);
        }
      }
      return made;
    } catch (e) {
      if (this.copies.get(key) === entry) this.drop(key); // an error isn't a page: the next visitor tries again
      throw e;
    }
  }

  private drop(key: string): void {
    const had = this.copies.get(key);
    if (!had) return;
    this.bytes -= had.bytes;
    this.copies.delete(key);
  }
}
