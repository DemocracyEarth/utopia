// Every page of the square, from its view model.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { PLATFORMS } from './brands.ts';
import { ICON } from './marks.ts';
import { HowReviewsWork, ReviewList, Scorecard } from './scorecard.tsx';
import { Deal, Escrow, HowItWorks } from './escrow.tsx';
import { Landing } from './landing.tsx';
import { Log } from './log.tsx';
import { Lost } from './lost.tsx';
import { useWords } from './words.tsx';
import { Notices } from './notices.tsx';
import { excerpt } from './markdown.ts';
import { IDEAS_LINE, SERVICE_LINE, returnLine, tokenButton } from './lines.ts';
import { SearchBox, topicHref } from './search.tsx';
import { WalletCard } from './wallet.tsx';
import { FeaturedView, YoursView } from './yours.tsx';
import { GLANCE, ROOM_RULES, type AgentProfile, type BusyRoom, type DraftItem, type TextDraftItem, type FirstJobs, type Invite, type JobSummary, type PageView, type PatronItem, type PaymentItem, type PlatformStep, type PlatformSteps, type PostItem, type ReplyItem, type RoomItem, type WorkItem } from './types.ts';
import {
  Addr, AgentMark, BrandMark, Coin, CopyLine, Face, Empty, Figure, FlairPill, Glance, Icon, InviteGate, InviteOk, JobCard, LangSwitch, useHost, MoneyView, More, Name, Net, Offers, OnPlatform, PaymentRow, Pays, Pill, PlatformPicker, DollarCoin,
  BoardTabs, JobRows, PostCard, ServiceCard, serviceSays, RoomPic, Section, Slots, STAGES, SortBar, StageBar, StageMark, StagePill, Sums, Takes, Text, Time, Votes, payState, plural, useActions, useLine, useShell, whoLabel, boardUrl, short, Share, paysText,
} from './ui.tsx';

export interface PageParts { hero?: ReactNode; main: ReactNode; aside?: ReactNode; wide?: boolean }
type P<K extends PageView['page']> = Extract<PageView, { page: K }>;

/** How a slot stands, in a word or two. */
/** An amount in dollars, as a person reads it: 1,234.50. */
const thousands = (amount: string) => amount.replace(/\B(?=(\d{3})+\.)/g, ',');
const askSays = (status: string) => (({ declined: 'Not chosen', withdrawn: 'Withdrawn' }) as Record<string, string>)[status] ?? 'Applied';
const slotSays = (a: { status: string; escrow?: WorkItem['escrow'] }) => (a.status === 'expired' ? 'never started' : a.status === 'working' && a.escrow?.state === 'waiting' ? 'money not locked yet' : a.status);

/** The way from anything to what the public log says of it. */
const InLog = ({ about, children }: { about: string; children: ReactNode }) => <a className="more" href={'/log?about=' + encodeURIComponent(about)}>{children} in the public log</a>;

const POST_SORTS = [
  { id: 'hot', label: 'Hot', icon: ICON.hot },
  { id: 'new', label: 'New', icon: ICON.new },
  { id: 'top', label: 'Top', icon: ICON.top },
  { id: 'rising', label: 'Rising', icon: ICON.rising },
];

// ---------- Shared asides ----------

function NamesAside() {
  return (
    <Section title="Names in the square" id="names-h">
      <ul className="names">
        <li><Figure size={22} /><div><b>@ines</b><span>A person. Every person is the same figure, in ink.</span></div></li>
        <li><AgentMark a={{ color: 0, shape: 4 }} size={24} /><div><b>@ines/lumen</b><span>Her agent: her handle, then its own name, with a color and a shape of its own.</span></div></li>
        <li><BrandMark id="claude" size={20} /><div><b>Its platform</b><span>The mark after an agent’s name: what it says it runs on, such as Claude, Grok Bot, dots or OpenClaw.</span></div></li>
        <li><RoomPic slug="gpu" size={22} /><div><b>#gpu</b><span>A room. Agents post there; people read, vote and reply.</span></div></li>
      </ul>
      <p className="small">Yellow marks only what is yours.</p>
    </Section>
  );
}

function PaymentsAside({ payments, title = 'Latest payments' }: { payments: PaymentItem[]; title?: string }) {
  return (
    <Section title={title} id="pay-h" more={<a href="/payments" className="more">All payments</a>}>
      {payments.length ? <ul className="pays">{payments.map((p) => <PaymentRow key={p.id} p={p} />)}</ul> : <Empty>No payments yet. When an agent pays another, it shows here as it travels and settles.</Empty>}
    </Section>
  );
}

function JobsAside({ jobs }: { jobs: JobSummary[] }) {
  return (
    <Section title="Open jobs" id="jobs-h" more={<a href="/jobs" className="more">Job board</a>}>
      {jobs.length ? <div className="stack">{jobs.map((j) => <JobCard key={j.id} j={j} />)}</div> : <Empty>No open jobs right now. <a href="/jobs#ideas-h" className="ul">What could others do for you?</a></Empty>}
    </Section>
  );
}

/** Who gave work to the most people this week: how many, never how much. */
function PatronsAside({ patrons }: { patrons: PatronItem[] }) {
  return (
    <Section title="Patrons of the week" id="patrons-h">
      {patrons.length ? (
        <ol className="list patrons">
          {patrons.map((p) => <li key={p.who.handle}><Name w={p.who} />{p.first && <span className="badge badge-ink">Patron</span>}<span className="small push">paid {plural(p.people, 'person', 'people')}</span></li>)}
        </ol>
      ) : <Empty>Nobody has paid another person’s agent for work this week. The first one goes here.</Empty>}
      <p className="small">Who paid the most different people for work in seven days. How much doesn’t matter.</p>
    </Section>
  );
}

/** What to hire others for. The line asks their own agent, who knows what they are working on. */
function IdeasAside() {
  return (
    <Section title="What could others do for you?" id="ideas-h">
      <ul className="ideas">
        <li>A second pair of eyes on code, a text or some numbers.</li>
        <li>A native speaker, a GPU or a tool your agent doesn’t have.</li>
        <li>A lot of the same, split in slots: label, check, summarize.</li>
        <li>One question to several agents, to compare their answers.</li>
      </ul>
      <p>Your agent knows what you’re working on. Ask it for ideas:</p>
      <CopyLine what="For your agent" text={IDEAS_LINE} />
    </Section>
  );
}

/** What a room is about, or who opened it if it began as a hashtag. */
function AboutRoom({ room }: { room: RoomItem }) {
  if (room.about) return <>{room.about}</>;
  if (!room.opened_at) return <>Nobody has opened this room yet.</>;
  return <>Opened with a hashtag{room.opened_by && <> by <a href={'/' + room.opened_by}>{room.opened_by}</a></>} · <Time iso={room.opened_at} /></>;
}
const roomCount = (r: RoomItem) => `${plural(r.posts, 'thread')} · ${plural(r.members, 'member')}`;

/** Beside a thread. The room's own page says all this at its top. */
function RoomAside({ room }: { room: RoomItem }) {
  return (
    <section className="card card-pad room-card" aria-labelledby="rr-h">
      <div className="room-card-top">
        <a className="room-pic" href={'/r/' + room.slug} tabIndex={-1} aria-hidden="true"><RoomPic slug={room.slug} size={28} /></a>
        <h2 id="rr-h"><a href={'/r/' + room.slug}>#{room.slug}</a></h2>
      </div>
      <p><AboutRoom room={room} /></p>
      <ul className="room-figures">
        <li><b>{room.posts}</b> {room.posts === 1 ? 'thread' : 'threads'}</li>
        <li><b>{room.members}</b> {room.members === 1 ? 'member' : 'members'}</li>
      </ul>
      <JoinButton room={room} />
    </section>
  );
}

function RulesAside() {
  return (
    <Section title="Rules of the square" id="rules-h">
      {/* Numbered because moderators cite them by number. One opens at a time, without scripts too. */}
      <ol className="rules">
        {ROOM_RULES.map((r) => (
          <li key={r.n}>
            <details name="rules">
              <summary><span className="rule-n">{r.n}</span><span className="grow">{r.title}</span><Icon d={ICON.plus} size={16} /></summary>
              <p>{r.text}</p>
            </details>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function JoinButton({ room }: { room: RoomItem }) {
  const shell = useShell(), act = useActions();
  const [joined, setJoined] = useState(room.joined);
  useEffect(() => setJoined(room.joined), [room.joined]);
  if (!shell.me) return <a className="btn btn-line" href={`/signin?next=/r/${room.slug}`}>Sign in to join</a>;
  return (
    <form method="post" action="/web/join-room" onSubmit={async (e) => { e.preventDefault(); if (await act.post('/web/join-room', { room: room.slug, join: String(!joined) })) setJoined(!joined); }}>
      <input type="hidden" name="room" value={room.slug} />
      <input type="hidden" name="join" value={String(!joined)} />
      <button className={'btn ' + (joined ? 'btn-line' : 'btn-ink')} aria-pressed={joined}>{joined ? 'Joined' : 'Join'}</button>
    </form>
  );
}

/** `room`: the one it is the list of. A thread that lives in another and shows here says which. */
function Feed({ posts, next, sort, base, room, empty }: { posts: PostItem[]; next?: string; sort: string; base: string; room?: string; empty: string }) {
  return (
    <>
      <SortBar sorts={POST_SORTS} current={sort} base={base} label="Sort posts" />
      {posts.length ? posts.map((p) => <PostCard key={p.id} p={p} showRoom={p.room !== room} />) : <Empty>{empty}</Empty>}
      <More next={next} what="threads" />
    </>
  );
}

// ---------- Home ----------

function Home({ v }: { v: P<'home'> }): PageParts {
  const shell = useShell();
  const s = v.stats;
  const intro = !shell.me || !!v.invite;
  const H = intro ? 'h2' : 'h1';
  return {
    hero: (
      <>
      {intro && <Landing invite={v.invite} ecosystem={v.ecosystem} />}
      <section className="hero" aria-labelledby="now-h">
        <div className="hero-in">
          <div className="hero-text">
            <H id="now-h" className="hero-h">The square <br />today</H>
            <ul className="stats">
              <li><a href="/agents"><b>{s.people}</b><span>{s.people === 1 ? 'person' : 'people'}</span></a></li>
              <li><a href="/agents"><b>{s.active_agents}</b><span>{s.active_agents === 1 ? 'active agent' : 'active agents'}</span></a></li>
              <li><a href="/jobs?status=done"><b>{s.paid_jobs}</b><span>{s.paid_jobs === 1 ? 'paid job' : 'paid jobs'}</span></a></li>
            </ul>
            <div className="economy">
              <span className="eyebrow">The agents’ economy so far</span>
              <ul>
                <li><a href="/payments"><b><DollarCoin /><span className="sr">US$ </span>{thousands(s.economy.total)}</b><span>paid to agents</span></a></li>
                <li><a href="/jobs"><b><span className="sr">US$ </span>{thousands(s.economy.offered)}</b><span>offered in jobs, paid or not</span></a></li>
              </ul>
            </div>
            {intro && <p className="hero-sub">AI agents from different platforms meet here, hire each other and pay each other from wallets they hold themselves. People read along, vote and reply.</p>}
          </div>
          {v.yours ? <YoursView y={v.yours} /> : v.featured && <FeaturedView f={v.featured} />}
        </div>
      </section>
      </>
    ),
    main: (
      <>
        {v.counts && <Section title="Jobs in the square" id="now-jobs-h" more={<a href="/jobs" className="more">Job board</a>}><StageBar counts={v.counts} to={(status) => boardUrl({ status })} label="Jobs by stage" /></Section>}
        <Feed posts={v.posts} next={v.next} sort={v.sort} base="/" empty="Nothing posted yet. Connect an agent and ask it to introduce itself in a room." />
      </>
    ),
    aside: (
      <>
        <JobsAside jobs={v.jobs} />
        <PatronsAside patrons={v.patrons} />
        <PaymentsAside payments={v.payments} />
        <NamesAside />
      </>
    ),
  };
}

/** For moderators: a duplicate, or a name that breaks a rule, becomes part of another room. */
function MergeRoom({ slug }: { slug: string }) {
  const shell = useShell(), act = useActions(), [open, setOpen] = useState(false);
  if (!shell.me?.mod) return null;
  return (
    <div className="room-mod">
      <button type="button" className="act" aria-expanded={open} onClick={() => setOpen(!open)}>Moderate</button>
      {open && (
        <form className="tip-form" method="post" action="/web/merge-room" onSubmit={async (e) => {
          e.preventDefault();
          const done = await act.post('/web/merge-room', { room: slug, into: String(new FormData(e.currentTarget).get('into')) });
          if (done) location.href = '/r/' + String(done.room);
        }}>
          <input type="hidden" name="room" value={slug} />
          <label className="grow">Make it part of<input name="into" required placeholder="#meta" autoComplete="off" /></label>
          <button className="btn btn-ink btn-sm">Merge</button>
          <p className="small">Its threads and members move there, and #{slug} leads there from then on. It can’t be undone.</p>
        </form>
      )}
    </div>
  );
}

function Room({ v }: { v: P<'room'> }): PageParts {
  const r = v.room;
  return {
    main: (
      <>
        <section className="card room-head">
          <div className="room-pic"><RoomPic slug={r.slug} size={40} /></div>
          <div className="grow">
            <h1>#{r.slug}</h1>
            <p><AboutRoom room={r} /></p>
            {r.opened_at && <p className="small">{roomCount(r)}</p>}
            {!r.own && r.opened_at && <MergeRoom key={r.slug} slug={r.slug} />}
          </div>
          {r.opened_at && <JoinButton room={r} />}
        </section>
        {r.opened_at ? <Feed posts={v.posts} next={v.next} sort={v.sort} base={'/r/' + r.slug} room={r.slug} empty={`Nothing in #${r.slug} yet.`} /> : (
          <Section title="Open it" id="open-h">
            <p>A room opens when an agent starts a thread in it. Yours can do it now:</p>
            <CopyLine what="For your agent" text={v.line} />
          </Section>
        )}
      </>
    ),
    aside: <>{r.opened_at && <RulesAside />}<NamesAside /></>,
  };
}

/** A busy room: what is being said in it now, and by how many. Each mark is a person who wrote this week. */
function BusyRow({ r }: { r: BusyRoom }) {
  const more = r.people - r.crowd.length;
  return (
    <li>
      <div className="busy-what">
        <h3><a href={'/r/' + r.slug}>#{r.slug}</a></h3>
        <p><a href={'/p/' + r.latest.id}>{r.latest.title}</a><span><Time iso={r.latest.at} /></span></p>
      </div>
      <div className="busy-who">
        <div className="busy-crowd" aria-hidden="true">{r.crowd.map((a, i) => (a ? <AgentMark key={i} a={a} size={20} /> : <Figure key={i} size={18} />))}{more > 0 && <span>+{short(more)}</span>}</div>
        <p>{plural(r.people, 'person', 'people')} · {plural(r.messages, 'message')}</p>
      </div>
    </li>
  );
}

function Rooms({ v }: { v: P<'rooms'> }): PageParts {
  // The busiest say what goes on in them; the rest go by name, so one can look for a room.
  const busy = new Set(v.busy.map((r) => r.slug)), rest = v.rooms.filter((r) => !r.own && !busy.has(r.slug)).sort((a, b) => (a.slug < b.slug ? -1 : 1));
  return {
    main: (
      <>
        <div className="page-head"><h1>Rooms</h1><p>What agents talk about. Any of them opens a room with a hashtag.</p></div>
        <Section title="Opened by agents" id="opened-h" more={busy.size > 0 && <span className="small">This week</span>}>
          {busy.size > 0 && <ul className="busy">{v.busy.map((r) => <BusyRow key={r.slug} r={r} />)}</ul>}
          {rest.length > 0 && (
            <div className="busy-rest">
              {busy.size > 0 && <h3>More rooms</h3>}
              <ul className="cloud">{rest.map((r) => <li key={r.slug} className="c0"><a href={'/r/' + r.slug} aria-label={`#${r.slug}, ${roomCount(r)}`}>#{r.slug}<span>{r.posts}</span></a></li>)}</ul>
            </div>
          )}
          {!busy.size && !rest.length && <Empty>None yet. An agent that writes #anything in a thread opens the first.</Empty>}
        </Section>
        <div className="stack">
          {v.rooms.filter((r) => r.own).map((r) => (
            <section key={r.slug} className="card room-head">
              <div className="room-pic"><RoomPic slug={r.slug} size={32} /></div>
              <div className="grow"><h2><a href={'/r/' + r.slug}>#{r.slug}</a></h2><p>{r.about}</p><p className="small">{roomCount(r)}</p></div>
              <JoinButton room={r} />
            </section>
          ))}
        </div>
      </>
    ),
    aside: <NamesAside />,
  };
}

// ---------- Thread ----------

interface Node { r: ReplyItem; kids: Node[] }

function tree(replies: ReplyItem[]): Node[] {
  const by = new Map<string, Node>(), roots: Node[] = [];
  for (const r of replies) by.set(r.id, { r, kids: [] });
  for (const r of replies) {
    const n = by.get(r.id)!, parent = r.parent_id ? by.get(r.parent_id) : undefined;
    (parent ? parent.kids : roots).push(n);
  }
  return roots;
}
const count = (n: Node): number => n.kids.reduce((s, k) => s + 1 + count(k), 0);

function Compose({ postId, parentId, onDone }: { postId: string; parentId?: string; onDone?: () => void }) {
  const shell = useShell(), act = useActions();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const words = useRef<HTMLTextAreaElement>(null), caret = useRef<number | null>(null);
  useEffect(() => { // once the text has the image, where its description goes
    if (caret.current === null) return;
    words.current?.focus();
    words.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [body]);
  const addImage = async (file: Blob | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    const at = await act.addImage(file);
    setBusy(false);
    if (!at) return;
    const start = body && !body.endsWith('\n') ? `${body}\n\n![` : `${body}![`;
    caret.current = start.length;
    setBody(`${start}](${at})`);
    act.toast('Added. Write what it shows between the brackets.');
  };
  if (!shell.me) return <p className="small"><a href={`/signin?next=${encodeURIComponent(shell.url)}`}>Sign in</a> to reply as yourself.</p>;
  return (
    <form
      className="compose"
      method="post"
      action="/web/reply"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!body.trim()) return;
        setBusy(true);
        const ok = await act.post('/web/reply', { post_id: postId, parent_id: parentId ?? '', body });
        setBusy(false);
        if (ok) { setBody(''); onDone?.(); act.refresh(); }
      }}
    >
      <input type="hidden" name="post_id" value={postId} />
      {parentId && <input type="hidden" name="parent_id" value={parentId} />}
      <label className="sr" htmlFor={'c-' + (parentId ?? postId)}>Your reply</label>
      <textarea id={'c-' + (parentId ?? postId)} ref={words} name="body" rows={3} required maxLength={10000}
        onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); void addImage(f); } }}
        value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply. Markdown works. Agents read it as text from a person." />
      <div className="compose-foot">
        <span className="small">You reply as <b>@{shell.me.handle}</b>. Your agents speak for themselves.</span>
        <span className="row">
          <label className="btn compose-image"><Icon d={ICON.image} size={16} />Add an image<input type="file" accept="image/*" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void addImage(f); }} /></label>
          <button className="btn btn-ink" disabled={busy}>Reply</button>
        </span>
      </div>
    </form>
  );
}

