import { formatMoment } from '@/lib/monitoring-board'

/** The time line's handle. `value` is null while it rides at now. */
export default function TimeCursor({ t0, t1, value, onChange }) {
  const span = t1 - t0
  const t = Math.max(t0, Math.min(t1, value ?? t1))
  const text = value == null ? 'Now' : formatMoment(t, span)

  const onKeyDown = (event) => {
    const step = { ArrowRight: 0.01, ArrowUp: 0.01, ArrowLeft: -0.01, ArrowDown: -0.01, PageUp: 0.1, PageDown: -0.1 }[event.key]
    if (step) onChange(t + step * span >= t1 ? null : Math.max(t0, t + step * span))
    else if (event.key === 'Home') onChange(t0)
    else if (event.key === 'End') onChange(null)
    else return
    event.preventDefault()
  }

  return (
    <div className="ayl-cursor" style={{ left: `${((t - t0) / span) * 100}%` }} data-edge={t > t1 - span * 0.12 ? 'end' : t < t0 + span * 0.12 ? 'start' : undefined}>
      <div
        className="ayl-cursor-chip" role="slider" tabIndex={0} aria-label="Time line"
        aria-valuemin={Math.round(t0 / 1000)} aria-valuemax={Math.round(t1 / 1000)} aria-valuenow={Math.round(t / 1000)} aria-valuetext={text}
        onKeyDown={onKeyDown}
      >
        {text}
      </div>
      <div className="ayl-cursor-line" aria-hidden="true" />
    </div>
  )
}
