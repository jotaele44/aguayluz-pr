import DomainView from '../DomainView'
import { useGridGate } from '@/lib/monitoring-streams'
import { formatValue } from '@/lib/monitoring-board'

function PowerHero({ reading, stream }) {
  const known = reading.span?.value ?? null
  return (
    <div className="ayl-power">
      <svg viewBox="0 0 48 72" aria-hidden="true"><path d="M28 2 6 40h14l-4 30 26-42H26z" /></svg>
      <div>
        <strong>{known != null ? formatValue(known) : reading.text === '—' ? '—' : stream.key === 'luma_snapshots' ? 'Captured' : 'Count unknown'}</strong>
        <span>{known != null ? 'customers reported' : stream.key === 'luma_snapshots' ? 'raw snapshot, values not certified' : 'no customer count in the report'}</span>
      </div>
    </div>
  )
}

const MEASURES = [
  ['customers_without_service', 'Customers without service', ''],
  ['demand_mw', 'Demand', 'MW'],
  ['available_supply_mw', 'Available supply', 'MW'],
  ['reserve_mw', 'Reserve', 'MW'],
  ['hydro_available_mw', 'Hydro available', 'MW'],
]

/** What the grid source must prove before any number is shown as current. */
function EvidenceGate() {
  const { data, isPending, isError, refetch } = useGridGate()
  if (isPending) return <section className="ayl-gate" aria-label="Grid status"><p className="ayl-muted">Checking grid status…</p></section>
  if (isError && !data) {
    return (
      <section className="ayl-gate" aria-label="Grid status">
        <p role="alert">Grid status could not be reached.</p>
        <button type="button" className="ayl-button" onClick={() => refetch()}>Try again</button>
      </section>
    )
  }
  return (
    <section className="ayl-gate" aria-label="Grid status">
      <header><h3>Grid status</h3><span className="ayl-status" data-tone={data.release_certified ? 'ok' : 'stale'}>{String(data.status).replaceAll('_', ' ').toLowerCase()}</span></header>
      <dl>
        {MEASURES.map(([key, label, unit]) => {
          const value = data.measurements?.[key]
          return <div key={key}><dt>{label}</dt><dd>{value == null ? <em>not certified</em> : `${formatValue(value)} ${unit}`}</dd></div>
        })}
      </dl>
      {data.limitations?.length > 0 && <ul>{data.limitations.map((l) => <li key={l}>{String(l).replaceAll('_', ' ')}</li>)}</ul>}
    </section>
  )
}

export default function Power(props) {
  return <DomainView {...props} domainKey="power" Hero={PowerHero} Extra={EvidenceGate} />
}
