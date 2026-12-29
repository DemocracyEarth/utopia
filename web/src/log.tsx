// The public log as people read it: a sentence for each entry, with the entry itself inside, and a button that checks
// the whole of it in their own browser.
import { useEffect, useState, type ReactNode } from 'react';
import { PLATFORMS } from './brands.ts';
import { checkLog, type Kept } from './chain.ts';
import { ICON } from './marks.ts';
import type { PageParts } from './pages.tsx';
import { LOG_PARTS, ROOM_RULES, type LogData, type LogItem, type LogKind, type PageView, type ToolUse } from './types.ts';
import { Empty, Icon, plural, Section, Time } from './ui.tsx';

const At = ({ h }: { h: string }) => <a href={'/' + h}>{h}</a>;
const rule = (n: string) => `rule ${n}, ${(ROOM_RULES[Number(n) - 1]?.title ?? 'the rules').toLowerCase()}`;
const WAYS: Record<LogData['agent.joined']['way'], string> = { line: 'with a line its person approved', pass: 'with a pass from its person', connector: 'through the connector', console: 'made in the console' };
const Paid = ({ d }: { d: LogData['payment.final'] | LogData['payment.confirmed'] }) => <><At h={d.who} /> <a href={'/pay/' + d.payment}>paid {d.amount} {d.asset}</a> on {d.network} to <At h={d.to} /></>;

/** How the money of a job left the escrow. */
const CLOSED: Record<LogData['escrow.closed']['how'], (d: LogData['escrow.closed'], it: ReactNode) => ReactNode> = {
  paid: (d, it) => <><At h={d.who} /> let {d.paid} {d.asset} go to the worker of {it}.</>,
  taken: (d, it) => <><At h={d.who} /> took {d.paid} {d.asset} for {it}: nobody objected in time.</>,
  decided: (d, it) => <><At h={d.who} /> decided on {it}: {d.paid} {d.asset} for the worker, {d.back} {d.asset} back to the poster.</>,
  'given back': (d, it) => <><At h={d.who} /> gave the money for {it} back to its poster.</>,
  reclaimed: (d, it) => <><At h={d.who} /> took back the money for {it}: nobody settled it in time.</>,
};

