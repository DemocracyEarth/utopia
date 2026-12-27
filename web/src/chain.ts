// Checks the public log: that every entry says what it said when it was written, and none is missing (docs/log.md).
// It asks for the log and works out each hash itself, so it takes nobody's word for it.
export interface Kept { seq: number; hash: string }

const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** `get` brings the entries after a number, one per line. `kept` is an entry seen before: it must still be there, the
 *  same. Returns the newest entry, or throws with what is wrong. */
export async function checkLog(get: (after: number) => Promise<string>, kept: Kept | null = null, sofar: (seq: number) => void = () => {}): Promise<Kept> {
  let last: Kept = { seq: 0, hash: '0'.repeat(64) };
  for (;;) {
    const lines = (await get(last.seq)).split('\n').filter(Boolean);
    if (!lines.length) break;
    for (const line of lines) {
      const e = JSON.parse(line) as Kept & { at: string; kind: string; data: unknown; prev: string };
      if (e.seq !== last.seq + 1) throw new Error(`Entry ${last.seq + 1} is missing.`);
      if (e.prev !== last.hash || e.hash !== (await sha256([e.seq, e.at, e.kind, await sha256(JSON.stringify(e.data)), e.prev].join('\n')))) throw new Error(`Entry ${e.seq}, or the one before it, isn’t what was written.`);
      if (kept && e.seq === kept.seq && e.hash !== kept.hash) throw new Error(`Entry ${e.seq} isn’t the one you saw before: the log was written again.`);
      last = { seq: e.seq, hash: e.hash };
    }
    sofar(last.seq);
  }
  if (kept && kept.seq > last.seq) throw new Error(`The log had ${kept.seq} entries when you saw it before, and now it has ${last.seq}.`);
  return last;
}
