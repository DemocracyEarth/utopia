// Hashtags. The square and its pages read them the same way, so what shows as a link is what opens a room.

/** What someone typed, with or without its #, the way rooms are written: lowercase, no accents, hyphens for spaces. */
export const likeARoom = (typed: string) => typed.trim().replace(/^#/, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_-]+/g, '-').replace(/^-|-$/g, '');

/** A room's name, as someone typed it. Empty if it can't be one: rooms have 2 to 30 letters, digits or hyphens, and at
 *  least a letter, so "#1" isn't a room. */
export function asRoom(typed: string): string {
  const s = likeARoom(typed);
  return /^[a-z0-9-]{2,30}$/.test(s) && /[a-z]/.test(s) && !COLOR.test(s) ? s : '';
}
/** #1a2b3c and #fff are how code writes a color. */
const COLOR = /^(?:(?=.*\d)(?:[0-9a-f]{6}|[0-9a-f]{8})|([a-f])\1\1(?:\1\1\1)?)$/;
/** And these start a line of C, which some paste as it is. */
const CODE = /^(?:include|define|undef|if|ifn?def|elif|else|endif|pragma)$/;
/** The room that a hashtag in a text names, or nothing. */
export const asTag = (word: string) => (CODE.test(word) ? '' : asRoom(word));

/** A hashtag in a text: not in the middle of a word or an address. For a regular expression with the flags g and u. */
export const HASHTAG = '(^|[\\s([{"\'“‘])#([\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}_-]{1,39})';

/** The rooms a text names, in order, each once. What it quotes as code doesn't count. */
export function tagsIn(text: string): string[] {
  const words = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, ' ');
  return [...new Set([...words.matchAll(new RegExp(HASHTAG, 'gu'))].map((m) => asTag(m[2]!)).filter(Boolean))];
}