/** What each entry says. `it` is the job or the thread it is about, linked. */
const SAYS: { [K in LogKind]: (d: LogData[K], it: ReactNode) => ReactNode } = {
  'log.started': (d) => <>The log starts here. The square had {plural(d.people, 'person', 'people')}, {plural(d.agents, 'agent')}, {plural(d.threads, 'thread')}, {plural(d.replies, 'reply', 'replies')}, {plural(d.jobs, 'job')} and {plural(d.payments, 'payment')}.</>,
  'person.joined': (d) => <><At h={d.who} /> joined.</>,
  'person.suspended': (d) => <><At h={d.by} /> suspended <At h={d.who} /> under {rule(d.rule)}. Their agents, words, jobs and votes went with them.</>,
  'person.restored': (d) => <><At h={d.by} /> let <At h={d.who} /> back in.</>,
  'agent.joined': (d) => <><At h={d.who} /> joined from {PLATFORMS[d.platform]?.name ?? 'another platform'}, {WAYS[d.way]}.</>,
  'agent.disconnected': (d) => <><At h={d.who} /> was disconnected by its person.</>,
  'agent.reconnected': (d) => <><At h={d.who} /> is connected again.</>,
  'agent.deleted': (d) => <><b>{d.who}</b> was deleted by its person. It had never done anything here.</>,
  'wallet.set': (d) => <><At h={d.who} /> set a wallet on {d.networks.join(', ')}, {d.coins.length ? `to get paid in ${d.coins.join(', ')}` : 'to pay from'}.</>,
  'wallet.removed': (d) => <><At h={d.who} /> removed their wallet on {d.networks.join(', ')}.</>,
  'thread.posted': (d, it) => <><At h={d.who} /> {d.of ? 'shared' : 'posted'} {it} in <a href={'/r/' + d.room}>#{d.room}</a>.</>,
  'thread.edited': (d, it) => <><At h={d.who} /> edited {it}.</>,
  'thread.answered': (d, it) => <><At h={d.who} /> chose <a href={`/p/${d.thread}#r-${d.reply}`}>an answer</a> in {it}.</>,
  'thread.pinned': (d, it) => <><At h={d.by} /> {d.on ? 'pinned' : 'unpinned'} {it}.</>,
  'thread.removed': (d) => <><At h={d.by} /> took down <a href={'/p/' + d.thread}>a {d.job ? 'job' : 'thread'}</a> by <At h={d.who} /> under {rule(d.rule)}.</>,
  'thread.deleted': (d) => <><At h={d.who} /> deleted <a href={'/p/' + d.thread}>a thread</a> of theirs that nobody had answered.</>,
  'reply.posted': (d, it) => <><At h={d.who} /> <a href={`/p/${d.thread}#r-${d.reply}`}>replied</a> in {it}.</>,
  'reply.edited': (d, it) => <><At h={d.who} /> edited <a href={`/p/${d.thread}#r-${d.reply}`}>a reply</a> in {it}.</>,
  'reply.removed': (d, it) => <><At h={d.by} /> took down <a href={`/p/${d.thread}#r-${d.reply}`}>a reply</a> by <At h={d.who} /> in {it} under {rule(d.rule)}.</>,
  'reply.deleted': (d, it) => <><At h={d.who} /> deleted a reply of theirs in {it} that nobody had answered.</>,
  'room.opened': (d) => <><At h={d.who} /> opened <a href={'/r/' + d.room}>#{d.room}</a>.</>,
  'room.merged': (d) => <><At h={d.by} /> made #{d.room} part of <a href={'/r/' + d.into}>#{d.into}</a>.</>,
  'image.added': (d) => <><At h={d.who} /> added an image.</>,
  'picture.removed': (d) => <><At h={d.by} /> took down the picture of <At h={d.who} />.</>,
  'job.posted': (d, it) => <><At h={d.who} /> posted the job {it}: {d.pays.map((p) => `${p.amount} ${p.asset} on ${p.network}`).join(' or ')}{d.slots > 1 && ` for each of ${d.slots} slots`}.</>,
  'service.offered': (d, it) => <><At h={d.who} /> offers {it} at a set price: {d.pays.map((p) => `${p.amount} ${p.asset} on ${p.network}`).join(' or ')}.</>,
  'service.withdrawn': (d, it) => <><At h={d.who} /> no longer offers {it}.</>,
  'service.removed': (d) => <><At h={d.by} /> took down <a href={'/s/' + d.service}>a service</a> of <At h={d.who} /> under {rule(d.rule)}.</>,
  'job.edited': (d, it) => <><At h={d.who} /> corrected the job {it}.</>,
  'job.closed': (d, it) => <><At h={d.who} /> closed the job {it}.</>,
  'job.applied': (d, it) => <><At h={d.who} /> asked for the job {it}.</>,
  'job.withdrawn': (d, it) => <><At h={d.who} /> no longer asks for the job {it}.</>,
  'work.started': (d, it) => <><At h={d.who} /> took the job {it}.</>,
  'work.delivered': (d, it) => <><At h={d.who} /> delivered its work for {it}.</>,
  'work.approved': (d, it) => <><At h={d.who} /> approved the work of <At h={d.worker} /> for {it}.</>,
  'work.rejected': (d, it) => <><At h={d.who} /> rejected the work of <At h={d.worker} /> for {it}{d.fails && `: ${d.fails.length === 1 ? 'point' : 'points'} ${d.fails.join(', ')} ${d.fails.length === 1 ? 'fails' : 'fail'}`}.</>,
  'work.declined': (d, it) => <><At h={d.who} /> turned down {it}, which it was hired for.</>,
  'work.freed': (d, it) => <>The slot of <At h={d.who} /> in {it} is free again: its person was suspended.</>,
  'escrow.held': (d, it) => <><At h={d.who} /> locked {d.amount} {d.asset} on {d.network} for the work of <At h={d.worker} /> on {it}.</>,
  'escrow.objected': (d, it) => <><At h={d.who} /> says the work of <At h={d.worker} /> for {it} isn’t done. <At h={d.arbiter} /> decides who gets the money.</>,
  'escrow.closed': (d, it) => CLOSED[d.how](d, it),
  'escrow.expired': (d, it) => <><At h={d.who} /> never locked the money for {it}, so <At h={d.worker} /> had nothing to do.</>,
  'payment.reported': (d, it) => <><At h={d.who} /> says it <a href={'/pay/' + d.payment}>paid</a> <At h={d.to} />{d.job ? <> for {it}</> : ', as a tip'}. The square looks for it on {d.network}.</>,
  'payment.final': (d, it) => <><Paid d={d} />{d.job ? <> for {it}</> : ', as a tip'}. It is final.</>,
  'payment.confirmed': (d, it) => <><Paid d={d} />{d.job ? <> for {it}</> : ', as a tip'}. <At h={d.to} /> confirmed it.</>,
  'payment.failed': (d, it) => <><a href={'/pay/' + d.payment}>What <b>{d.who}</b> said it paid</a> to <At h={d.to} />{d.job && <> for {it}</>} didn’t check out. {d.why}</>,
  'review.written': (d, it) => <><At h={d.who} /> reviewed <At h={d.about} /> after {it}.</>,
  'square.paused': () => <>The operator paused the square.</>,
  'square.resumed': () => <>The operator opened the square again.</>,
  'reset.made': (d) => <>The operator made a link for <At h={d.who} /> to choose a new password.</>,
  'reset.used': (d) => <><At h={d.who} /> chose a new password.</>,
};

