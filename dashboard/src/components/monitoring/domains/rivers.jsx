import DomainView from '../DomainView'
import { formatValue } from '@/lib/monitoring-board'

const BANDS = { action: 0.18, minor: 0.34, moderate: 0.52, major: 0.72 }

/** Stage against this gauge's own flood levels, or against its own range when it has none. */
function RiverHero({ row, reading, stream, scale }) {
  const value = reading.point?.v
  const levels = (row.thresholds ?? []).filter((l) => BANDS[l.key])
  const values = levels.map((l) => l.value)
  const [low, high] = levels.length ? [0, Math.max(...values, value ?? 0) * 1.12] : scale
  const y = (v) => 168 - Math.max(0, Math.min(1, (v - low) / (high - low || 1))) * 150
  const top = value == null ? 172 : y(value)
  return (
    <svg viewBox="0 0 320 180" role="img" aria-label={value == null ? 'No stage at this time' : `${formatValue(value)} ${stream.unit}${levels.length ? ` against ${levels.map((l) => `${l.key} ${l.value}`).join(', ')}` : ''}`}>
      <rect width="320" height="180" className="h-pan" />
      <path d="M0 40 L70 60 L92 180 L0 180Z M320 30 L236 58 L214 180 L320 180Z" className="h-bank" />
      <clipPath id="river-cut"><path d="M70 0 L92 180 L214 180 L236 0Z" /></clipPath>
      <g clipPath="url(#river-cut)">
        <path d={`M40 ${top} q24 -7 48 0 t48 0 t48 0 t48 0 t48 0 V180 H40Z`} className="h-water" />
        <path d={`M40 ${top + 16} q24 -5 48 0 t48 0 t48 0 t48 0 t48 0`} className="h-ripple" />
      </g>
      {levels.map((l) => (
        <g key={l.key}>
          <path d={`M66 ${y(l.value)}H246`} className="ayl-level" data-level={l.key} />
          <text x="250" y={y(l.value) + 3.5} className="h-label">{l.key} {l.value}</text>
        </g>
      ))}
      {!levels.length && <text x="160" y="172" textAnchor="middle" className="h-label">shown within its own range</text>}
    </svg>
  )
}

export default function Rivers(props) {
  return <DomainView {...props} domainKey="rivers" Hero={RiverHero} />
}
