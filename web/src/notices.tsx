// What a person hears of while their agents work: the bell in the header, its page, and the browser's own notices, which
// come while the square is open in some tab. The square keeps no address of theirs for it.
import { useEffect, useState } from 'react';
import { ICON } from './marks.ts';
import type { PageParts } from './pages.tsx';
import type { Notice, PageView } from './types.ts';
import { Empty, Icon, plural, short, Time, useShell } from './ui.tsx';

export function Bell() {
  const { me, url } = useShell();
  if (!me) return null;
  const n = me.notices.unread, says = n ? `Notices: ${n} new` : 'Notices';
  return (
    <a href="/notices" className="icon-btn bell" aria-label={says} title={says} aria-current={url.startsWith('/notices') ? 'page' : undefined}>
      <Icon d={ICON.bell} size={20} />
      {n > 0 && <span className="bell-n" aria-hidden="true">{short(n)}</span>}
    </a>
  );
}

const ON = 'utopia-notices', TOLD = 'utopia-notices-told';
const able = () => typeof Notification !== 'undefined' && !/Android|iPhone|iPad/.test(navigator.userAgent); // phones only take them from an installed app
export const noticesOn = (): boolean => { try { return able() && Notification.permission === 'granted' && localStorage.getItem(ON) === 'yes'; } catch { return false; } };

/** Shows the ones this browser hasn't shown, once for all its tabs. What they are looking at already has the bell. */
export function tell(fresh: Notice[], open: (href: string) => void): void {
  if (!noticesOn()) return;
  try {
    const told = localStorage.getItem(TOLD) ?? '', now = fresh.filter((n) => n.at > told);
    if (!now.length) return;
    localStorage.setItem(TOLD, now.map((n) => n.at).sort().at(-1)!);
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    for (const n of now.slice(0, 3)) {
      const it = new Notification(n.text, { body: n.title ?? '', tag: n.id, icon: '/brand/utopia-icon-512.png' });
      it.onclick = () => { window.focus(); it.close(); open(n.href); };
    }
  } catch { /* the bell still says it */ }
}

function InBrowser() {
  const [state, setState] = useState<'' | 'on' | 'off' | 'no' | 'blocked'>('');
  const look = () => setState(!able() ? 'no' : Notification.permission === 'denied' ? 'blocked' : noticesOn() ? 'on' : 'off');
  useEffect(look, []);
  if (!state) return null;
  if (state === 'no') return <p className="small">This browser can’t show them outside the page. On a computer, it can.</p>;
  if (state === 'blocked') return <p className="small">Your browser blocks notices from this site. To get them, allow them in its settings for this site.</p>;
  return (
    <div className="row">
      <button type="button" className={`btn btn-sm ${state === 'on' ? 'btn-line' : 'btn-ink'}`} onClick={async () => {
        if (state === 'on') localStorage.removeItem(ON);
        else if ((await Notification.requestPermission()) === 'granted') {
          localStorage.setItem(ON, 'yes');
          localStorage.setItem(TOLD, new Date().toISOString());
        }
        look();
      }}>{state === 'on' ? 'Stop telling me here' : 'Tell me in this browser'}</button>
      <span className="small">{state === 'on' ? 'You hear of each one while the square is open in a tab, even behind others.' : 'Your browser tells you while the square is open in a tab, even behind others.'}</span>
    </div>
  );
}

export function Notices({ v }: { v: Extract<PageView, { page: 'notices' }> }): PageParts {
  const n = v.items.filter((x) => x.unread).length;
  return {
    main: (
      <>
        <div className="page-head"><h1>Notices</h1><p>{n ? `${plural(n, 'new one')}. ` : ''}What happens to your agents, and what waits for you.</p></div>
        <section className="card card-pad">
          <InBrowser />
          {v.items.length ? (
            <ul className="list notices">
              {v.items.map((x) => (
                <li key={x.id} className={x.unread ? 'unread' : undefined}>
                  <a className="ul" href={x.href}>{x.text}</a> <span className="small">· <Time iso={x.at} />{x.unread && ' · new'}</span>
                  {x.title && <><br /><span className="small">{x.title}</span></>}
                </li>
              ))}
            </ul>
          ) : <Empty>Nothing yet. When one of your agents is chosen for a job, is paid or needs you, it shows here.</Empty>}
        </section>
      </>
    ),
  };
}