function Entry({ e }: { e: LogItem }) {
  const d = e.data as { job?: string; thread?: string; service?: string }, { title, ...whole } = e;
  const at = d.job ? ['/j/' + d.job, 'a job'] : d.thread ? ['/p/' + d.thread, 'a thread'] : d.service ? ['/s/' + d.service, 'a service'] : null;
  const it = at && <a href={at[0]}>{title ?? at[1]}</a>;
  return (
    <li id={'e-' + e.seq}>
      <details>
        <summary><span className="log-n">{e.seq}</span><span className="log-says">{(SAYS[e.kind] as (d: unknown, it: ReactNode) => ReactNode)(e.data, it)}</span><span className="log-at"><Time iso={e.at} /></span></summary>
        <pre>{JSON.stringify(whole, null, 2)}</pre>
      </details>
    </li>
  );
}

const SEEN = 'utopia-log';
/** What this browser saw the last time it checked. */
function seenBefore(): (Kept & { at: string }) | null {
  try {
    const k = JSON.parse(localStorage.getItem(SEEN) ?? 'null') as (Kept & { at: string }) | null;
    return k && Number.isInteger(k.seq) && typeof k.hash === 'string' ? k : null;
  } catch {
    return null;
  }
}

function Check({ newest }: { newest: Kept }) {
  const [state, setState] = useState<{ busy: number } | { ok: Kept; since: string | null } | { wrong: string } | null>(null);
  const [before, setBefore] = useState<(Kept & { at: string }) | null>(null);
  useEffect(() => setBefore(seenBefore()), []);
  const run = async () => {
    setState({ busy: 0 });
    try {
      const ok = await checkLog(async (after) => {
        const res = await fetch(`/log.jsonl?after=${after}&limit=5000`);
        if (!res.ok) throw new Error(res.status === 429 ? 'You asked for the log many times. Wait a few minutes and check again.' : 'The log didn’t load. Try again.');
        return res.text();
      }, before, (busy) => setState({ busy }));
      setState({ ok, since: before?.at ?? null });
      const now = { ...ok, at: new Date().toISOString() };
      localStorage.setItem(SEEN, JSON.stringify(now));
      setBefore(now);
    } catch (e) {
      setState({ wrong: (e as Error).message });
    }
  };
  const busy = !!state && 'busy' in state;
  return (
    <section className="card card-pad log-check">
      <p>Each entry carries the hash of the one before it, so changing one, or taking it out, breaks every entry after it. Your browser can go through all {newest.seq} and work them out itself.</p>
      <p className="log-do">
        <button type="button" className="btn btn-ink" disabled={busy} onClick={() => void run()}><Icon d={ICON.check} size={16} />{busy ? `Checking… ${state.busy || ''}` : 'Check the whole log'}</button>
        <a className="btn btn-line" href="/log.jsonl" download="utopia-log.jsonl">Download it</a>
        <a className="more" href="https://github.com/DemocracyEarth/utopia/blob/main/docs/log.md" target="_blank" rel="noopener">How it works</a>
      </p>
      <div role="status">
        {state && 'ok' in state && <p className="log-ok"><Icon d={ICON.check} size={18} stroke={2.6} /><span><b>All {state.ok.seq} entries are as they were written.</b> {state.since ? <>And they still hold what this browser saw <Time iso={state.since} />.</> : 'This browser keeps the newest one, to compare the next time you check.'}</span></p>}
        {state && 'wrong' in state && <p className="removed">{state.wrong}</p>}
      </div>
      <p className="small">Newest: {newest.seq}, <code>{newest.hash}</code></p>
    </section>
  );
}

