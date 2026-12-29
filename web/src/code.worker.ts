// code.js: colors one block at a time, away from the page. painter.ts asks, and stops it if it takes too long.
import { color } from './code.ts';

const port = globalThis as unknown as { onmessage: (e: MessageEvent<{ label: string; code: string }>) => void; postMessage(x: unknown): void };
port.onmessage = ({ data }) => {
  let of = null;
  try {
    of = color(data.label, data.code)?.of ?? null;
  } catch { /* it stays plain */ }
  port.postMessage(of);
};
