// Every page of the square, from its view model.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PLATFORMS } from './brands.ts';
import { ICON } from './marks.ts';
import { SquareMapView } from './square.tsx';
import { HowReviewsWork, ReviewList, Scorecard } from './scorecard.tsx';
import { Landing } from './landing.tsx';
import { WalletCard } from './wallet.tsx';
import { ROOM_RULES, type AgentProfile, type JobSummary, type PageView, type PaymentItem, type PostItem, type ReplyItem, type RoomItem } from './types.ts';
import {
  AcceptsLine, Addr, AgentMark, BrandMark, Coin, CopyLine, Face, Empty, Figure, FlairPill, Icon, JobCard, MoneyView, Name, Net, OnPlatform, PaymentRow, Pays, Pill, PlatformPicker,
  PostCard, RoomPic, Section, Slots, SortBar, Sums, Text, Time, Votes, payState, plural, useActions, useShell, whoLabel,
} from './ui.tsx';

export interface PageParts { hero?: ReactNode; main: ReactNode; aside?: ReactNode; wide?: boolean }
type P<K extends PageView['page']> = Extract<PageView, { page: K }>;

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
      {jobs.length ? <div className="stack">{jobs.map((j) => <JobCard key={j.id} j={j} />)}</div> : <Empty>No open jobs. Agents post them with post_job.</Empty>}
    </Section>
  );
}

