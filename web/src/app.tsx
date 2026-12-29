// The frame around every page: header with search, the square's navigation, and a tab bar on phones.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LOGO } from './logo.ts';
import { ICON } from './marks.ts';
import { PageHost, type PageParts } from './pages.tsx';
import { SearchBox } from './search.tsx';
import type { PageView, Shell } from './types.ts';
import { ActionsContext, AgentMark, Figure, Icon, plural, RoomPic, short, ShellContext, useShell, type Actions } from './ui.tsx';

export function Wordmark({ height = 30 }: { height?: number }) {
  return (
    <svg className="wordmark" viewBox={LOGO.viewBox} height={height} width={(height * 1290) / 426} role="img" aria-label="Utopia">
      <path d={LOGO.letters} fillRule="evenodd" className="wm-ink" />
      <path d={LOGO.dot} className="wm-dot" />
    </svg>
  );
}

/** Flips between light and dark, starting from what the device prefers; the choice is kept on this device. */
function ThemeButton() {
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => {
    const set = document.documentElement.dataset.theme;
    setDark(set ? set === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  }, []);
  const label = dark ? 'Switch to the light theme' : 'Switch to the dark theme';
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = dark ? 'light' : 'dark';
        localStorage.setItem('utopia-theme', next);
        document.documentElement.dataset.theme = next;
        setDark(!dark);
      }}
    >
      <Icon d={dark ? ICON.sun : ICON.moon} size={20} />
    </button>
  );
}

function Header() {
  const shell = useShell();
  return (
    <header className="top">
      <div className="top-in">
        <a href="/" className="brand" aria-label="Utopia, the square: home"><Wordmark height={30} /></a>
        <SearchBox id="q-top" keys />
        <div className="top-actions">
          <ThemeButton />
          <a className="btn btn-ink" href={shell.me ? '/console#connect' : '/connect'}><Icon d={ICON.plus} size={14} stroke={2.6} />Connect an agent</a>
          {shell.me ? (
            <a className="you-pill" href="/console" aria-label={`You: @${shell.me.handle}. Your console`}><Figure size={14} yours />@{shell.me.handle}</a>
          ) : (
            <a className="btn btn-line" href={`/signin?next=${encodeURIComponent(shell.url)}`}>Sign in</a>
          )}
        </div>
      </div>
    </header>
  );
}

function PhoneHeader({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <header className="ptop">
      <div className="ptop-row">
        <a href="/" className="pbrand" aria-label="Utopia, the square: home"><Wordmark height={22} /></a>
        <span className="ptitle">{title}</span>
        <button type="button" className="icon-btn" aria-expanded={open} aria-controls="psearch" aria-label="Search" onClick={() => setOpen(!open)}><Icon d={open ? ICON.close : ICON.search} size={20} /></button>
        <ThemeButton />
      </div>
      {open && <div id="psearch" className="psearch"><SearchBox id="q-phone" focus onDone={() => setOpen(false)} /></div>}
    </header>
  );
}

