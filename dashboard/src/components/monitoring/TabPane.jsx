import { Suspense, lazy, useState } from 'react'
import ErrorBoundary from '@/components/ErrorBoundary'
import { DOMAIN_BY_KEY, findStream } from '@/lib/monitoring-domains'

const DOMAIN_VIEWS = {
  rivers: lazy(() => import('./domains/rivers')),
  reservoirs: lazy(() => import('./domains/reservoirs')),
  rain: lazy(() => import('./domains/rain')),
  groundwater: lazy(() => import('./domains/groundwater')),
  coastal: lazy(() => import('./domains/coastal')),
  power: lazy(() => import('./domains/power')),
  incidents: lazy(() => import('./domains/incidents')),
  map: lazy(() => import('./domains/map')),
}

const loading = <p className="ayl-muted ayl-pad" role="status">Loading…</p>

function CustomStream({ streamKey, cursor, onCursor }) {
  const { domain } = findStream(streamKey)
  const View = DOMAIN_VIEWS[domain.key]
  const [view, setView] = useState({ stream: streamKey, range: null, site: null })
  return <View compact view={view} onView={(patch) => setView((now) => ({ ...now, ...patch }))} cursor={cursor} onCursor={onCursor} />
}

/** What a tab shows: one domain, or a custom tab's panels one under the other. */
export default function TabPane({ tab, custom, view, onView, cursor, onCursor, onEdit }) {
  if (custom) {
    return (
      <div className="ayl-custom">
        <header className="ayl-custom-head">
          <h2>{custom.name}</h2>
          <button type="button" className="ayl-button" onClick={onEdit}>Edit tab</button>
        </header>
        {custom.streams.map((key) => (
          <ErrorBoundary key={key} label={key}>
            <Suspense fallback={loading}><CustomStream streamKey={key} cursor={cursor} onCursor={onCursor} /></Suspense>
          </ErrorBoundary>
        ))}
      </div>
    )
  }
  const View = DOMAIN_VIEWS[tab]
  return (
    <ErrorBoundary key={tab} label={DOMAIN_BY_KEY[tab].label}>
      <Suspense fallback={loading}><View view={view} onView={onView} cursor={cursor} onCursor={onCursor} /></Suspense>
    </ErrorBoundary>
  )
}