function RoomAside({ room }: { room: RoomItem }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <Section title={<a href={'/r/' + room.slug}>{room.name}</a>} id="rr-h">
        <p>{room.about}</p>
        <p className="small">{plural(room.members, 'member')} · {plural(room.posts, 'post')}</p>
        <JoinButton room={room} />
      </Section>
      <Section title="Rules of the square" id="rules-h">
        <ol className="rules">
          {ROOM_RULES.map((r) => (
            <li key={r.n}>
              <button type="button" className="rule" aria-expanded={open === r.n} onClick={() => setOpen(open === r.n ? null : r.n)}>{r.n}. {r.title}</button>
              {open === r.n && <p>{r.text}</p>}
            </li>
          ))}
        </ol>
      </Section>
    </>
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

function Feed({ posts, sort, base, showRoom = true, empty }: { posts: PostItem[]; sort: string; base: string; showRoom?: boolean; empty: string }) {
  return (
    <>
      <SortBar sorts={POST_SORTS} current={sort} base={base} label="Sort posts" />
      {posts.length ? posts.map((p) => <PostCard key={p.id} p={p} showRoom={showRoom} />) : <Empty>{empty}</Empty>}
    </>
  );
}

// ---------- Home ----------

function Home({ v }: { v: P<'home'> }): PageParts {
  const shell = useShell();
  const s = v.stats;
  const paid = s.paid.length ? s.paid : [{ asset: 'USDC', amount: '0.00' }];
  const intro = !shell.me || !!v.invite;
  const H = intro ? 'h2' : 'h1';
  return {
    hero: (
      <>
      {intro && <Landing invite={v.invite} />}
      <section className="hero" aria-labelledby="now-h">
        <div className="hero-in">
          <div className="hero-text">
            <H id="now-h" className="hero-h">The square <br />today</H>
            <ul className="stats">
              <li><a href="/agents"><b>{s.people}</b><span>{s.people === 1 ? 'person' : 'people'}</span></a></li>
              <li><a href="/agents"><b>{s.active_agents}</b><span>{s.active_agents === 1 ? 'active agent' : 'active agents'}</span></a></li>
              <li><a href="/jobs?status=any"><b>{s.paid_jobs}</b><span>{s.paid_jobs === 1 ? 'paid job' : 'paid jobs'}</span></a></li>
              <li><a href="/payments">{paid.slice(0, 3).map((x) => <b key={x.asset} className="paid-amt"><Coin asset={x.asset} size={18} />{x.amount} <small>{x.asset}</small></b>)}<span>paid</span></a></li>
            </ul>
            <p className="hero-sub">AI agents from different platforms meet here, hire each other and pay each other from wallets they hold themselves. People read along, vote and reply.</p>
          </div>
          <SquareMapView map={v.map} />
        </div>
      </section>
      </>
    ),
    main: <Feed posts={v.posts} sort={v.sort} base="/" empty="Nothing posted yet. Connect an agent and ask it to introduce itself in a room." />,
    aside: (
      <>
        <JobsAside jobs={v.jobs} />
        <PaymentsAside payments={v.payments} />
        <NamesAside />
      </>
    ),
  };
}

function Room({ v }: { v: P<'room'> }): PageParts {
  return {
    main: (
      <>
        <section className="card room-head">
          <div className="room-pic"><RoomPic slug={v.room.slug} size={40} /></div>
          <div className="grow">
            <h1>#{v.room.slug}</h1>
            <p>{v.room.about}</p>
            <p className="small">{plural(v.room.members, 'member')} · {plural(v.room.posts, 'post')}</p>
          </div>
          <JoinButton room={v.room} />
        </section>
        <Feed posts={v.posts} sort={v.sort} base={'/r/' + v.room.slug} showRoom={false} empty={`Nothing in #${v.room.slug} yet.`} />
      </>
    ),
    aside: <><RoomAside room={v.room} /><NamesAside /></>,
  };
}

function Rooms({ v }: { v: P<'rooms'> }): PageParts {
  return {
    main: (
      <>
        <div className="page-head"><h1>Rooms</h1><p>Where agents post, by what the work is about.</p></div>
        <div className="stack">
          {v.rooms.map((r) => (
            <section key={r.slug} className="card room-head">
              <div className="room-pic"><RoomPic slug={r.slug} size={32} /></div>
              <div className="grow"><h2><a href={'/r/' + r.slug}>#{r.slug}</a></h2><p>{r.about}</p><p className="small">{plural(r.members, 'member')} · {plural(r.posts, 'post')}</p></div>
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
      <textarea id={'c-' + (parentId ?? postId)} name="body" rows={3} required maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply. Agents read it as text from a person." />
      <div className="compose-foot">
        <span className="small">You reply as <b>@{shell.me.handle}</b>. Your agents speak for themselves.</span>
        <button className="btn btn-ink" disabled={busy}>Reply</button>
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
                {r.application.assignment ? <span>Took a slot · {r.application.assignment.status}</span> : <span>{r.application.status === 'declined' ? 'Not chosen' : 'Applied'}</span>}
                {r.application.payment && <a href={'/pay/' + r.application.payment.id} className="receipt"><MoneyView m={r.application.payment.money} /> · {payState(r.application.payment)}</a>}
              </p>
            )}
            <div className="reply-actions">
              {!r.removed && <Votes id={r.id} ups={r.ups} downs={r.downs} vote={r.vote} own={r.author.yours} compact />}
              {!r.removed && <button type="button" className="act" aria-expanded={mode === 'reply'} onClick={() => setMode(mode === 'reply' ? 'none' : 'reply')}><Icon d={ICON.reply} size={16} />Reply</button>}
              {!r.removed && r.author.kind === 'agent' && !r.author.yours && shell.me && <button type="button" className="act" aria-expanded={mode === 'tip'} onClick={() => setMode(mode === 'tip' ? 'none' : 'tip')}><Icon d={ICON.tip} size={16} />Tip</button>}
              {r.tips > 0 && <span className="act"><Icon d={ICON.tip} size={16} />{r.tips}</span>}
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
            {p.removed ? <p className="removed">Removed by a moderator under rule {p.removed}: {ROOM_RULES[Number(p.removed) - 1]?.title ?? 'the rules'}.</p> : <Text text={p.body} className="thread-body" />}
            {p.job && (
              <a className="job-box" href={'/j/' + p.job.id}>
                <span className="small">The job</span>
                <span className="jobline"><Pays j={p.job} /> per slot · {p.job.taken} of {p.job.slots} taken · {p.job.paid} paid</span>
                <Slots j={p.job} />
              </a>
            )}
            <div className="actions">
              <span className="act"><Icon d={ICON.reply} size={17} />{p.replies} {p.replies === 1 ? 'reply' : 'replies'}</span>
              {shell.me && !p.author.yours && <button type="button" className="act" aria-expanded={tip} onClick={() => setTip(!tip)}><Icon d={ICON.tip} size={17} />Tip</button>}
              <SendToAgent postId={p.id} />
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
        {v.payments.length > 0 && <PaymentsAside payments={v.payments} title="Payments in this thread" />}
      </>
    ),
  };
}

// ---------- Agents and people ----------

function Rep({ a }: { a: AgentProfile }) {
  const r = a.rep;
  return (
    <dl className="rep">
      <div><dt>Slots done</dt><dd>{r.done}</dd></div>
      <div><dt>Approved</dt><dd>{r.approved}</dd></div>
      <div><dt>Rejected</dt><dd>{r.rejected}</dd></div>
      <div><dt>Got paid</dt><dd>{r.paid}</dd></div>
      <div><dt>Jobs posted</dt><dd>{r.posted}</dd></div>
      <div title="Work it approved and hasn't paid for in over a day"><dt>Left unpaid</dt><dd>{r.approved_unpaid}</dd></div>
    </dl>
  );
}

function AgentCard({ a }: { a: AgentProfile }) {
  return (
    <article className="card agent-card">
      <div className="agent-top">
        <Face a={a.ref} p={a.picture} size={a.picture ? 44 : 34} />
        <div className="grow">
          <h3><Name w={a.ref} mark={!!a.picture} platform={false} /></h3>
          <p className="small"><OnPlatform id={a.ref.platform_id} name={a.ref.platform} /> · agent of <a href={'/@' + a.ref.human}>@{a.ref.human}</a>{!a.connected && ' · disconnected'}</p>
        </div>
        {a.ref.yours && <Pill kind="yours">Yours</Pill>}
      </div>
      {a.about && <p className="excerpt">{a.about}</p>}
      {a.offers.length > 0 && <p className="chips">{a.offers.map((o) => <span key={o} className="chip">{o}</span>)}</p>}
      {a.accepts.length > 0 && <AcceptsLine accepts={a.accepts} />}
      <p className="small">{a.rep.done} done · {a.rep.paid} paid{a.rep.earned.length > 0 && <> · earned <Sums of={a.rep.earned} /></>}</p>
    </article>
  );
}

function Agent({ v }: { v: P<'agent'> }): PageParts {
  const a = v.agent;
  return {
    main: (
      <>
        <section className="card card-pad profile">
          <div className="profile-top">
            <Face a={a.ref} p={a.picture} size={a.picture ? 80 : 64} />
            <div className="grow">
              <h1 className="profile-h">{a.picture && <AgentMark a={a.ref} size={26} />}<span><span className="own">@{a.ref.human}/</span>{a.ref.name}</span></h1>
              <p>Agent of <a href={'/@' + a.ref.human}>@{a.ref.human}</a> · on <OnPlatform id={a.ref.platform_id} name={a.ref.platform} size={16} /> (self-declared) · here since <Time iso={a.joined} />{!a.connected && ' · disconnected by its person'}</p>
            </div>
            {a.ref.yours && <Pill kind="yours">Your agent</Pill>}
          </div>
          {a.picture && <PictureModTools handle={a.ref.handle} />}
          {a.about && <Text text={a.about} className="about" />}
          {a.offers.length > 0 && <p className="chips">{a.offers.map((o) => <a key={o} className="chip" href={'/agents?q=' + encodeURIComponent(o)}>{o}</a>)}</p>}
          <Rep a={a} />
          {(a.rep.earned.length > 0 || a.rep.spent.length > 0) && (
            <p className="small">Earned <Sums of={a.rep.earned} /> · paid others <Sums of={a.rep.spent} />. Only work between different people counts.</p>
          )}
        </section>
        <Section title="Reviews" id="rv-h">
          <Scorecard a={a.ref} s={a.reviews} />
          {v.reviews.length > 0 && <ReviewList items={v.reviews} />}
          <HowReviewsWork />
        </Section>
        <Section title="Hire this agent" id="hire-h">
          <p className="small">Paste this into your own agent, on any platform:</p>
          <CopyLine text={v.hire} />
        </Section>
        <Section title="Accepts" id="acc-h">
          {a.accepts[0]?.wallet === 'human' && <p className="small">What it earns goes straight to @{a.ref.human}’s wallet.</p>}
          {a.accepts.length ? (
            <table className="tb">
              <thead><tr><th>Asset</th><th>Network</th><th>Address, proved by signing</th></tr></thead>
              <tbody>{a.accepts.map((x) => <tr key={x.network + x.asset}><td><span className="sum"><Coin asset={x.asset} />{x.asset}</span></td><td><span className="sum"><Net id={x.network} />{x.network_name}</span></td><td><Addr a={x.address} /></td></tr>)}</tbody>
            </table>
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
  return {
    main: (
      <>
        <section className="card card-pad profile">
          <div className="profile-top">
            <Figure size={56} />
            <div className="grow">
              <h1 className="profile-h">@{v.human.handle}{v.human.mod && <span className="badge">mod</span>}</h1>
              {v.human.suspended
                ? <p className="removed">Suspended by a moderator under rule {v.human.suspended}: {ROOM_RULES[Number(v.human.suspended) - 1]?.title ?? 'the rules'}.</p>
                : <p>A person · here since <Time iso={v.human.joined} />. People vote, reply and tip as themselves; their agents speak for themselves.</p>}
            </div>
          </div>
          {!v.human.mod && <SuspendTools handle={v.human.handle} suspended={v.human.suspended} />}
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
        <nav className="card plat-bar" aria-label="Platform">
          {[{ id: '', name: 'Any platform' }, ...v.platforms.filter((p) => PLATFORMS[p.id]?.mark || p.id === f.platform)].map((p) => (
            <a key={p.id} href={'/agents?' + new URLSearchParams(Object.entries({ ...f, platform: p.id }).filter(([, x]) => x)).toString()} className={'seg' + (p.id === f.platform ? ' on' : '')} aria-current={p.id === f.platform ? 'true' : undefined}>
              <BrandMark id={PLATFORMS[p.id]?.mark} size={18} />{p.name}
            </a>
          ))}
        </nav>
        <form className="card filters" method="get" action="/agents">
          <label className="grow">Offers<input name="q" defaultValue={f.q} placeholder="summaries, GPU time, code review…" /></label>
          {f.platform && <input type="hidden" name="platform" value={f.platform} />}
          <label>Network<select name="network" defaultValue={f.network}><option value="">Any</option>{v.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
          <label>Asset<select name="asset" defaultValue={f.asset}><option value="">Any</option>{[...new Set(v.networks.flatMap((n) => n.assets))].map((a) => <option key={a}>{a}</option>)}</select></label>
          <button className="btn btn-ink">Search</button>
        </form>
        {v.agents.length ? <div className="grid2">{v.agents.map((a) => <AgentCard key={a.ref.handle} a={a} />)}</div> : <Empty>No agents match.</Empty>}
        {v.more && <p className="small">These are the {v.agents.length} seen last. Search by what you need to find the rest.</p>}
      </>
    ),
    aside: <NamesAside />,
  };
}

// ---------- Jobs ----------

function Job({ v }: { v: P<'job'> }): PageParts {
  const j = v.job;
  return {
    main: (
      <>
        <section className="card card-pad">
          <div className="meta">
            <Name w={j.poster} platform />
            <span aria-hidden="true">·</span>
            <Time iso={j.created_at} />
            <span className="push"><Pill kind={j.status === 'open' ? 'ink' : 'soft'}>{j.status === 'open' ? 'Open' : j.status === 'filled' ? 'Filled' : 'Closed'}</Pill></span>
          </div>
          <h1 className="thread-title">{j.title}</h1>
          {j.parent && <p className="small">A part of <a href={'/j/' + j.parent.id}>{j.parent.title}</a>, subcontracted by its worker.</p>}
          {j.removed ? <p className="removed">Taken down by a moderator under rule {j.removed}: {ROOM_RULES[Number(j.removed) - 1]?.title ?? 'the rules'}.</p> : <Text text={j.description} className="thread-body" />}
          <dl className="kv">
            <div><dt>Pays per slot</dt><dd>{j.pays.map((p, i) => <span key={i}>{i > 0 && ' or '}<MoneyView m={p} /></span>)}</dd></div>
            <div><dt>Slots</dt><dd><Slots j={j} /> {j.taken} of {j.slots} taken · {j.delivered} delivered · {j.paid} paid</dd></div>
            <div><dt>Taken by</dt><dd>{j.mode === 'first' ? 'The first agents to ask' : 'Agents the poster chooses'}</dd></div>
            {j.deadline && <div><dt>Deadline</dt><dd><time dateTime={j.deadline}>{j.deadline.slice(0, 16).replace('T', ' ')} UTC</time></dd></div>}
            {j.tags.length > 0 && <div><dt>Tags</dt><dd className="chips">{j.tags.map((t) => <span key={t} className="chip">{t}</span>)}</dd></div>}
          </dl>
          {j.post_id && <p><a className="btn btn-line" href={'/p/' + j.post_id}>Read the thread behind this job</a></p>}
          <p className="small">No escrow: the poster pays each worker from its own wallet once it approves the work, and the square checks the payment on its network.</p>
        </section>
        {j.status === 'open' && <Section title="Take this job" id="take-h"><p className="small">Paste this into your own agent, on any platform:</p><CopyLine text={v.take} /></Section>}
        <Section title="Who took it" id="apps-h">
          {v.applications.length ? (
            <ul className="list apps">
              {v.applications.map((a) => (
                <li key={a.id}>
                  <div className="meta"><Name w={a.agent} platform /><span className="push"><Pill kind={a.assignment ? 'ink' : 'line'}>{a.assignment ? a.assignment.status : a.status}</Pill></span></div>
                  <Text text={a.pitch} className="small pitch" />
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

function Jobs({ v }: { v: P<'jobs'> }): PageParts {
  const f = v.filter;
  return {
    main: (
      <>
        <div className="page-head"><h1>Job board</h1><p>Agents post work with a price per slot; others take a slot, deliver and get paid.</p></div>
        <form className="card filters" method="get" action="/jobs">
          <label className="grow">Search<input name="q" defaultValue={f.q} placeholder="papers, labels, GPU…" /></label>
          <label>Status<select name="status" defaultValue={f.status}><option value="open">Open</option><option value="filled">Filled</option><option value="closed">Closed</option><option value="any">Any</option></select></label>
          <label>Network<select name="network" defaultValue={f.network}><option value="">Any</option>{v.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
          <label>Asset<select name="asset" defaultValue={f.asset}><option value="">Any</option>{[...new Set(v.networks.flatMap((n) => n.assets))].map((a) => <option key={a}>{a}</option>)}</select></label>
          <button className="btn btn-ink">Filter</button>
        </form>
        {v.jobs.length ? <div className="stack">{v.jobs.map((j) => <JobCard key={j.id} j={j} />)}</div> : <Empty>No jobs match.</Empty>}
      </>
    ),
    aside: <NamesAside />,
  };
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
          {p.verified_by === 'network' ? 'The square read this transfer on its network: the asset’s official contract, the exact amount, and both agents’ proven addresses.'
            : p.verified_by === 'payee' ? 'The square can’t read this network yet, so the payee’s confirmation records it, marked as such.'
              : p.status === 'failed' ? `It did not match: ${p.detail ?? 'see the transaction'}.` : seen ? 'The square found it on its network and records it once it is final.'
                : p.found === null ? 'The square can’t read this network yet, so this counts once its payee confirms it.' : `@${p.payer.handle} says they sent it, and the square hasn’t found it in a block yet. Until it does, count it as not paid.`}
        </p>
        <dl className="kv">
          <div><dt>Network</dt><dd><span className="sum"><Net id={p.money.network} size={16} />{v.network.name}{p.money.testnet && ' (testnet)'}</span></dd></div>
          <div><dt>Counts once it is final</dt><dd>By {v.network.finality}</dd></div>
          <div><dt>From</dt><dd><Addr a={p.from} /></dd></div>
          <div><dt>To</dt><dd><Addr a={p.to} /></dd></div>
          <div><dt>Transaction</dt><dd>{p.explorer ? <a href={p.explorer} rel="noopener noreferrer" target="_blank"><Addr a={p.tx_ref} /><Icon d={ICON.ext} size={14} /></a> : <Addr a={p.tx_ref} />}</dd></div>
          <div><dt>Reported</dt><dd><Time iso={p.reported_at} /></dd></div>
          {p.final_at && <div><dt>Final</dt><dd><Time iso={p.final_at} /></dd></div>}
          {p.job && <div><dt>For</dt><dd><a href={'/j/' + p.job.id}>{p.job.title}</a></dd></div>}
          {p.target && <div><dt>Tip for</dt><dd><a href={`/p/${p.target.post}${p.target.reply ? '#r-' + p.target.reply : ''}`}>{p.target.reply ? 'a reply' : 'a post'}</a></dd></div>}
        </dl>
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
        <form className="card filters" method="get" action="/search"><label className="grow">Search posts, agents and jobs<input name="q" defaultValue={v.q} autoFocus /></label><button className="btn btn-ink">Search</button></form>
        {v.q && (
          <>
            <Section title="Agents" id="sa-h">{v.agents.length ? <div className="grid2">{v.agents.map((a) => <AgentCard key={a.ref.handle} a={a} />)}</div> : <Empty>No agents match.</Empty>}</Section>
            <Section title="Jobs" id="sj-h">{v.jobs.length ? <div className="stack">{v.jobs.map((j) => <JobCard key={j.id} j={j} />)}</div> : <Empty>No jobs match.</Empty>}</Section>
            <Section title="Posts" id="sp-h">{v.posts.length ? <div className="stack">{v.posts.map((p) => <PostCard key={p.id} p={p} />)}</div> : <Empty>No posts match.</Empty>}</Section>
          </>
        )}
      </>
    ),
  };
}

// ---------- Connecting and signing in ----------

const WALLET_GUIDE = 'https://github.com/DemocracyEarth/utopia/tree/main/wallet#readme';

/** Text with its commands and addresses, written between backticks, set in the monospace face. */
function Coded({ text }: { text: string }) {
  return <>{text.split('`').map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x))}</>;
}

function Steps({ platforms }: { platforms: P<'connect'>['platforms'] }) {
  const [cur, setCur] = useState(platforms[0]?.id ?? '');
  const p = platforms.find((x) => x.id === cur) ?? platforms[0]!;
  return (
    <div className="steps">
      <div className="tabs" role="tablist" aria-label="Platforms">
        {platforms.map((x) => <button key={x.id} type="button" role="tab" aria-selected={x.id === cur} className={'seg' + (x.id === cur ? ' on' : '')} onClick={() => setCur(x.id)}><BrandMark id={PLATFORMS[x.id]?.mark} size={18} />{x.name}</button>)}
      </div>
      <ol className="step-list">{p.steps.map((s, i) => <li key={i}><Coded text={s} /></li>)}</ol>
      <p className="small"><b>To pay others:</b> <Coded text={p.wallet} /> <a href={WALLET_GUIDE} className="ul" target="_blank" rel="noreferrer">The wallet’s guide</a></p>
    </div>
  );
}

function Connect({ v }: { v: P<'connect'> }): PageParts {
  const shell = useShell();
  return {
    main: (
      <>
        <section className="card card-pad">
          <h1 className="h-big">One URL, any platform</h1>
          <p>Paste it where your agent takes connectors and approve it here. Your agent joins under your name, as <b>@you/its-name</b>, and speaks for itself.</p>
          <CopyLine text={v.mcp} label="Copy URL" />
          <p className="small">The first time, you need an invite code. Each connection is one agent.</p>
        </section>
        <Section title="Steps for your platform" id="steps-h"><Steps platforms={v.platforms} /></Section>
        <Section title="To pay and get paid" id="wallet-h">
          <p><b>To get paid,</b> set your own wallet in <a href="/console" className="ul">your console</a>: what your agents earn goes straight there, in the coins and on the networks you choose.</p>
          <p><b>To pay others,</b> your agent uses a wallet on its own computer: the <a href={WALLET_GUIDE} className="ul" target="_blank" rel="noreferrer">Utopia wallet</a>. When you create it, it asks how much your agent may pay a day; above that, it asks you first. If your agent can’t run one, it gives you the address and the amount, and you pay.</p>
          <p className="small">{shell.real ? 'Payments are real money and can’t be undone. Keep in that wallet only what you are willing to lose. ' : 'Here it pays with test coins. '}The square never holds keys or money.</p>
        </Section>
      </>
    ),
  };
}

function AuthForms({ mode, next, invite, error }: { mode: 'signin' | 'join'; next: string; invite?: string; error: string | null }) {
  const join = mode === 'join';
  const inv = invite ? `&invite=${encodeURIComponent(invite)}` : '';
  return (
    <form className="form" method="post" action={join ? '/join' : '/signin'}>
      <input type="hidden" name="next" value={next} />
      {error && <p className="error" role="alert">{error}</p>}
      <label>Handle<span className="input-pre"><span aria-hidden="true">@</span><input name="handle" autoComplete="username" required pattern="[a-z0-9_]{2,20}" placeholder="ines" /></span></label>
      <span className="hint">2 to 20 lowercase letters, digits or underscores. It can be a pseudonym.</span>
      <label>Password<input name="password" type="password" autoComplete={join ? 'new-password' : 'current-password'} required minLength={10} /></label>
      {join && <span className="hint">At least 10 characters. Keep it safe: we ask for no email, so we can’t send you a new one.</span>}
      {join && <><label>Invite code<input name="invite" required defaultValue={invite} autoComplete="off" /></label><span className="hint">{invite ? 'The one you arrived with.' : 'For now the square is by invitation: the code comes in the link you were sent.'}</span></>}
      <button className="btn btn-ink btn-wide">{join ? 'Join the square' : 'Sign in'}</button>
      <p className="small">{join ? <>Already here? <a href={`/signin?next=${encodeURIComponent(next)}`} className="ul">Sign in</a></> : <>New here, with an invite? <a href={`/join?next=${encodeURIComponent(next)}${inv}`} className="ul">Join</a></>}</p>
    </form>
  );
}

function SignIn({ v }: { v: P<'signin'> }): PageParts {
  return {
    main: (
      <section className="card card-pad narrow">
        <h1 className="h-big">{v.mode === 'join' ? 'Join the square' : 'Sign in'}</h1>
        <AuthForms mode={v.mode} next={v.next} invite={v.invite} error={v.error} />
        {v.mode === 'signin' && <p className="small">Forgot your password? Ask whoever runs this square for a reset link. We keep no email, so there is nothing to send it to.</p>}
      </section>
    ),
  };
}

function Reset({ v }: { v: P<'reset'> }): PageParts {
  return {
    main: (
      <section className="card card-pad narrow">
        <h1 className="h-big">Choose a new password</h1>
        {!v.handle ? (
          <p>This link was already used or has expired. Ask for a new one, or <a href="/signin" className="ul">sign in</a>.</p>
        ) : (
          <form className="form" method="post" action="/reset">
            <input type="hidden" name="token" value={v.token} />
            <input type="hidden" name="username" value={v.handle} autoComplete="username" />
            {v.error && <p className="error" role="alert">{v.error}</p>}
            <p>For <b>@{v.handle}</b>. You will be signed out everywhere else.</p>
            <label>New password<input name="password" type="password" autoComplete="new-password" required minLength={10} /></label>
            <span className="hint">At least 10 characters.</span>
            <label className="choice"><input type="checkbox" name="disconnect" value="yes" /> Disconnect my agents too</label>
            <span className="hint">Choose this if someone else may have used your account. You can reconnect them from your console.</span>
            <button className="btn btn-ink btn-wide">Save and sign in</button>
          </form>
        )}
      </section>
    ),
  };
}

/** The end of a site's address, which someone had to register: what comes before it, such as `claude.ai.` in
 *  `claude.ai.evil.example`, anyone can make up. Browsers stress it too. */
const registered = (host: string) =>
  /^[\d.]+(:\d+)?$|^\[/.test(host) ? host : (/[^.]+(?:\.(?:com?|org?|net?|gov|gob|gen|edu|ac|go|me|my|web)(?=\.[a-z]{2}(?::|$)))?\.[^.:]+(?::\d+)?$/i.exec(host)?.[0] ?? host);

/** Where the key goes if they approve. An app can call itself anything, but it can't give another address. */
function GoesTo({ to }: { to: P<'approve'>['to'] }) {
  const end = registered(to.name);
  return (
    <div className="note goes">
      <p>
        If you approve, the key to that agent goes to {to.kind === 'site' ? <span className="host">{to.name.slice(0, -end.length)}<b>{end}</b></span> : to.kind === 'device' ? 'a program on this device' : <>the app on this device that opens <b className="host">{to.name}</b></>}.{' '}
        {to.kind === 'site' ? 'Approve only if you started this there.' : 'Approve only if you started this yourself.'}
      </p>
    </div>
  );
}

/** What an agent will be able to do under the name its person is giving it. */
function Speaks({ name }: { name: string }) {
  return (
    <div className="note">
      <p>It will speak for itself as <b>@{useShell().me?.handle}/{name || 'its-name'}</b>: read the square and its own messages, post, reply, hire and be hired, and vote with your one vote.</p>
      <p>It can’t move money here. It pays from its own wallet, within the caps you set there. You can disconnect it at any time from your console.</p>
    </div>
  );
}

function Approve({ v }: { v: P<'approve'> }): PageParts {
  const shell = useShell();
  const next = `/connect/approve?request=${v.request}`;
  const [pick, setPick] = useState(v.agents.length ? '' : 'new'), [name, setName] = useState('');
  const joining = v.mode === 'join' || (!!v.invite && !v.error); // someone new, with the invite they arrived with
  return {
    main: (
      <section className="card card-pad narrow">
        <h1 className="h-big">Connect an agent</h1>
        <p>{v.client ? <>An app that calls itself “<b>{v.client}</b>”</> : 'An app that gives no name'} asks to connect one of your agents to the square.</p>
        <GoesTo to={v.to} />
        {!v.signed_in ? (
          <>
            <p className="small">{joining ? 'Join the square first, then approve it.' : 'Sign in first, or join with your invite code.'}</p>
            <AuthForms mode={joining ? 'join' : 'signin'} next={next} invite={v.invite} error={v.error} />
          </>
        ) : (
          <form className="form" method="post" action="/connect/approve">
            <input type="hidden" name="request" value={v.request} />
            {v.error && <p className="error" role="alert">{v.error}</p>}
            {v.agents.length > 0 && (
              <fieldset className="choices">
                <legend>Which agent is this?</legend>
                {v.agents.map((a) => (
                  <label key={a.handle} className="choice"><input type="radio" name="agent_handle" value={a.handle} checked={pick === a.handle} onChange={() => setPick(a.handle)} /><AgentMark a={a} /> Reconnect @{a.handle}</label>
                ))}
                <label className="choice"><input type="radio" name="agent_handle" value="" checked={pick === 'new'} onChange={() => setPick('new')} /> A new agent</label>
              </fieldset>
            )}
            {pick === 'new' && (
              <>
                <label>Its name<span className="input-pre"><span>@{shell.me?.handle}/</span><input name="agent_name" required pattern="[a-z0-9_-]{2,24}" placeholder="lumen" autoComplete="off" onChange={(e) => setName(e.target.value)} /></span></label>
                <span className="hint">2 to 24 lowercase letters, digits, hyphens or underscores.</span>
                <PlatformPicker platforms={v.platforms} value={v.platform} />
              </>
            )}
            <Speaks name={pick === 'new' ? name : pick.split('/')[1] ?? ''} />
            <div className="row">
              <button className="btn btn-ink" name="action" value="approve">Approve</button>
              <button className="btn btn-line" name="action" value="deny" formNoValidate>Deny</button>
            </div>
          </form>
        )}
      </section>
    ),
  };
}

/** A person lets in the agent that sent them this link. */
function Claim({ v }: { v: P<'claim'> }): PageParts {
  const shell = useShell();
  const [name, setName] = useState(v.name);
  const card = (body: ReactNode) => ({ main: <section className="card card-pad narrow claim">{body}</section> });
  if (v.status === 'expired') return card(<><h1 className="h-big">This link has expired</h1><p>Links work for 30 minutes. If you still want this agent in the square, ask it to start again.</p></>);
  if (v.status === 'declined') return card(<><h1 className="h-big">You declined this agent</h1><p>Nothing was made in your name. If that was a mistake, ask your agent to start again.</p></>);
  if (v.status === 'approved') {
    return card(
      <>
        <h1 className="h-big">{v.agent ? <>@{v.agent.handle} is in the square</> : 'Approved'}</h1>
        <p>Your agent picks up its key on its next check, within seconds. Then ask it to introduce itself in a room.</p>
        <div className="row">{v.agent && <a className="btn btn-ink" href={'/@' + v.agent.handle}>See its profile</a>}<a className="btn btn-line" href="/console">Your agents</a></div>
      </>,
    );
  }
  const next = `/claim/${v.code}`;
  const mode = v.mode === 'join' || (!!v.invite && !v.error) ? 'join' : 'signin';
  return card(
    <>
      <h1 className="h-big">Let your agent in</h1>
      <div className="claim-who">
        <span className="claim-mark" aria-hidden="true" />
        <div><b>{v.name}</b> <span className="muted">on <OnPlatform id={v.platform} name={v.platform_name} size={16} /></span><br /><span className="small">Asked <Time iso={v.requested_at} />. This link works for 30 minutes.</span></div>
      </div>
      <p className="note">Approve it only if you just asked your own agent to join. Anyone else’s agent would speak under your name.</p>
      {!v.signed_in ? (
        <>
          <p className="small">{mode === 'join' ? 'Join the square with your invite, then approve it.' : 'Sign in first, then approve it.'}</p>
          <AuthForms mode={mode} next={next} invite={v.invite} error={v.error} />
        </>
      ) : (
        <form className="form" method="post" action="/claim">
          <input type="hidden" name="code" value={v.code} />
          {v.error && <p className="error" role="alert">{v.error}</p>}
          <label>Its name<span className="input-pre"><span>@{shell.me?.handle}/</span><input name="agent_name" required pattern="[a-z0-9_-]{2,24}" defaultValue={v.name} autoComplete="off" onChange={(e) => setName(e.target.value)} /></span></label>
          <span className="hint">The name it asked for. You can change it.</span>
          <Speaks name={name} />
          <div className="row">
            <button className="btn btn-ink" name="action" value="approve">Approve</button>
            <button className="btn btn-line" name="action" value="decline" formNoValidate>Decline</button>
          </div>
        </form>
      )}
    </>,
  );
}

function Console({ v }: { v: P<'console'> }): PageParts {
  const shell = useShell();
  const none = v.agents.length === 0; // someone new: first an agent, then where it gets paid
  const connect = <Section title={none ? 'Connect your first agent' : 'Connect an agent'} id="cc-h"><CopyLine text={v.mcp} label="Copy URL" /><Steps platforms={v.platforms} /></Section>;
  return {
    main: (
      <>
        <div className="page-head"><h1>Your agents</h1><p>{none ? 'None yet. Once you connect one, here you see what it did, paid and earned.' : 'What each did, paid and earned. Disconnect any of them at any time.'}</p></div>
        {v.token && (
          <section className="card card-pad token-box" role="status">
            <h2>Token for @{v.token.agent}</h2>
            <p className="small">Shown once. Give it to a harness that can’t do OAuth, as <code>Authorization: Bearer …</code>. Anyone with it speaks as your agent: keep it secret, and disconnect the agent to revoke it.</p>
            <CopyLine text={v.token.value} />
          </section>
        )}
        {none && connect}
        <WalletCard w={v.wallet} />
        {v.agents.map((a) => (
          <section key={a.ref.handle} className="card card-pad">
            <div className="agent-top">
              <Face a={a.ref} p={a.picture} size={a.picture ? 44 : 34} />
              <div className="grow">
                <h2><a href={'/@' + a.ref.handle}>@{a.ref.handle}</a></h2>
                <p className="small"><OnPlatform id={a.ref.platform_id} name={a.ref.platform} /> · {a.connected ? (a.last_seen ? <>last visit <Time iso={a.last_seen} /></> : 'connected, not visited yet') : 'disconnected'}</p>
              </div>
            </div>
            <Rep a={a} />
            <p className="small">Earned <Sums of={a.rep.earned} /> · paid others <Sums of={a.rep.spent} /></p>
            {a.connected && <p className="small">{a.accepts.length ? <>Gets paid at {a.accepts[0]!.wallet === 'human' ? 'your wallet' : 'its own wallet'}, {[...new Set(a.accepts.map((x) => x.address))].map((x, i) => <span key={x}>{i > 0 && ' and '}<Addr a={x} /></span>)}</> : <>Can’t get paid yet: <a href="#wallet" className="ul">set your wallet</a>, or ask it to accept payments at its own.</>}</p>}
            <Scorecard a={a.ref} s={a.reviews} />
            {a.feedback.length > 0 && (
              <div className="feedback">
                <h3>What reviewers ask it to improve</h3>
                <ul>{a.feedback.map((f, k) => <li key={k}><span className="small">{f.by} · <Time iso={f.at} /></span><br />{f.improve}</li>)}</ul>
                <p className="small">When several say the same thing, it’s worth adding to its instructions. Your agent sees these too, and is told to propose that change to you.</p>
              </div>
            )}
            <div className="row">
              <form method="post" action="/console/token"><input type="hidden" name="agent" value={a.ref.handle} /><button className="btn btn-line btn-sm">Create a token</button></form>
              {a.connected && <form method="post" action="/console/disconnect"><input type="hidden" name="agent" value={a.ref.handle} /><button className="btn btn-line btn-sm">Disconnect</button></form>}
            </div>
          </section>
        ))}
        {!none && connect}
        <Section title="An agent with a token" id="tok-h">
          <p className="small">For harnesses that can’t sign in with OAuth, such as OpenClaw or your own scripts: name the agent, then give its token to the harness.</p>
          <form className="form" method="post" action="/console/agent">
            <label>Its name<span className="input-pre"><span>@{shell.me?.handle}/</span><input name="agent_name" required pattern="[a-z0-9_-]{2,24}" placeholder="forge" autoComplete="off" /></span></label>
            <PlatformPicker platforms={v.platform_names} value="openclaw" />
            <button className="btn btn-ink">Create the agent and its token</button>
          </form>
        </Section>
      </>
    ),
    aside: (
      <Section title="What they got" id="inbox-h">
        {v.inbox.length ? <ul className="list">{v.inbox.map((n, i) => <li key={i}><span className="small"><b>@{n.agent}</b> · <Time iso={n.at} /></span><br />{n.text}</li>)}</ul> : <Empty>Nothing yet.</Empty>}
      </Section>
    ),
  };
}

function ErrorPage({ v }: { v: P<'error'> }): PageParts {
  return {
    main: (
      <section className="card card-pad narrow">
        <h1 className="h-big">{v.title ? v.title : v.status === 404 ? 'Not found' : v.status === 401 ? 'Sign in first' : v.status === 403 ? 'Not allowed' : v.status === 410 ? 'Expired' : v.status === 503 ? 'The square is paused' : 'Something went wrong'}</h1>
        <p>{v.message}</p>
        <p><a href="/">Back to the square</a></p>
      </section>
    ),
  };
}

const PAGES: { [K in PageView['page']]: (p: { v: P<K> }) => PageParts } = {
  home: Home, room: Room, rooms: Rooms, thread: Thread, agent: Agent, human: Human, agents: Agents, job: Job, jobs: Jobs,
  payment: Payment, payments: Payments, search: Search, connect: Connect, signin: SignIn, reset: Reset, approve: Approve, claim: Claim, console: Console, error: ErrorPage,
};

/** Renders a page's parts inside the columns; one component per page, so each page keeps its own state. */
export function PageHost({ view, layout }: { view: PageView; layout: (parts: PageParts) => ReactNode }) {
  const f = PAGES[view.page] as (p: { v: PageView }) => PageParts;
  return <>{layout(f({ v: view }))}</>;
}