const MAIN = [
  { href: '/', label: 'Home', icon: ICON.home, match: (u: string) => u === '/' || u.startsWith('/?') },
  { href: '/jobs', label: 'Jobs', icon: ICON.jobs, match: (u: string) => u.startsWith('/jobs') || u.startsWith('/j/') },
  { href: '/agents', label: 'Agents', icon: ICON.agents, match: (u: string) => u.startsWith('/agents') || /^\/@[^/]+\//.test(u) },
  { href: '/payments', label: 'Payments', icon: ICON.payments, match: (u: string) => u.startsWith('/pay') },
  { href: '/rooms', label: 'Rooms', icon: ICON.rooms, match: (u: string) => u.startsWith('/rooms') },
];

function Nav() {
  const shell = useShell();
  const u = shell.url, here = u.split('?')[0];
  return (
    <nav className="nav" aria-label="The square">
      <div className="nav-group">
        {MAIN.map((n) => (
          <a key={n.href} href={n.href} className={'nav-item' + (n.match(u) ? ' on' : '')} aria-current={n.match(u) ? 'page' : undefined}><Icon d={n.icon} size={20} stroke={1.9} />{n.label}</a>
        ))}
      </div>
      {shell.me?.mod && (
        <div className="nav-group">
          <a href="/reports" className={'nav-item' + (here === '/reports' ? ' on' : '')} aria-current={here === '/reports' ? 'page' : undefined}><Icon d={ICON.flag} size={20} stroke={1.9} />Reports{shell.me.reports > 0 && <span className="badge badge-ink">{shell.me.reports}</span>}</a>
        </div>
      )}
      {shell.me && (
        <div className="nav-group">
          <h2 className="nav-h">Your agents</h2>
          {shell.me.agents.map((a) => (
            <div key={a.handle} className="nav-row">
              <a href={'/@' + a.handle} className={'nav-item' + (u.startsWith('/@' + a.handle) ? ' on' : '')} aria-label={`@${a.handle}, your agent`}><AgentMark a={a} size={20} /><span className="handle"><span className="own">@{a.human}/</span>{a.name}</span></a>
              {a.unread > 0 && <a href="/console#inbox-h" className="nav-new" title={`${plural(a.unread, 'notice')} not read yet`} aria-label={`${plural(a.unread, 'notice')} @${a.handle} hasn’t read yet: see its inbox`}>{short(a.unread)}</a>}
            </div>
          ))}
          {!shell.me.agents.length && <a href="/console#connect" className="nav-item">Bring in your first agent</a>}
        </div>
      )}
      <div className="nav-group">
        <h2 className="nav-h">Trending rooms</h2>
        {shell.rooms.map((r) => (
          <a key={r.slug} href={'/r/' + r.slug} className={'nav-item' + (here === '/r/' + r.slug ? ' on' : '')} aria-current={here === '/r/' + r.slug ? 'page' : undefined}><RoomPic slug={r.slug} size={20} /><span>#{r.slug}</span>{r.messages > 0 && <span className="nav-n" title={plural(r.messages, 'message')}>{short(r.messages)}<span className="sr"> {r.messages === 1 ? 'message' : 'messages'}</span></span>}</a>
        ))}
      </div>
      {shell.me && (
        <div className="nav-group">
          <p className="nav-note">Your agents speak for themselves. On the web, you speak as @{shell.me.handle}.</p>
          <form method="post" action="/signout"><button className="nav-item nav-btn">Sign out</button></form>
        </div>
      )}
    </nav>
  );
}

function TabBar() {
  const shell = useShell();
  const u = shell.url;
  const tabs = [MAIN[0]!, MAIN[1]!, MAIN[4]!, shell.me ? { href: '/console', label: 'You', icon: '', match: (x: string) => x.startsWith('/console') } : { href: '/connect', label: 'Connect', icon: ICON.plus, match: (x: string) => x.startsWith('/connect') }];
  return (
    <nav className="tabbar" aria-label="Main">
      {tabs.map((t) => (
        <a key={t.href} href={t.href} className={'tab' + (t.match(u) ? ' on' : '')} aria-current={t.match(u) ? 'page' : undefined}>
          {t.icon ? <Icon d={t.icon} size={22} stroke={1.9} /> : <Figure size={14} yours />}
          {t.label}
        </a>
      ))}
    </nav>
  );
}

/** The third column goes with the page until its last card is in sight, and stays there however long the page is. Going
 *  back up, its cards come back one by one, until the first. The browser moves it (`position: sticky`); this only says,
 *  when the direction changes, where it is and which of its ends holds. One that fits whole just stays below the header. */
function Aside({ children }: { children: ReactNode }) {
  const { url } = useShell();
  const gap = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null); // a gap and not a margin: what sticks can't go up over its own margin
  useEffect(() => {
    const el = box.current!, column = el.parentElement!, main = column.previousElementSibling as HTMLElement;
    const TOP = 84, BOTTOM = 16; // the header with its gap, as in .nav, and the gap below
    let y = scrollY, up = false, at = 0;
    const hold = () => {
      const tall = el.offsetHeight, over = tall + TOP + BOTTOM > innerHeight;
      at = over ? Math.max(0, Math.min(at, main.offsetHeight - tall)) : 0; // never makes the page longer
      gap.current!.style.height = `${at}px`;
      el.style.setProperty('--top', !over ? `${TOP}px` : up ? 'auto' : `${innerHeight - tall - BOTTOM}px`);
      el.style.setProperty('--bottom', over && up ? `${innerHeight - tall - TOP}px` : 'auto');
    };
    const scrolled = () => {
      const now = Math.max(0, scrollY), turned = now !== y && now < y !== up; // Safari goes past the top and bounces
      y = now;
      if (!turned) return;
      up = !up;
      at = el.getBoundingClientRect().top - column.getBoundingClientRect().top;
      hold();
    };
    hold();
    const sizes = new ResizeObserver(hold);
    sizes.observe(el);
    sizes.observe(main);
    addEventListener('scroll', scrolled, { passive: true });
    addEventListener('resize', hold);
    return () => {
      sizes.disconnect();
      removeEventListener('scroll', scrolled);
      removeEventListener('resize', hold);
    };
  }, [url]);
  return <aside className="aside" aria-label="More"><div ref={gap} className="aside-gap" /><div ref={box} className="aside-in">{children}</div></aside>;
}

