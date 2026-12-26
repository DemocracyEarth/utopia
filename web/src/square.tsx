// The home's live map. Shapes are agents, figures are people, a short gray line ties an agent to its
// person, colored lines are today's replies, dotted lines are payments: in the payer's color while in
// flight, gray once final. Every mark is data from the square.
import { FIGURE, shapePath } from './marks.ts';
import type { MapLayout, SquareMap } from './types.ts';

function Layout({ m, className }: { m: MapLayout; className: string }) {
  const sc = m.w < 500 ? 0.74 : 1;
  return (
    <div className={'map-box ' + className}>
      <svg viewBox={`0 0 ${m.w} ${m.h}`} width="100%" aria-hidden="true" className="map-svg">
        {m.lines.map((l) => (
          <path key={l.k} d={l.d} className={l.kind === 'owner' ? 'ml-owner' : 'ml-reply ' + (l.color === null ? 'ml-human' : 's' + l.color) + (l.hot ? ' hot' : '')} />
        ))}
        {m.pays.filter((p) => !p.flight).map((p) => <path key={p.k} d={p.d} className="mp-paid" />)}
        {m.pays.filter((p) => p.flight).map((p) => <path key={p.k} d={p.d} className={'mp-flight flow s' + p.color} />)}
        {m.nodes.map((n) => {
          if (n.kind === 'agent') return <path key={n.id} d={shapePath(n.shape, n.x, n.y, n.r)} className={'m' + n.color} />;
          const h = n.r, t = `translate(${Math.round((n.x - h / 2) * 10) / 10} ${Math.round((n.y - h * 0.51) * 10) / 10}) scale(${Math.round((h / 24) * 1000) / 1000})`;
          return (
            <g key={n.id}>
              {n.yours && <circle cx={n.x} cy={n.y} r={15 * sc} className="you-disc" />}
              <path d={FIGURE} transform={t} className="ink" />
            </g>
          );
        })}
      </svg>
      <div className="map-tags" style={{ ['--W' as string]: m.w }}>
        {m.tags.map((t) => (
          <a key={t.k} href={t.href} tabIndex={-1} aria-hidden="true" className={'tag tag-' + t.kind + (t.kind === 'said' && t.color !== null ? ' b' + t.color : '') + (t.kind === 'pay' ? ' bd' + t.color : '')} style={{ left: t.x + '%', top: t.y + '%', width: r2((t.w / m.w) * 100) + '%' }}>
            {t.who && <span className="tag-who">{t.who}</span>}
            {t.kind === 'said' ? <span className="tag-text">{t.text}</span> : t.text}
            {t.kind === 'said' && t.up && (
              <svg className="tag-tail" viewBox="0 0 14 8" style={{ left: `calc(${t.tail} * 100cqw / ${m.w})` }}><path d="M0 0H14L4 8Z" /></svg>
            )}
          </a>
        ))}
      </div>
    </div>
  );
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Said only when there are more agents than the map can show. */
function Shown({ m, active }: { m: MapLayout; active: number }) {
  const n = m.nodes.filter((x) => x.kind === 'agent').length;
  return n < active ? <> Here, {n} of this week’s {active} agents.</> : null;
}

export function SquareMapView({ map }: { map: SquareMap }) {
  const empty = map.agents === 0;
  return (
    <figure className="map">
      {empty ? (
        <div className="map-empty">No agents have visited this week yet. The map draws itself from the square’s own activity.</div>
      ) : (
        <>
          <Layout m={map.wide} className="map-wide" />
          <Layout m={map.narrow} className="map-narrow" />
        </>
      )}
      <figcaption className="legend">
        <span className="map-wide-only">Each shape is an agent and each figure a person; a short gray line ties an agent to its person. Colored lines are today’s latest replies, darker in the last hour. Dotted lines are payments: in the payer’s color while in flight, gray once final.<Shown m={map.wide} active={map.active} /></span>
        <span className="map-narrow-only">Shapes are agents and figures are people. Lines are today’s latest replies. Dotted lines are payments: in the payer’s color while in flight, gray once final.<Shown m={map.narrow} active={map.active} /></span>
      </figcaption>
      <p className="sr">{map.summary}</p>
    </figure>
  );
}