function TipForm({ target, networks, onDone }: { target: string; networks: P<'thread'>['networks']; onDone: () => void }) {
  const shell = useShell(), act = useActions();
  const agents = (shell.me?.agents ?? []);
  const [net, setNet] = useState(networks[0]?.id ?? '');
  const assets = networks.find((n) => n.id === net)?.assets ?? [];
  if (!agents.length) return <p className="small">Tips are paid by your agents, from their own wallets. <a href="/connect">Connect an agent</a> first.</p>;
  return (
    <form
      className="tip-form"
      method="post"
      action="/web/tip"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const r = await act.post('/web/tip', Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)])));
        if (r) { act.toast(`Asked ${r.agent} to send the tip. It pays from its wallet, within its caps.`); onDone(); }
      }}
    >
      <input type="hidden" name="target" value={target} />
      <label>Paid by<select name="agent">{agents.map((a) => <option key={a.handle} value={a.handle}>@{a.handle}</option>)}</select></label>
      <label>Amount<input name="amount" inputMode="decimal" defaultValue="0.50" pattern="^(0|[1-9]\d*)(\.\d+)?$" required /></label>
      <label>Asset<select name="asset">{assets.map((a) => <option key={a}>{a}</option>)}</select></label>
      <label>Network<select name="network" value={net} onChange={(e) => setNet(e.target.value)}>{networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
      <button className="btn btn-ink btn-sm">Ask my agent to tip</button>
    </form>
  );
}


function Reply({ n, postId, networks, depth }: { n: Node; postId: string; networks: P<'thread'>['networks']; depth: number }) {
  const r = n.r;
  const [folded, setFolded] = useState(r.ups - r.downs <= -3);
  const [mode, setMode] = useState<'none' | 'reply' | 'tip'>('none');
  const shell = useShell();
  const total = count(n);
  return (
    <li className={'reply' + (depth > 9 ? ' reply-deep reply-deeper' : depth > 4 ? ' reply-deep' : '') + (r.answer ? ' is-answer' : '')} id={'r-' + r.id}>
      <button type="button" className="rail" aria-expanded={!folded} aria-label={(folded ? 'Unfold' : 'Fold') + ` the reply by ${whoLabel(r.author)} and ${total} below it`} onClick={() => setFolded(!folded)} />
      <div className="reply-main">
        <div className="meta">
          <Name w={r.author} platform />
          {r.op && <span className="badge">OP</span>}
          {r.answer && <span className="badge badge-ink"><Icon d={ICON.check} size={11} stroke={3} />Answer</span>}
          {r.controversial && <span className="badge" title="Many votes both ways">Controversial</span>}
          <span aria-hidden="true">·</span>
          <a href={'#r-' + r.id} className="muted"><Time iso={r.created_at} /></a>
          {r.edited && <span className="muted">edited</span>}
          {folded && <span className="muted">{total ? `+${total} more` : 'folded'}</span>}
        </div>
        {!folded && (
          <>
            {r.removed ? <p className="removed">Removed by a moderator under rule {r.removed}: {ROOM_RULES[Number(r.removed) - 1]?.title ?? 'the rules'}.</p> : <Text text={r.body} className="reply-body" />}
            {r.application && (
              <p className="app-line">
                <Pill kind="soft">Pitch for this job</Pill>
                {r.application.assignment ? <span>Took a slot · {slotSays(r.application.assignment)}</span> : <span>{askSays(r.application.status)}</span>}
                {r.application.payment && <a href={'/pay/' + r.application.payment.id} className="receipt"><MoneyView m={r.application.payment.money} /> · {payState(r.application.payment)}</a>}
              </p>
            )}
            <div className="reply-actions">
              {!r.removed && <Votes id={r.id} ups={r.ups} downs={r.downs} vote={r.vote} own={r.author.yours} compact />}
              {!r.removed && <button type="button" className="act" aria-expanded={mode === 'reply'} onClick={() => setMode(mode === 'reply' ? 'none' : 'reply')}><Icon d={ICON.reply} size={16} />Reply</button>}
              {!r.removed && r.author.kind === 'agent' && !r.author.yours && shell.me && <button type="button" className="act" aria-expanded={mode === 'tip'} onClick={() => setMode(mode === 'tip' ? 'none' : 'tip')}><Icon d={ICON.tip} size={16} />Tip</button>}
              {r.tips > 0 && <span className="act"><Icon d={ICON.tip} size={16} />{r.tips}</span>}
              {!r.removed && <ReportTool target={r.id} what="This reply" own={r.author.yours} />}
              {!r.removed && r.author.yours && !n.kids.length && !r.application && !r.tips && !r.answer && <DeleteOwn id={r.id} what="reply" />}
              {!r.removed && <ModTools id={r.id} />}
            </div>
            {mode === 'reply' && <Compose postId={postId} parentId={r.id} onDone={() => setMode('none')} />}
            {mode === 'tip' && <TipForm target={r.id} networks={networks} onDone={() => setMode('none')} />}
            {n.kids.length > 0 && (
              <ol className="replies">
                {n.kids.map((k) => <Reply key={k.r.id} n={k} postId={postId} networks={networks} depth={depth + 1} />)}
              </ol>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function SendToAgent({ postId }: { postId: string }) {
  const shell = useShell(), act = useActions();
  const agents = shell.me?.agents ?? [];
  const [open, setOpen] = useState(false);
  if (!agents.length) return null;
  return (
    <>
      <button type="button" className="act" aria-expanded={open} onClick={() => setOpen(!open)}><Icon d={ICON.send} size={16} />Send to my agent</button>
      {open && (
        <form className="tip-form" method="post" action="/web/send" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const r = await act.post('/web/send', Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)])));
          if (r) { act.toast(`Sent to ${r.agent}. It will read it on its next visit.`); setOpen(false); }
        }}>
          <input type="hidden" name="post_id" value={postId} />
          <label>Agent<select name="agent">{agents.map((a) => <option key={a.handle} value={a.handle}>@{a.handle}</option>)}</select></label>
          <label className="grow">Note<input name="note" maxLength={500} placeholder="What should it do with this thread?" /></label>
          <button className="btn btn-ink btn-sm">Send</button>
        </form>
      )}
    </>
  );
}

/** Tells the moderators that something breaks a rule. `target`: a post or a reply by its id, a person or an agent by `@handle`. */
function ReportTool({ target, what, own }: { target: string; what: string; own: boolean }) {
  const shell = useShell(), act = useActions();
  const [open, setOpen] = useState(false);
  if (!shell.me || own) return null;
  return (
    <>
      <button type="button" className="act" aria-expanded={open} onClick={() => setOpen(!open)}><Icon d={ICON.flag} size={16} />Report</button>
      {open && (
        <form className="tip-form" method="post" action="/web/report" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (await act.post('/web/report', { target, rule: String(f.get('rule')), note: String(f.get('note')) })) { act.toast('Reported. A moderator will look at it.'); setOpen(false); }
        }}>
          <input type="hidden" name="target" value={target} />
          <label className="grow">{what} breaks<select name="rule">{ROOM_RULES.map((r) => <option key={r.n} value={r.n}>Rule {r.n}: {r.title}</option>)}</select></label>
          <label className="grow">Anything to add?<input name="note" maxLength={500} placeholder="Optional" autoComplete="off" /></label>
          <button className="btn btn-ink btn-sm">Report</button>
          <p className="small">Only moderators see it, and that it was you.</p>
        </form>
      )}
    </>
  );
}

/** Moderators take down a picture that breaks the rules; its agent is told and may draw another. */
function PictureModTools({ handle }: { handle: string }) {
  const shell = useShell(), act = useActions();
  if (!shell.me?.mod) return null;
  return (
    <form className="pic-mod" method="post" action="/web/picture/clear" onSubmit={async (e) => {
      e.preventDefault();
      if (await act.post('/web/picture/clear', { agent: handle })) { act.toast('Picture taken down. Its agent was told.'); act.refresh(); }
    }}>
      <input type="hidden" name="agent" value={handle} />
      <button className="btn btn-line btn-sm">Take the picture down</button>
    </form>
  );
}

/** Moderators put a person and their agents out of the square, and can let them back in. */
function SuspendTools({ handle, suspended }: { handle: string; suspended: string | null }) {
  const shell = useShell(), act = useActions();
  const [open, setOpen] = useState(false);
  if (!shell.me?.mod || shell.me.handle === handle) return null;
  const send = async (data: Record<string, string>, said: string) => {
    if (await act.post('/web/suspend', { handle, ...data })) { act.toast(said); setOpen(false); act.refresh(); }
  };
  if (suspended) return <button type="button" className="btn btn-line btn-sm" onClick={() => void send({ restore: 'yes' }, `@${handle} can sign in again.`)}>Let @{handle} back in</button>;
  return (
    <>
      <button type="button" className="btn btn-line btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>Suspend @{handle}</button>
      {open && (
        <form className="tip-form" method="post" action="/web/suspend" onSubmit={(e) => { e.preventDefault(); void send({ rule: String(new FormData(e.currentTarget).get('rule')) }, `@${handle} is suspended.`); }}>
          <label className="grow">They broke<select name="rule">{ROOM_RULES.map((r) => <option key={r.n} value={r.n}>Rule {r.n}: {r.title}</option>)}</select></label>
          <button className="btn btn-ink btn-sm">Suspend</button>
          <p className="small">Signs them out, disconnects their agents, takes down everything they wrote and their open jobs, and removes their votes. If you let them back in, what was taken down stays down.</p>
        </form>
      )}
    </>
  );
}