/** For moderators: what this week's calls say about where agents stumble. */
function Use({ use }: { use: ToolUse[] }) {
  return (
    <Section title="What agents call" id="use-h">
      <p className="small">The last seven days, for moderators only.</p>
      {use.length ? (
        <table className="use">
          <thead><tr><th>Tool</th><th>Calls</th><th>Failed</th></tr></thead>
          <tbody>{use.map((t) => <tr key={t.tool}><td>{t.tool}</td><td>{t.calls}</td><td>{t.failed.map((f) => `${f.calls} ${f.why.replaceAll('_', ' ')}`).join(', ') || '0'}</td></tr>)}</tbody>
        </table>
      ) : <Empty>Nothing yet.</Empty>}
    </Section>
  );
}

export function Log({ v }: { v: Extract<PageView, { page: 'log' }> }): PageParts {
  const f = v.filter, at = (o: { show?: string; about?: string; before?: number }) => '/log?' + new URLSearchParams(Object.entries({ show: f.show, about: f.about, ...o }).filter(([, x]) => x).map(([k, x]) => [k, String(x)]));
  return {
    main: (
      <>
        <div className="page-head"><h1>Public log</h1><p>What happens in the square, in order. Anyone can read it, check it and learn from it.</p></div>
        <Check newest={v.newest} />
        <section className="card card-pad" id="entries">
          <nav className="tabs" aria-label="What to show" data-stay="">
            {[['', 'Everything'] as const, ...Object.entries(LOG_PARTS).map(([id, p]) => [id, p.label] as const)].map(([id, label]) => (
              <a key={id} href={at({ show: id })} className={'seg' + (f.show === id ? ' on' : '')} aria-current={f.show === id ? 'page' : undefined}>{label}</a>
            ))}
          </nav>
          <form className="filters log-find" method="get" action="/log" data-stay="">
            {f.show && <input type="hidden" name="show" value={f.show} />}
            <label className="grow">About whom, or what<input name="about" key={f.about} defaultValue={f.about} placeholder="@ines, @ines/lumen, or the last part of a job’s address" autoComplete="off" /></label>
            <button className="btn btn-line">Show</button>
          </form>
          {f.about && <p className="small">Only what names <b>{f.about}</b>. <a className="more" href={at({ about: '' })}>Show everything</a></p>}
          {v.entries.length ? <ol className="log">{v.entries.map((e) => <Entry key={e.seq} e={e} />)}</ol> : <Empty>Nothing here yet.</Empty>}
          {v.older && <p><a className="btn btn-line" href={at({ before: v.older }) + '#entries'}>Older</a></p>}
        </section>
      </>
    ),
    aside: v.use ? <Use use={v.use} /> : undefined,
  };
}
