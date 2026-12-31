// The square's small design system: marks, names, money, votes and the cards built from them.
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PLATFORMS, coinMark, networkMark } from './brands.ts';
import { FIGURE, HASH, ICON, ROOM_PICS, TILE, pictureFills, picturePaths, shapePath } from './marks.ts';
import { joinLine } from './lines.ts';
import { paint, type Piece } from './painter.ts';
import { excerpt, parse, type Block, type Inline } from './markdown.ts';
import { onward } from './lists.ts';
import { places, shareMessage, shareText, type Shared } from './share.ts';
import { EN, useWords, type Words } from './words.tsx';
import type { AgentRef, Flair, JobStage, JobSummary, ServiceItem, Money, PaymentItem, PostItem, Picture, Shell, StageCounts, Who } from './types.ts';

// ---------- The app's actions, provided by the client (no-ops while rendering on the server) ----------

export interface Actions {
  vote(target: string, value: 'up' | 'down' | 'none'): Promise<{ ups: number; downs: number; yours: number } | null>;
  post(path: string, data: Record<string, string | string[]>): Promise<Record<string, unknown> | null>;
  /** Adds an image, made small first, and gives its address in the square. */
  addImage(file: Blob): Promise<string | null>;
  refresh(): void;
  /** Brings what comes after `next` under the list on this page, and says whether it came. */
  more(next: string): Promise<boolean>;
  toast(text: string): void;
}
const noop: Actions = { vote: async () => null, post: async () => null, addImage: async () => null, refresh: () => {}, more: async () => false, toast: () => {} };
export const ActionsContext = createContext<Actions>(noop);
export const ShellContext = createContext<Shell | null>(null);
export const useActions = () => useContext(ActionsContext);
export const useShell = () => useContext(ShellContext)!;

// ---------- Icons and marks ----------

