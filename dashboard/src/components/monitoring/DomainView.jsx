import { Link } from 'react-router-dom'
import { DOMAIN_BY_KEY, themeStyle } from '@/lib/monitoring-domains'
import MonitoringCharts from '@/components/MonitoringCharts'
import ChoiceGroup from './ChoiceGroup'
import StreamPanel, { streamLabel } from './StreamPanel'

/** Title, intro and links for a tab, in its domain's colours and typeface. */
export function DomainFrame({ domain, children }) {
  return (
    <div className="ayl-domain" data-domain={domain.key} data-display={domain.display} style={themeStyle(domain)}>
      <header className="ayl-domain-head">
        <div>
          <h2>{domain.title}</h2>
          <p>{domain.intro}</p>
        </div>
        <nav aria-label={`${domain.title} pages`}>{domain.links.map((l) => <Link key={l.to} className="ayl-link" to={l.to}>{l.label}</Link>)}</nav>
      </header>
      {children}
    </div>
  )
}

/**
 * A domain tab: pick one stream, see that stream only. With `compact` it is a single
 * stream's panel, for custom tabs.
 */
export default function DomainView({ domainKey, compact, view, onView, cursor, onCursor, Hero, Backdrop, Extra }) {
  const domain = DOMAIN_BY_KEY[domainKey]
  const stream = domain.streams.find((s) => s.key === view.stream) ?? domain.streams[0]
  const panel = (
    <StreamPanel
      key={stream.key} domain={domain} stream={stream} heading={compact}
      range={view.range ?? stream.range} onRange={(range) => onView({ range })}
      site={view.site} onSite={(site) => onView({ site })}
      cursor={cursor} onCursor={onCursor} Hero={Hero} Backdrop={Backdrop}
    />
  )
  if (compact) return panel

  const seriesKeys = domain.streams.filter((s) => s.kind === 'reading').map((s) => s.key)
  return (
    <DomainFrame domain={domain}>
      <ChoiceGroup className="ayl-streams" label={`${domain.title} stream`} value={stream.key} onChange={(key) => onView({ stream: key })} options={domain.streams.map((s) => ({ value: s.key, label: streamLabel(s) }))} />
      {panel}
      {Extra && <Extra />}
      {seriesKeys.length > 0 && (
        <section className="ayl-stats" aria-label={`${domain.title} statistics`}>
          <MonitoringCharts key={stream.key} seriesKeys={seriesKeys} initialSeries={stream.kind === 'reading' ? stream.key : undefined} />
        </section>
      )}
    </DomainFrame>
  )
}
