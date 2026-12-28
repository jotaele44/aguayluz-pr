import { useId, useMemo } from 'react'
import DomainView from '../DomainView'
import { formatValue } from '@/lib/monitoring-board'
import { skyColours, skyGradient, sunAt } from '@/lib/sky'

// One sky for the whole island: it spans under two degrees of longitude, about seven minutes of sun.
const LAT = 18.22
const LON = -66.43
// Past two weeks a night is a few pixels wide and reads as noise.
const SKY_LIMIT = 14 * 86_400_000

function CoastalSky({ t0, t1 }) {
  const minute = Math.round(t1 / 300_000)
  const background = useMemo(() => (t1 - t0 <= SKY_LIMIT ? skyGradient(t0, t1, LAT, LON) : undefined), [minute, t1 - t0]) // eslint-disable-line react-hooks/exhaustive-deps
  return background ? <div className="ayl-sky" style={{ background }} aria-hidden="true" /> : null
}

const STARS = Array.from({ length: 26 }, (_, i) => [(i * 97) % 320, (i * 53) % 92, 0.5 + ((i * 7) % 5) * 0.2])

function CoastalHero({ row, reading, stream, scale, t }) {
  const id = useId()
  const sun = sunAt(t, LAT, LON)
  const [high, middle, horizon] = skyColours(sun)
  const value = reading.point?.v
  const limit = row.thresholds?.[0]?.value
  const low = Math.min(scale[0], 0)
  const top = Math.max(scale[1], limit ?? 0) * 1.05
  const y = (v) => 168 - Math.max(0, Math.min(1, (v - low) / (top - low || 1))) * 90
  const sea = value == null ? 160 : y(value)
  return (
    <svg viewBox="0 0 320 180" role="img" aria-label={value == null ? 'No level at this time' : `${formatValue(value)} ${stream.unit}, ${sun.alt > 0 ? 'daylight' : 'night'}`}>
      <defs>
        <linearGradient id={`${id}sky`} x1="0" y1="0" x2="0" y2="1"><stop stopColor={high} /><stop offset=".6" stopColor={middle} /><stop offset="1" stopColor={horizon} /></linearGradient>
        <pattern id={`${id}dots`} width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r="1.5" fill={high} /></pattern>
      </defs>
      <rect width="320" height="180" fill={`url(#${id}sky)`} />
      <rect y="62" width="320" height="22" fill={`url(#${id}dots)`} opacity=".35" />
      {sun.alt < -8 && STARS.map(([x, sy, r]) => <circle key={`${x}-${sy}`} cx={x} cy={sy} r={r} className="h-star" />)}
      {sun.alt > -4 && <circle cx={sun.rising ? 80 : 240} cy={Math.max(24, 120 - sun.alt * 1.4)} r="15" className="h-sun" />}
      <path d={`M0 ${sea} q20 -5 40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 V180 H0Z`} className="h-water" />
      {limit != null && <g><path d={`M0 ${y(limit)}H320`} className="ayl-level" /><rect x="6" y={y(limit) - 18} width="92" height="15" rx="4" className="h-tag" /><text x="12" y={y(limit) - 7} className="h-label">alert above {limit} {stream.unit}</text></g>}
    </svg>
  )
}

export default function Coastal(props) {
  return <DomainView {...props} domainKey="coastal" Hero={CoastalHero} Backdrop={CoastalSky} />
}
