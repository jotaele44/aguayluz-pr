import { memo } from 'react'
import { segments, windowed } from '@/lib/monitoring-board'

// One station's history as a strip. Drawn in a 1000 x 50 box stretched to the row, so
// strokes keep their width with non-scaling-stroke and dots are zero-length round strokes.

const W = 1000
const H = 50
const PAD = 5

// Official U.S. Drought Monitor colours, D0 to D4.
export const USDM = ['#ffff00', '#fcd37f', '#ffaa00', '#e60000', '#730000']

const line = (points) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')

function Dot({ x, y, className = 'ayl-dot' }) {
  return <path d={`M${x.toFixed(1)} ${y.toFixed(1)}h0.01`} className={className} vectorEffect="non-scaling-stroke" />
}

function Strip({ row, stream, scale, t0, t1, showLevels = false }) {
  const xOf = (t) => ((t - t0) / (t1 - t0)) * W
  const clampX = (x) => Math.max(0, Math.min(W, x))
  const [low, high] = scale
  const yOf = (v) => {
    const part = Math.max(0, Math.min(1, (v - low) / (high - low || 1)))
    return stream.invert ? PAD + part * (H - 2 * PAD) : H - PAD - part * (H - 2 * PAD)
  }

  let marks
  if (row.spans) {
    marks = row.spans.filter((s) => s.t0 <= t1 && (s.open || (s.t1 ?? s.t0) >= t0)).map((s) => {
      const x = clampX(xOf(s.t0))
      if (!s.open && s.t1 == null) return <path key={s.t0} d={`M${x.toFixed(1)} 9V41`} className="ayl-tick" vectorEffect="non-scaling-stroke" />
      const end = s.open ? W : clampX(xOf(s.t1))
      return (
        <g key={s.t0}>
          <rect x={x} y={s.open ? 14 : 18} width={Math.max(end - x, 3)} height={s.open ? 22 : 14} className="ayl-span" data-open={s.open} data-tone={s.tone} />
          {xOf(s.t0) >= 0 && <path d={`M${x.toFixed(1)} 9V41`} className="ayl-tick" data-tone={s.tone} vectorEffect="non-scaling-stroke" />}
        </g>
      )
    })
  } else {
    const points = windowed(row.points, t0, t1)
    if (stream.mark === 'bar') {
      marks = points.map((p) => {
        const x = xOf(p.t0)
        const width = xOf(p.t) - x
        const y = yOf(p.v)
        return <rect key={p.t} x={x + width * 0.08} y={Math.min(y, H - PAD - 0.8)} width={width * 0.84} height={Math.max(H - PAD - y, 0.8)} className="ayl-bar" data-heavy={p.severity > 0} />
      })
    } else if (stream.mark === 'step') {
      marks = points.map((p, i) => {
        const next = points[i + 1]?.t ?? t1
        const end = Math.min(next, p.t + stream.gapMs, t1)
        const height = p.v < 0 ? 4 : 10 + (p.v + 1) * 6
        return <rect key={p.t} x={xOf(p.t)} y={H - PAD - height} width={Math.max(xOf(end) - xOf(p.t), 2)} height={height} style={p.v >= 0 ? { fill: USDM[p.v] } : undefined} className="ayl-step" />
      })
    } else {
      marks = segments(points, stream.mark === 'dot' ? 0 : stream.gapMs).map((segment) => {
        const xy = segment.map((p) => [xOf(p.t), yOf(p.v)])
        if (xy.length === 1) return xy[0][0] < 0 || xy[0][0] > W ? null : <Dot key={segment[0].t} x={xy[0][0]} y={xy[0][1]} />
        const path = line(xy)
        const [x0, x1] = [xy[0][0], xy.at(-1)[0]]
        return (
          <g key={segment[0].t}>
            {stream.invert && <path d={`${path}L${x1.toFixed(1)} 0L${x0.toFixed(1)} 0Z`} className="ayl-soil" />}
            <path d={`${path}L${x1.toFixed(1)} ${H}L${x0.toFixed(1)} ${H}Z`} className="ayl-area" />
            <path d={path} className="ayl-line" vectorEffect="non-scaling-stroke" />
          </g>
        )
      })
    }
  }

  const levels = (row.thresholds ?? []).filter((l) => l.value > low && l.value < high)
  return (
    <svg className="ayl-strip-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      {(row.marks ?? []).filter((m) => m.t0 <= t1 && (m.t1 ?? t1) >= t0).map((m) => (
        <rect key={m.t0} x={clampX(xOf(m.t0))} y="0" width={Math.max(clampX(xOf(m.t1 ?? t1)) - clampX(xOf(m.t0)), 2)} height={H} className="ayl-episode" />
      ))}
      {marks}
      {(showLevels || stream.key === 'nws_gauges' ? levels : levels.slice(0, 1)).map((l) => (
        <path key={l.key} d={`M0 ${yOf(l.value).toFixed(1)}H${W}`} className="ayl-level" data-level={l.key} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  )
}

export default memo(Strip)
