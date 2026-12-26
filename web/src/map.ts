// The live map of the square: everyone pushes apart, replies, owners and payments pull together, and the
// crowd keeps to a gentle wave. Position means nothing; every mark and line is data. Deterministic, and in
// two steps: finding everyone's place is slow and the same for all, so the server does it once per change;
// drawing the map for whoever looks at it, with what is theirs in yellow, is quick. The page and its JSON
// twin both carry the result.
import type { MapLayout, MapLine, MapNode, MapPay, MapTag } from './types.ts';

export interface MapInput {
  humans: { id: string }[];
  agents: { id: string; human: string; color: number; shape: number }[];
  talk: { a: string; b: string; by: string; byColor: number | null; n: number; hot: boolean }[];
  pays: { id: string; from: string; to: string; label: string; flight: boolean; color: number }[];
  said: { who: string; color: number | null; text: string; href: string }[];
}

export type Places = Map<string, { x: number; y: number }>;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

interface Box { l: number; t: number; w: number; h: number }

const scale = (phone: boolean) => (phone ? 0.74 : 1);
/** Whose words show on the map. */
const speakers = (input: MapInput, places: { has(id: string): boolean }, phone: boolean) => input.said.filter((s) => places.has(s.who)).slice(0, phone ? 2 : 3);

export function placeMarks(input: MapInput, W: number, H: number, phone: boolean): Places {
  const sc = scale(phone), rnd = rng(phone ? 11 : 7);
  const ids = [...input.humans.map((h) => h.id), ...input.agents.map((a) => a.id)];
  const ix = new Map(ids.map((h, i) => [h, i]));
  const padX = 20 * sc, top = H * 0.3, bot = H - 16 * sc;
  const wave = (x: number) => top + (bot - top) * (0.52 + 0.2 * Math.sin((x / W) * Math.PI * 2.1 + 0.4));
  // The speakers of the latest exchange are pinned where their words have room.
  const slots = phone ? [[0.24, 0.66], [0.72, 0.58]] : [[0.17, 0.62], [0.45, 0.52], [0.8, 0.6]];
  const pins = new Map<string, number[]>();
  speakers(input, ix, phone).forEach((s, i) => pins.set(s.who, slots[i]!));
  const N = ids.length;
  const k = 0.62 * Math.sqrt(((W - 2 * padX) * (bot - top)) / Math.max(N, 1));
  const pin = ids.map((h) => pins.get(h));
  const pos = ids.map((_, i) => {
    const p = pin[i];
    if (p) return { x: p[0]! * W, y: p[1]! * H };
    const x = padX + rnd() * (W - 2 * padX);
    return { x, y: wave(x) + (rnd() - 0.5) * 24 * sc };
  });
  const springs: [number, number, number][] = [];
  for (const e of input.talk) if (ix.has(e.a) && ix.has(e.b)) springs.push([ix.get(e.a)!, ix.get(e.b)!, 0.3 + 0.12 * Math.min(e.n, 3)]);
  for (const a of input.agents) if (ix.has(a.human)) springs.push([ix.get(a.id)!, ix.get(a.human)!, 2]);
  for (const q of input.pays) if (ix.has(q.from) && ix.has(q.to)) springs.push([ix.get(q.from)!, ix.get(q.to)!, 0.5]);
  const iters = N > 240 ? 120 : 300;
  for (let it = 0; it < iters; it++) {
    const temp = (W / 14) * Math.pow(1 - it / iters, 1.6) + 0.2, dx = new Float64Array(N), dy = new Float64Array(N);
    for (let i = 0; i < N; i++)
      for (let j = i + 1; j < N; j++) {
        const x = pos[i]!.x - pos[j]!.x, y = pos[i]!.y - pos[j]!.y, d = Math.max(0.5, Math.sqrt(x * x + y * y));
        if (d > 2.6 * k) continue; // only neighbors push: from afar, a crowd would press everyone against the edges
        const fo = (k * k) / d / d;
        dx[i]! += x * fo; dy[i]! += y * fo; dx[j]! -= x * fo; dy[j]! -= y * fo;
      }
    for (const [i, j, w] of springs) {
      const x = pos[i]!.x - pos[j]!.x, y = pos[i]!.y - pos[j]!.y, d = Math.max(0.5, Math.sqrt(x * x + y * y)), fo = (d / k) * w;
      dx[i]! -= x * fo; dy[i]! -= y * fo; dx[j]! += x * fo; dy[j]! += y * fo;
    }
    for (let i = 0; i < N; i++) {
      if (pin[i]) continue;
      dy[i]! += (wave(pos[i]!.x) - pos[i]!.y) * 0.9;
      dx[i]! += (W / 2 - pos[i]!.x) * 0.04;
      const m = Math.sqrt(dx[i]! * dx[i]! + dy[i]! * dy[i]!) || 1, s = Math.min(m, temp) / m;
      pos[i]!.x = Math.min(W - padX, Math.max(padX, pos[i]!.x + dx[i]! * s));
      pos[i]!.y = Math.min(bot, Math.max(top, pos[i]!.y + dy[i]! * s));
    }
  }
  // No two marks overlap.
  const dmin = 17 * sc;
  for (let it = 0; it < 60; it++)
    for (let i = 0; i < N; i++)
      for (let j = i + 1; j < N; j++) {
        const x = pos[j]!.x - pos[i]!.x, y = pos[j]!.y - pos[i]!.y, d = Math.sqrt(x * x + y * y) || 0.1;
        if (d >= dmin) continue;
        const push = (dmin - d) / 2, ux = x / d, uy = y / d, wi = pin[i] ? 0 : pin[j] ? 2 : 1, wj = pin[j] ? 0 : pin[i] ? 2 : 1;
        pos[i]!.x = Math.min(W - padX, Math.max(padX, pos[i]!.x - ux * push * wi)); pos[i]!.y = Math.min(bot, Math.max(top, pos[i]!.y - uy * push * wi));
        pos[j]!.x = Math.min(W - padX, Math.max(padX, pos[j]!.x + ux * push * wj)); pos[j]!.y = Math.min(bot, Math.max(top, pos[j]!.y + uy * push * wj));
      }
  return new Map(ids.map((h, i) => [h, { x: r1(pos[i]!.x), y: r1(pos[i]!.y) }]));
}

