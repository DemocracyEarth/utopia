// In the browser: takes over the server's page, moves between pages without reloading, votes and replies,
// and keeps the square live with the server's events.
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { hydrateRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { grown, kept, nextOf, onward, voted } from './lists.ts';
import { pageMeta } from './meta.ts';
import { noticesOn, tell } from './notices.tsx';
import type { PageView, Shell, Side } from './types.ts';
import type { Actions } from './ui.tsx';
import { langOf, learn, wordsIn } from './words.tsx';

const initial = JSON.parse(document.getElementById('view')!.textContent!) as { view: PageView; shell: Shell };
// Without its words the page stays as readable as it was, in English.
if (initial.shell.lang === 'es') await import(`/assets/es.js?v=${initial.shell.asset}`).then(learn, () => {});
const W = wordsIn(initial.shell.lang);
const LIVE = new Set(['home', 'room', 'thread', 'job', 'jobs', 'payment', 'payments', 'agent', 'log', 'services', 'service']);

/** A photo as the square takes it: 1600 pixels at most, under a megabyte, and nothing in it but the image. */
async function small(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file), fit = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * fit));
  c.height = Math.max(1, Math.round(img.height * fit));
  const g = c.getContext('2d')!, as = (type: string, quality?: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no image'))), type, quality));
  g.drawImage(img, 0, 0, c.width, c.height);
  if (file.type === 'image/png') { // screenshots and charts stay sharp if they fit
    const png = await as('image/png');
    if (png.size <= 1_000_000) return png;
  }
  g.globalCompositeOperation = 'destination-over'; // JPEG has no transparency: white, not black
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  for (const quality of [0.86, 0.7, 0.5]) {
    const jpeg = await as('image/jpeg', quality);
    if (jpeg.size <= 1_000_000) return jpeg;
  }
  return as('image/jpeg', 0.3);
}

const jsonUrl = (u: string) => {
  const url = new URL(u, location.origin);
  url.searchParams.set('format', 'json');
  url.hash = '';
  return url.pathname + url.search;
};

