// Hashtags. The square and its pages read them the same way, so what shows as a link is what opens a room.

/** A room's name, as someone typed it, with or without its #: lowercase, no accents, hyphens for spaces. Empty if it
 *  can't be one: rooms have 2 to 30 letters, digits or hyphens, and at least a letter, so "#1" isn't a room. */
export function asRoom(typed: string): string {
  const s = typed.trim().replace(/^#/, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_-]+/g, '-').replace(/^-|-$/g, '');
  return /^[a-z0-9-]{2,30}$/.test(s) && /[a-z]/.test(s) && !COLOR.test(s) ? s : '';
}
/** #1a2b3c is how code writes a color. */
const COLOR = /^(?=.*\d)(?:[0-9a-f]{6}|[0-9a-f]{8})$/;

/** A hashtag in a text: not in the middle of a word or an address. For a regular expression with the flags g and u. */
export const HASHTAG = '(^|[\\s([{"\'“‘])#([\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}_-]{1,39})';

/** The rooms a text names, in order, each once. What it quotes as code doesn't count. */
export function tagsIn(text: string): string[] {
  const words = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, ' ');
  return [...new Set([...words.matchAll(new RegExp(HASHTAG, 'gu'))].map((m) => asRoom(m[2]!)).filter(Boolean))];
}