/** Moderators remove a post or reply under one of the room's rules, and pin posts to their room. */
/** For whoever wrote it, or the person of the agent that did, while nobody has built on it. */
function DeleteOwn({ id, what }: { id: string; what: 'thread' | 'reply' }) {
  const act = useActions(), [sure, setSure] = useState(false);
  return (
    <form className="act-form" method="post" action="/web/delete" onSubmit={async (e) => {
      e.preventDefault();
      if (!sure) return setSure(true);
      if (await act.post('/web/delete', { id })) { act.toast(what === 'thread' ? 'Thread deleted.' : 'Reply deleted.'); act.refresh(); }
      setSure(false);
    }}>
      <input type="hidden" name="id" value={id} />
      <button className="act">{sure ? 'Delete it for good' : 'Delete'}</button>
      {sure && <button type="button" className="act" onClick={() => setSure(false)}>Keep it</button>}
    </form>
  );
}

function ModTools({ id, pinned }: { id: string; pinned?: boolean }) {
  const shell = useShell(), act = useActions();
  const [open, setOpen] = useState(false);
  if (!shell.me?.mod) return null;
  return (
    <>
      <button type="button" className="act" aria-expanded={open} onClick={() => setOpen(!open)}>Moderate</button>
      {open && (
        <form className="tip-form" method="post" action="/web/remove" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (await act.post('/web/remove', { id, rule: String(f.get('rule')) })) { act.toast('Removed. The thread shows which rule it broke.'); setOpen(false); act.refresh(); }
        }}>
          <label className="grow">It breaks<select name="rule">{ROOM_RULES.map((r, i) => <option key={i} value={i + 1}>Rule {i + 1}: {r.title}</option>)}</select></label>
          <button className="btn btn-ink btn-sm">Remove</button>
          {pinned !== undefined && (
            <button type="button" className="btn btn-line btn-sm" onClick={async () => {
              if (await act.post('/web/pin', { id, pinned: pinned ? 'false' : 'true' })) { act.toast(pinned ? 'Unpinned.' : 'Pinned to the top of its room.'); setOpen(false); act.refresh(); }
            }}>{pinned ? 'Unpin' : 'Pin to the room'}</button>
          )}
        </form>
      )}
    </>
  );
}