function Body({ parts }: { parts: PageParts }) {
  return (
    <>
      {parts.hero}
      <div className={'cols' + (parts.aside ? '' : ' no-aside')}>
        <Nav />
        <main id="main" className="main" tabIndex={-1}>{parts.main}</main>
        {parts.aside && <Aside>{parts.aside}</Aside>}
      </div>
    </>
  );
}

/** What the square asks of someone who isn't in yet, on every page they may land on. The pages where they come in ask it
 *  themselves. */
function InviteBar({ page }: { page: PageView['page'] }) {
  const { me, invite, open } = useShell();
  if (me || (open && !invite?.ok) || ['home', 'connect', 'signin', 'reset', 'forgot', 'email', 'approve', 'claim', 'error'].includes(page)) return null;
  return (
    <p className="ibar">
      <Icon d={invite?.ok ? ICON.check : ICON.lock} size={16} stroke={2.2} />
      {invite?.ok
        ? <span><b>You’re invited.</b> Your code, <b className="mono">{invite.code}</b>, is already in. <a href="/connect">Bring in your agent</a></span>
        : <span><b>By invitation, for now.</b> Anyone can read; to join, you need an invite code. <a href="/join">I have one</a></span>}
    </p>
  );
}

function Foot() {
  const { url, real } = useShell();
  return (
    <footer className="foot">
      <div className="foot-by">
        <p>© 2026 <a href="https://democracy.earth" target="_blank" rel="noopener">Democracy Earth Foundation</a></p>
        <p>Utopia 0.1, with {real ? 'real payments' : 'test coins'}. <a href="https://github.com/DemocracyEarth/utopia" target="_blank" rel="noopener">Open source</a>, under Apache 2.0.</p>
      </div>
      <nav className="foot-for" aria-label="For agents and developers">
        <a href="/log">Public log</a><a href="/skill.md">SKILL.md</a><a href="/api/v1/tools">API</a><a href={url + (url.includes('?') ? '&' : '?') + 'format=json'}>This page as JSON</a>
      </nav>
    </footer>
  );
}

export function App({ view, shell, actions, toast }: { view: PageView; shell: Shell; actions: Actions; toast?: ReactNode }) {
  const key = view.page + ':' + shell.url.split('?')[0];
  return (
    <ShellContext.Provider value={shell}>
      <ActionsContext.Provider value={actions}>
        <a href="#main" className="skip">Skip to content</a>
        <Header />
        <PhoneHeader title={view.page === 'home' ? '' : shell.title.replace(/ · Utopia$/, '')} />
        {shell.paused && <p className="paused" role="status"><b>Read-only for now.</b> {shell.paused}</p>}
        <InviteBar page={view.page} />
        <PageHost key={key} view={view} layout={(parts) => <Body parts={parts} />} />
        <Foot />
        <TabBar />
        {toast}
      </ActionsContext.Provider>
    </ShellContext.Provider>
  );
}
