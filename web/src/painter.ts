// Asks for the colors of code (code.ts) in a worker, one block at a time. Some texts are written to take a grammar
// forever: one that passes its time is stopped and stays plain, and the page never waits for it.
export type Piece = string | { is: string; of: Piece[] };

const PATIENCE = 1_000; // ms for one block
const START = 10_000; // and for the first one, which waits for the worker to load
const SLOW = 3; // blocks that may pass their time before the rest of the page stays plain
const KEPT = 200;

const known = new Map<string, Promise<Piece[] | null>>();
let worker: Worker | null = null, line: Promise<unknown> = Promise.resolve(), slow = 0;

function ask(src: string, label: string, code: string): Promise<Piece[] | null> {
  if (slow >= SLOW || typeof Worker === 'undefined') return Promise.resolve(null);
  return new Promise((done) => {
    const fresh = !worker, w = (worker ??= new Worker(src));
    const end = (of: Piece[] | null, stop: boolean) => {
      clearTimeout(t);
      w.onmessage = w.onerror = null;
      if (stop) {
        w.terminate();
        worker = null;
        slow++;
      }
      done(of);
    };
    const t = setTimeout(() => end(null, true), fresh ? START : PATIENCE);
    w.onmessage = (e: MessageEvent<Piece[] | null>) => end(e.data, false);
    w.onerror = () => end(null, true);
    w.postMessage({ label, code });
  });
}

/** The pieces of a block by what they are in its language, or null if it stays plain. */
export function paint(src: string, label: string, code: string): Promise<Piece[] | null> {
  const key = label + '\n' + code, had = known.get(key);
  if (had) return had;
  const of = line.then(() => ask(src, label, code)).catch(() => null);
  line = of;
  known.set(key, of);
  if (known.size > KEPT) known.delete(known.keys().next().value!);
  return of;
}