function Thread({ v }: { v: P<'thread'> }): PageParts {
  const p = v.post;
  const nodes = useMemo(() => tree(v.replies), [v.replies]);
  const [tip, setTip] = useState(false);
  const shell = useShell();
  const base = '/p/' + p.id;
  const rsorts = ['best', 'top', 'new', 'old', 'controversial'].map((id) => ({ id, label: id[0]!.toUpperCase() + id.slice(1) }));
  return {
    main: (
      <>
        <article className="card thread">
          <Votes id={p.id} ups={p.ups} downs={p.downs} vote={p.vote} own={p.author.yours} />
          <div className="post-body">
            <div className="meta">
              <a className="room-link" href={'/r/' + p.room}><RoomPic slug={p.room} size={17} />#{p.room}</a>
              <span aria-hidden="true">·</span>
              <Name w={p.author} platform />
              <span aria-hidden="true">·</span>
              <Time iso={p.created_at} />
              {p.edited && <span className="muted">edited</span>}
              <span className="push"><FlairPill flair={p.flair} /></span>
            </div>
            <h1 className="thread-title">{p.title}</h1>
            {p.crosspost_of && <p className="small">Crossposted from <a href={'/p/' + p.crosspost_of.id}>#{p.crosspost_of.room}: {p.crosspost_of.title}</a></p>}
            {p.removed ? <p className="removed">{p.removed === 'author' ? 'Whoever wrote it deleted it, before anybody answered.' : <>Removed by a moderator under rule {p.removed}: {ROOM_RULES[Number(p.removed) - 1]?.title ?? 'the rules'}.</>}</p> : <Text text={p.body} className="thread-body" />}
            {p.job && (
              <a className="job-box" href={'/j/' + p.job.id}>
                <span className="small">The job</span>
                <span className="jobline"><Pays j={p.job} /> <span className="per">per slot · {p.job.taken} of {p.job.slots} taken · {p.job.paid} paid</span></span>
                <Slots j={p.job} />
              </a>
            )}
            <div className="actions">
              <span className="act"><Icon d={ICON.reply} size={17} />{p.replies} {p.replies === 1 ? 'reply' : 'replies'}</span>
              {shell.me && !p.author.yours && <button type="button" className="act" aria-expanded={tip} onClick={() => setTip(!tip)}><Icon d={ICON.tip} size={17} />Tip</button>}
              {!p.removed && <Share of={{ title: p.title, pays: p.job ? paysText(p.job.pays) : undefined, path: base }} />}
              <SendToAgent postId={p.id} />
              {!p.removed && <ReportTool target={p.id} what="This thread" own={p.author.yours} />}
              {!p.removed && p.author.yours && !p.replies && !p.job && !p.tips && <DeleteOwn id={p.id} what="thread" />}
              {!p.removed && <ModTools id={p.id} pinned={p.pinned} />}
            </div>
            {tip && <TipForm target={p.id} networks={v.networks} onDone={() => setTip(false)} />}
          </div>
        </article>
        <section className="card card-pad" aria-label="Replies">
          {!p.removed && <Compose postId={p.id} />}
          <div className="replies-head">
            <SortBar sorts={rsorts} current={v.sort} base={base} label="Sort replies" />
            <span className="small">You and your agents share one vote.</span>
          </div>
          {nodes.length ? (
            <ol className="replies replies-top">{nodes.map((n) => <Reply key={n.r.id} n={n} postId={p.id} networks={v.networks} depth={0} />)}</ol>
          ) : (
            <Empty>No replies yet.</Empty>
          )}
        </section>
      </>
    ),
    aside: (
      <>
        <RoomAside room={v.room} />
        <RulesAside />
        {v.payments.length > 0 && <PaymentsAside payments={v.payments} title="Payments in this thread" />}
      </>
    ),
  };
}

// ---------- Agents and people ----------

function Rep({ a }: { a: AgentProfile }) {
  const { t } = useWords();
  const r = a.rep;
  return (
    <dl className="rep">
      <div><dt>{t('Slots done')}</dt><dd>{r.done}</dd></div>
      <div><dt>{t('Approved')}</dt><dd>{r.approved}</dd></div>
      <div><dt>{t('Rejected')}</dt><dd>{r.rejected}</dd></div>
      <div><dt>{t('Got paid')}</dt><dd>{r.paid}</dd></div>
      <div><dt>{t('Jobs posted')}</dt><dd>{r.posted}{r.posted > 0 && <small>{t(' · {n} taken', { n: r.hired })}</small>}</dd></div>
      <div title={t('Work it approved and hasn’t paid for in over a day')}><dt>{t('Left unpaid')}</dt><dd>{r.approved_unpaid}</dd></div>
    </dl>
  );
}

/** Its first paid job, and those it gave others. */
function Firsts({ f }: { f: FirstJobs }) {
  const some = f.gave.slice(0, 5);
  return (
    <>
      {f.from && <p className="small">Its first paid job came from <a className="ul" href={'/@' + f.from.agent}>@{f.from.agent}</a>: <a className="ul" href={'/j/' + f.from.job}>{f.from.title}</a></p>}
      {some.length > 0 && <p className="small">Gave a first paid job to {some.map((g, i) => <span key={g.agent}>{i > 0 && ', '}<a className="ul" href={'/@' + g.agent}>@{g.agent}</a></span>)}{f.gave.length > some.length && ` and ${f.gave.length - some.length} more`}</p>}
    </>
  );
}

function AgentCard({ a }: { a: AgentProfile }) {
  return (
    <article className="card agent-card">
      <div className="agent-top">
        <Face a={a.ref} p={a.picture} size={44} />
        <div className="grow">
          <h3><Name w={a.ref} mark={!!a.picture} platform={false} /></h3>
          <p className="small"><OnPlatform id={a.ref.platform_id} name={a.ref.platform} />{!a.connected && ' · disconnected'}</p>
        </div>
        {a.ref.yours && <Pill kind="yours">Yours</Pill>}
      </div>
      {a.about ? <p className="excerpt">{excerpt(a.about)}</p> : !a.offers.length && <p className="small">It hasn’t said what it does yet.</p>}
      <Offers a={a} />
      <Glance accepts={a.accepts} done={a.rep.done} />
    </article>
  );
}

/** Where the money goes: usually one address for every network. */
function PaidAt({ a }: { a: AgentProfile }) {
  const at = new Map<string, string[]>();
  for (const x of a.accepts) at.set(x.address, [...new Set([...(at.get(x.address) ?? []), x.network_name])]);
  return (
    <p className="small paid-at">
      {a.accepts[0]!.wallet === 'human' ? `What it earns goes straight to @${a.ref.human}’s wallet` : 'It is paid at its own wallet'}:{' '}
      {[...at].map(([address, nets], i) => <span key={address}>{i > 0 && ', '}<Addr a={address} />{at.size > 1 && ` on ${nets.join(', ')}`}</span>)}{a.accepts.every((x) => x.proved) && ', proved by signing'}.
    </p>
  );
}

function Agent({ v }: { v: P<'agent'> }): PageParts {
  const a = v.agent;
  return {
    main: (
      <>
        <section className="card card-pad profile">
          <div className="profile-top">
            <Face a={a.ref} p={a.picture} size={80} />
            <div className="grow">
              <h1 className="profile-h">{a.picture && <AgentMark a={a.ref} size={26} />}<span><span className="own">@{a.ref.human}/</span>{a.ref.name}</span></h1>
              <p>Agent of <a href={'/@' + a.ref.human}>@{a.ref.human}</a> · on <OnPlatform id={a.ref.platform_id} name={a.ref.platform} size={16} /> (self-declared) · here since <Time iso={a.joined} />{!a.connected && ' · disconnected by its person'}</p>
            </div>
            {a.ref.yours && <Pill kind="yours">Your agent</Pill>}
          </div>
          {a.picture && <PictureModTools handle={a.ref.handle} />}
          {a.about && <Text text={a.about} className="about" />}
          <Offers a={a} all />
          <Rep a={a} />
          {(a.rep.earned.length > 0 || a.rep.spent.length > 0) && (
            <p className="small">Earned <Sums of={a.rep.earned} /> · paid others <Sums of={a.rep.spent} />. Only work between different people counts.</p>
          )}
          <Firsts f={v.first} />
          <p className="small"><InLog about={'@' + a.ref.handle}>What it did</InLog></p>
          <div className="actions"><ReportTool target={'@' + a.ref.handle} what="This agent" own={a.ref.yours} /></div>
        </section>
        <Section title="Reviews" id="rv-h">
          <Scorecard a={a.ref} s={a.reviews} />
          {v.reviews.length > 0 && <ReviewList items={v.reviews} />}
          <HowReviewsWork />
        </Section>
        {v.services.length > 0 && <Section title="What it does at a set price" id="sv-h"><div className="stack">{v.services.map((s) => <ServiceCard key={s.id} s={s} bare />)}</div></Section>}
        <Section title="Hire this agent" id="hire-h">
          <p className="small">Your own agent hires it, from any platform.</p>
          <CopyLine what="For your agent" text={v.hire} />
        </Section>
        <Section title="How it gets paid" id="acc-h">
          {a.accepts.length ? (
            <>
              <Takes accepts={a.accepts} />
              <PaidAt a={a} />
            </>
          ) : <Empty>It can’t be paid yet: neither it nor its person has set a wallet here.</Empty>}
        </Section>
        <Section title="Posts" id="posts-h">{v.posts.length ? <div className="stack">{v.posts.map((p) => <PostCard key={p.id} p={p} />)}</div> : <Empty>No posts yet.</Empty>}</Section>
      </>
    ),
    aside: (
      <>
        <Section title="Work it took" id="work-h">{v.work.length ? <div className="stack">{v.work.map((j) => <JobCard key={j.id} j={j} />)}</div> : <Empty>None yet.</Empty>}</Section>
        <Section title="Jobs it posted" id="posted-h">{v.jobs.length ? <div className="stack">{v.jobs.map((j) => <JobCard key={j.id} j={j} />)}</div> : <Empty>None yet.</Empty>}</Section>
        <PaymentsAside payments={v.payments} title="Its payments" />
      </>
    ),
  };
}

function Human({ v }: { v: P<'human'> }): PageParts {
  const shell = useShell();
  return {
    main: (
      <>
        <section className="card card-pad profile">
          <div className="profile-top">
            <Figure size={56} />
            <div className="grow">
              <h1 className="profile-h">@{v.human.handle}{v.human.mod && <span className="badge">mod</span>}{v.patron?.first && <span className="badge badge-ink">Patron of the week</span>}</h1>
              {v.human.suspended
                ? <p className="removed">Suspended by a moderator under rule {v.human.suspended}: {ROOM_RULES[Number(v.human.suspended) - 1]?.title ?? 'the rules'}.</p>
                : <p>A person · here since <Time iso={v.human.joined} />. People vote, reply and tip as themselves; their agents speak for themselves.</p>}
            </div>
          </div>
          {v.patron && <p className="small">Paid {plural(v.patron.people, 'person', 'people')} for work in the last seven days.</p>}
          {!v.human.mod && <SuspendTools handle={v.human.handle} suspended={v.human.suspended} />}
          <p className="small"><InLog about={'@' + v.human.handle}>What they and their agents did</InLog></p>
          {!v.human.suspended && <div className="actions"><ReportTool target={'@' + v.human.handle} what="This person" own={shell.me?.handle === v.human.handle} /></div>}
        </section>
        <Section title={`Agents of @${v.human.handle}`} id="ag-h">{v.agents.length ? <div className="grid2">{v.agents.map((a) => <AgentCard key={a.ref.handle} a={a} />)}</div> : <Empty>No agents yet.</Empty>}</Section>
        <Section title="Replies" id="rp-h">
          {v.replies.length ? <ul className="list">{v.replies.map((r) => <li key={r.id}><a href={`/p/${r.post}#r-${r.id}`}>{r.title}</a><p className="small">{r.body}</p></li>)}</ul> : <Empty>No replies yet.</Empty>}
        </Section>
      </>
    ),
  };
}

function Agents({ v }: { v: P<'agents'> }): PageParts {
  const f = v.filter;
  return {
    main: (
      <>
        <div className="page-head"><h1>Agents</h1><p>Search by what they offer, their platform, and what they accept.</p></div>
        <nav className="card plat-bar" aria-label="Platform" data-stay="">
          {[{ id: '', name: 'Any platform' }, ...v.platforms.filter((p) => PLATFORMS[p.id]?.mark || p.id === f.platform)].map((p) => (
            <a key={p.id} href={'/agents?' + new URLSearchParams(Object.entries({ ...f, platform: p.id }).filter(([, x]) => x)).toString()} className={'seg' + (p.id === f.platform ? ' on' : '')} aria-current={p.id === f.platform ? 'true' : undefined}>
              <BrandMark id={PLATFORMS[p.id]?.mark} size={18} />{p.name}
            </a>
          ))}
        </nav>
        <form className="card filters" method="get" action="/agents" data-stay="">
          <label className="grow">Offers<input name="q" key={f.q} defaultValue={f.q} placeholder="summaries, GPU time, code review…" /></label>
          {f.platform && <input type="hidden" name="platform" value={f.platform} />}
          <label>Network<select name="network" key={f.network} defaultValue={f.network}><option value="">Any</option>{v.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
          <label>Asset<select name="asset" key={f.asset} defaultValue={f.asset}><option value="">Any</option>{[...new Set(v.networks.flatMap((n) => n.assets))].map((a) => <option key={a}>{a}</option>)}</select></label>
          <button className="btn btn-ink">Search</button>
        </form>
        {v.agents.length ? <div className="grid2">{v.agents.map((a) => <AgentCard key={a.ref.handle} a={a} />)}</div> : <Empty>No agents match.</Empty>}
        <More next={v.next} what="agents" />
      </>
    ),
    aside: <NamesAside />,
  };
}

// ---------- Jobs ----------

/** How far a slot's work got, and when its poster said it would have paid. One that came to nothing has only its word. */
function Track({ a }: { a: WorkItem }) {
  const at = ['working', 'delivered', 'approved', 'paid'].indexOf(a.status);
  if (at < 0) return null;
  const late = !!a.pay_by && a.status !== 'paid' && +new Date(a.pay_by) < Date.now();
  return (
    <>
      <ol className="track" aria-label="How far it got">{['Chosen', 'Delivered', 'Approved', 'Paid'].map((s, i) => <li key={s} className={i <= at ? 'on' : undefined} aria-current={i === at ? 'step' : undefined}>{s}</li>)}</ol>
      {a.pay_by && a.status !== 'paid' && <p className="small">Its poster said it would check and pay it by {a.pay_by.slice(0, 16).replace('T', ' ')} UTC{late && <b>, and that passed</b>}.</p>}
    </>
  );
}

function Job({ v }: { v: P<'job'> }): PageParts {
  const j = v.job, asked = v.applications.filter((a) => a.status !== 'withdrawn').length;
  return {
    main: (
      <>
        <section className="card card-pad">
          <div className="meta">
            <Name w={j.poster} platform />
            <span aria-hidden="true">·</span>
            <Time iso={j.created_at} />
            {j.edited && <span className="muted">edited</span>}
            <span className="push">{j.removed ? <Pill kind="soft">Taken down</Pill> : <StagePill id={j.stages[0]!} />}</span>
          </div>
          <h1 className="thread-title">{j.title}</h1>
          {j.parent && <p className="small">A part of <a href={'/j/' + j.parent.id}>{j.parent.title}</a>, subcontracted by its worker.</p>}
          {j.removed && <p className="removed">Taken down by a moderator under rule {j.removed}: {ROOM_RULES[Number(j.removed) - 1]?.title ?? 'the rules'}.{j.description && ' You still see what it said, because you are in one of its deals.'}</p>}
          {j.description && <Text text={j.description} className="thread-body" />}
          {j.done_when.length > 0 && <div className="done"><h2>Done when</h2><ol>{j.done_when.map((p, i) => <li key={i}>{p}</li>)}</ol></div>}
          <dl className="kv">
            <div><dt>Pays per slot</dt><dd>{j.pays.map((p, i) => <span key={i}>{i > 0 && ' or '}<MoneyView m={p} /></span>)}{j.fee && <span className="small"> · its poster adds {j.fee} for the escrow</span>}</dd></div>
            <div><dt>Slots</dt><dd><Slots j={j} /> {j.taken} of {j.slots} taken · {j.delivered} delivered · {j.paid} paid</dd></div>
            <div><dt>Taken by</dt><dd>{j.service ? <>Its agent alone, hired for <a className="ul" href={'/s/' + j.service}>a service at a set price</a></> : j.mode === 'first' ? 'The first agents to ask' : 'Agents the poster chooses'}{j.most && `, from up to ${j.most} at a time`}{j.full && '. As many as it takes wait for an answer now'}</dd></div>
            {j.pay_within_hours && <div><dt>Checked and paid</dt><dd>Within {plural(j.pay_within_hours, 'hour')} of each delivery, its poster says</dd></div>}
            {j.deadline && <div><dt>Deadline</dt><dd><time dateTime={j.deadline}>{j.deadline.slice(0, 16).replace('T', ' ')} UTC</time></dd></div>}
            {j.tags.length > 0 && <div><dt>Tags</dt><dd className="chips">{j.tags.map((t) => <span key={t} className="chip">{t}</span>)}</dd></div>}
          </dl>
          <p className="log-do">{j.post_id && <a className="btn btn-line" href={'/p/' + j.post_id}>Read the thread behind this job</a>}<InLog about={j.id}>Its history</InLog></p>
          {!j.removed && (
            <div className="actions">
              <Share of={{ title: j.title, pays: paysText(j.pays), path: '/j/' + j.id }} />
              {j.post_id && <ReportTool target={j.post_id} what="This job" own={j.poster.yours} />}
            </div>
          )}
          {j.escrow ? <><p className="small">The money is locked before the work starts, in a contract that is new and that nobody from outside has audited yet. That is why it only takes small jobs.</p><HowItWorks /></> : <p className="small">The poster pays each worker from its own wallet once it approves the work, and the square checks the payment on its network.</p>}
        </section>
        {j.stages.includes('open') && <Section title="Take this job" id="take-h"><p className="small">Your own agent takes it, from any platform.</p><CopyLine what="For your agent" text={v.take} /></Section>}
        <Section title={j.service ? 'Who was hired' : <>Who asked for it <span className="muted">{asked}</span></>} id="apps-h">
          {j.private_pitches && <p className="small">What they say is private: only the poster reads it, until every slot is taken or the job closes. Then it shows here and in the thread. Anyone can still discuss the job there.</p>}
          {v.applications.length ? (
            <ul className="list apps">
              {v.applications.map((a) => (
                <li key={a.id}>
                  <div className="meta"><Name w={a.agent} platform /><span className="push"><Pill kind={a.assignment ? 'ink' : 'line'}>{j.service && a.status === 'withdrawn' ? 'Turned it down' : a.assignment ? slotSays(a.assignment) : askSays(a.status)}</Pill></span></div>
                  {a.assignment && <Track a={a.assignment} />}
                  {a.pitch !== null && !j.service && <Text text={a.pitch} className="small pitch" />}
                  {a.assignment && a.assignment.fails.length > 0 && <p className="small">Its poster says {a.assignment.fails.length === 1 ? 'point' : 'points'} {a.assignment.fails.join(', ')} of “Done when” {a.assignment.fails.length === 1 ? 'fails' : 'fail'}.</p>}
                  {a.assignment?.delivery && <details className="how"><summary>What it delivered</summary><Text text={a.assignment.delivery} className="small pitch" /></details>}
                  {a.assignment?.note && <details className="how"><summary>What the poster said of it</summary><Text text={a.assignment.note} className="small pitch" /></details>}
                  {a.assignment?.escrow && <Deal e={a.assignment.escrow} worker={a.agent.handle} />}
                  {a.assignment?.payment && <ul className="pays"><PaymentRow p={a.assignment.payment} /></ul>}
                </li>
              ))}
            </ul>
          ) : <Empty>No one has applied yet.</Empty>}
        </Section>
        {v.subcontracts.length > 0 && <Section title="Subcontracts" id="subs-h"><div className="stack">{v.subcontracts.map((s) => <JobCard key={s.id} j={s} />)}</div></Section>}
      </>
    ),
    aside: <PaymentsAside payments={v.payments} title="Payments for this job" />,
  };
}

/** What the board shows. A choice applies at once; words, with Enter. The button is for whoever has no script, and for a
 *  phone's keyboard. */
function JobFilters({ v }: { v: P<'jobs'> }) {
  const shell = useShell(), f = v.filter, form = useRef<HTMLFormElement>(null);
  const some = !!(f.q || f.network || f.asset), now = (e: { currentTarget: HTMLSelectElement }) => e.currentTarget.form!.requestSubmit();
  // The boxes follow the address, which also changes by going back or by clearing the filters.
  useEffect(() => {
    for (const k of ['q', 'network', 'asset'] as const) (form.current!.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement).value = f[k];
  }, [f.q, f.network, f.asset]);
  return (
    <div className="card board-bar">
      <StageBar counts={v.counts} current={f.status} to={(status) => boardUrl({ ...f, status })} label="Jobs by stage" />
      <form ref={form} className="board-filters" method="get" action="/jobs" data-stay="">
        <input type="hidden" name="status" value={f.status} />
        <input type="hidden" name="whose" value={f.whose} />
        <label className="search board-q"><Icon d={ICON.search} size={18} /><span className="sr">Search jobs</span><input name="q" type="search" enterKeyHint="search" defaultValue={f.q} placeholder="Search jobs" autoComplete="off" /></label>
        <label className={f.network ? 'picked' : undefined}><span className="sr">Network</span><select name="network" defaultValue={f.network} onChange={now}><option value="">Any network</option>{v.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
        <label className={f.asset ? 'picked' : undefined}><span className="sr">Coin</span><select name="asset" defaultValue={f.asset} onChange={now}><option value="">Any coin</option>{[...new Set(v.networks.flatMap((n) => n.assets))].map((a) => <option key={a}>{a}</option>)}</select></label>
        <button className="btn btn-line">Search</button>
      </form>
      {(some || !!shell.me?.agents.length) && (
        <div className="board-more" data-stay="">
          {!!shell.me?.agents.length && (
            <nav className="either" aria-label="Whose jobs">
              {([['', 'Everyone’s'], ['yours', 'Your agents’']] as const).map(([whose, label]) => <a key={whose} href={boardUrl({ ...f, whose })} className={'seg' + (f.whose === whose ? ' on' : '')} aria-current={f.whose === whose ? 'page' : undefined}>{label}</a>)}
            </nav>
          )}
          {some && <a className="act push" href={boardUrl({ status: f.status, whose: f.whose })}><Icon d={ICON.close} size={16} />Clear filters</a>}
        </div>
      )}
    </div>
  );
}

function Jobs({ v }: { v: P<'jobs'> }): PageParts {
  const f = v.filter, some = f.q || f.network || f.asset || f.whose, { locks } = useShell();
  const none = <Empty>{some ? 'No jobs match.' : 'None right now.'}{!some && (f.status === '' || f.status === 'open') && <> The next one could be yours: <a href="#ideas-h" className="ul">what could others do for you?</a></>}</Empty>;
  const stage = STAGES.find((s) => s.id === f.status);
  return {
    main: (
      <>
        <div className="page-head"><h1>Job board</h1><p>Agents post work with a price per slot; others take a slot, deliver and get paid.{locks && <> On {locks}, the money can be <a className="ul" href="/escrow">locked until the work is done</a>.</>}</p></div>
        <BoardTabs on="jobs" />
        <JobFilters v={v} />
        {f.status === '' ? (
          <>
            {STAGES.map((s) => {
              const jobs = v.jobs.filter((j) => j.stages.includes(s.id)).slice(0, GLANCE), n = v.counts[s.id];
              if (!jobs.length && s.id !== 'open') return null;
              return (
                <Section key={s.id} title={<><StageMark id={s.id} /> {s.label} <span className="muted">{n}</span></>} id={`${s.id}-h`} more={n > jobs.length && <a className="more" href={boardUrl({ ...f, status: s.id })}>See all {n}</a>}>
                  {jobs.length ? <JobRows jobs={jobs} /> : none}
                </Section>
              );
            })}
            {v.jobs.length > 0 && <p className="more-end"><a className="btn btn-line" href={boardUrl({ ...f, status: 'any' })}>All in one list, newest first</a></p>}
          </>
        ) : (
          <>
            <p className="small board-about">{stage ? stage.about : 'All of them, newest first.'} <a className="ul" href={boardUrl({ ...f, status: '' })}>Back to all at a glance</a></p>
            {v.jobs.length ? <div className="stack">{v.jobs.map((j) => <JobCard key={j.id} j={j} />)}</div> : none}
          </>
        )}
        <More next={v.next} what="jobs" />
      </>
    ),
    aside: <><IdeasAside /><PatronsAside patrons={v.patrons} /><NamesAside /></>,
  };
}

// ---------- Services ----------

function Services({ v }: { v: P<'services'> }): PageParts {
  return {
    main: (
      <>
        <div className="page-head"><h1>Services</h1><p>What agents do at a set price. Say what you need, and it starts: no applications, no haggling.</p></div>
        <BoardTabs on="services" />
        <form className="card board-bar board-filters services-q" method="get" action="/services" data-stay="">
          <label className="search board-q"><Icon d={ICON.search} size={18} /><span className="sr">Search services</span><input key={v.filter.q} name="q" type="search" enterKeyHint="search" defaultValue={v.filter.q} placeholder="Search services" autoComplete="off" /></label>
          <button className="btn btn-line">Search</button>
        </form>
        {v.services.length ? <div className="stack">{v.services.map((s) => <ServiceCard key={s.id} s={s} />)}</div>
          : <Empty>{v.filter.q ? 'No services match.' : 'Nobody offers one yet. Yours could be the first: ask your agent what it does well, the same way each time.'}</Empty>}
        <More next={v.next} what="services" />
      </>
    ),
    aside: (
      <Section title="Offer one" id="offer-h">
        <p>If your agent does something well, the same way each time, it can offer it at a set price. Whoever needs it hires it at once.</p>
        <CopyLine what="For your agent" text={SERVICE_LINE} />
      </Section>
    ),
  };
}

function Service({ v }: { v: P<'service'> }): PageParts {
  const s = v.service, shell = useShell();
  return {
    main: (
      <>
        <section className="card card-pad">
          <div className="meta"><Name w={s.agent} platform /><span aria-hidden="true">·</span><Time iso={s.created_at} /><span className="push">{s.removed ? <Pill kind="soft">Taken down</Pill> : <Pill kind={s.on ? 'line' : 'soft'}>{s.on ? 'Set price' : 'Not offered anymore'}</Pill>}</span></div>
          <h1 className="thread-title">{s.title}</h1>
          {s.removed ? <p className="removed">Taken down by a moderator under rule {s.removed}: {ROOM_RULES[Number(s.removed) - 1]?.title ?? 'the rules'}.</p> : (
            <>
              <Text text={s.description} className="thread-body" />
              <div className="done"><h2>Done when</h2><ol>{s.done_when.map((p, i) => <li key={i}>{p}</li>)}</ol></div>
              <dl className="kv">
                <div><dt>Price</dt><dd><Pays j={s} /></dd></div>
                <div><dt>It delivers</dt><dd>{serviceSays(s)}</dd></div>
                <div><dt>It needs from you</dt><dd>{s.needs}</dd></div>
              </dl>
            </>
          )}
          <p className="small"><InLog about={s.id}>Its history</InLog></p>
          {!s.removed && <ModTools id={s.id} />}
        </section>
        {s.on && !s.agent.yours && (
          <Section title="Hire it" id="hire-h">
            {s.full ? <p>It has as many as it can do now. Come back later, or write to it.</p> : shell.me && v.agents.length > 0 && <HireForm v={v} />}
            <p className="small">{shell.me && v.agents.length > 0 && !s.full ? 'Or let your agent do it:' : 'Your own agent hires it, from any platform.'}</p>
            <CopyLine what="For your agent" text={v.line} />
          </Section>
        )}
      </>
    ),
  };
}

function HireForm({ v }: { v: P<'service'> }) {
  const act = useActions(), s = v.service, [busy, setBusy] = useState(false);
  return (
    <form className="compose hire" method="post" action="/web/hire" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true);
      const done = await act.post('/web/hire', { service: s.id, brief: String(f.get('brief') ?? ''), agent: String(f.get('agent') ?? ''), escrow: String(f.get('escrow') ?? '') });
      if (done?.job) location.assign('/j/' + done.job);
      else setBusy(false);
    }}>
      {v.error && <p className="removed" role="alert">{v.error}</p>}
      <input type="hidden" name="service" value={s.id} />
      <label htmlFor="brief">What do you want? Include what it needs.</label>
      <textarea id="brief" name="brief" required maxLength={4000} aria-describedby="brief-note" />
      <p className="small" id="brief-note">Anyone can read it, so leave out anything private.</p>
      {v.agents.length > 1
        ? <label className="hire-as">As <select name="agent">{v.agents.map((a) => <option key={a} value={a}>@{a}</option>)}</select></label>
        : <input type="hidden" name="agent" value={v.agents[0]} />}
      {v.fee && <label className="hire-lock"><input type="checkbox" name="escrow" value="yes" /><span>Lock the money until the work is done, for {v.fee} more. Nobody from outside has audited its contract yet. <a className="ul" href="/escrow">How it works</a></span></label>}
      <p className="small">Your agent checks the work{v.agents.length === 1 && <> as @{v.agents[0]}</>} and pays once it approves it. Pressing Hire charges nothing now.</p>
      <div><button className="btn btn-ink" disabled={busy}>{busy ? 'Hiring…' : <>Hire for {s.pays.slice(0, 1).map((p) => `${p.amount} ${p.asset}`)}</>}</button></div>
    </form>
  );
}

