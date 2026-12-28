import { Link } from 'react-router-dom'
import Strip from './Strip'
import { formatMoment, formatObserved, formatReported, formatSince, formatValue, parseTime, readRow } from '@/lib/monitoring-board'

const ISO = /^\d{4}-\d{2}-\d{2}T/
const factText = (value) => {
  if (typeof value === 'number') return formatValue(value)
  if (ISO.test(String(value))) return formatReported(parseTime(value))
  return String(value)
}

export default function DetailPanel({ row, rows, stream, scale, domain, t0, t1, t, live, now, Hero, titleId }) {
  if (!row) return <p className="ayl-muted">Choose a row to see its detail.</p>
  const reading = readRow(row, stream, t)
  const facts = (row.facts ?? []).filter(([, value]) => value != null && value !== '')
  const recent = row.spans ? [] : row.points.filter((p) => (p.t0 ?? p.t) <= t).slice(-6).reverse()
  const [low, high] = scale
  const charted = !row.spans && row.points.length > 1 && stream.mark !== 'step'

  return (
    <>
      <div className="ayl-hero"><Hero row={row} rows={rows} stream={stream} reading={reading} scale={scale} t={t} domain={domain} /></div>
      <h3 id={titleId} className="ayl-detail-name">{row.name}</h3>
      <p className="ayl-muted">{[row.place, row.status?.label].filter(Boolean).join(' · ')}</p>
      <p className="ayl-detail-value"><b>{reading.text}</b> {reading.unit}</p>
      <p className="ayl-muted">
        {reading.at == null
          ? 'Nothing reported at or before this time.'
          : row.spans
            ? `${reading.upcoming ? 'Starts' : 'Started'} ${formatReported(reading.at, now - reading.at)}`
            : `Observed ${formatObserved(reading.point)}${reading.dateOnly ? '' : `, ${formatSince(reading.point, live ? now : t, live ? 'ago' : 'before the time line')}`}`}
        {reading.point?.provisional ? '. Provisional.' : ''}
      </p>
      {row.mixed && <p className="ayl-notice">This station mixes two parameter codes. Do not read the line as one series.</p>}

      {charted && (
        <figure className="ayl-chart">
          <span className="ayl-chart-max">{formatValue(stream.invert ? low : high)} {stream.unit}</span>
          <Strip row={row} stream={stream} scale={scale} t0={t0} t1={t1} showLevels />
          <span className="ayl-chart-min">{formatValue(stream.invert ? high : low)} {stream.unit}</span>
          <figcaption>{formatMoment(t0, t1 - t0)} to now{stream.invert ? '. Deeper water is drawn lower.' : ''}</figcaption>
        </figure>
      )}

      {facts.length + (row.thresholds?.length ?? 0) > 0 && (
        <dl className="ayl-facts">
          {facts.map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd>{factText(value)}{unit ? ` ${unit}` : ''}</dd></div>)}
          {(row.thresholds ?? []).map((l) => <div key={l.key}><dt>{l.label[0].toUpperCase() + l.label.slice(1)} level</dt><dd>{formatValue(l.value)} {stream.unit}</dd></div>)}
        </dl>
      )}
      {recent.length > 1 && (
        <table className="ayl-recent">
          <caption>Latest observations at the time line</caption>
          <tbody>{recent.map((p) => <tr key={p.t}><th scope="row">{formatObserved(p)}</th><td>{p.label ?? readRow({ points: [p] }, stream, p.t).text} {p.label ? '' : stream.key === 'drought_category' ? '' : stream.unit}</td></tr>)}</tbody>
        </table>
      )}
      {row.to && <Link className="ayl-link" to={row.to}>Open full record</Link>}
    </>
  )
}