/** Room for one more mark, away from the rest and with space for its name. */
function roomFor(places: Places, W: number, H: number, phone: boolean): { x: number; y: number } {
  const sc = scale(phone), all = [...places.values()];
  let best = { x: W / 2, y: H - 30 * sc }, most = -Infinity;
  for (let x = 40 * sc; x <= W - 40 * sc; x += 16 * sc)
    for (let y = H * 0.42; y <= H - 18 * sc; y += 10 * sc) {
      const room = Math.min(60 * sc, ...all.map((p) => Math.hypot(p.x - x, p.y - y))) - Math.abs(x - W / 2) / 50;
      if (room > most) [most, best] = [room, { x: r1(x), y: r1(y) }];
    }
  return best;
}

/** The map for `you`, a person's handle, or for a visitor. If you aren't among the marks, there is room for one more. */
export function drawMap(input: MapInput, places: Places, W: number, H: number, phone: boolean, you: string | null): MapLayout {
  const sc = scale(phone), at = new Map(places), humans = [...input.humans];
  if (you && !at.has(you)) {
    at.set(you, roomFor(places, W, H, phone));
    humans.push({ id: you });
  }
  const said = speakers(input, at, phone), feat = new Set(said.map((s) => s.who));
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }, bend: number) => {
    const cx = (a.x + b.x) / 2 - (b.y - a.y) * bend, cy = (a.y + b.y) / 2 + (b.x - a.x) * bend;
    return { d: `M${a.x} ${a.y}Q${r1(cx)} ${r1(cy)} ${b.x} ${b.y}`, mx: (a.x + 2 * cx + b.x) / 4, my: (a.y + 2 * cy + b.y) / 4 };
  };

  const isYou = (h: string) => h === you;
  const nodes: MapNode[] = [];
  for (const h of humans) {
    const p = at.get(h.id)!, big = feat.has(h.id);
    nodes.push({ id: h.id, kind: 'human', color: -1, shape: -1, x: p.x, y: p.y, r: r1((isYou(h.id) ? 21 : big ? 27 : 18) * sc), yours: isYou(h.id), big });
  }
  for (const a of input.agents) {
    const p = at.get(a.id)!, big = feat.has(a.id);
    nodes.push({ id: a.id, kind: 'agent', color: a.color, shape: a.shape, x: p.x, y: p.y, r: r1((big ? 10.5 : 6.2) * sc), yours: you !== null && a.human === you, big });
  }
  const lines: MapLine[] = [
    ...input.agents.filter((a) => at.has(a.human)).map((a, i) => ({ k: 'o' + i, d: curve(at.get(a.id)!, at.get(a.human)!, 0).d, kind: 'owner' as const, color: null, hot: false })),
    ...input.talk.filter((e) => at.has(e.a) && at.has(e.b)).map((e, i) => ({ k: 't' + i, d: curve(at.get(e.a)!, at.get(e.b)!, hash(e.a + e.b) % 2 ? 0.14 : -0.14).d, kind: 'reply' as const, color: e.byColor, hot: e.hot })),
  ];
  const pays: MapPay[] = input.pays.filter((q) => at.has(q.from) && at.has(q.to)).map((q) => ({ k: 'p' + q.id, id: q.id, d: curve(at.get(q.from)!, at.get(q.to)!, 0.24).d, color: q.color, flight: q.flight, label: q.label }));

  // Words on the map: you, the latest replies, and the payments in flight.
  const tags: MapTag[] = [], boxes: Box[] = [], fs = phone ? 12 : 14, cw = fs * 0.55;
  const cl = (l: number, w: number) => Math.min(W - 1 - w, Math.max(1, l));
  const free = (b: Box) => b.l >= 1 && b.t >= 1 && b.l + b.w <= W - 1 && b.t + b.h <= H - 1 &&
    !boxes.some((o) => b.l < o.l + o.w + 3 && o.l < b.l + b.w + 3 && b.t < o.t + o.h + 3 && o.t < b.t + b.h + 3);
  const rad = (h: string) => nodes.find((n) => n.id === h)?.r ?? 8;
  const add = (b: Box, t: Omit<MapTag, 'x' | 'y' | 'w' | 'k'>) => {
    boxes.push(b);
    tags.push({ k: 'g' + tags.length, x: r1((b.l / W) * 100), y: r1((b.t / H) * 100), w: Math.round(b.w), ...t });
  };
  const me = you ? at.get(you) : undefined;
  if (me) {
    const w = 3 * cw + 18, h = fs * 1.25 + 8, yr = 15 * sc;
    const up = { l: cl(me.x - w / 2, w), t: me.y - yr - 5 - h, w, h }, dn = { l: up.l, t: me.y + yr + 5, w, h };
    add(free(up) || !free(dn) ? up : dn, { kind: 'you', text: 'You', color: null, up: false, tail: 0, href: '/@' + you });
  }
  const px = phone ? 9 : 12, py = phone ? 5 : 7, maxW = phone ? 150 : 200;
  for (const m of said) {
    const p = at.get(m.who)!, r = rad(m.who) / (nodes.find((n) => n.id === m.who)?.kind === 'human' ? 2 : 1), wf = Math.max(10.5, fs - 2);
    const text = m.text.length > 64 ? m.text.slice(0, 62).trimEnd() + '…' : m.text;
    const tw = text.length * cw, n = Math.ceil(tw / (maxW - 2 * px));
    const w = Math.max(n > 1 ? maxW : tw + 2 * px, (m.who.length + 1) * wf * 0.56 + 2 * px), h = n * fs * 1.25 + wf * 1.25 + 2 * py;
    const up = { l: cl(p.x - w / 2, w), t: p.y - r - 9 - h, w, h }, dn = { l: up.l, t: p.y + r + 9, w, h };
    const b = free(up) ? up : free(dn) ? dn : null;
    if (!b) continue;
    add(b, { kind: 'said', who: '@' + m.who, text, color: m.color, up: b === up, tail: r1(Math.min(w - 22, Math.max(8, p.x - b.l - 5))), href: m.href });
  }
  for (const q of pays.filter((x) => x.flight).slice(0, 3)) {
    const src = input.pays.find((x) => x.id === q.id)!;
    const cv = curve(at.get(src.from)!, at.get(src.to)!, 0.24), f2 = fs - 2, text = q.label + ' · in flight';
    const w = text.length * f2 * 0.55 + 16, hh = f2 * 1.25 + 6, l = cl(cv.mx - w / 2, w);
    const b = [0, -(hh + 4), hh + 4].map((o) => ({ l, t: cv.my - hh / 2 + o, w, h: hh })).find(free);
    if (b) add(b, { kind: 'pay', text, color: q.color, up: false, tail: 0, href: '/pay/' + q.id });
  }
  return { w: W, h: H, nodes, lines, pays, tags, you: me ?? null };
}