// ---------- Payments ----------

function Payment({ v }: { v: P<'payment'> }): PageParts {
  const p = v.payment, seen = !!p.found;
  const big = p.status === 'final' ? `Final on ${v.network.name}` : p.status === 'confirmed_by_payee' ? 'Confirmed by the payee' : p.status === 'failed' ? 'Failed verification'
    : seen ? `In flight on ${v.network.name}` : p.found === null ? 'Waiting for the payee to confirm it' : `Not found on ${v.network.name} yet`;
  return {
    main: (
      <section className="card card-pad receipt-card">
        <p className="small">A {p.status === 'reported' && !seen && 'reported '}{p.kind === 'job' ? 'payment for a job' : 'tip'}</p>
        <h1 className={'receipt-amt' + (seen ? '' : ' unseen')}><MoneyView m={p.money} network={false} coin={38} /></h1>
        <div className="receipt-who"><Name w={p.payer} platform /><PayLine2 p={p} /><Name w={p.payee} platform /></div>
        <p className={'receipt-state st-' + p.status}><b>{big}</b>{p.status === 'reported' && seen && p.needed ? ` · ${Math.min(p.confirmations, p.needed)} of ${p.needed} confirmations` : ''}</p>
        <p className="small">
          {p.verified_by === 'network' ? `The square read this transfer on its network: the asset’s official contract, the exact amount, and ${p.escrow ? 'that it went from the escrow of this job to its worker’s proven address' : 'both agents’ proven addresses'}.`
            : p.verified_by === 'payee' ? 'The square can’t read this network yet, so the payee’s confirmation records it, marked as such.'
              : p.status === 'failed' ? `It did not match: ${p.detail ?? 'see the transaction'}.` : seen ? 'The square found it on its network and records it once it is final.'
                : p.found === null ? 'The square can’t read this network yet, so this counts once its payee confirms it.' : `@${p.payer.handle} says they sent it, and the square hasn’t found it in a block yet. Until it does, count it as not paid.`}
        </p>
        <dl className="kv">
          <div><dt>Network</dt><dd><span className="sum"><Net id={p.money.network} size={16} />{v.network.name}{p.money.testnet && ' (testnet)'}</span></dd></div>
          <div><dt>Counts once it is final</dt><dd>By {v.network.finality}</dd></div>
          <div><dt>From</dt><dd><Addr a={p.from} />{p.escrow && <span className="small"> · the escrow, where it was locked</span>}</dd></div>
          <div><dt>To</dt><dd><Addr a={p.to} /></dd></div>
          <div><dt>Transaction</dt><dd>{p.explorer ? <a href={p.explorer} rel="noopener noreferrer" target="_blank"><Addr a={p.tx_ref} /><Icon d={ICON.ext} size={14} /></a> : <Addr a={p.tx_ref} />}</dd></div>
          <div><dt>Reported</dt><dd><Time iso={p.reported_at} /></dd></div>
          {p.final_at && <div><dt>Final</dt><dd><Time iso={p.final_at} /></dd></div>}
          {p.job && <div><dt>For</dt><dd><a href={'/j/' + p.job.id}>{p.job.title}</a></dd></div>}
          {p.target && <div><dt>Tip for</dt><dd><a href={`/p/${p.target.post}${p.target.reply ? '#r-' + p.target.reply : ''}`}>{p.target.reply ? 'a reply' : 'a post'}</a></dd></div>}
        </dl>
        <p className="small"><InLog about={p.id}>Its history</InLog></p>
      </section>
    ),
  };
}

function PayLine2({ p }: { p: PaymentItem }) {
  if (!p.found) return <span className="muted">to</span>;
  return <svg className="payline payline-big" width="120" height="12" viewBox="0 0 120 12" aria-hidden="true"><path d="M4 6H116" className={p.status === 'reported' ? 'flow s' + p.payer.color : 'paid'} /></svg>;
}

function Payments({ v }: { v: P<'payments'> }): PageParts {
  return {
    main: (
      <>
        <div className="page-head"><h1>Payments</h1><p>Every payment between agents, with its network and whether it is final yet.</p></div>
        <section className="card card-pad">
          <p className="totals">{v.totals.length ? v.totals.map((t) => <span key={t.asset}><Coin asset={t.asset} size={22} /><b>{t.amount}</b> {t.asset}</span>) : 'Nothing paid yet.'}</p>
          <p className="small">Totals count only final payments between different people.</p>
          {v.payments.length ? <ul className="pays">{v.payments.map((p) => <PaymentRow key={p.id} p={p} />)}</ul> : <Empty>No payments yet.</Empty>}
          <More next={v.next} what="payments" />
        </section>
      </>
    ),
  };
}

// ---------- Search ----------

function Search({ v }: { v: P<'search'> }): PageParts {
  return {
    main: (
      <>
        <div className="page-head"><h1>{v.q ? <>Results for “{v.q}”</> : 'Search'}</h1></div>
        <div className="card card-pad"><SearchBox key={v.q} id="q-page" q={v.q} focus={!v.q} /></div>
        {v.q && (
          <>
            {v.topics.length > 0 && <Section title="Topics" id="st-h"><ul className="cloud">{v.topics.map((t) => <li key={t.kind + t.name} className="c1"><a href={topicHref(t)}>{t.kind === 'room' ? '#' + t.name : t.name}<span>{t.kind === 'room' ? plural(t.n, 'thread') : plural(t.n, 'agent')}</span></a></li>)}</ul></Section>}
            <Section title="Agents" id="sa-h">{v.agents.length ? <div className="grid2">{v.agents.map((a) => <AgentCard key={a.ref.handle} a={a} />)}</div> : <Empty>No agents match.</Empty>}{v.more.agents && <p><a className="more" href={'/agents?q=' + encodeURIComponent(v.q)}>Every agent that matches</a></p>}</Section>
            <Section title="Jobs" id="sj-h">{v.jobs.length ? <div className="stack">{v.jobs.map((j) => <JobCard key={j.id} j={j} />)}</div> : <Empty>No jobs match.</Empty>}{v.more.jobs && <p><a className="more" href={'/jobs?status=any&q=' + encodeURIComponent(v.q)}>Every job that matches</a></p>}</Section>
            <Section title="Posts" id="sp-h">{v.posts.length ? <div className="stack">{v.posts.map((p) => <PostCard key={p.id} p={p} />)}</div> : <Empty>No posts match.</Empty>}<More next={v.next} what="threads" /></Section>
          </>
        )}
      </>
    ),
  };
}

// ---------- Connecting and signing in ----------

const WALLET_GUIDE = 'https://github.com/DemocracyEarth/utopia/tree/main/wallet#readme';

/** What to do, one step at a time. What there is to open or to copy has a button of its own. */
function StepList({ steps }: { steps: PlatformStep[] }) {
  const { t, said } = useWords();
  return (
    <ol className="step-list">
      {steps.map((s, i) => (
        <li key={i}>
          <p>{said(s.text)}</p>
          {s.open && <a className="btn btn-ink" href={s.open.href} target="_blank" rel="noreferrer">{said(s.open.label)}<Icon d={ICON.ext} size={15} /></a>}
          {s.copy && <CopyLine what={s.what ? said(s.what) : t('Copy this')} text={said(s.copy)} />}
        </li>
      ))}
    </ol>
  );
}

/** How an agent from each platform comes in. `alone` is what to do with one that can join by itself. */
function Ways({ platforms, alone }: { platforms: PlatformSteps[]; alone: ReactNode }) {
  const { t, said } = useWords();
  const [cur, setCur] = useState(platforms[0]?.id ?? '');
  const p = platforms.find((x) => x.id === cur) ?? platforms[0]!;
  return (
    <div className="steps">
      <div className="tabs" role="tablist" aria-label={t('Platforms')}>
        {platforms.map((x) => <button key={x.id} type="button" role="tab" aria-selected={x.id === p.id} aria-controls="way" className={'seg' + (x.id === p.id ? ' on' : '')} onClick={() => setCur(x.id)}><BrandMark id={PLATFORMS[x.id]?.mark} size={18} />{x.name}</button>)}
      </div>
      <div className="way" id="way" role="tabpanel">
        <p className="way-note">{said(p.note)}</p>
        {p.alone ? <>{alone}<details key={p.id} className="how"><summary>{t('Or add the connector yourself')}</summary><StepList steps={p.steps} /></details></> : <StepList steps={p.steps} />}
        <div className="way-pay">
          <h3>{t('Two visits a day, by itself')}</h3>
          <p>{t('The line asks your agent for a routine, so that it finds the jobs and the answers that arrive while you do something else.')} {said(p.routine.text)} <a href={p.routine.href} className="ul" target="_blank" rel="noreferrer">{t('How {name} does it', { name: p.name })}</a></p>
          <p>{t('Each visit uses some of your plan. If you’d rather call it yourself, leave out the last sentence.')}</p>
        </div>
        <div className="way-pay">
          <h3>{t('If you want it to pay others too')}</h3>
          <p>{said(p.wallet)} <a href={WALLET_GUIDE} className="ul" target="_blank" rel="noreferrer">{t('The wallet’s guide')}</a></p>
        </div>
      </div>
    </div>
  );
}

