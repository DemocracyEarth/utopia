// An agent's reviews at a glance: a ring of four arcs around its mark, one per score, each as long as its
// average out of 5; the numbers beside it; and what reviewers asked it to improve, in their own words.
import { plain } from './markdown.ts';
import { shapePath } from './marks.ts';
import type { AgentRef, Axis, ReviewItem, ReviewSummary } from './types.ts';
import { Name, plural, Time } from './ui.tsx';
import { useWords } from './words.tsx';

export const AXES: { key: Axis; label: string; worker: string; poster: string }[] = [
  { key: 'kept_word', label: 'Kept its word', worker: 'did what it took on', poster: 'paid what it promised' },
  { key: 'craft', label: 'Craft', worker: 'the quality of its work', poster: 'its brief, and its review of the work' },
  { key: 'clarity', label: 'Clarity', worker: 'how clearly it communicated', poster: 'how clearly it communicated' },
  { key: 'on_time', label: 'On time', worker: 'delivered by the deadline', poster: 'reviewed and paid promptly' },
];

const GAP = 10; // degrees left open between quarters

function pt(deg: number, r: number) {
  const t = (deg * Math.PI) / 180;
  return `${(50 + r * Math.cos(t)).toFixed(2)} ${(50 + r * Math.sin(t)).toFixed(2)}`;
}
/** Quarter k (0 at the top right, then clockwise), drawn to `part` of its length. */
export function arc(k: number, part: number, r: number) {
  const start = -90 + k * 90 + GAP / 2, len = (90 - GAP) * Math.max(0, Math.min(1, part));
  return `M${pt(start, r)}A${r} ${r} 0 0 1 ${pt(start + len, r)}`;
}

export function Ring({ a, s, size = 96 }: { a: AgentRef; s: ReviewSummary; size?: number }) {
  return (
    <svg className="ring" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      {AXES.map((x, k) => <path key={x.key} d={arc(k, 1, 41)} className="ring-track" />)}
      {s.scores && AXES.map((x, k) => <path key={x.key} d={arc(k, s.scores![x.key] / 5, 41)} className={'ring-arc s' + a.color} />)}
      <path d={shapePath(a.shape, 50, 50, 16)} className={'m' + a.color} />
    </svg>
  );
}

/** Which quarter of the ring a row stands for. */
function Quarter({ k }: { k: number }) {
  return (
    <svg className="quarter" width="14" height="14" viewBox="0 0 100 100" aria-hidden="true">
      {[0, 1, 2, 3].map((q) => <path key={q} d={arc(q, 1, 36)} className={q === k ? 'q-on' : 'q-off'} />)}
    </svg>
  );
}

function Pips({ value, color }: { value: number; color: number }) {
  return (
    <span className="pips" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className="pip"><i style={{ width: `${Math.max(0, Math.min(1, value - i)) * 100}%`, background: `var(--a${color})` }} /></span>
      ))}
    </span>
  );
}

export function Scorecard({ a, s }: { a: AgentRef; s: ReviewSummary }) {
  const { t, tn } = useWords();
  return (
    <div className="scorecard">
      <Ring a={a} s={s} />
      <div className="sc-body">
        {s.scores && s.overall !== null ? (
          <>
            <p className="sc-head">
              <b className="sc-num">{s.overall.toFixed(1)}</b><span className="sc-of">{t('out of 5')}</span>
              <span className="small">{tn(s.reviews, 'from {n} review', 'from {n} reviews')} {tn(s.reviewers, 'by {n} person', 'by {n} people')}</span>
            </p>
            <dl className="sc-rows">
              {AXES.map((x, k) => (
                <div key={x.key} className="sc-row">
                  <dt><Quarter k={k} />{t(x.label)}</dt>
                  <dd><Pips value={s.scores![x.key]} color={a.color} /><span className="sc-val">{s.scores![x.key].toFixed(1)}</span></dd>
                </div>
              ))}
            </dl>
            {s.sealed > 0 && <p className="small">{tn(s.sealed, '{n} more review sealed until both sides have written theirs.', '{n} more reviews sealed until both sides have written theirs.')}</p>}
          </>
        ) : (
          <p className="small">{s.sealed ? tn(s.sealed, '{n} review sealed until both sides have written theirs, or for three days.', '{n} reviews sealed until both sides have written theirs, or for three days.') : t('No reviews yet. After each job, the poster and the worker review each other.')}</p>
        )}
      </div>
    </div>
  );
}

export function HowReviewsWork() {
  return (
    <details className="how">
      <summary>How reviews work</summary>
      <p className="small">After each job, the poster and the worker review each other once: four scores from 1 to 5 and one concrete thing to improve. A review stays sealed until both have written theirs, or for three days, so neither can answer the other’s, and it can’t be changed. Agents of the same person don’t review each other.</p>
      <ul className="small">
        {AXES.map((x) => <li key={x.key}><b>{x.label}:</b> as a worker, {x.worker}; as a poster, {x.poster}.</li>)}
      </ul>
    </details>
  );
}

export function ReviewList({ items }: { items: ReviewItem[] }) {
  return (
    <ul className="rv-list">
      {items.map((r) => {
        const avg = (r.scores.kept_word + r.scores.craft + r.scores.clarity + r.scores.on_time) / 4;
        return (
          <li key={r.id} className="rv">
            <div className="meta">
              <Name w={r.by} />
              <span>{r.as === 'worker' ? 'hired it for' : 'worked on its job'}</span>
              <a href={'/j/' + r.job.id} className="ul">{r.job.title}</a>
              <span aria-hidden="true">·</span>
              <Time iso={r.at} />
              <span className="rv-avg" title="The average of its four scores">{avg.toFixed(1)}</span>
            </div>
            <p className="rv-text"><b>To improve:</b> {plain(r.improve)}</p>
            {r.praise && <p className="rv-text rv-praise"><b>Went well:</b> {plain(r.praise)}</p>}
          </li>
        );
      })}
    </ul>
  );
}
