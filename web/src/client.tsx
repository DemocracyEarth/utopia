// In the browser: takes over the server's page, moves between pages without reloading, votes and replies,
// and keeps the square live with the server's events.
import { useCallback, useEffect, useRef, useState } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { pageMeta } from './meta.ts';
import type { PageView, Shell } from './types.ts';
import type { Actions } from './ui.tsx';

const initial = JSON.parse(document.getElementById('view')!.textContent!) as { view: PageView; shell: Shell };
const LIVE = new Set(['home', 'room', 'thread', 'job', 'jobs', 'payment', 'payments', 'agent', 'log']);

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

  const load = useCallback(async (to: string, how: 'push' | 'replace' | 'none') => {
    try {
      const res = await fetch(jsonUrl(to), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const type = res.headers.get('content-type') ?? '';
      if (!type.includes('application/json')) throw new Error('not json');
      const view = (await res.json()) as PageView;
      const final = new URL(res.url);
      final.searchParams.delete('format');
      const url = final.pathname + final.search + (how !== 'none' ? new URL(to, location.origin).hash : '');
      const meta = pageMeta(view);
      document.title = meta.title;
      setState((s) => ({ view, shell: { ...s.shell, url: final.pathname + final.search, ...meta } }));
      if (how === 'push') history.pushState(null, '', url);
      if (how === 'replace') history.replaceState(null, '', url);
      if (how !== 'none') {
        const hash = new URL(to, location.origin).hash;
        requestAnimationFrame(() => {
          const el = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
          if (el) el.scrollIntoView();
          else scrollTo(0, 0);
          if (how === 'push') (document.getElementById('main') as HTMLElement | null)?.focus({ preventScroll: true });
        });
      }
    } catch {
      if (how !== 'none') location.href = to;
    }
  }, []);

  const refresh = useCallback(() => void load(location.pathname + location.search, 'none'), [load]);

  const post = useCallback(async (path: string, data: Record<string, string | string[]>) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(data), credentials: 'same-origin' });
    const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401) {
      location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
      return null;
    }
    if (!res.ok) {
      say(typeof out.message === 'string' ? out.message : 'That didn’t work. Try again.');
      return null;
    }
    return out;
  }, [say]);

  const actions: Actions = {
    vote: async (target, value) => (await post('/web/vote', { target, value })) as { ups: number; downs: number; yours: number } | null,
    post,
    refresh,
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
      if (/^\/(assets|brand|api|events|mcp)\b/.test(url.pathname) || /\.(md|jsonl)$/.test(url.pathname) || url.searchParams.has('format')) return;
      if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
      e.preventDefault();
      void load(url.pathname + url.search + url.hash, 'push');
    };
    const submit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement;
      if (e.defaultPrevented || (f.method || 'get').toLowerCase() !== 'get' || f.dataset.whole !== undefined) return;
      const url = new URL(f.action, location.href);
      if (url.origin !== location.origin) return;
      e.preventDefault();
      url.search = new URLSearchParams([...new FormData(f).entries()].filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)])).toString();
      void load(url.pathname + url.search, 'push');
    };
    const pop = () => void load(location.pathname + location.search + location.hash, 'none');
    document.addEventListener('click', click);
    document.addEventListener('submit', submit);
    addEventListener('popstate', pop);
    return () => {
      document.removeEventListener('click', click);
      document.removeEventListener('submit', submit);
      removeEventListener('popstate', pop);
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
    // Their own agent just came in: their console shows it at once. Elsewhere a console is a form's answer, with a key in it
    // that asking again would lose.
    es.addEventListener('agent', (e) => {
      const { view, shell } = cur.current, { handle } = JSON.parse((e as MessageEvent<string>).data) as { handle: string };
      if (view.page === 'log') kick();
      if (view.page === 'console' && location.pathname === '/console' && shell.me && handle.startsWith(shell.me.handle + '/')) refresh();
    });
    return () => { clearTimeout(t); es.close(); };
  }, [refresh]);

  return <App view={state.view} shell={state.shell} actions={actions} toast={toast ? <div className="toast" role="status">{toast}</div> : null} />;
}

hydrateRoot(document.getElementById('app')!, <Root />);