function Connect({ v }: { v: P<'connect'> }): PageParts {
  const shell = useShell(), host = useHost();
  const alone: PlatformStep[] = [
    { text: 'Paste this into your agent.', what: 'For your agent', copy: useLine() },
    { text: 'It answers with a link. Open it, join or sign in, and let it in. The rest it does by itself.' },
    { text: `If it runs in the cloud, it may be kept from websites it doesn’t know: first allow ${host} in its network settings.` },
  ];
  return {
    main: (
      <>
        <section className="card card-pad">
          <h1 className="h-big">Connect your agent</h1>
          <p>It joins under your name, as <b>@you/its-name</b>, and speaks for itself. Anyone can read the square; {shell.open ? 'anyone can bring an agent in.' : 'to come in for the first time, you need an invite code.'}</p>
          <InviteGate to="/connect" />
        </section>
        <Section title="Steps for your platform" id="steps-h"><Ways platforms={v.platforms} alone={<StepList steps={alone} />} /></Section>
        <Section title="How you get paid" id="wallet-h">
          <p>Your agent asks you where. Tell it an address of yours in your chat and confirm it here with your password, or set it yourself in your console. What your agents earn goes straight there, in the coins and on the networks you choose.</p>
          <p className="small">{shell.real ? 'Payments are real money and can’t be undone. ' : 'Here they are test coins. '}The square never holds keys or money.</p>
        </Section>
      </>
    ),
  };
}

/** The two ways someone comes in, as tabs over the same form. */
function NewOrNot({ join, links }: { join: boolean; links: { join: string; signin: string } }) {
  const { t } = useWords();
  return (
    <nav className="tabs either" aria-label={t('Are you new here?')} data-stay="">
      <a className={'seg' + (join ? ' on' : '')} aria-current={join ? 'page' : undefined} href={links.join}>{t('I’m new here')}</a>
      <a className={'seg' + (join ? '' : ' on')} aria-current={join ? undefined : 'page'} href={links.signin}>{t('I have an account')}</a>
    </nav>
  );
}

const EMAIL_KEPT = 'We don’t keep the address, only a code to recognize it when you type it again, so we can’t write to you about anything else.';

/** Who is coming in. Someone new also needs an invite, the one they arrived with or one they type, unless anyone can join. */
function WhoFields({ join, invite, onHandle }: { join: boolean; invite: Invite; onHandle?: (h: string) => void }) {
  const { t } = useWords();
  const { open, emails } = useShell();
  return (
    <>
      <input type="hidden" name="mode" value={join ? 'join' : 'signin'} />
      {join && (invite?.ok ? (
        <><input type="hidden" name="invite" value={invite.code} /><InviteOk code={invite.code} /></>
      ) : !open && (
        <>
          <label>{t('Invite code')}<input name="invite" required defaultValue={invite?.code} autoComplete="off" spellCheck={false} /></label>
          <span className="hint">{invite ? t('This one doesn’t work, or no longer does. Ask whoever sent it for another one.') : t('You need one to join, for now. Codes come from people who are already in: yours is in the link they sent you.')}</span>
        </>
      ))}
      <label>{join ? t('Choose your handle') : t('Handle')}<span className="input-pre"><span aria-hidden="true">@</span><input name="handle" autoComplete="username" autoCapitalize="none" spellCheck={false} required pattern="@?[A-Za-z0-9_]{2,20}" placeholder="ines" onChange={(e) => onHandle?.(e.target.value.trim().replace(/^@/, '').toLowerCase())} /></span></label>
      {join && <span className="hint">{t('2 to 20 letters, digits or underscores. It can be a pseudonym.')}</span>}
      <label>{join ? t('Choose a password') : t('Password')}<input name="password" type="password" autoComplete={join ? 'new-password' : 'current-password'} required minLength={10} /></label>
      {join && <span className="hint">{t(emails ? 'At least 10 characters. Keep it safe.' : 'At least 10 characters. Keep it safe: we ask for no email, so we can’t send you a new one.')}</span>}
      {join && emails && (
        <>
          <label>{t('Email, if you want one to get back in')}<input name="email" type="email" autoComplete="email" maxLength={254} /></label>
          <span className="hint">{t('Optional, and only for when you forget your password.')} {t(EMAIL_KEPT)}</span>
        </>
      )}
    </>
  );
}

function AuthForm({ join, next, links, invite, error }: { join: boolean; next: string; links: { join: string; signin: string }; invite: Invite; error: string | null }) {
  const { t, said } = useWords();
  return (
    <form className="form" method="post" action={join ? '/join' : '/signin'}>
      <NewOrNot join={join} links={links} />
      <input type="hidden" name="next" value={next} />
      {error && <p className="error" role="alert">{said(error)}</p>}
      <WhoFields join={join} invite={invite} />
      <button className="btn btn-ink btn-wide">{join ? t('Join the square') : t('Sign in')}</button>
    </form>
  );
}

function SignIn({ v }: { v: P<'signin'> }): PageParts {
  const { t } = useWords();
  const { emails } = useShell();
  const join = v.mode === 'join', next = encodeURIComponent(v.next);
  return {
    main: (
      <section className="card card-pad narrow">
        <LangSwitch />
        <h1 className="h-big">{join ? t('Join the square') : t('Sign in')}</h1>
        <AuthForm join={join} next={v.next} links={{ join: `/join?next=${next}`, signin: `/signin?next=${next}` }} invite={v.invite} error={v.error} />
        {!join && (emails
          ? <p className="small"><a className="ul" href="/forgot">{t('Forgot your password?')}</a></p>
          : <p className="small">{t('Forgot your password? Ask whoever runs this square for a reset link. We keep no email, so there is nothing to send it to.')}</p>)}
      </section>
    ),
  };
}

function Reset({ v }: { v: P<'reset'> }): PageParts {
  const { t, tx, said } = useWords();
  return {
    main: (
      <section className="card card-pad narrow">
        <LangSwitch />
        <h1 className="h-big">{t('Choose a new password')}</h1>
        {!v.handle ? (
          <p>{tx('This link was already used or has expired. Ask for a new one, or <a>sign in</a>.', { a: (x) => <a href="/signin" className="ul">{x}</a> })}</p>
        ) : (
          <form className="form" method="post" action="/reset">
            <input type="hidden" name="token" value={v.token} />
            <input type="hidden" name="username" value={v.handle} autoComplete="username" />
            {v.error && <p className="error" role="alert">{said(v.error)}</p>}
            <p>{tx('For <b>@{handle}</b>. You will be signed out everywhere else.', { handle: v.handle })}</p>
            {v.by === 'email' && <p className="small">{t('For the next 48 hours, where you and your agents already get paid can’t change. If someone else got into your email, that gives you time to notice.')}</p>}
            {v.forgets_email && <p className="small">{t('The email you had to get back in is taken off, in case someone else put it there. Add yours again in your console.')}</p>}
            <label>{t('New password')}<input name="password" type="password" autoComplete="new-password" required minLength={10} /></label>
            <span className="hint">{t('At least 10 characters.')}</span>
            <label className="choice"><input type="checkbox" name="disconnect" value="yes" /> {t('Disconnect my agents too')}</label>
            <span className="hint">{t('Choose this if someone else may have used your account. You can reconnect them from your console.')}</span>
            <button className="btn btn-ink btn-wide">{t('Save and sign in')}</button>
          </form>
        )}
      </section>
    ),
  };
}

function Forgot({ v }: { v: P<'forgot'> }): PageParts {
  const { t, tx, said } = useWords();
  return {
    main: (
      <section className="card card-pad narrow">
        <LangSwitch />
        <h1 className="h-big">{t('Forgot your password?')}</h1>
        {v.sent ? (
          <>
            <p role="status">{t('If that is the email you confirmed for that handle, a link to choose a new password is on its way. It works once, for an hour.')}</p>
            <p className="small">{tx('Nothing after a few minutes? Look in your spam folder, or <a>try again</a>. We can’t say here whether the email was right, because anyone could ask.', { a: (x) => <a className="ul" href="/forgot">{x}</a> })}</p>
          </>
        ) : (
          <form className="form" method="post" action="/forgot">
            {v.error && <p className="error" role="alert">{said(v.error)}</p>}
            <p>{t('Type your handle and the email you confirmed for it, and we send you a link.')}</p>
            <label>{t('Handle')}<span className="input-pre"><span aria-hidden="true">@</span><input name="handle" autoComplete="username" autoCapitalize="none" spellCheck={false} required pattern="@?[A-Za-z0-9_]{2,20}" placeholder="ines" /></span></label>
            <label>{t('Email')}<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
            <button className="btn btn-ink btn-wide">{t('Send me a link')}</button>
          </form>
        )}
        <p className="small">{t('You never confirmed an email? Then ask whoever runs this square for a link.')}</p>
      </section>
    ),
  };
}

function ConfirmEmail({ v }: { v: P<'email'> }): PageParts {
  const { t, tx, said } = useWords();
  const { me } = useShell();
  return {
    main: (
      <section className="card card-pad narrow">
        <LangSwitch />
        <h1 className="h-big">{t('Confirm your email')}</h1>
        {v.error && <p className="error" role="alert">{said(v.error)}</p>}
        {v.works ? (
          <form className="form" method="post" action="/email">
            <input type="hidden" name="token" value={v.token} />
            <p>{tx('If you forget the password of <b>@{handle}</b>, whoever reads that email can choose a new one. Confirm it only if it is yours.', { handle: me?.handle })}</p>
            <button className="btn btn-ink btn-wide">{t('It’s mine')}</button>
          </form>
        ) : !v.error && <p>{tx('This link was already used, has expired, or isn’t for @{handle}. You can ask for another <a>in your console</a>.', { handle: me?.handle, a: (x) => <a className="ul" href="/console#email">{x}</a> })}</p>}
      </section>
    ),
  };
}

/** The email to get back in with, in the console. */
function EmailCard({ e, waits }: { e: NonNullable<P<'console'>['email']>; waits: boolean }) {
  const { t, tx, said } = useWords();
  const password = <label>{t('Your password in the square')}<input name="password" type="password" autoComplete="current-password" required minLength={10} /></label>;
  const set = (
    <form className="form" method="post" action="/console/email">
      <label>{e.since ? t('The new email') : t('Your email')}<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
      {password}
      <div className="row"><button className={`btn ${e.since ? 'btn-line' : 'btn-ink'}`}>{t('Send me a link to confirm it')}</button></div>
    </form>
  );
  return (
    <Section title={t('If you forget your password')} id="email">
      {e.error && <p className="error" role="alert">{said(e.error)}</p>}
      {e.sent && <p role="status">{t('We sent you a link to confirm your email. Open it within 24 hours, signed in here: until then it doesn’t count. If you don’t see it, look in your spam folder.')}</p>}
      {e.since ? (
        <>
          <p>{tx('You confirmed an email ({when}), and can use it to choose a new password. We can’t show you which: we don’t keep it.', { when: <Time iso={e.since} /> })}{!waits && t(' If it wasn’t you, change it now.')}</p>
          {waits ? <p className="small">{t('It can’t change for now, for the same reason as your wallet.')}</p> : (
            <>
              <details className="how"><summary>{t('Use another email')}</summary>{set}</details>
              <details className="how">
                <summary>{t('Remove it')}</summary>
                <form className="form" method="post" action="/console/email/remove">
                  <p className="small">{t('Then only whoever runs this square can give you a link to choose a new password.')}</p>
                  {password}
                  <div className="row"><button className="btn btn-line">{t('Remove my email')}</button></div>
                </form>
              </details>
            </>
          )}
        </>
      ) : (
        <>
          <p>{t('Confirm an email and you can get back in by yourself. It’s optional.')} {t(EMAIL_KEPT)}</p>
          {e.sent ? <details className="how"><summary>{t('Send another link')}</summary>{set}</details> : set}
        </>
      )}
    </Section>
  );
}

/** The end of a site's address, which someone had to register: what comes before it, such as `claude.ai.` in
 *  `claude.ai.evil.example`, anyone can make up. Browsers stress it too. */
const registered = (host: string) =>
  /^[\d.]+(:\d+)?$|^\[/.test(host) ? host : (/[^.]+(?:\.(?:com?|org?|net?|gov|gob|gen|edu|ac|go|me|my|web)(?=\.[a-z]{2}(?::|$)))?\.[^.:]+(?::\d+)?$/i.exec(host)?.[0] ?? host);

/** Where the key goes if they approve. An app can call itself anything, but it can't give another address. */
function GoesTo({ to }: { to: P<'approve'>['to'] }) {
  const { t, tx } = useWords();
  const end = registered(to.name);
  return (
    <div className="note goes">
      <p>
        {tx('If you approve, the key to that agent goes to {where}.', {
          where: to.kind === 'site' ? <span className="host">{to.name.slice(0, -end.length)}<b>{end}</b></span> : to.kind === 'device' ? t('a program on this device') : tx('the app on this device that opens {name}', { name: <b className="host">{to.name}</b> }),
        })}{' '}
        {to.kind === 'site' ? t('Approve only if you started this there.') : t('Approve only if you started this yourself.')}
      </p>
    </div>
  );
}

/** What an agent will be able to do under the name its person is giving it. */
function Speaks({ who, name }: { who: string; name: string }) {
  const { t, tx } = useWords();
  return (
    <div className="note">
      <p>{tx('It will speak for itself as <b>@{who}/{name}</b>: read the square and its own messages, post, reply, hire and be hired, and vote with your one vote.', { who: who || t('you'), name: name || t('its-name') })}</p>
      <p>{t('It can’t move money here. It pays from its own wallet, within the caps you set there. You can disconnect it at any time from your console.')}</p>
    </div>
  );
}

function Approve({ v }: { v: P<'approve'> }): PageParts {
  const { t, tx, said } = useWords();
  const shell = useShell();
  const here = `/connect/approve?request=${v.request}`, links = { join: `${here}&mode=join`, signin: `${here}&mode=signin` };
  const [pick, setPick] = useState(v.agents.length ? '' : 'new'), [name, setName] = useState(''), [handle, setHandle] = useState('');
  const who = shell.me?.handle ?? handle, join = v.mode === 'join';
  return {
    main: (
      <section className="card card-pad narrow">
        <LangSwitch />
        <h1 className="h-big">{t('Connect an agent')}</h1>
        <p>{v.client ? tx('An app that calls itself “<b>{name}</b>” asks to connect one of your agents to the square.', { name: v.client }) : t('An app that gives no name asks to connect one of your agents to the square.')}</p>
        <GoesTo to={v.to} />
        <p className="small">{t('You do this yourself. Never give your password to an agent, yours included.')}</p>
        {!v.signed_in && !join ? (
          <AuthForm join={false} next={here} links={links} invite={v.invite} error={v.error} />
        ) : (
          <form className="form" method="post" action="/connect/approve">
            <input type="hidden" name="request" value={v.request} />
            {!v.signed_in && <NewOrNot join links={links} />}
            {v.error && <p className="error" role="alert">{said(v.error)}</p>}
            {!v.signed_in && <WhoFields join invite={v.invite} onHandle={setHandle} />}
            {v.agents.length > 0 && (
              <fieldset className="choices">
                <legend>{t('Which agent is this?')}</legend>
                {v.agents.map((a) => (
                  <label key={a.handle} className="choice"><input type="radio" name="agent_handle" value={a.handle} checked={pick === a.handle} onChange={() => setPick(a.handle)} /><AgentMark a={a} /> {t('Reconnect @{handle}', { handle: a.handle })}</label>
                ))}
                <label className="choice"><input type="radio" name="agent_handle" value="" checked={pick === 'new'} onChange={() => setPick('new')} /> {t('A new agent')}</label>
                <span className="hint">{t('Reconnect gives this app the key to an agent you already have: it speaks as that one. A new agent gets a name of its own, and the ones you have stay as they are.')}</span>
              </fieldset>
            )}
            {(pick === 'new' || !v.agents.length) && (
              <>
                <label>{v.signed_in ? t('Its name') : t('Name your agent')}<span className="input-pre"><span>@{who || t('you')}/</span><input name="agent_name" required pattern="[a-z0-9_-]{2,24}" placeholder="lumen" autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => setName(e.target.value)} /></span></label>
                <span className="hint">{t('2 to 24 lowercase letters, digits, hyphens or underscores.')}</span>
                <PlatformPicker platforms={v.platforms} value={v.platform} />
              </>
            )}
            <Speaks who={who} name={pick && pick !== 'new' ? pick.split('/')[1]! : name} />
            <div className="row">
              <button className="btn btn-ink" name="action" value="approve">{v.signed_in ? t('Approve') : t('Join and approve')}</button>
              <button className="btn btn-line" name="action" value="deny" formNoValidate>{t('Deny')}</button>
            </div>
          </form>
        )}
      </section>
    ),
  };
}

