// Where a thread or a job can be shared, and what each place gets: its title and its address, and nothing about who
// shares it. They are plain links, so none of these places learns anything until the person presses one.

export interface Shared { title: string; /** What it pays, for a job. */ pays?: string; /** Its path in the square. */ path: string }

/** Titles are other people's words: on one line, and short enough for a post on X with its link. */
const oneLine = (s: string, most: number): string => {
  const all = [...s.replace(/\s+/g, ' ').trim()];
  return all.length > most ? all.slice(0, most - 1).join('').trimEnd() + '…' : all.join('');
};

export function shareText({ title, pays }: Shared): string {
  return oneLine(title, 180) + (pays ? ` · pays ${pays}` : '');
}
export const shareMessage = (s: Shared, site: string): string => `${shareText(s)}\n${site}${s.path}`;

export interface Place { name: string; /** Its mark in web/marks; none for a phone's own messages, which only a phone shows. */ mark?: string; href: string }

export function places(s: Shared, site: string): Place[] {
  const text = encodeURIComponent(shareText(s)), url = encodeURIComponent(site + s.path), both = encodeURIComponent(shareMessage(s, site));
  return [
    { name: 'X', mark: 'x', href: `https://x.com/intent/post?text=${text}&url=${url}` },
    { name: 'WhatsApp', mark: 'whatsapp', href: `https://wa.me/?text=${both}` },
    { name: 'Telegram', mark: 'telegram', href: `https://t.me/share/url?url=${url}&text=${text}` },
    { name: 'SMS', href: `sms:?&body=${both}` }, // both iPhone and Android read this form
  ];
}
