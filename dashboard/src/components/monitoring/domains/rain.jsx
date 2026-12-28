import DomainView from '../DomainView'
import { USDM } from '../Strip'
import { droughtLabel, formatValue, valueAt } from '@/lib/monitoring-board'

/** Where this place ranks at the time line: the top rows, plus this one if it is lower. */
function RainHero({ row, rows, stream, t }) {
  const drought = stream.key === 'drought_category'
  const ranked = rows.map((r) => ({ id: r.id, name: r.name, v: valueAt(r.points, t)?.v }))
    .filter((r) => r.v != null)
    .sort((a, b) => (stream.kind === 'stage_iv' || drought ? b.v - a.v : a.v - b.v))
  if (!ranked.length) return <p className="ayl-muted ayl-pad">Nothing reported at or before this time.</p>
  const at = ranked.findIndex((r) => r.id === row.id)
  const top = ranked.slice(0, 6)
  if (at >= 6) top[5] = ranked[at]
  const max = Math.max(...ranked.map((r) => r.v), drought ? 4 : 0.01)
  return (
    <div className="ayl-rank">
      <p>{stream.kind === 'stage_iv' ? 'Most rain' : drought ? 'Most severe drought' : 'Furthest below normal'}, all {ranked.length} places</p>
      <ol>
        {top.map((r) => (
          <li key={r.id} data-selected={r.id === row.id}>
            <span>{ranked.indexOf(r) + 1}. {r.name}</span>
            <i style={{ width: `${Math.max(1, ((drought ? r.v + 1 : r.v) / (drought ? 5 : max)) * 100)}%`, ...(drought && r.v >= 0 ? { background: USDM[r.v] } : {}) }} />
            <b>{drought ? droughtLabel(r.v) : `${formatValue(r.v)} ${stream.unit}`}</b>
          </li>
        ))}
      </ol>
    </div>
  )
}

export default function Rain(props) {
  return <DomainView {...props} domainKey="rain" Hero={RainHero} />
}