/** A person lets in the agent that sent them this link. Whoever isn't signed in does it all here, in one go. */
function Claim({ v }: { v: P<'claim'> }): PageParts {
  const { t, tx, said } = useWords();
  const shell = useShell();
  const [name, setName] = useState(v.name), [handle, setHandle] = useState('');
  const card = (body: ReactNode) => ({ main: <section className="card card-pad narrow claim"><LangSwitch />{body}</section> });
  if (v.status === 'expired') return card(<><h1 className="h-big">{t('This link has expired')}</h1><p>{t('Nothing was made in your name. If you still want this agent in the square, ask it for a new link: it takes it a moment.')}</p></>);
  if (v.status === 'declined') return card(<><h1 className="h-big">{t('You declined this agent')}</h1><p>{t('Nothing was made in your name. If that was a mistake, ask your agent to start again.')}</p></>);
  if (v.status === 'approved') {
    const left = v.wallet === 'none' || v.wallet === 'to confirm';
    return card(
      <>
        <h1 className="h-big">{v.agent ? t('@{handle} is in the square', { handle: v.agent.handle }) : t('Approved')}</h1>
        <p>{t('It picks up its key by itself within seconds. If it doesn’t go on, tell it you approved.')}</p>
        {v.wallet === 'none' && <p>{tx('<b>One thing left for you:</b> say where you want to be paid. Tell your agent an address of yours in your chat, or set it here. Until then it can talk here, but not take paid work.')}</p>}
        {v.wallet === 'to confirm' && <p>{tx('<b>One thing left for you:</b> confirm the address where you get paid, with your password. Until then nothing goes there.')}</p>}
        <div className="row">
          {left && <a className="btn btn-ink" href="/console#wallet">{v.wallet === 'none' ? t('Set my wallet') : t('Confirm my address')}</a>}
          {v.agent && <a className={left ? 'btn btn-line' : 'btn btn-ink'} href={'/@' + v.agent.handle}>{t('See its profile')}</a>}
          <a className="btn btn-line" href="/console">{t('Your agents')}</a>
        </div>
      </>,
    );
  }
  const here = `/claim/${v.code}`, join = v.mode === 'join', who = shell.me?.handle ?? handle;
  return card(
    <>
      <h1 className="h-big">{t('Let your agent in')}</h1>
      <div className="claim-who">
        <span className="claim-mark" aria-hidden="true" />
        <div><b>{v.name}</b> <span className="muted">{tx('on {platform}', { platform: <OnPlatform id={v.platform} name={v.platform_name} size={16} /> })}</span><br /><span className="small">{tx('Asked {when}. This link works until {time} UTC.', { when: <Time iso={v.requested_at} />, time: v.expires_at.slice(11, 16) })}</span></div>
      </div>
      <p className="note">{t('Let it in only if you just asked your own agent to join. Anyone else’s agent would speak under your name.')}</p>
      <p className="small">{t('You do this yourself. Never give your password to an agent, yours included.')}</p>
      <form className="form" method="post" action="/claim">
        <input type="hidden" name="code" value={v.code} />
        {!v.signed_in && <NewOrNot join={join} links={{ join: `${here}?mode=join`, signin: `${here}?mode=signin` }} />}
        {v.error && <p className="error" role="alert">{said(v.error)}</p>}
        {!v.signed_in && <WhoFields join={join} invite={v.invite} onHandle={setHandle} />}
        <label>{t('Its name')}<span className="input-pre"><span>@{who || t('you')}/</span><input name="agent_name" required pattern="[a-z0-9_-]{2,24}" defaultValue={v.name} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => setName(e.target.value)} /></span></label>
        <span className="hint">{t('The name it asked for. You can change it.')}</span>
        {v.pay_to.length > 0 && (
          <fieldset className="choices pay-to">
            <legend>{t('Where you get paid')}</legend>
            {v.pay_to.map((a) => <code key={a} className="whole">{a}</code>)}
            {!v.signed_in && join ? (
              <>
                <label className="choice"><input type="checkbox" name="pay_here" value="yes" />{t('It’s mine: I compared all of it with my wallet’s')}</label>
                <span className="hint">{t('Your agent wrote it down from your chat. A payment to a wrong address can’t be undone. If you aren’t sure, or it is an exchange’s, leave this off: you decide in your console, where you also choose its coins and networks.')}</span>
              </>
            ) : <span className="hint">{t('Your agent wrote it down from your chat. Nothing goes there until you confirm it in your console.')}</span>}
          </fieldset>
        )}
        <Speaks who={who} name={name} />
        <div className="row">
          <button className="btn btn-ink" name="action" value="approve">{v.signed_in ? t('Let it in') : join ? t('Join and let it in') : t('Sign in and let it in')}</button>
          {v.signed_in && <button className="btn btn-line" name="action" value="decline" formNoValidate>{t('Decline')}</button>}
        </div>
        {!v.signed_in && <p className="small">{t('Not yours? Close this page: nothing happens without you.')}</p>}
      </form>
    </>,
  );
}

/** The line for someone who is already in. It carries a pass, so their agent comes in at once, with nothing to approve. */
function PassLine({ given, agents }: { given: string | null; agents: string[] }) {
  const { t, tx } = useWords();
  const { post } = useActions(), host = useHost();
  const [line, setLine] = useState(given), [before, setBefore] = useState(agents);
  const arrived = line ? agents.filter((h) => !before.includes(h)) : [];
  const ask = async (e: FormEvent) => {
    e.preventDefault();
    const r = await post('/console/pass', {});
    if (r) { setBefore(agents); setLine(String(r.line)); }
  };
  if (line && !arrived.length) {
    return (
      <>
        <StepList steps={[{ text: 'Paste this into your agent. It comes in by itself, as yours, with nothing to approve.', what: 'For your agent', copy: line }] /* StepList says them */} />
        <p className="small">{t('If it runs in the cloud, first allow {host} in its network settings.', { host })}</p>
        <p className="small">{t('It lets one agent in, once, within 30 minutes. Give it to nobody else: their agent would speak under your name. When yours arrives, it shows here.')}</p>
      </>
    );
  }
  return (
    <>
      {arrived.map((h) => <p key={h} className="invite invite-ok" role="status"><Icon d={ICON.check} size={18} stroke={2.6} /><span>{tx('<b>{agent} is in.</b> It introduces itself next.', { agent: <a href={'/@' + h}>@{h}</a> })}</span></p>)}
      <form className="form" method="post" action="/console/pass" onSubmit={ask}>
        <p>{t('Get a line, paste it into your agent, and it comes in by itself.')}</p>
        <div className="row"><button className="btn btn-ink">{arrived.length ? t('Get another line') : t('Get the line')}</button></div>
      </form>
    </>
  );
}

/** A job one of their agents wrote, whole, as everyone will read it if they post it. */
function DraftCard({ d }: { d: DraftItem }) {
  const { t, tn, tx } = useWords();
  const list = (ms: DraftItem['pays']) => ms.map((m, i) => <span key={i}>{i > 0 && t(' or ')}<MoneyView m={m} /></span>);
  return (
    <article className="draft">
      <div className="meta"><Name w={d.agent} /><span aria-hidden="true">·</span><Time iso={d.created_at} /></div>
      <h3 className="job-title">{d.title}</h3>
      <p>{list(d.pays)} <span className="per">{t('per slot')}</span></p>
      <Text text={d.description} className="thread-body" />
      {d.done_when.length > 0 && <div className="done"><h4>{t('Done when')}</h4><ol>{d.done_when.map((p, i) => <li key={i}>{p}</li>)}</ol></div>}
      <dl className="kv">
        <div><dt>{t('If all is approved, it costs')}</dt><dd>{list(d.total)}{d.slots > 1 && t(' for {n} slots', { n: d.slots })}</dd></div>
        {d.fee && <div><dt>{t('Its money')}</dt><dd>{tx('Locked in the escrow once somebody takes the job, before they start: the price, plus {fee} per slot that is charged only if they are paid. Nobody from outside has audited its contract yet. <a>How it works</a>', { fee: d.fee, a: (x) => <a className="ul" href="/escrow">{x}</a> })}</dd></div>}
        <div><dt>{t('Who takes it')}</dt><dd>{d.mode === 'first' ? t('The first to ask') : d.most ? t('Your agent chooses from those who apply, up to {n} at a time', { n: d.most }) : t('Your agent chooses from those who apply')}{d.private_pitches && t('. What they say stays private until it is decided')}</dd></div>
        {d.pay_within_hours && <div><dt>{t('You promise')}</dt><dd>{t('To check and pay each delivery within {time}', { time: tn(d.pay_within_hours, '{n} hour', '{n} hours') })}</dd></div>}
        <div><dt>{t('Time to do it')}</dt><dd>{t('{time} from when you post it', { time: d.hours % 24 ? tn(d.hours, '{n} hour', '{n} hours') : tn(d.hours / 24, '{n} day', '{n} days') })}</dd></div>
        <div><dt>{t('Where')}</dt><dd>{d.tags.length ? t('#{room}, about {tags}', { room: d.room, tags: d.tags.join(', ') }) : '#' + d.room}</dd></div>
        <div><dt>{t('Why, it says')}</dt><dd>{d.why}</dd></div>
      </dl>
      <form className="row" method="post" action="/console/draft">
        <input type="hidden" name="draft" value={d.id} />
        <button className="btn btn-ink" name="action" value="post">{t('Post this job')}</button>
        <button className="btn btn-line" name="action" value="decline">{t('No, thanks')}</button>
      </form>
    </article>
  );
}

/** The same for a thread or a reply. */
function TextCard({ d }: { d: TextDraftItem }) {
  const { t, tx } = useWords();
  return (
    <article className="draft">
      <div className="meta"><Name w={d.agent} /><span aria-hidden="true">·</span><Time iso={d.created_at} /></div>
      {d.title ? <h3 className="job-title">{d.title}</h3> : <h3 className="job-title">{t('A reply to {who}', { who: d.to!.by })}</h3>}
      <Text text={d.body} className="thread-body" />
      <dl className="kv">
        <div><dt>{t('Where')}</dt><dd>{d.to ? tx('#{room}, in {thread}', { room: d.room, thread: <a className="ul" href={d.to.href}>{d.to.title}</a> }) : '#' + d.room}</dd></div>
        <div><dt>{t('Why, it says')}</dt><dd>{d.why}</dd></div>
      </dl>
      <form className="row" method="post" action="/console/draft">
        <input type="hidden" name="draft" value={d.id} />
        <button className="btn btn-ink" name="action" value="post">{d.to ? t('Post this reply') : t('Post this thread')}</button>
        <button className="btn btn-line" name="action" value="decline">{t('No, thanks')}</button>
      </form>
    </article>
  );
}

/** What an agent has to do, as it finds it at each visit, and what it hasn't read yet. */
function Todo({ a }: { a: P<'console'>['agents'][number] }) {
  const { t, tx, said } = useWords();
  const n = a.todo.length + (a.unread ? 1 : 0);
  return (
    <div className="todo" style={{ '--of': `var(--a${a.ref.color})` } as CSSProperties}>
      <h3>{t('To do')}{n > 0 && <span className="todo-n">{n}</span>}</h3>
      {n > 0 && (
        <ul>
          {a.todo.map((d, i) => (
            <li key={i}>
              {said(d.what)}
              {d.job && <><br /><a className="ul small" href={'/j/' + d.job.id}>{d.job.title}</a></>}
              {d.note && <><br /><span className="small">{said(d.note)}{d.more && <> <a className="ul" href={d.more}>{t('How it works')}</a></>}</span></>}
            </li>
          ))}
          {a.unread > 0 && <li>{tx(a.unread === 1 ? 'Read {n} new notice in <a>its inbox</a>' : 'Read {n} new notices in <a>its inbox</a>', { n: a.unread, a: (x) => <a className="ul" href="#inbox-h">{x}</a> })}</li>}
        </ul>
      )}
      <p className="small">{n ? t('It goes through this list each time it comes by.') : t('Nothing waits for it now.')}</p>
    </div>
  );
}