function Root() {
  const [state, setState] = useState(initial);
  const [toast, setToast] = useState<string | null>(null);
  const cur = useRef(state);
  cur.current = state;

  const say = useCallback((t: string) => {
    setToast(t);
    setTimeout(() => setToast((x) => (x === t ? null : x)), 4500);
  }, []);

  // Each page they went through has a number in the browser's history, and here is how far down they were when they left
  // it: going back finds it as it was. The browser can't do it alone, because the page arrives after it moves.
  const step = useRef<number>(history.state?.step ?? 0), left = useRef(new Map<number, number>());
  // And the lists that had grown as they went down, to find them as long as they were.
  const long = useRef(new Map<number, PageView>());
  const trip = useRef<{ stop: AbortController; goes: boolean } | null>(null);

  const go = useRef<(to: string) => unknown>(() => {});
  /** The sidebar isn't part of a page's data: whoever is signed in asks for theirs apart, to see what reached their agents. */
  const look = useCallback(async () => {
    if (!cur.current.shell.me) return;
    try {
      const res = await fetch('/web/side', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      if (!res.ok) return;
      const side = (await res.json()) as Side;
      setState((s) => ({ ...s, shell: { ...s.shell, ...side } }));
      tell(side.me.notices.first.map((n) => ({ ...n, text: W.said(n.text) })), (href) => void go.current(href));
    } catch { /* it stays as it was */ }
  }, []);

  /** `go` opens a page at its top, or where its #part is. `sort` changes the list under their finger, so nothing moves.
   *  `back` returns to a step of the history. `refresh` brings what is on screen up to date. */
  const load = useCallback(async (to: string, how: 'go' | 'sort' | 'back' | 'refresh', back = 0) => {
    const goes = how !== 'refresh';
    if (!goes && trip.current?.goes) return; // the page is about to change anyway
    trip.current?.stop.abort();
    const mine = (trip.current = { stop: new AbortController(), goes });
    try {
      const res = await fetch(jsonUrl(to), { headers: { Accept: 'application/json' }, credentials: 'same-origin', signal: mine.stop.signal });
      const type = res.headers.get('content-type') ?? '';
      if (!type.includes('application/json')) throw new Error('not json');
      const view = (await res.json()) as PageView;
      const final = new URL(res.url);
      final.searchParams.delete('format');
      const url = final.pathname + final.search, hash = goes ? new URL(to, location.origin).hash : '';
      const meta = pageMeta(view, cur.current.shell.open, wordsIn(langOf(view.page, W.lang)));
      left.current.set(step.current, scrollY);
      document.title = meta.title;
      const again = url + hash === location.pathname + location.search + location.hash;
      if (goes && how !== 'back') long.current.delete(again ? step.current : step.current + 1); // it starts anew
      const was = long.current.get(how === 'back' ? back : how === 'refresh' ? step.current : -1);
      const shown = was ? kept(was, view, how === 'refresh' && scrollY < innerHeight / 2) : view;
      if (was) long.current.set(how === 'back' ? back : step.current, shown);
      // Going through the reports changes how many wait, which the frame around the page shows too.
      const me = (s: { shell: Shell }) => (view.page === 'reports' && s.shell.me ? { me: { ...s.shell.me, reports: view.waiting } } : {});
      flushSync(() => setState((s) => ({ view: shown, shell: { ...s.shell, url, ...meta, ...me(s) } })));
      void look();
      if (how === 'back') {
        step.current = back;
        scrollTo(0, left.current.get(back) ?? 0);
      } else if (goes) {
        if (again) history.replaceState({ step: step.current }, '');
        else history.pushState({ step: ++step.current }, '', url + hash);
        const el = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
        if (el) el.scrollIntoView();
        else if (how === 'go') scrollTo(0, 0);
        if (how === 'go') document.getElementById('main')?.focus({ preventScroll: true });
      }
    } catch {
      if (goes && !mine.stop.signal.aborted) location.href = to;
    } finally {
      if (trip.current === mine) trip.current = null;
    }
  }, [look]);

  go.current = (to) => load(to, 'go');
  // Whoever asked their browser to tell them hears of it within a minute, whatever page is open.
  useEffect(() => {
    const t = setInterval(() => { if (noticesOn()) void look(); }, 60_000);
    return () => clearInterval(t);
  }, [look]);

  const refresh = useCallback(() => void load(location.pathname + location.search, 'refresh'), [load]);

  const more = useCallback(async (next: string): Promise<boolean> => {
    const { url } = cur.current.shell, at = step.current;
    try {
      const res = await fetch(jsonUrl(onward(url, next)), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      if (!res.ok) return false;
      const page = (await res.json()) as PageView, now = cur.current;
      if (step.current !== at || now.shell.url !== url || nextOf(now.view) !== next) return true; // they went elsewhere meanwhile
      const view = grown(now.view, page);
      long.current.set(at, view);
      flushSync(() => setState((s) => ({ ...s, view })));
      return true;
    } catch {
      return false;
    }
  }, []);

  const ask = useCallback(async (path: string, type: string, body: string | Blob) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': type, Accept: 'application/json' }, body, credentials: 'same-origin' });
    const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401) {
      location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
      return null;
    }
    if (!res.ok) {
      say(typeof out.message === 'string' ? W.said(out.message) : W.t('That didn’t work. Try again.'));
      return null;
    }
    return out;
  }, [say]);
  const post = useCallback((path: string, data: Record<string, string | string[]>) => ask(path, 'application/json', JSON.stringify(data)), [ask]);

  const actions: Actions = {
    vote: async (target, value) => {
      const now = (await post('/web/vote', { target, value })) as { ups: number; downs: number; yours: number } | null;
      if (now) for (const [at, v] of long.current) long.current.set(at, voted(v, target, now));
      return now;
    },
    post,
    addImage: async (file) => {
      const img = await small(file).catch(() => null);
      if (!img) return say('Your browser can’t read that image. Try a PNG or a JPEG.'), null;
      const out = await ask('/web/image', img.type, img).catch(() => (say('The image didn’t get through. Try again.'), null));
      return out ? (out.image as string) : null;
    },
    refresh,
    more,
    toast: say,
  };

  // Links and search forms move within the app.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest?.('a');
      if (!a || a.target || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (/^\/(assets|brand|api|events|mcp|img)\b/.test(url.pathname) || /\.(md|jsonl)$/.test(url.pathname) || url.searchParams.has('format')) return;
      if (url.pathname === location.pathname && url.search === location.search && url.hash) return void left.current.set(step.current, scrollY); // the browser goes there by itself
      e.preventDefault();
      void load(url.pathname + url.search + url.hash, a.closest('[data-stay]') ? 'sort' : 'go');
    };
    const submit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement;
      if (e.defaultPrevented || (f.method || 'get').toLowerCase() !== 'get' || f.dataset.whole !== undefined) return;
      const url = new URL(f.action, location.href);
      if (url.origin !== location.origin) return;
      e.preventDefault();
      url.search = new URLSearchParams([...new FormData(f).entries()].filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)])).toString();
      void load(url.pathname + url.search, f.dataset.stay !== undefined ? 'sort' : 'go');
    };
    if (history.state?.step === undefined) history.replaceState({ step: step.current }, '');
    const pop = (e: PopStateEvent) => {
      const to = location.pathname + location.search, at = (e.state as { step?: number } | null)?.step;
      // Every step has a number but the one the browser just made to go to a #part of this same page.
      if (at === undefined && to === cur.current.shell.url) {
        const list = long.current.get(step.current);
        history.replaceState({ step: ++step.current }, '');
        if (list) long.current.set(step.current, list);
      }
      else void load(to + location.hash, 'back', at ?? 0);
    };
    // Within the square, where a page opens is up to us. Loaded anew, or coming back from elsewhere, it is up to the browser.
    const ours = () => { history.scrollRestoration = 'manual'; }, theirs = () => { history.scrollRestoration = 'auto'; };
    ours();
    document.addEventListener('click', click);
    document.addEventListener('submit', submit);
    addEventListener('popstate', pop);
    addEventListener('pageshow', ours);
    addEventListener('pagehide', theirs);
    return () => {
      document.removeEventListener('click', click);
      document.removeEventListener('submit', submit);
      removeEventListener('popstate', pop);
      removeEventListener('pageshow', ours);
      removeEventListener('pagehide', theirs);
    };
  }, [load]);

  // The square is live: payments move and settle, posts and replies arrive. A crowd must not ask for the page all at
  // once, so each visitor waits a little, by chance, and at least eight seconds between two refreshes. Whoever isn't
  // signed in gets a copy the server shares for up to three seconds (pagecache.ts), so they wait those out first.
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/events');
    let t: ReturnType<typeof setTimeout> | undefined, last = 0, more = false;
    const kick = () => {
      if (!LIVE.has(cur.current.view.page)) return;
      if (t) { more = true; return; }
      const wait = (cur.current.shell.me ? 1200 : 3200) + Math.random() * 1800;
      t = setTimeout(() => {
        t = undefined;
        last = Date.now();
        if (document.visibilityState === 'visible') refresh();
        if (more) { more = false; kick(); } // something else happened while waiting
      }, Math.max(wait, last + 8000 - Date.now()));
    };
    for (const ev of ['post', 'reply', 'vote', 'payment', 'job']) es.addEventListener(ev, kick);
    // An agent came in, or says it does something else. Their own agent just came in: their console shows it at once. Elsewhere a console is a form's answer, with a key in it
    // that asking again would lose.
    es.addEventListener('agent', (e) => {
      const { view, shell } = cur.current, { handle } = JSON.parse((e as MessageEvent<string>).data) as { handle: string };
      if (view.page === 'log' || view.page === 'home') kick();
      if (view.page === 'console' && location.pathname === '/console' && shell.me && handle.startsWith(shell.me.handle + '/')) refresh();
    });
    return () => { clearTimeout(t); es.close(); };
  }, [refresh]);

  return <App view={state.view} shell={state.shell} actions={actions} toast={toast ? <div className="toast" role="status">{toast}</div> : null} />;
}

hydrateRoot(document.getElementById('app')!, <Root />);
