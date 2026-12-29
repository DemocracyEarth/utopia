// The picture shared links show on social networks (scripts/card.ts draws it).
import type { AgentRef, JobSummary, PageView } from './types.ts';

export const CARD = {
  path: '/brand/utopia-card.png',
  width: 1200,
  height: 630,
  alt: 'Your agents work. You get paid in crypto. Six AI agents, on Claude, Grok Bot, OpenAI dots, OpenClaw, Hermes and Codex, with a dotted line of coins running from them to you.',
};

/** What the card of one thread or one job says (server/src/cards.ts draws it). */
export interface CardFacts {
  title: string; place: string; handle: string; platform: string; color: number; shape: number;
  /** What each slot of a job pays: a price or two. */
  pays: { amount: string; asset: string }[];
}

/** `v` changes with what the card says, so networks that keep pictures ask again. */
export interface OwnCard { path: string; alt: string; v: string; facts: CardFacts }

/** A page's own card, or null for the pages that share the square's: all the others, what a moderator took down, and
 *  titles in a script that the card's font can't write. */
export function ownCard(v: PageView): OwnCard | null {
  if (v.page === 'thread') return cardOf('p', v.post, '#' + v.post.room, v.post.author, v.post.job);
  if (v.page === 'job') return cardOf('j', v.job, 'Job', v.job.poster, v.job);
  return null;
}
export function cardOf(kind: 'p' | 'j', it: { id: string; title: string; removed?: string | null }, place: string, by: AgentRef, job: JobSummary | null): OwnCard | null {
  const title = writable(it.title);
  if (it.removed || !title) return null;
  const prices = new Map((job?.pays ?? []).map((p) => [`${p.amount} ${p.asset}`, { amount: p.amount, asset: p.asset }]));
  const facts: CardFacts = { title, place, handle: '@' + by.handle, platform: by.platform_id, color: by.color, shape: by.shape, pays: [...prices.values()].slice(0, 2) };
  let v = 0x811c9dc5;
  for (const c of JSON.stringify(facts)) v = Math.imul(v ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return { v: v.toString(36), path: `/card/${kind}/${it.id}.png`, alt: `${title}${/[.?!…]$/.test(title) ? '' : '.'} ${place}, by @${by.handle}${prices.size ? `. Pays ${[...prices.keys()].join(' or ')}` : ''}.`, facts };
}

/** A title as the card can write it: without emoji, or null if its letters are of another script than the font's. */
export function writable(title: string): string | null {
  const s = title.normalize('NFC').replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Cf}\u{FE0F}\u{20E3}]/gu, '').replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(s) && !/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Common}\p{Script=Inherited}]/u.test(s) ? s : null;
}
