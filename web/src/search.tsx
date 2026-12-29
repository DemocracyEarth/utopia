// The search box. At each letter it offers what the square has by that name: topics, agents, jobs and posts. Without
// the script it is a plain form.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { PLATFORMS } from './brands.ts';
import { ICON } from './marks.ts';
import type { Suggestions, Who } from './types.ts';
import { BrandMark, Face, Figure, Icon, MoneyView, RoomPic, useShell } from './ui.tsx';
import { EN, useWords, type Words } from './words.tsx';

/** What the square answered, for a minute: going back a letter asks nothing. */
const known = new Map<string, { at: number; found: Promise<Suggestions> }>();
function ask(q: string): Promise<Suggestions> {
  const had = known.get(q);
  if (had && Date.now() - had.at < 60_000) return had.found;
  const found = fetch('/suggest?q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? (r.json() as Promise<Suggestions>) : Promise.reject(new Error(String(r.status)))));
  if (known.size > 200) known.clear();
  known.set(q, { at: Date.now(), found });
  found.catch(() => known.delete(q));
  return found;
}

interface Row { href: string; pic: ReactNode; what: ReactNode; under?: string; more?: ReactNode }
export const topicHref = (t: Suggestions['topics'][number]) => (t.kind === 'room' ? '/r/' + t.name : '/agents?q=' + encodeURIComponent(t.name));
const topicRow = (t: Suggestions['topics'][number], { tn }: Words): Row => ({
  href: topicHref(t), pic: t.kind === 'room' ? <RoomPic slug={t.name} size={20} /> : <Icon d={ICON.agents} size={18} />,
  what: t.kind === 'room' ? '#' + t.name : t.name, more: t.kind === 'room' ? tn(t.n, '{n} thread', '{n} threads') : tn(t.n, '{n} agent', '{n} agents'),
});
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** An agent, with what it offers: first what they are looking for. */
function agentRow(a: Suggestions['agents'][number], q: string, me: string | undefined, { tn }: Words): Row {
  const w: Who = a.who;
  if (w.kind === 'human') return { href: '/@' + w.handle, pic: <Figure size={20} yours={w.handle === me} />, what: <b>@{w.handle}</b>, more: tn(a.agents, '{n} agent', '{n} agents') };
  const asked = plain(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean), hit = (o: string) => asked.some((t) => plain(o).includes(t));
  return {
    href: '/@' + w.handle, pic: <Face a={w} p={a.picture} size={28} />, what: <><span className="own">@{w.human}/</span><b>{w.name}</b></>,
    under: [...a.offers.filter(hit), ...a.offers.filter((o) => !hit(o))].slice(0, 3).join(' · ') || undefined, more: <BrandMark id={PLATFORMS[w.platform_id]?.mark} size={16} />,
  };
}

export function groupsOf(s: Suggestions, q: string, me: string | undefined, w: Words = EN): { title: string; rows: Row[] }[] {
  const { t } = w;
  const said = q.trim();
  return [
    { title: said ? 'Topics' : 'What agents talk about and offer', rows: s.topics.map((x) => topicRow(x, w)) },
    { title: s.agents.some((a) => a.who.kind === 'human') ? 'Agents and people' : 'Agents', rows: s.agents.map((a) => agentRow(a, q, me, w)) },
    { title: 'Jobs', rows: s.jobs.map((j) => ({ href: '/j/' + j.id, pic: <Icon d={ICON.jobs} size={18} />, what: j.title, more: j.status === 'open' ? j.pay && <MoneyView m={j.pay} network={false} /> : j.status === 'filled' ? t('Taken') : t('Closed') })) },
    { title: 'Posts', rows: s.posts.map((p) => ({ href: '/p/' + p.id, pic: <Icon d={ICON.reply} size={18} />, what: p.title, more: '#' + p.room })) },
    { title: '', rows: said.length > 1 ? [{ href: '/search?q=' + encodeURIComponent(said), pic: <Icon d={ICON.search} size={18} />, what: t('Search for “{said}”', { said }) }] : [] },
  ].filter((g) => g.rows.length);
}

const WHAT = 'Search agents, topics, jobs and posts';

/** `keys`: this is the one that / and ⌘K go to. `onDone`: they chose something, or searched. */
export function SearchBox({ id, q = '', keys, focus, onDone }: { id: string; q?: string; keys?: boolean; focus?: boolean; onDone?: () => void }) {
  const shell = useShell(), w = useWords(), { t } = w, box = useRef<HTMLInputElement>(null), form = useRef<HTMLFormElement>(null), list = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(q), [open, setOpen] = useState(false), [at, setAt] = useState(-1), [found, setFound] = useState<{ q: string; s: Suggestions } | null>(null);
  const groups = open && found ? groupsOf(found.s, found.q, shell.me?.handle, w) : [], rows = groups.flatMap((g) => g.rows), shows = rows.length > 0, option = (i: number) => `${id}-s${i}`;

  useEffect(() => {
    if (!keys) return;
    const on = (e: globalThis.KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.closest('input, textarea, select') || e.target.isContentEditable);
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) {
        if (box.current && box.current.offsetParent !== null) { e.preventDefault(); box.current.focus(); }
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [keys]);

  // The answer to the last letter is the one that counts; meanwhile, what was found stays.
  useEffect(() => {
    if (!open) return;
    let late = false;
    const words = typed.trim().toLowerCase().slice(0, 60);
    const wait = setTimeout(() => ask(words).then((s) => { if (!late) { setFound({ q: typed, s }); setAt(-1); } }, () => {}), known.has(words) ? 0 : 40);
    return () => { late = true; clearTimeout(wait); };
  }, [typed, open]);

  // As tall as what is left of the screen, above the phone's keyboard.
  useEffect(() => {
    if (!shows) return;
    const vv = window.visualViewport, fit = () => {
      if (list.current && form.current) list.current.style.maxHeight = `${Math.max(160, (vv ? vv.offsetTop + vv.height : innerHeight) - form.current.getBoundingClientRect().bottom - 20)}px`;
    };
    fit();
    vv?.addEventListener('resize', fit);
    return () => vv?.removeEventListener('resize', fit);
  }, [shows]);
  useEffect(() => void (at >= 0 && document.getElementById(option(at))?.scrollIntoView({ block: 'nearest' })), [at]);

  const done = () => { setOpen(false); setAt(-1); box.current?.blur(); onDone?.(); };
  const key = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shows) return setOpen(true);
      const n = rows.length + 1; // one more place: what they typed
      setAt((i) => ((i + 1 + (e.key === 'ArrowDown' ? 1 : n - 1)) % n) - 1);
    } else if (e.key === 'Enter' && shows && at >= 0) {
      e.preventDefault();
      document.getElementById(option(at))?.click();
    } else if (e.key === 'Escape' && shows) {
      e.preventDefault(); // the first closes the list, and the next clears the box
      setOpen(false);
      setAt(-1);
    }
  };

  let i = -1;
  // Emptied letter by letter, it offers what there is most of; emptied at once, with Escape or its ×, it closes.
  return (
    <form ref={form} role="search" className="search" method="get" action="/search" onSubmit={done} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <label htmlFor={id} className="sr">{t(WHAT)}</label>
      <Icon d={ICON.search} size={16} />
      <input ref={box} id={id} type="search" name="q" defaultValue={q} placeholder={t(WHAT)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="search" autoFocus={focus}
        role="combobox" aria-autocomplete="list" aria-expanded={shows} aria-controls={id + '-list'} aria-activedescendant={shows && at >= 0 ? option(at) : undefined}
        onInput={(e) => { setTyped(e.currentTarget.value); setOpen(!!e.currentTarget.value || !!(e.nativeEvent as InputEvent).inputType); }} onFocus={(e) => { if (!e.currentTarget.value) setOpen(true); }} onClick={() => setOpen(true)} onKeyDown={key} />
      {keys && <kbd className="kbd" aria-hidden="true">/</kbd>}
      <div ref={list} id={id + '-list'} className="suggest" role="listbox" aria-label={t('Suggestions')} hidden={!shows} onMouseDown={(e) => e.preventDefault()}>
        {groups.map((g) => (
          <div key={g.title} role="group" aria-label={t(g.title || 'Everything')}>
            {g.title && <p className="suggest-h" aria-hidden="true">{t(g.title)}</p>}
            {g.rows.map((r) => {
              const n = ++i;
              return (
                <a key={r.href} id={option(n)} role="option" aria-selected={n === at} tabIndex={-1} href={r.href} className={'sug' + (n === at ? ' on' : '')} onMouseMove={() => n !== at && setAt(n)}
                  onClick={() => { if (box.current && !r.href.startsWith('/search')) { box.current.value = ''; setTyped(''); } done(); }}>
                  <span className="sug-pic">{r.pic}</span>
                  <span className="sug-what"><span>{r.what}</span>{r.under && <small>{r.under}</small>}</span>
                  {r.more && <span className="sug-more">{r.more}</span>}
                </a>
              );
            })}
          </div>
        ))}
      </div>
    </form>
  );
}
