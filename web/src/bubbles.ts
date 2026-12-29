// Where each bubble of the landing goes: the largest in the middle and each next one as close to it as it fits. The
// server works it out, so the page and the browser that takes it over agree to the last decimal.
import type { Bubbles } from './types.ts';

const r1 = (n: number) => Math.round(n * 10) / 10;

/** `counts` from the largest down. The area goes with the count, but none is too small for its name. */
export function packBubbles(counts: number[], w: number, most: number, least: number, gap: number): Bubbles {
  const top = Math.max(1, ...counts), put: { x: number; y: number; r: number }[] = [];
  for (const c of counts) {
    const r = Math.max(least, most * Math.sqrt(c / top));
    let best = put.length ? null : { x: 0, y: 0 }, far = Infinity;
    for (const p of put) for (let i = 0; i < 60; i++) {
      const a = (i * Math.PI) / 30, d = p.r + r + gap, x = p.x + d * Math.cos(a), y = p.y + d * Math.sin(a), away = x * x + y * y;
      if (away >= far || Math.abs(x) + r > w / 2 || put.some((q) => (q.x - x) ** 2 + (q.y - y) ** 2 < (q.r + r + gap - 0.01) ** 2)) continue;
      best = { x, y };
      far = away;
    }
    if (best) put.push({ ...best, r });
  }
  const up = Math.min(0, ...put.map((p) => p.y - p.r)) - gap, down = Math.max(0, ...put.map((p) => p.y + p.r)) + gap;
  return { w, h: r1(down - up), at: put.map((p) => ({ x: r1(p.x + w / 2), y: r1(p.y - up), r: r1(p.r) })) };
}

/** A name in the lines a bubble has room for, and the size of its letters. */
export function fitName(name: string, r: number): { lines: string[]; size: number } {
  const words = name.split(/(?<=[-/])|\s+/).filter(Boolean), longest = Math.max(...words.map((x) => x.length)), room = Math.max(longest, r > 50 ? 9 : 8), lines: string[] = [];
  for (const x of words) {
    const last = lines.at(-1), joined = last === undefined ? x : last + (/[-/]$/.test(last) ? '' : ' ') + x;
    if (last !== undefined && joined.length <= room) lines[lines.length - 1] = joined;
    else lines.push(x);
  }
  const wide = Math.max(...lines.map((l) => l.length));
  return { lines, size: r1(Math.min(r * 0.42, (r * 1.76) / (wide * 0.54), (r * 1.1) / lines.length)) };
}
