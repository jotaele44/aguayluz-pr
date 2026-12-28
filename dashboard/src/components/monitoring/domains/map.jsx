import { useState } from 'react'
import HydroMapWorkspace from '@/components/HydroMapWorkspace'
import { DOMAIN_BY_KEY } from '@/lib/monitoring-domains'
import { WATER_MONITORING_LAYERS, isCertifiableLayer } from '@/lib/water-monitoring'
import { DomainFrame } from '../DomainView'

const TONE = { AVAILABLE: 'ok', PARTIAL: 'watch', PLANNED: 'none', BLOCKED: 'alert' }

export default function MapCoverage() {
  const [key, setKey] = useState(WATER_MONITORING_LAYERS[0].key)
  const layer = WATER_MONITORING_LAYERS.find((item) => item.key === key)
  const certifiable = isCertifiableLayer(layer)
  return (
    <DomainFrame domain={DOMAIN_BY_KEY.map}>
      <div className="ayl-coverage">
        <HydroMapWorkspace />
        <div className="ayl-coverage-side">
          <h3>Water layers</h3>
          <div className="ayl-layers">
            {WATER_MONITORING_LAYERS.map((item) => (
              <button key={item.key} type="button" aria-pressed={item.key === key} onClick={() => setKey(item.key)}>
                <span>{item.label}</span><span className="ayl-status" data-tone={TONE[item.state]}>{item.state.toLowerCase()}</span>
              </button>
            ))}
          </div>
          <section aria-label="Certification boundary">
            <h3>Certification boundary: {layer.label}</h3>
            <p className="ayl-status" data-tone={certifiable ? 'ok' : 'stale'}>{certifiable ? 'LIVE SERIES CONTRACT PRESENT' : 'NOT CERTIFIABLE YET'}</p>
            <p className="ayl-muted">{layer.note}</p>
            <dl className="ayl-facts">
              <div><dt>Layer state</dt><dd>{layer.state}</dd></div>
              <div><dt>Metric contract</dt><dd>{layer.series.length ? 'PRESENT' : 'OPEN'}</dd></div>
              <div><dt>Bound series</dt><dd>{layer.series.join(', ') || 'none'}</dd></div>
              <div><dt>Legal inference</dt><dd>FAIL-CLOSED</dd></div>
              <div><dt>Synthetic geometry</dt><dd>PROHIBITED</dd></div>
            </dl>
            {!layer.series.length && <p className="ayl-muted">No live metric is exposed for this layer until source, identity, unit, temporal, and geometry gates close.</p>}
          </section>
        </div>
      </div>
    </DomainFrame>
  )
}
