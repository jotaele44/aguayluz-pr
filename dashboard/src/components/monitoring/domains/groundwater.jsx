import DomainView from '../DomainView'
import { formatValue } from '@/lib/monitoring-board'

/** A bore from the land surface down, water standing at the reported depth. */
function WellHero({ row, reading, stream }) {
  const depth = reading.point?.v
  const deepest = Math.max(...row.points.map((p) => p.v), depth ?? 0, 1) * 1.25
  const y = (d) => 34 + Math.max(0, Math.min(1, d / deepest)) * 132
  return (
    <svg viewBox="0 0 320 180" role="img" aria-label={depth == null ? 'No depth at this time' : `Water ${formatValue(depth)} ${stream.unit} below the land surface`}>
      <rect width="320" height="34" className="h-pan" />
      <rect y="34" width="320" height="146" className="h-soil" />
      <path d="M0 74 Q80 62 160 78 T320 70 V120 Q240 132 160 116 T0 122Z" className="h-soil2" />
      {depth != null && <rect y={y(depth)} width="320" height="180" className="h-aquifer" />}
      <rect x="146" y="22" width="28" height="158" className="h-bore" />
      {depth != null && <rect x="146" y={y(depth)} width="28" height="180" className="h-water" />}
      <path d="M0 34H320" className="h-outline" />
      {(row.thresholds ?? []).map((l) => l.value < deepest && (
        <g key={l.key}><path d={`M100 ${y(l.value)}H220`} className="ayl-level" /><text x="226" y={y(l.value) + 3.5} className="h-label">alert {l.value}</text></g>
      ))}
      <text x="10" y="26" className="h-label">land surface</text>
      {depth != null && <text x="10" y={Math.min(174, y(depth) + 14)} className="h-label">water, {formatValue(depth)} {stream.unit} down</text>}
    </svg>
  )
}

export default function Groundwater(props) {
  return <DomainView {...props} domainKey="groundwater" Hero={WellHero} />
}