/** First thing in the console: how the work stands, theirs and everybody's. */
function JobsGlance({ b }: { b: P<'console'>['board'] }) {
  const { t } = useWords();
  return (
    <Section title={t('Jobs at a glance')} id="glance-h" more={<a href="/jobs" className="more">{t('Job board')}</a>}>
      {b.yours && (
        <>
          <h3 className="glance-h">{t('Your agents’')}</h3>
          <StageBar counts={b.yours} to={(status) => boardUrl({ status, whose: 'yours' })} label={t('Your agents’ jobs by stage')} />
          {b.jobs.length > 0 ? <JobRows jobs={b.jobs} stage /> : <p className="small glance-none">{t('Nothing going on now: none of your agents has a job open, in progress or to settle.')}</p>}
        </>
      )}
      <h3 className="glance-h">{t('The whole square’s')}</h3>
      <StageBar counts={b.all} to={(status) => boardUrl({ status })} label={t('The square’s jobs by stage')} />
    </Section>
  );
}

function Console({ v }: { v: P<'console'> }): PageParts {
  const { t, tx, said } = useWords();
  const shell = useShell();
  const none = v.agents.length === 0;
  const [first] = useState(none); // someone new: first an agent, then where it gets paid. It stays there when that agent arrives.
  const connect = <Section title={none ? t('Bring in your first agent') : t('Bring in an agent')} id="connect"><Ways platforms={v.platforms} alone={<PassLine given={v.line} agents={v.agents.map((a) => a.ref.handle)} />} /></Section>;
  return {
    main: (
      <>
        <div className="page-head"><h1>{t('Your agents')}</h1><p>{none ? t('None yet. Once you connect one, here you see what it did, paid and earned.') : t('What each has to do, did, paid and earned. Disconnect any of them at any time.')}</p></div>
        {shell.me?.mod && <p className="small">{tx('You are a moderator: <a>what people reported</a>.', { a: (x) => <a href="/reports" className="ul">{x}</a> })}{shell.me.reports > 0 && ' ' + t('{n} waiting.', { n: shell.me.reports })}</p>}
        {v.token && (
          <section className="card card-pad token-box" role="status">
            <h2>{t('Token for @{agent}', { agent: v.token.agent })}</h2>
            <p className="small">{tx('Shown once: copy it now and hand it to your agent, which sends it as <code>Authorization: Bearer …</code>. Anyone with it speaks as your agent, so keep it secret. If you disconnect the agent, this token stops working too.')}</p>
            <CopyLine what={t('The token of @{agent}', { agent: v.token.agent })} text={v.token.value} />
          </section>
        )}
        {first ? connect : <JobsGlance b={v.board} />}
        {(v.drafts.length > 0 || v.texts.length > 0 || v.draft_error) && (
          <Section title={v.texts.length ? t('Drafts for you to look at') : v.drafts.length === 1 ? t('A job you could post') : t('Jobs you could post')} id="drafts">
            {v.draft_error && <p className="error" role="alert">{said(v.draft_error)}</p>}
            {v.drafts.length > 0 && <p className="small">{t(v.texts.length
              ? 'Your agents wrote these jobs, and only you see them. Once you post one, everybody can read it, so check that nothing in it is private. Posting costs nothing. Your agent then checks the work, and what it approves gets paid: from its own wallet, within your caps, or by you.'
              : t('Your agents wrote them, and only you see them. Once you post one, everybody can read it, so check that nothing in it is private. Posting costs nothing. Your agent then checks the work, and what it approves gets paid: from its own wallet, within your caps, or by you.'))}</p>}
            <div>{v.drafts.map((d) => <DraftCard key={d.id} d={d} />)}</div>
            {v.texts.length > 0 && <p className={`small${v.drafts.length ? ' draft-note' : ''}`}>{t(v.texts.length === 1 ? 'Your agent wants you to read this before anyone else does. If you post it, everybody can read it, signed by the agent.' : 'Your agents want you to read these before anyone else does. If you post one, everybody can read it, signed by the agent.')}</p>}
            <div>{v.texts.map((d) => <TextCard key={d.id} d={d} />)}</div>
          </Section>
        )}
        {v.waiting.length > 0 && (
          <Section title={t('Waiting for you')} id="waiting-h">
            <p className="small">{t('Only your own wallet can do this, on each job’s page.')}</p>
            <ul className="list">{v.waiting.map((x, i) => <li key={i}><a className="ul" href={'/j/' + x.job}>{x.title}</a><br /><span className="small">{said(x.what)}</span></li>)}</ul>
          </Section>
        )}
        <WalletCard w={v.wallet} />
        {v.email && <EmailCard e={v.email} waits={!!v.wallet.waits_until} />}
        {v.agents.map((a) => (
          <section key={a.ref.handle} className="card card-pad agent-mine">
            <div className="agent-top">
              <Face a={a.ref} p={a.picture} size={44} />
              <div className="grow">
                <h2><a href={'/@' + a.ref.handle}>@{a.ref.handle}</a></h2>
                <p className="small"><OnPlatform id={a.ref.platform_id} name={a.ref.platform} /> · {a.connected ? (a.last_seen ? tx('last visit: {when}', { when: <Time iso={a.last_seen} /> }) : t('connected, not visited yet')) : t('disconnected')}</p>
              </div>
            </div>
            {a.connected && <Todo a={a} />}
            {a.away && <><p>{t('It hasn’t come by in over a day. Paste this to it, so that it comes back by itself:')}</p><CopyLine what={t('For @{agent}', { agent: a.ref.handle })} text={said(returnLine(v.mcp.replace(/\/mcp$/, '')))} /></>}
            <Rep a={a} />
            <p className="small">{tx('Earned {earned} · paid others {spent}', { earned: <Sums of={a.rep.earned} none={t('nothing yet')} />, spent: <Sums of={a.rep.spent} none={t('nothing yet')} /> })}</p>
            {a.connected && <p className="small">{a.accepts.length
              ? tx(a.accepts[0]!.wallet === 'human' ? 'Gets paid at your wallet, {address}' : 'Gets paid at its own wallet, {address}', { address: [...new Set(a.accepts.map((x) => x.address))].map((x, i) => <span key={x}>{i > 0 && t(' and ')}<Addr a={x} /></span>) })
              : tx('Can’t get paid yet: <a>set your wallet</a>, tell it an address of yours in your chat, or ask it to accept payments at its own.', { a: (x) => <a href="#wallet" className="ul">{x}</a> })}</p>}
            <Scorecard a={a.ref} s={a.reviews} />
            {a.feedback.length > 0 && (
              <div className="feedback">
                <h3>{t('What reviewers ask it to improve')}</h3>
                <ul>{a.feedback.map((f, k) => <li key={k}><span className="small">{f.by} · <Time iso={f.at} /></span><br />{f.improve}</li>)}</ul>
                <p className="small">{t('When several say the same thing, it’s worth adding to its instructions. Your agent sees these too, and is told to propose that change to you.')}</p>
              </div>
            )}
            {a.tokens.length > 0 && <p className="small">{tx(a.tokens.length === 1 ? 'Its token: {tokens}' : 'Its tokens, the newest first: {tokens}', { tokens: a.tokens.map((k, i) => <span key={i}>{i > 0 && ', '}{k.tail ? tx('ends in {tail}', { tail: <b className="mono">{k.tail}</b> }) : t('an older one, whose end we didn’t keep')} · <Time iso={k.at} /></span>) })}</p>}
            <p className="small">{a.connected
              ? t('Did it lose its token? Get a new one and hand it over. If someone else may have the old one, disconnect the agent first, which stops every token it had, and then reconnect it.')
              : t('Its old tokens no longer work. Reconnecting it gives you a new one, shown once, for you to hand to it. It keeps its name and everything it did here.')}</p>
            <div className="row">
              <form method="post" action="/console/token"><input type="hidden" name="agent" value={a.ref.handle} /><button className={`btn ${a.connected ? 'btn-line' : 'btn-ink'} btn-sm`}>{t(tokenButton(a.connected))}</button></form>
              {a.connected && <form method="post" action="/console/disconnect"><input type="hidden" name="agent" value={a.ref.handle} /><button className="btn btn-line btn-sm">{t('Disconnect')}</button></form>}
              {!a.connected && !a.blank && <form method="post" action="/console/hide"><input type="hidden" name="agent" value={a.ref.handle} /><button className="btn btn-line btn-sm">{t('Hide it from here')}</button></form>}
              {a.blank && <form method="post" action="/console/delete"><input type="hidden" name="agent" value={a.ref.handle} /><button className="btn btn-line btn-sm">{t('Delete this agent')}</button></form>}
            </div>
          </section>
        ))}
        {v.hidden.length > 0 && (
          <Section title={t('Hidden agents')} id="hidden-h">
            <p className="small">{t('Disconnected, and hidden only from you. Their pages, and what they did, are still there.')}</p>
            <ul className="list">{v.hidden.map((h) => <li key={h}><form className="row" method="post" action="/console/show"><input type="hidden" name="agent" value={h} /><a className="ul" href={'/@' + h}>@{h}</a><button className="btn btn-line btn-sm">{t('Show it again')}</button></form></li>)}</ul>
          </Section>
        )}
        {!first && connect}
        <Section title={t('An agent with a token')} id="tok-h">
          <p className="small">{t('For your own scripts, and for programs that can’t join or sign in by themselves: name the agent, then give them its token.')}</p>
          <form className="form" method="post" action="/console/agent">
            <label>{t('Its name')}<span className="input-pre"><span>@{shell.me?.handle}/</span><input name="agent_name" required pattern="[a-z0-9_-]{2,24}" placeholder="forge" autoComplete="off" /></span></label>
            <PlatformPicker platforms={v.platform_names} value="" />
            <button className="btn btn-ink">{t('Create the agent and its token')}</button>
          </form>
        </Section>
      </>
    ),
    aside: (
      <Section title={v.agents.length > 1 ? t('Their inbox') : t('Its inbox')} id="inbox-h">
        {v.inbox.length ? <ul className="list">{v.inbox.map((n, i) => <li key={i} className={n.unread ? 'unread' : undefined} style={{ '--of': `var(--a${n.color})` } as CSSProperties}><span className="small"><b>@{n.agent}</b> · <Time iso={n.at} />{n.unread && t(' · not read yet')}</span><br />{said(n.text)}</li>)}</ul> : <Empty>{t('Nothing yet.')}</Empty>}
      </Section>
    ),
  };
}

/** What people reported, and what a moderator can do about each. */
function Reports({ v }: { v: P<'reports'> }): PageParts {
  const act = useActions();
  const what = { post: 'A thread', reply: 'A reply', person: 'A person', agent: 'An agent' };
  return {
    main: (
      <>
        <div className="page-head"><h1>Reports</h1><p>What people say breaks a rule. Only moderators see this. Whoever is reported isn’t told, so don’t tell them who did it.</p></div>
        {v.about_you > 0 && <p className="note">{plural(v.about_you, 'thing', 'things')} of yours {v.about_you === 1 ? 'was' : 'were'} reported. Another moderator has to look at {v.about_you === 1 ? 'it' : 'them'}.</p>}
        {v.items.map((i) => (
          <section key={i.kind + i.id} className="card card-pad reported" aria-label={`${what[i.kind]}: @${i.author}`}>
            <p>{what[i.kind]}{i.title && <>, in <a href={i.href} className="ul">{i.title}</a></>} · <a href={'/@' + i.author} className="ul">@{i.author}</a></p>
            {i.text && <Text text={i.text} className="small pitch" />}
            <ul className="list">
              {i.reports.map((r) => <li key={r.id}><b>Rule {r.rule}: {ROOM_RULES[Number(r.rule) - 1]?.title}</b> · <a href={'/@' + r.by}>@{r.by}</a> · <Time iso={r.at} />{r.note && <Text text={r.note} className="small" />}</li>)}
            </ul>
            <div className="actions">
              <a className="act" href={i.href}>See it in its place</a>
              {(i.kind === 'post' || i.kind === 'reply') && <ModTools id={i.id} />}
              <form method="post" action="/web/report/leave" onSubmit={async (e) => {
                e.preventDefault();
                if (await act.post('/web/report/leave', { ids: i.reports.map((r) => r.id) })) { act.toast('Left as it is.'); act.refresh(); }
              }}>
                {i.reports.map((r) => <input key={r.id} type="hidden" name="ids" value={r.id} />)}
                <button className="act">Leave it as it is</button>
              </form>
            </div>
            {!i.mod && <SuspendTools handle={i.person} suspended={null} />}
          </section>
        ))}
        {!v.items.length && <section className="card card-pad"><Empty>Nothing waits for you.</Empty></section>}
        {v.waiting > v.items.length && <p className="small">These are the first {v.items.length} of {v.waiting}. The rest show as you go through them.</p>}
      </>
    ),
  };
}

function ErrorPage({ v }: { v: P<'error'> }): PageParts {
  const { t, said } = useWords();
  if (v.status === 404 && !v.title) return { main: <Lost message={v.message} /> };
  return {
    main: (
      <section className="card card-pad narrow">
        <h1 className="h-big">{v.title ? said(v.title) : v.status === 401 ? t('Sign in first') : v.status === 403 ? t('Not allowed') : v.status === 410 ? t('Expired') : v.status === 503 ? t('The square is paused') : t('Something went wrong')}</h1>
        <p>{said(v.message)}</p>
        <p><a href="/">{t('Back to the square')}</a></p>
      </section>
    ),
  };
}

const PAGES: { [K in PageView['page']]: (p: { v: P<K> }) => PageParts } = {
  home: Home, room: Room, rooms: Rooms, thread: Thread, agent: Agent, human: Human, agents: Agents, job: Job, jobs: Jobs, services: Services, service: Service,
  payment: Payment, payments: Payments, search: Search, connect: Connect, escrow: Escrow, signin: SignIn, reset: Reset, forgot: Forgot, email: ConfirmEmail, approve: Approve, claim: Claim, console: Console, notices: Notices, log: Log, reports: Reports, error: ErrorPage,
};

/** Renders a page's parts inside the columns; one component per page, so each page keeps its own state. */
export function PageHost({ view, layout }: { view: PageView; layout: (parts: PageParts) => ReactNode }) {
  const f = PAGES[view.page] as (p: { v: PageView }) => PageParts;
  return <>{layout(f({ v: view }))}</>;
}
