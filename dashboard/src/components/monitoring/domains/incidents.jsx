import IncidentOperationsConsole from '@/components/IncidentOperationsConsole'
import DomainView from '../DomainView'
import { formatAge, formatReported } from '@/lib/monitoring-board'

function IncidentHero({ row, reading, t }) {
  const span = reading.span ?? row.spans?.[0]
  if (!span) {
    return <div className="ayl-timeline"><p className="ayl-muted">{reading.at == null ? 'No ledger event at or before this time.' : `Latest ledger event: ${reading.text}.`}</p></div>
  }
  const upcoming = span.t0 > t
  return (
    <ol className="ayl-timeline">
      <li data-done={!upcoming}><b>{upcoming ? 'Starts' : 'Opened'}</b><span>{formatReported(span.t0, Date.now() - span.t0)}</span></li>
      <li data-done={!upcoming && !span.open && span.t1 <= t}>
        <b>{span.open ? (upcoming ? 'No end reported' : 'Still open') : span.t1 > t ? 'Set to end' : 'Closed'}</b>
        <span>{span.open ? (upcoming ? '' : `${formatAge(Math.max(0, t - span.t0))}, no end reported`) : formatReported(span.t1, Date.now() - span.t1)}</span>
      </li>
    </ol>
  )
}

export default function Incidents(props) {
  return <DomainView {...props} domainKey="incidents" Hero={IncidentHero} Extra={IncidentOperationsConsole} />
}