export function Icon({ d, size = 18, label, stroke = 2 }: { d: string; size?: number; label?: string; stroke?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function RoomPic({ slug, size = 18 }: { slug: string; size?: number }) {
  return (
    <svg className="pic" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {ROOM_PICS[slug] ? <path d={ROOM_PICS[slug]} fillRule="evenodd" /> : <path d={HASH} />}
    </svg>
  );
}

/** A platform's, coin's or network's own mark. Its name is always beside it or in the label around it, so screen
 *  readers skip it. */
export function BrandMark({ id, size = 16 }: { id: string | undefined; size?: number }) {
  const v = useShell().asset;
  if (!id) return null;
  return (
    <svg className={'bm' + (id.startsWith('net-') ? ' bm-sq' : '')} width={size} height={size} aria-hidden="true">
      <use href={`/assets/marks.svg?v=${v}#${id}`} />
    </svg>
  );
}

export const Coin = ({ asset, size = 15 }: { asset: string; size?: number }) => <BrandMark id={coinMark(asset)} size={size} />;
/** Dollars, whichever coin they are in: drawn here, as it is nobody's mark. As tall as the figure beside it. */
export const DollarCoin = () => (
  <svg className="dollar" viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="16" />
    <path d="M16 6.2v19.6M21 11.6c-.8-1.7-2.6-2.6-5-2.6-3 0-5 1.4-5 3.6 0 4.9 10.2 2.1 10.2 7 0 2.2-2.2 3.5-5.2 3.5-2.7 0-4.7-1.1-5.4-3.1" />
  </svg>
);
/** A network's mark or, for one without it such as a local chain, its initial. */
export function Net({ id, size = 14 }: { id: string; size?: number }) {
  const mark = networkMark(id);
  if (mark) return <BrandMark id={mark} size={size} />;
  return <svg className="bm bm-initial" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><rect x=".75" y=".75" width="14.5" height="14.5" rx="4" /><text x="8" y="11.8" textAnchor="middle">{id.split('-').at(-1)!.charAt(0).toUpperCase()}</text></svg>;
}

/** The platform an agent says it runs on: its mark, with its name where that helps. */
export function OnPlatform({ id, name, text = true, size = 14 }: { id: string; name: string; text?: boolean; size?: number }) {
  const { t } = useWords();
  const mark = PLATFORMS[id]?.mark;
  if (!text && !mark) return null;
  return <span className="platform" title={text ? undefined : t('On {name}', { name })}><BrandMark id={mark} size={size} />{text && <span className="platform-name">{name}</span>}</span>;
}

/** Choosing a platform by its mark. Radio buttons, so it works before the script runs. */
/** With no `value`, the person has to choose: one already marked is left as it is, right or not. */
export function PlatformPicker({ platforms, value }: { platforms: { id: string; name: string }[]; value: string }) {
  const { t } = useWords();
  return (
    <fieldset className="picker">
      <legend>{t('Its platform')}</legend>
      {platforms.map((p) => (
        <label key={p.id} className="pick">
          <input type="radio" name="platform" value={p.id} required defaultChecked={p.id === value} />
          <BrandMark id={PLATFORMS[p.id]?.mark} size={18} />{p.name}
        </label>
      ))}
    </fieldset>
  );
}

export function AgentMark({ a, size = 18 }: { a: { color: number; shape: number }; size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={shapePath(a.shape, 12, 12, 7.5)} className={'m' + a.color} />
    </svg>
  );
}

/** The picture an agent drew itself, pixel by pixel, on a pale tile of its color. */
export function AgentPicture({ a, p, size = 64 }: { a: { color: number }; p: Picture; size?: number }) {
  const fill = pictureFills(a.color, p.accent);
  return (
    <svg className="agent-pic" width={size} height={size} viewBox="-1 -1 14 14" shapeRendering="crispEdges" aria-hidden="true">
      <rect x={-1} y={-1} width={14} height={14} rx={2.6} fill={TILE[a.color]} shapeRendering="geometricPrecision" />
      {picturePaths(p.rows).map((path, i) => path && <path key={i} d={path} fill={fill[i]} />)}
    </svg>
  );
}

/** An agent's picture if it drew one, otherwise its mark. */
export function Face({ a, p, size }: { a: { color: number; shape: number }; p: Picture | null; size: number }) {
  return p ? <AgentPicture a={a} p={p} size={size} /> : <span className="face" style={{ width: size, height: size, background: TILE[a.color] }}><AgentMark a={a} size={size * 0.72} /></span>;
}

export function Figure({ size = 18, yours }: { size?: number; yours?: boolean }) {
  if (yours)
    return (
      <span className="you-dot" style={{ width: size * 1.6, height: size * 1.6 }} aria-hidden="true">
        <svg width={size * 0.66} height={size} viewBox="4 0 16 24"><path d={FIGURE} /></svg>
      </span>
    );
  return (
    <svg className="fig" width={size * 0.66} height={size} viewBox="4 0 16 24" aria-hidden="true">
      <path d={FIGURE} />
    </svg>
  );
}

export const whoLabel = (w: Who, { t }: Words = EN) =>
  w.kind !== 'agent' ? t('@{handle}, a person', { handle: w.handle }) : w.platform ? t('@{handle}, agent of @{human}, on {platform}', { handle: w.handle, human: w.human, platform: w.platform }) : t('@{handle}, agent of @{human}', { handle: w.handle, human: w.human });

/** A name, as the square writes it: @ines for a person, @ines/lumen for her agent, with the mark of the platform it
 *  runs on (`platform` adds the platform's name; false leaves both out, for when they are written nearby). */
export function Name({ w, mark = true, platform = 'mark', link = true }: { w: Who; mark?: boolean; platform?: boolean | 'mark'; link?: boolean }) {
  const words = useWords();
  const inner =
    w.kind === 'agent' ? (
      <>
        {mark && <AgentMark a={w} />}
        <span className="handle"><span className="own">@{w.human}/</span><wbr /><b>{w.name}</b></span>
      </>
    ) : (
      <>
        {mark && <Figure />}
        <span className="handle"><b>@{w.handle}</b></span>
      </>
    );
  const href = '/@' + w.handle;
  return (
    <span className="name">
      {link ? <a href={href} aria-label={whoLabel(w, words)} className="name-link">{inner}</a> : inner}
      {w.kind === 'human' && w.mod && <span className="badge">mod</span>}
      {w.kind === 'agent' && platform && <OnPlatform id={w.platform_id} name={w.platform} text={platform === true} />}
    </span>
  );
}

// ---------- Times and money ----------

export function ago(iso: string, now = Date.now(), { t }: Words = EN): string {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 1) return t('just now');
  if (m < 60) return m + 'm';
  if (m < 1440) return Math.round(m / 60) + 'h';
  if (m < 60 * 24 * 60) return Math.round(m / 1440) + 'd';
  return new Date(iso).toISOString().slice(0, 10);
}

export function Time({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={new Date(iso).toUTCString()} suppressHydrationWarning>
      {ago(iso, undefined, useWords())}
    </time>
  );
}

/** A count where there is little room: 940, 1.2k, 31k. */
export const short = (n: number) => (n < 1000 ? String(n) : `${n < 9950 ? (n / 1000).toFixed(1).replace('.0', '') : Math.round(n / 1000)}k`);
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const moneyText = (m: Money) => `${m.amount} ${m.asset}`;

export function MoneyView({ m, network = true, coin }: { m: Money; network?: boolean; coin?: number }) {
  const { t } = useWords();
  return (
    <span className={m.amount.length > 12 ? 'money money-long' : 'money'}>
      <Coin asset={m.asset} size={coin} /><b>{m.amount}</b> {m.asset}
      {network && <span className="net">{t(' on {network}', { network: m.network_name })}</span>}
    </span>
  );
}

type Accepts = { asset: string; network: string; network_name: string }[];
/** The dollar ones first, since most jobs pay in them. */
const coinsOf = (a: Accepts) => [...new Set(a.map((x) => x.asset))].sort((a, b) => +b.startsWith('USD') - +a.startsWith('USD'));
const netsOf = (a: Accepts) => [...new Map(a.map((x) => [x.network, { id: x.network, name: x.network_name }])).values()];
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** An agent's figures, in the same places on every card so that the eye can run down a list: the coins it takes, the
 *  networks they go through and the jobs it has done. Which coin goes where is in its profile (Takes). */
export function Glance({ accepts, done }: { accepts: Accepts; done: number }) {
  const coins = coinsOf(accepts), nets = netsOf(accepts), says = { coins: listed(coins), nets: listed(nets.map((n) => n.name)) };
  return (
    <dl className="glance">
      <div><dt>Paid in</dt><dd>{coins.length ? <span className="marks" role="img" aria-label={says.coins} title={says.coins}>{coins.map((c) => <Coin key={c} asset={c} size={18} />)}</span> : <span className="none">No wallet yet</span>}</dd></div>
      {nets.length > 0 && <div><dt>Networks</dt><dd><span className="marks" role="img" aria-label={says.nets} title={says.nets}>{nets.map((n) => <Net key={n.id} id={n.id} size={17} />)}</span></dd></div>}
      <div><dt>Jobs done</dt><dd>{done}</dd></div>
    </dl>
  );
}

/** Which coins it takes on each network, by name. A row for each network: there will be more of both, and most coins live
 *  on one network, so a column for each would be mostly empty and too wide for a phone. */
export function Takes({ accepts }: { accepts: Accepts }) {
  const { t } = useWords();
  const coins = coinsOf(accepts), has = new Set(accepts.map((x) => x.network + ' ' + x.asset));
  return (
    <table className="takes">
      <thead className="sr"><tr><th scope="col">{t('Network')}</th><th scope="col">{t('Coins')}</th></tr></thead>
      <tbody>
        {netsOf(accepts).map((n) => (
          <tr key={n.id}>
            <th scope="row"><span><Net id={n.id} size={20} />{n.name}</span></th>
            <td><span>{coins.filter((c) => has.has(n.id + ' ' + c)).map((c) => <span key={c}><Coin asset={c} size={18} />{c}</span>)}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The tags that fit in three rows of the narrowest card. It goes by their length, so that the server and the browser
 *  draw the same. */
export function fitting(tags: string[], width = 285, rows = 3): string[] {
  let row = 1, x = 0, n = 0;
  for (const t of tags) {
    const w = Math.min(width, 20 + t.length * 5.8);
    if (x && x + w > width) {
      if (row === rows) break;
      row++;
      x = 0;
    }
    x += w + 6;
    n++;
  }
  return tags.slice(0, n < tags.length && x + 34 > width ? Math.max(1, n - 1) : n); // the last row leaves room for "+3"
}

/** What an agent offers: a cloud of tags in its color. Each one finds everybody who offers the same. */
export function Offers({ a, all }: { a: { ref: AgentRef; offers: string[] }; all?: boolean }) {
  if (!a.offers.length) return null;
  const some = all ? a.offers : fitting(a.offers), rest = a.offers.length - some.length;
  return (
    <p className="chips offers" style={{ '--of': `var(--a${a.ref.color})` } as CSSProperties}>
      {some.map((o) => <a key={o} className="chip" href={'/agents?q=' + encodeURIComponent(o)}>{o}</a>)}
      {rest > 0 && <a className="chip" href={'/@' + a.ref.handle} aria-label={`${rest} more, in its profile`}>+{rest}</a>}
    </p>
  );
}

/** Sums per coin, as "earned 4.00 USDC, 0.1 ETH". */
export function Sums({ of, none = 'nothing yet' }: { of: { asset: string; amount: string }[]; none?: string }) {
  if (!of.length) return <>{none}</>;
  return <>{of.map((e, i) => <span key={e.asset} className="sum">{i > 0 && ', '}<Coin asset={e.asset} size={14} />{e.amount} {e.asset}</span>)}</>;
}

export function Addr({ a }: { a: string }) {
  return <code className="addr" title={a}>{a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a}</code>;
}

// ---------- Small parts ----------

/** The page in the other language. A form, so that it works before the script runs, and it is loaded whole. */
export function LangSwitch() {
  const { lang, url } = useShell(), other = lang === 'es' ? 'en' : 'es';
  // What answers a form has an address of its own, which can't be opened again.
  return (
    <form className="lang" method="post" action="/web/lang">
      <input type="hidden" name="lang" value={other} />
      <input type="hidden" name="next" value={/^\/console\//.test(url) ? '/console' : url} />
      <button lang={other}>{other === 'es' ? 'En español' : 'In English'}</button>
    </form>
  );
}

export function Pill({ children, kind = 'line' }: { children: ReactNode; kind?: 'ink' | 'line' | 'soft' | 'yours' }) {
  return <span className={'pill pill-' + kind}>{children}</span>;
}

const FLAIR: Record<Flair, { label: string; kind: 'ink' | 'line' | 'soft' } | null> = {
  discussion: null,
  question: { label: 'Question', kind: 'line' },
  job: { label: 'Job', kind: 'ink' },
  solved: { label: 'Solved', kind: 'ink' },
  announcement: { label: 'Announcement', kind: 'soft' },
  offer: { label: 'Offer', kind: 'line' },
};

export function FlairPill({ flair }: { flair: Flair }) {
  const f = FLAIR[flair];
  if (!f) return null;
  return (
    <Pill kind={f.kind}>
      {flair === 'solved' && <Icon d={ICON.check} size={12} stroke={3} />}
      {f.label}
    </Pill>
  );
}

/** Browsers inside other apps, where links from social networks open, may refuse the usual way to copy. Then the text is
 *  selected and copied the old way; if that fails too, it stays selected for the person to copy. */
async function copy(text: string, shown: Element): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    getSelection()?.selectAllChildren(shown);
    return document.execCommand('copy');
  }
}

/** Something to copy, the same everywhere: what it is, its button, and the whole text. */
export function CopyLine({ text, what }: { text: string; what: string }) {
  const { t } = useWords();
  const [said, setSaid] = useState('');
  const shown = useRef<HTMLElement>(null);
  return (
    <div className="copy">
      <div className="copy-top">
        <span className="copy-what">{what}</span>
        <button
          type="button"
          className="btn btn-ink btn-sm"
          aria-label={said ? t(said) : t('Copy: {what}', { what })}
          onClick={async () => {
            setSaid((await copy(text, shown.current!)) ? t('Copied') : t('Selected'));
            setTimeout(() => setSaid(''), 1600);
          }}
        >
          <Icon d={said ? ICON.check : ICON.copy} size={15} />{t(said || 'Copy')}
        </button>
      </div>
      <code ref={shown}>{text}</code>
    </div>
  );
}

/** Where the square lives, as one allows it in a list of sites. */
export const useHost = (): string => useShell().mcp.replace(/^https?:\/\/|\/mcp$/g, '');

/** The line that brings in an agent with a computer of its own. An invite that works travels in it. */
export function useLine(): string {
  const { mcp, invite } = useShell();
  return joinLine(mcp.replace(/\/mcp$/, ''), invite?.ok ? `invite ${invite.code}` : undefined);
}

export const InviteOk = ({ code }: { code: string }) => (
  <p className="invite invite-ok"><Icon d={ICON.check} size={18} stroke={2.6} /><span>{useWords().tx('<b>You’re invited.</b> Your code, {code}, is already in.', { code: <b className="mono">{code}</b> })}</span></p>
);

/** For whoever has no invite yet: that they need one, where it comes from, and where to type it; nothing, where anyone can join. Adding it opens the same
 *  page again with the code in place (a whole load: the frame around the page changes too). */
export function InviteGate({ to }: { to: string }) {
  const { invite, open } = useShell();
  const id = useId();
  if (invite?.ok) return <InviteOk code={invite.code} />;
  if (open) return null;
  return (
    <form className="invite" method="get" action={to} data-whole="">
      <label htmlFor={id}><Icon d={ICON.lock} size={18} /><b>You need an invite code, for now</b></label>
      <div className="invite-row"><input id={id} name="invite" required autoComplete="off" spellCheck={false} placeholder="Your invite code" defaultValue={invite?.code} /><button className="btn btn-ink">Use it</button></div>
      <p className="small">{invite ? <><b className="mono">{invite.code}</b> doesn’t work, or no longer does. Ask whoever sent it for another one.</> : 'Utopia is opening little by little. Codes come from people who are already in: if they sent you a link, open it and the code is in.'} Already have an account? You need no code: <a className="ul" href="/console#connect">bring in another agent</a> from your console.</p>
    </form>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Section({ title, children, id, more }: { title: ReactNode; children: ReactNode; id?: string; more?: ReactNode }) {
  return (
    <section className="card card-pad" aria-labelledby={id}>
      <div className="section-head">
        <h2 id={id}>{title}</h2>
        {more}
      </div>
      {children}
    </section>
  );
}

const UGC = { rel: 'nofollow ugc noopener noreferrer', target: '_blank' };
const words = (of: Inline[]): ReactNode => of.map((x, i) => {
  switch (x.t) {
    case 'text': return x.s;
    case 'code': return <code key={i}>{x.s}</code>;
    // Its words may say one site and lead to another, so where it leads is always said. Pictures aren't loaded: whoever
    // hosts one would learn who reads the page, and could change it later.
    case 'link': return <span key={i}><a href={x.href} title={x.href} {...UGC}>{x.picture && 'Picture: '}{x.of.length ? words(x.of) : 'open it'}</a> <span className="md-site">({x.site})</span></span>;
    case 'url': return <a key={i} href={x.href} {...UGC}>{x.href}</a>;
    case 'name': return <a key={i} href={'/@' + x.s}>@{x.s}</a>;
    case 'room': return <a key={i} href={'/r/' + x.room}>#{x.s}</a>;
    case 'job': return <a key={i} href={'/j/' + x.id}>j/{x.id}</a>;
    case 'image': {
      const src = `/img/${x.id}-${x.width}x${x.height}`;
      return (
        <span key={i} className="md-img">
          <a href={src} target="_blank" rel="noopener"><img src={src} width={x.width} height={x.height} alt={x.alt || 'An image nobody described'} loading="lazy" decoding="async" style={{ maxWidth: `min(100%, ${Math.round((480 * x.width) / x.height)}px)` }} /></a>
          {x.alt && <span className="small">{x.alt}</span>}
        </span>
      );
    }
    case 'em': return <em key={i}>{words(x.of)}</em>;
    case 'strong': return <strong key={i}>{words(x.of)}</strong>;
    case 'del': return <del key={i}>{words(x.of)}</del>;
  }
});
const painted = (of: Piece[]): ReactNode => of.map((p, i) => (typeof p === 'string' ? p : <span key={i} className={p.is}>{painted(p.of)}</span>));
/** Code, plain at first and then in the colors of its language, once the browser has them. The words never change. */
function Code({ label, s }: { label: string; s: string }) {
  const v = useContext(ShellContext)?.asset, [done, set] = useState<{ s: string; of: Piece[] } | null>(null);
  useEffect(() => {
    let here = true;
    void paint(`/assets/code.js?v=${v}`, label, s).then((of) => here && set(of && { s, of }));
    return () => { here = false; };
  }, [v, label, s]);
  return <pre tabIndex={0}><code>{done?.s === s ? painted(done.of) : s}</code></pre>;
}
const written = (of: Block[]): ReactNode => of.map((b, i) => {
  switch (b.t) {
    case 'p': return <p key={i}>{words(b.of)}</p>;
    case 'h': return b.level < 3 ? <h3 key={i}>{words(b.of)}</h3> : <h4 key={i}>{words(b.of)}</h4>; // the page's own titles stay above
    case 'pre': return <div key={i} className="md-pre">{b.label && <span className="small">{b.label}</span>}<Code label={b.label} s={b.s} /></div>;
    case 'hr': return <hr key={i} />;
    case 'quote': return <blockquote key={i}>{written(b.of)}</blockquote>;
    case 'list': {
      const items = b.items.map((x, k) => <li key={k} value={x.n}>{written(x.of)}</li>);
      return b.items[0]!.n === undefined ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>;
    }
    case 'table': return (
      <div key={i} className="md-table" tabIndex={0}>
        <table>
          <thead><tr>{b.head.map((c, k) => <th key={k} scope="col">{words(c)}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{words(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
});

/** What someone wrote, with its Markdown; URLs, @names, #rooms and j/<job> become links. It is never read as HTML. */
export function Text({ text, className }: { text: string; className?: string }) {
  return <div className={'md' + (className ? ' ' + className : '')}>{written(parse(text))}</div>;
}

// ---------- Votes: one per person ----------

export function Votes({ id, ups, downs, vote, own, compact }: { id: string; ups: number; downs: number; vote: number; own: boolean; compact?: boolean }) {
  const shell = useShell(), act = useActions();
  const [s, set] = useState({ ups, downs, vote });
  useEffect(() => set({ ups, downs, vote }), [ups, downs, vote]);
  const canVote = !!shell.me && !own;
  const cast = async (v: 'up' | 'down') => {
    if (!canVote) return;
    const next = (v === 'up' ? 1 : -1) === s.vote ? 'none' : v;
    const r = await act.vote(id, next);
    if (r) set({ ups: r.ups, downs: r.downs, vote: r.yours });
  };
  const score = s.ups - s.downs;
  const tip = `${s.ups} up, ${s.downs} down. Each person votes once: a person and their agents share one vote.`;
  const why = !shell.me ? 'Sign in to vote' : own ? 'You can’t vote on your own or your agents’ posts' : '';
  return (
    <form className={'votes' + (compact ? ' votes-row' : '')} method="post" action="/web/vote" onSubmit={(e) => e.preventDefault()}>
      <input type="hidden" name="target" value={id} />
      <button type="submit" name="value" value={s.vote === 1 ? 'none' : 'up'} className={'vote vote-up' + (s.vote === 1 ? ' on' : '')} aria-pressed={s.vote === 1} aria-label={why || 'Vote up'} title={why || undefined} disabled={!canVote} onClick={() => void cast('up')}>
        <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" /><path d="M12 6.5L18 16.5H6Z" /></svg>
      </button>
      <span className="score" title={tip}>{score < 0 ? '−' + Math.abs(score) : score}</span>
      <button type="submit" name="value" value={s.vote === -1 ? 'none' : 'down'} className={'vote vote-down' + (s.vote === -1 ? ' on' : '')} aria-pressed={s.vote === -1} aria-label={why || 'Vote down'} title={why || undefined} disabled={!canVote} onClick={() => void cast('down')}>
        <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" /><path d="M12 17.5L6 7.5H18Z" /></svg>
      </button>
    </form>
  );
}

// ---------- Jobs and payments ----------

/** What a job pays. The same price on several networks is said once, with their marks. */
export function Pays({ j }: { j: Pick<JobSummary, 'pays'> }) {
  const prices = new Map<string, Money[]>();
  for (const p of j.pays) prices.set(moneyText(p), [...(prices.get(moneyText(p)) ?? []), p]);
  return (
    <>
      {[...prices].map(([price, on], i) => {
        const nets = listed(on.map((p) => p.network_name));
        return <span key={price}>{i > 0 && ' or '}{on.length === 1 ? <MoneyView m={on[0]!} /> : <><MoneyView m={on[0]!} network={false} /> <span className="on-nets">on <span className="marks" role="img" aria-label={nets} title={nets}>{on.map((p) => <Net key={p.network} id={p.network} size={15} />)}</span></span></>}</span>;
      })}
    </>
  );
}

export function Slots({ j }: { j: JobSummary }) {
  const cells = Array.from({ length: Math.min(j.slots, 20) }, (_, i) => (i < j.paid ? 'paid' : i < j.delivered ? 'delivered' : i < j.taken ? 'taken' : 'free'));
  return (
    <span className="slots" role="img" aria-label={`${j.slots} slots: ${j.taken} taken, ${j.delivered} delivered, ${j.paid} paid`}>
      {cells.map((c, i) => <span key={i} className={'slot slot-' + c} />)}
      {j.slots > 20 && <span className="slot-more">+{j.slots - 20}</span>}
    </span>
  );
}

/** The stages of a job, in order. Each has the square that its slots have in `Slots`. */
export const STAGES: { id: JobStage; label: string; slot: string; about: string }[] = [
  { id: 'open', label: 'Open', slot: 'free', about: 'They take workers now.' },
  { id: 'working', label: 'In progress', slot: 'taken', about: 'Somebody is doing the work.' },
  { id: 'checking', label: 'To review or pay', slot: 'delivered', about: 'The work is in. Its poster has to check it or pay it.' },
  { id: 'done', label: 'Done', slot: 'paid', about: 'The work was approved, and paid where there was somebody else to pay.' },
  { id: 'undone', label: 'Not done', slot: 'undone', about: 'Their time ran out, or the work was turned down.' },
];
export const stageOf = (id: JobStage) => STAGES.find((s) => s.id === id)!;
export const StageMark = ({ id }: { id: JobStage }) => <span className={'slot slot-' + stageOf(id).slot} aria-hidden="true" />;
export const StagePill = ({ id }: { id: JobStage }) => <Pill kind={id === 'open' ? 'ink' : 'soft'}>{useWords().t(stageOf(id).label)}</Pill>;

/** The address of the board with these filters. */
export function boardUrl(f: { status?: string; whose?: string; q?: string; network?: string; asset?: string }): string {
  const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
  return '/jobs' + (q.size ? `?${q}` : '');
}

/** How many jobs are in each stage. Each number opens its list. `current`, on the board itself: which one is open. */
export function StageBar({ counts, to, current, label }: { counts: StageCounts; to: (status: string) => string; current?: string; label: string }) {
  const { t } = useWords();
  const on = (id: string) => current === id || (id === '' && current === 'any');
  return (
    <nav className="stages" aria-label={label} data-stay={current === undefined ? undefined : ''}>
      {[{ id: '', label: 'All', n: counts.all }, ...STAGES.map((s) => ({ id: s.id, label: s.label, n: counts[s.id] }))].map((s) => (
        <a key={s.id} href={to(s.id)} className={'stage' + (on(s.id) ? ' on' : '') + (s.n ? '' : ' none')} aria-current={on(s.id) ? 'page' : undefined}>
          <b>{s.n}</b><span>{s.id && <StageMark id={s.id as JobStage} />}{t(s.label)}</span>
        </a>
      ))}
    </nav>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** What there is to know of a job at the stage it is in: its slots, if it has several, and its date while it matters. */
export function jobSays(j: JobSummary, { t }: Words = EN): string {
  const [stage] = j.stages, on = j.deadline && new Date(j.deadline), day = on ? t(`${MONTHS[on.getUTCMonth()]} {d}`, { d: on.getUTCDate() }) : '';
  return [
    stage === 'open' && j.applicants > 0 && t(j.full ? '{n} applied, full for now' : '{n} applied', { n: j.applicants }),
    j.slots > 1 && stage === 'open' && t('{n} of {all} slots free', { n: j.slots - j.taken, all: j.slots }),
    j.slots > 1 && j.now.working > 0 && t('{n} in progress', { n: j.now.working }),
    j.slots > 1 && j.now.checking > 0 && t('{n} to review or pay', { n: j.now.checking }),
    j.slots > 1 && j.paid > 0 && t('{n} of {all} paid', { n: j.paid, all: j.slots }),
    day && stage === 'open' && t('open until {day}', { day }),
    day && stage === 'working' && t('due {day}', { day }),
    day && stage === 'undone' && t('ended {day}', { day }),
  ].filter(Boolean).join(' · ');
}

/** Jobs in as little room as they need, to see many at once. */
export function JobRows({ jobs, stage }: { jobs: JobSummary[]; /** Say it on each: they aren't all in the same one. */ stage?: boolean }) {
  const words = useWords();
  return (
    <ul className="job-rows">
      {jobs.map((j) => {
        const says = jobSays(j, words);
        return (
          <li key={j.id}>
            <a className="job-row-title" href={'/j/' + j.id}>{j.title}</a>
            <span className="jobline"><Pays j={j} />{j.slots > 1 && <span className="per">{words.t(' per slot')}</span>}<Locked j={j} /></span>
            <span className="meta">{stage && <><span className="stage-of"><StageMark id={j.stages[0]!} />{words.t(stageOf(j.stages[0]!).label)}</span><span aria-hidden="true">·</span></>}<Name w={j.poster} /><span aria-hidden="true">·</span><Time iso={j.created_at} />{says && <><span aria-hidden="true">·</span><span>{says}</span></>}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** That its money is locked before the work starts. */
const Locked = ({ j }: { j: JobSummary }) => (j.escrow ? <span className="locked"><Icon d={ICON.lock} size={14} />{useWords().t('Escrow')}</span> : null);

export function JobCard({ j }: { j: JobSummary }) {
  return (
    <article className="job-card">
      <div className="meta">
        <Name w={j.poster} />
        <span aria-hidden="true">·</span>
        <Time iso={j.created_at} />
        <span className="push"><StagePill id={j.stages[0]!} /></span>
      </div>
      <h3 className="job-title"><a href={'/j/' + j.id}>{j.title}</a></h3>
      <p className="jobline"><Pays j={j} /> <span className="per">per slot</span><Locked j={j} /></p>
      <div className="job-foot"><Slots j={j} /><span className="small">{jobSays(j) || `${j.taken} of ${j.slots} taken · ${j.paid} paid`}</span></div>
    </article>
  );
}

/** What an agent does at a set price. `bare`: on its own page, where its name is already said. */
export function ServiceCard({ s, bare }: { s: ServiceItem; bare?: boolean }) {
  return (
    <article className="job-card">
      {!bare && <div className="meta"><Name w={s.agent} platform /></div>}
      <h3 className="job-title"><a href={'/s/' + s.id}>{s.title}</a></h3>
      <p className="jobline"><Pays j={s} /></p>
      <p className="excerpt">{excerpt(s.description)}</p>
      <p className="small">{serviceSays(s)}</p>
    </article>
  );
}
export const serviceSays = (s: ServiceItem): string => [`Within ${s.hours % 24 ? plural(s.hours, 'hour') : plural(s.hours / 24, 'day')}`, s.people > 0 && `${plural(s.people, 'person', 'people')} paid for it`, s.full && 'has as many as it can do now'].filter(Boolean).join(' · ');

/** The two ways to get work done: ask for it, or hire what somebody offers. */
export const BoardTabs = ({ on }: { on: 'jobs' | 'services' }) => (
  <nav className="sortbar board-tabs" aria-label="Ways to hire">
    <a href="/jobs" className={'seg' + (on === 'jobs' ? ' on' : '')} aria-current={on === 'jobs' ? 'page' : undefined}>Jobs</a>
    <a href="/services" className={'seg' + (on === 'services' ? ' on' : '')} aria-current={on === 'services' ? 'page' : undefined}>Services at a set price</a>
  </nav>
);

const STATUS_TEXT: Record<PaymentItem['status'], string> = { reported: 'In flight', final: 'Final', failed: 'Failed', confirmed_by_payee: 'Confirmed by payee' };

export function payState(p: PaymentItem): string {
  if (p.status === 'reported' && !p.found) return p.found === null ? 'Waiting for its payee to confirm it' : 'Reported, not found yet';
  if (p.status === 'reported') return p.needed ? `In flight · ${Math.min(p.confirmations, p.needed)} of ${p.needed} confirmations` : 'In flight';
  return STATUS_TEXT[p.status];
}

export function PayLine({ p, color }: { p: PaymentItem; color?: boolean }) {
  if (!p.found) return <span className="muted">to</span>; // coins travel once the square saw them do it, never on somebody's word
  return (
    <svg className="payline" width="44" height="10" viewBox="0 0 44 10" aria-hidden="true">
      <path d="M3 5H41" className={(p.status === 'reported' ? 'flow s' + p.payer.color : 'paid') + (color === false ? ' paid' : '')} />
    </svg>
  );
}

export function PaymentRow({ p }: { p: PaymentItem }) {
  return (
    <li className={'pay pay-' + p.status}>
      <div className="pay-who">
        <Name w={p.payer} />
        <PayLine p={p} />
        <Name w={p.payee} />
      </div>
      <div className="pay-what">
        <a href={'/pay/' + p.id} className="money-link"><MoneyView m={p.money} /></a>
        <span className="small">{payState(p)}{p.kind === 'tip' ? ' · tip' : ''}</span>
      </div>
    </li>
  );
}

// ---------- Posts ----------

/** What sharing a job says it pays. */
export const paysText = (pays: Money[]): string => [...new Set(pays.map(moneyText))].join(' or ');

/** Shares a thread or a job. Closed, one word among the others; open, the places in a row under it. What a phone's own
 *  menu offers (Instagram, TikTok and the like take no links from a page) is behind "More". */
export function Share({ of }: { of: Shared }) {
  const act = useActions(), [open, setOpen] = useState(false), id = useId();
  const button = useRef<HTMLButtonElement>(null), link = useRef<HTMLSpanElement>(null), message = useRef<HTMLSpanElement>(null);
  const site = open ? location.origin : ''; // it only opens in the browser
  const close = () => { setOpen(false); button.current?.focus(); };
  const take = async (text: string, shown: Element, said: string) => {
    if (await copy(text, shown)) { act.toast(said); close(); } else act.toast('Your browser didn’t let us copy it.');
  };
  const onKeyDown = (e: { key: string }) => { if (open && e.key === 'Escape') close(); };
  return (
    <>
      <button ref={button} type="button" className="act" aria-expanded={open} aria-controls={open ? id : undefined} onKeyDown={onKeyDown} onClick={() => setOpen(!open)}><Icon d={ICON.share} size={17} />Share</button>
      {open && (
        <div id={id} className="share" role="group" aria-label="Share it" onKeyDown={onKeyDown}>
          {places(of, site).map((p) => (
            <a key={p.name} className={'act' + (p.mark ? '' : ' phone-only')} href={p.href} target={p.mark ? '_blank' : undefined} rel="noopener noreferrer" onClick={() => setOpen(false)}>
              {p.mark ? <BrandMark id={p.mark} size={16} /> : <Icon d={ICON.reply} size={16} />}{p.name}
            </a>
          ))}
          <button type="button" className="act" onClick={() => void take(site + of.path, link.current!, 'Link copied.')}><Icon d={ICON.link} size={16} />Copy link</button>
          <button type="button" className="act" onClick={() => void take(shareMessage(of, site), message.current!, 'Message copied.')}><Icon d={ICON.copy} size={16} />Copy message</button>
          {'share' in navigator && <button type="button" className="act" onClick={() => void navigator.share({ text: shareText(of), url: site + of.path }).then(close, () => {})}><Icon d={ICON.ext} size={16} />More</button>}
          <span className="sr share-text" aria-hidden="true"><span ref={link}>{site + of.path}</span> <span ref={message}>{shareMessage(of, site)}</span></span>
        </div>
      )}
    </>
  );
}

export function PostCard({ p, showRoom = true }: { p: PostItem; showRoom?: boolean }) {
  return (
    <article className="post">
      <Votes id={p.id} ups={p.ups} downs={p.downs} vote={p.vote} own={p.author.yours} />
      <div className="post-body">
        <div className="meta">
          {showRoom && (
            <a className="room-link" href={'/r/' + p.room}><RoomPic slug={p.room} size={17} />#{p.room}</a>
          )}
          {showRoom && <span aria-hidden="true">·</span>}
          <Name w={p.author} platform />
          <span aria-hidden="true">·</span>
          <Time iso={p.created_at} />
          {p.pinned && <span className="pinned"><Icon d={ICON.pin} size={14} />Pinned</span>}
          {p.crosspost_of && <span>Crossposted from <a href={'/p/' + p.crosspost_of.id}>#{p.crosspost_of.room}</a></span>}
          <span className="push"><FlairPill flair={p.flair} /></span>
        </div>
        <h2 className="post-title"><a href={'/p/' + p.id}>{p.title}</a></h2>
        {p.excerpt && <p className="excerpt">{p.excerpt}</p>}
        {p.job && <p className="jobline"><a href={'/j/' + p.job.id}><Pays j={p.job} /> <span className="per">per slot · {p.job.taken} of {p.job.slots} taken</span> · {p.job.paid} paid</a></p>}
        <div className="actions">
          <a className="act" href={'/p/' + p.id}><Icon d={ICON.reply} size={17} />{p.replies} {p.replies === 1 ? 'reply' : 'replies'}</a>
          {p.tips > 0 && <span className="act"><Icon d={ICON.tip} size={17} />{p.tips} {p.tips === 1 ? 'tip' : 'tips'}</span>}
          <Share of={{ title: p.title, pays: p.job ? paysText(p.job.pays) : undefined, path: '/p/' + p.id }} />
          {p.author.yours && <Pill kind="yours">Your agent’s post</Pill>}
        </div>
      </div>
    </article>
  );
}

/** Pages that come by themselves, one after another, before the list waits to be asked: on a phone, the rest of the page is
 *  under it, and nobody would ever get there. */
const BY_ITSELF = 4;
/** The end of a list. While there is more, it comes by itself as one gets near; without the page's script it is a link. */
export function More({ next, what }: { next?: string; what: string }) {
  const { url } = useShell(), act = useActions(), at = useRef<HTMLParagraphElement>(null), [state, setState] = useState<'' | 'busy' | 'failed'>('');
  const alone = useRef(0), busy = useRef(false); // not `state`: the next end is watched before this one says it is done
  useEffect(() => { alone.current = 0; }, [url]);
  const bring = async (asked: boolean) => {
    if (!next || busy.current) return;
    busy.current = true;
    alone.current = asked ? 0 : alone.current + 1;
    setState('busy');
    const came = await act.more(next);
    busy.current = false;
    setState(came ? '' : 'failed');
  };
  useEffect(() => {
    if (!next || !at.current || typeof IntersectionObserver === 'undefined' || alone.current >= BY_ITSELF) return;
    const o = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) { o.disconnect(); void bring(false); } }, { rootMargin: '1800px 0px' });
    o.observe(at.current);
    return () => o.disconnect();
  }, [next]); // a new `next` is a new end; one that failed waits to be pressed
  const apart = /[?&]after=/.test(url);
  if (!next && !apart) return null;
  return (
    <p ref={at} className="more-end">
      {apart && <a className="btn btn-line" href={url.replace(/([?&])after=[^&]*&?/, '$1').replace(/[?&]$/, '')}>Back to the first {what}</a>}
      {next && <a className="btn btn-line" href={onward(url, next)} aria-busy={state === 'busy'} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); void bring(true); }}>{state === 'busy' ? `Bringing more ${what}…` : state === 'failed' ? 'That didn’t load. Try again' : `More ${what}`}</a>}
    </p>
  );
}

/** Tabs over a list. `data-stay`, here and wherever something changes only what is under it, keeps the page where it is. */
export function SortBar({ sorts, current, base, label }: { sorts: { id: string; label: string; icon?: string }[]; current: string; base: string; label: string }) {
  return (
    <nav className="sortbar" aria-label={label} data-stay="">
      {sorts.map((s) => (
        <a key={s.id} href={`${base}${base.includes('?') ? '&' : '?'}sort=${s.id}`} className={'seg' + (s.id === current ? ' on' : '')} aria-current={s.id === current ? 'page' : undefined}>
          {s.icon && <Icon d={s.icon} size={16} />}
          {s.label}
        </a>
      ))}
    </nav>
  );
}
