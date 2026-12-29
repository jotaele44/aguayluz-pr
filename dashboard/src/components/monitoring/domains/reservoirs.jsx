import DomainView from '../DomainView'
import { formatValue } from '@/lib/monitoring-board'

const BASIN = 'M18 34 H302 C286 96 244 160 160 164 C76 160 34 96 18 34Z'

/** Storage fills the basin to the reported percentage. Elevation has no "full", so it sits in its own range. */
function ReservoirHero({ reading, stream, scale }) {
  const value = reading.point?.v
  const [low, high] = scale
  const part = value == null ? 0 : Math.max(0, Math.min(1, (value - low) / (high - low || 1)))
  const y = 164 - part * 130
  return (
    <svg viewBox="0 0 320 180" role="img" aria-label={value == null ? 'No level at this time' : `${formatValue(value)} ${stream.unit}`}>
      <rect width="320" height="180" className="h-pan" />
      <clipPath id="basin-cut"><path d={BASIN} /></clipPath>
      <path d={BASIN} className="h-basin" />
      {value != null && (
        <g clipPath="url(#basin-cut)">
          <rect x="0" y={y} width="320" height="180" className="h-water" />
          <rect x="0" y={y + (180 - y) * 0.5} width="320" height="180" className="h-deep" />
          <path d={`M0 ${y}H320`} className="ayl-line" />
        </g>
      )}
      <path d={BASIN} className="h-outline" />
      <text x="160" y="20" textAnchor="middle" className="h-label">{stream.fixed ? '100% of capacity at the rim' : `rim ${formatValue(high)} ${stream.unit}, floor ${formatValue(low)} ${stream.unit}: its own range`}</text>
    </svg>
  )
}

export default function Reservoirs(props) {
  return <DomainView {...props} domainKey="reservoirs" Hero={ReservoirHero} />
}
