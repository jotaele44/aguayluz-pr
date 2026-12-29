// The cards over the map as they were before the workspace: layers, legend and a note. What they switch and show is in
// the store. Their own texts are in English only. The panels of the workspace will take their place.
import { useId, useMemo, useState } from 'react'
import { Activity, ChevronDown, ChevronRight, Layers, MapPinned, Satellite } from 'lucide-react'
import NwsOverlayToggles from './NwsOverlayToggles'
import { useLayer, useLayers, useMapApi, useSelectedRecord } from './gis-workspace/data/WorkspaceData.jsx'
import RegisteredLegend, { LegendLayer, LegendMark } from './gis-workspace/frame/RegisteredLegend.jsx'
import { countByClass, countByPlacement } from './gis-workspace/data/classify.js'
import { reasonText, useWorkspaceMessages } from './gis-workspace/messages.js'
import { classesFor, swatchFor } from './gis-workspace/registry/index.js'
import { listClasses } from './gis-workspace/registry/classes.js'
import { useWorkspace, useWorkspaceActions } from './gis-workspace/state/WorkspaceProvider.jsx'
import { scrollRegion } from '../lib/scrollRegion'

const CARD_WIDTH = 250

// A button that shows a number needs the data of its layers also while they are switched off.
const LOAD = { load: true }

/** The five layers that share the asset file: what the map drew as "assets" before. */
export function useAssetLayers() {
  return [
    useLayer('power_assets', LOAD), useLayer('water_infrastructure', LOAD), useLayer('water_monitoring_sites', LOAD),
    useLayer('wastewater_assets', LOAD), useLayer('other_assets', LOAD),
  ]
}

function useMapLayers() {
  const assets = useAssetLayers()
  const [power, waterworks, waterSites, wastewater, other] = assets
  return {
    assets, power, waterworks, waterSites, wastewater, other,
    municipios: useLayer('municipios'),
    barrios: useLayer('barrios'),
    events: useLayer('service_events', LOAD),
    hazards: useLayer('hazard_alerts', LOAD),
    alerts: useLayer('other_alerts', LOAD),
    gauges: useLayer('river_gauges', LOAD),
    fill: useLayer('municipio_status'),
    radar: useLayer('nws_radar'),
    warnings: useLayer('nws_warnings'),
  }
}

/** Asks for what the cards count while the map is still on its way: their numbers come with it, not after it. */
export function CardData() {
  useMapLayers()
  return null
}

const isDown = ({ status }) => status === 'unavailable' || status === 'error'

/** The number of records of some layers of one file. What is not known is not 0. */
export function countOf(layers, number) {
  if (layers.some(isDown)) return 'unavailable'
  const numbers = layers.map(number)
  return numbers.includes(null) ? '…' : numbers.reduce((sum, count) => sum + count, 0)
}
export const located = (layer) => layer.located
const drawn = (layer) => (layer.located === null ? null : layer.features.length)

function ControlButton({ ref, active, children, onClick, tone }) {
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={Boolean(active)}
      onClick={onClick}
      className={`rounded border px-2 py-1 text-[11px] transition ${active ? `${tone} bg-slate-900` : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
    >
      {children}
    </button>
  )
}

/** One button for one layer, or for two that were one before. Its state is in the store. */
function LayerButton({ layers, tone, children }) {
  const { setLayerVisible } = useWorkspaceActions()
  const active = layers.some(({ visible }) => visible)
  return (
    <ControlButton active={active} tone={tone} onClick={() => layers.forEach(({ id }) => setLayerVisible(id, !active))}>
      {children}
    </ControlButton>
  )
}

/**
 * A layer that is switched on and cannot be shown, or only in part, says why, and offers another try. What the map
 * refused (`not_drawn`) is offered to the map again: its data is here, so reading it again would change nothing.
 */
function Problem({ id, title, status, error, partial, retry }) {
  const { lang, t } = useWorkspaceMessages()
  const api = useMapApi()
  const reason = error && reasonText(error, lang)
  const isInPart = partial && !isDown({ status })
  const isRefused = status === 'error' && error === 'not_drawn'
  const again = isRefused ? id && api?.redraw && (() => api.redraw(id)) : retry
  return (
    <div aria-live="polite" className="mt-1.5 rounded border border-slate-800 bg-slate-950/60 p-1.5 text-[10px] leading-relaxed text-slate-400">
      <span className="text-red-300">{title}</span>
      {': '}
      {isInPart && t('status.partial', { reason: reasonText(partial, lang) })}
      {!isInPart && (status === 'unavailable' && reason ? t('status.unavailable_because', { reason }) : [t(`status.${status}`), reason].filter(Boolean).join('. '))}
      {(isInPart || status === 'error') && again && (
        <button type="button" onClick={again} className="ml-1 text-sky-300 underline">{t('status.retry')}</button>
      )}
    </div>
  )
}

function RainfallNote({ fill: { status, error, features, dataDate } }) {
  if (status === 'loading') return <span>Loading rainfall…</span>
  if (status === 'error') return <span className="text-red-300">Rainfall unavailable ({reasonText(error, 'en')}); no fill is shown.</span>
  if (status !== 'ready') return <span>No Stage IV rainfall ingested yet; refresh it from the NWS Hydromet page.</span>
  return (
    <span>
      NWS Stage IV 1-day municipio mean, 12Z → <span className="text-slate-300">{dataDate} 12Z</span> · {features.filter(({ properties }) => properties.value !== null).length} municipios
      {error && <span className="text-red-300"> · not updated ({reasonText(error, 'en')})</span>}
    </span>
  )
}

function DensityNote({ fill: { error, isFetching, payload, retry } }) {
  return (
    <>
      {isFetching && <div className="text-blue-300">Loading full-corpus density…</div>}
      {error && (
        <div>
          <div className="text-red-300">Density unavailable; no zero-event inference was made.</div>
          <div>{reasonText(error, 'en')}</div>
          <button type="button" onClick={retry} className="mt-1 text-sky-300 underline">Retry density</button>
        </div>
      )}
      {!error && !isFetching && payload && (
        <div>
          <div className="text-slate-300">{payload.matched_count ?? 0} matched · {payload.unresolved_count ?? 0} unresolved · {payload.total_events ?? 0} total</div>
          <div>Aggregation: exact source string · identity effect <span className="text-amber-300">{payload.scope?.identity_effect ?? 'NONE'}</span></div>
        </div>
      )}
    </>
  )
}

const FILLS = [
  { subject: 'drought', label: 'Drought', tone: 'border-amber-500/40 text-amber-300' },
  { subject: 'event_density', label: 'Density', tone: 'border-blue-500/40 text-blue-300', Note: DensityNote },
  { subject: 'rainfall', label: 'Rainfall', tone: 'border-pink-500/40 text-pink-300', Note: RainfallNote },
]

function MunicipioFill({ fill }) {
  const { t } = useWorkspaceMessages()
  const { setLayerVisible, setSubject } = useWorkspaceActions()
  const chosen = fill.visible ? FILLS.find(({ subject }) => subject === fill.subject) : null
  const choose = (subject) => {
    setSubject(fill.id, subject)
    setLayerVisible(fill.id, true)
  }
  return (
    <div className="mt-1.5">
      <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-400">Municipio fill</div>
      <div className="grid grid-cols-4 gap-1.5">
        <ControlButton active={!fill.visible} tone="border-slate-500/40 text-slate-300" onClick={() => setLayerVisible(fill.id, false)}>Off</ControlButton>
        {FILLS.map(({ subject, label, tone }) => (
          <ControlButton key={subject} active={chosen?.subject === subject} tone={tone} onClick={() => choose(subject)}>{label}</ControlButton>
        ))}
      </div>
      {chosen?.Note && (
        <div aria-live="polite" className="mt-1.5 rounded border border-slate-800 bg-slate-950/60 p-1.5 text-[10px] leading-relaxed text-slate-400">
          <chosen.Note fill={fill} />
        </div>
      )}
      {chosen && !chosen.Note && (isDown(fill) || fill.status === 'empty') && (
        <Problem title={t(fill.layer.subjects[fill.subject].titleKey)} status={fill.status} error={fill.error} retry={fill.retry} />
      )}
    </div>
  )
}

// The names of the states in the older component for the NWS pictures.
const PICTURE_STATES = { ready: 'live', error: 'error' }
const pictureStatus = ({ status, dataDate, error }) => (
  { state: PICTURE_STATES[status] ?? 'loading', at: dataDate, message: error && reasonText(error, 'en') }
)

function WeatherPictures({ radar, warnings }) {
  const { setLayerVisible } = useWorkspaceActions()
  const pictures = { 'nws-radar': radar, 'nws-warnings': warnings }
  const each = (read) => Object.fromEntries(Object.entries(pictures).map(([id, layer]) => [id, read(layer)]))
  return (
    <NwsOverlayToggles
      active={each(({ visible }) => visible)}
      status={each(pictureStatus)}
      onToggle={(id) => setLayerVisible(pictures[id].id, !pictures[id].visible)}
    />
  )
}

/** Switches one mark of a filter for a few layers and leaves the rest of their filters as it is. */
function useFilterMark(layers, name) {
  const { setLayerFilter } = useWorkspaceActions()
  const on = layers.some(({ filter }) => filter?.[name])
  const toggle = () => {
    for (const { id, filter } of layers) {
      const { [name]: _mark, ...rest } = filter ?? {}
      const next = on ? rest : { ...rest, [name]: true }
      setLayerFilter(id, Object.keys(next).length ? next : null)
    }
  }
  return [on, toggle]
}

const basemapStatus = (id) => (state) => state.statuses[id]

function BasemapButtons() {
  const { t } = useWorkspaceMessages()
  const { setBasemap } = useWorkspaceActions()
  const basemap = useWorkspace((state, select) => select.basemap(state))
  const status = useWorkspace(useMemo(() => basemapStatus(basemap), [basemap]))
  const choices = [
    { id: 'osm', label: 'Map', Icon: Layers, tone: 'border-sky-500/40 bg-sky-500/10 text-sky-300' },
    { id: 'satellite', label: 'Satellite', Icon: Satellite, tone: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
  ]
  return (
    <>
      <div className="mt-2 flex gap-1">
        {choices.map(({ id, label, Icon, tone }) => (
          <button
            key={id}
            type="button"
            aria-pressed={basemap === id}
            onClick={() => setBasemap(id)}
            className={`flex-1 flex items-center justify-center gap-1 rounded border px-2 py-1.5 text-[11px] transition ${basemap === id ? tone : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
          >
            <Icon className="h-3 w-3" /> {label}
          </button>
        ))}
      </div>
      {status?.state === 'error' && <Problem title={t(`basemap.${basemap}`)} status="error" error={status.reason} />}
    </>
  )
}

function LayerCard({ startsOpen, toolsOpen, toolsButtonRef, onToggleTools }) {
  const { t } = useWorkspaceMessages()
  const { setTerrain } = useWorkspaceActions()
  const {
    assets, power, waterworks, waterSites, wastewater, other, municipios, barrios, events, hazards, alerts, gauges, fill, radar, warnings,
  } = useMapLayers()
  const terrain = useWorkspace((state, select) => select.terrain(state))
  const [isOpen, setOpen] = useState(startsOpen)
  const bodyId = useId()

  const mapped = countOf(assets, located)
  const bothAlerts = [hazards, alerts]
  const [criticalOnly, toggleCritical] = useFilterMark(bothAlerts, 'criticalOnly')
  const [reviewOnly, toggleReview] = useFilterMark(assets, 'needsReview')
  // Also of layers without a button here, which a link or another mode shows. Three have a note of their own.
  const problems = useLayers()
    .filter((layer) => layer.visible && ![fill.id, radar.id, warnings.id].includes(layer.id) && (isDown(layer) || layer.partial))

  return (
    <div style={{ width: isOpen ? CARD_WIDTH : undefined }} className="pointer-events-auto flex min-h-0 max-w-full flex-col rounded-xl border border-slate-700/70 bg-slate-950/85 p-3 shadow-xl backdrop-blur">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={() => setOpen((open) => !open)}
          className="flex items-center gap-2 text-xs font-semibold text-slate-100"
        >
          <Layers className="h-3.5 w-3.5 text-sky-300" /> Layers
          <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${isOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
        </button>
        <div className="text-[10px] text-slate-400">{mapped === 'unavailable' ? mapped : `${countOf(assets.filter(({ visible }) => visible), drawn)}/${mapped}`}</div>
      </div>
      <div id={bodyId} hidden={!isOpen} className="mt-2 min-h-0 overflow-y-auto">
        <div className="grid grid-cols-2 gap-1.5">
          <LayerButton layers={[power]} tone="border-amber-500/40 text-amber-300">Power {countOf([power], located)}</LayerButton>
          <LayerButton layers={[waterworks, waterSites]} tone="border-sky-500/40 text-sky-300">Water {countOf([waterworks, waterSites], located)}</LayerButton>
          <LayerButton layers={[wastewater]} tone="border-emerald-500/40 text-emerald-300">Wastewater {countOf([wastewater], located)}</LayerButton>
          <LayerButton layers={[other]} tone="border-slate-500/40 text-slate-300">Other {countOf([other], located)}</LayerButton>
          <LayerButton layers={[municipios]} tone="border-cyan-500/40 text-cyan-300">Municipios</LayerButton>
          <LayerButton layers={[barrios]} tone="border-violet-500/40 text-violet-300">Barrios</LayerButton>
          <LayerButton layers={[events]} tone="border-red-500/40 text-red-300">Events (sample) {countOf([events], located)}</LayerButton>
          <LayerButton layers={bothAlerts} tone="border-orange-500/40 text-orange-300">Alerts {countOf(bothAlerts, drawn)}</LayerButton>
          <LayerButton layers={[gauges]} tone="border-yellow-500/40 text-yellow-300">River gauges {countOf([gauges], located)}</LayerButton>
          <ControlButton active={terrain} tone="border-teal-500/40 text-teal-300" onClick={() => setTerrain(!terrain)}>Terrain</ControlButton>
          <ControlButton ref={toolsButtonRef} active={toolsOpen} tone="border-pink-500/40 text-pink-300" onClick={onToggleTools}>Spatial tools</ControlButton>
        </div>
        {problems.map(({ id, layer, status, error, partial, retry }) => (
          <Problem key={id} id={id} title={t(layer.titleKey)} status={status} error={error} partial={partial} retry={retry} />
        ))}
        <MunicipioFill fill={fill} />
        {/* After the density status so the retry control keeps its place above the legend. */}
        <WeatherPictures radar={radar} warnings={warnings} />
        {bothAlerts.some(({ visible }) => visible) && (
          <button
            type="button"
            aria-pressed={criticalOnly}
            onClick={toggleCritical}
            className={`mt-1.5 w-full rounded border px-2 py-1.5 text-[11px] transition ${criticalOnly ? 'border-red-500/40 bg-red-500/10 text-red-300' : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
          >
            Life-safety critical alerts only
          </button>
        )}
        <button
          type="button"
          aria-pressed={reviewOnly}
          onClick={toggleReview}
          className={`mt-2 w-full rounded border px-2 py-1.5 text-[11px] transition ${reviewOnly ? 'border-amber-500/40 bg-amber-500/10 text-amber-300' : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
        >
          Review-needed assets only
        </button>
        <BasemapButtons />
      </div>
    </div>
  )
}

// ── Legend ──

const HEADING = 'mb-1.5 text-[10px] uppercase tracking-wide text-slate-400'
const NEXT_HEADING = `${HEADING} mt-2 border-t border-slate-800 pt-2`

const isKnown = (entry) => ['ready', 'empty'].includes(entry.status) && entry.located !== null
const isOnMap = ({ visible, features }) => visible && features.length > 0

/** The same filtered feature arrays, class table and style override as the registry legend. */
function Rows({ entry, items }) {
  const { t } = useWorkspaceMessages()
  const classes = classesFor(entry.layer, entry.subject)
  const swatch = swatchFor(entry.layer, entry.subject)
  const counts = useMemo(() => countByClass(entry.features, classes), [entry.features, classes])
  return (items ?? listClasses(classes)).map(({ id, labelKey, color }) => (
    <div key={id} className="mb-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 last:mb-0">
      <LegendMark color={entry.style.color ?? color} swatch={swatch} size={entry.style.size} />
      <span className="min-w-0 flex-1">{t(labelKey)}</span>
      <span className="shrink-0 tabular-nums text-slate-400">{counts[id] ?? 0}</span>
    </div>
  ))
}

/** Compact overview keeps familiar categories; zero, unavailable and filtered counts stay distinct. */
function Kinds({ entry }) {
  const { t } = useWorkspaceMessages()
  const { layer, features, subject, style } = entry
  const classes = classesFor(layer, subject)
  const swatch = swatchFor(layer, subject)
  const counts = useMemo(() => countByClass(features, classes), [features, classes])
  const kinds = listClasses(classes).filter(({ id }) => counts[id] > 0)
  const label = t(layer.titleKey)
  if (!entry.visible) return null
  if (!isKnown(entry) || !features.length) return (
    <div className="flex justify-between gap-2 text-[11px] text-slate-400">
      <span>{label}</span><span>{isKnown(entry) ? 0 : t(`status.${entry.status}`)}</span>
    </div>
  )
  return (
    <details className="group mb-0.5 text-[11px] text-slate-300 last:mb-0">
      <summary className="grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-0.5 py-1">
        <ChevronRight className="h-3 w-3 shrink-0 text-slate-400 group-open:rotate-90" aria-hidden="true" />
        <span data-legend-title>{label}</span>
        <span className="shrink-0 tabular-nums text-slate-400">{features.length}</span>
        <span aria-hidden="true" className="col-start-2 col-span-2 flex flex-wrap gap-1">{kinds.map(({ id, color }) => (
          <LegendMark key={id} color={style.color ?? color} swatch={swatch} size={style.size} />
        ))}</span>
      </summary>
      <div className="mb-1 ml-4 mt-0.5">
        <Rows entry={entry} items={kinds} />
      </div>
    </details>
  )
}

const FILL_HEADINGS = { drought: 'Drought (USDM)', event_density: 'Event density (full corpus)', rainfall: 'Rainfall · Stage IV 1-day mean' }

function LegendCard() {
  const { t } = useWorkspaceMessages()
  const [open, setOpen] = useState(() => window.innerWidth >= 520)
  const legendId = useId()
  const { assets, events, hazards, alerts, gauges, fill } = useMapLayers()
  const visibleAlerts = [hazards, alerts].filter(({ visible }) => visible)
  const shown = [...assets, events, hazards, alerts, gauges, fill]
  const shownIds = new Set(shown.map(({ id }) => id))
  const extra = useLayers().filter(({ visible, id }) => visible && !shownIds.has(id))
  const marks = [...shown, ...extra].filter(isOnMap)
    .flatMap(({ layer }) => [...layer.marks, ...(layer.stack ? [layer.stack] : [])].map(({ labelKey }) => labelKey))
    .filter((key) => key !== 'mark.stand_in')
  const standIns = shown.filter(isOnMap).map((entry) => ({
    entry, count: countByPlacement(entry.features, entry.layer.recordType).stand_in,
  })).filter(({ count }) => count > 0)
  const fillClasses = classesFor(fill.layer, fill.subject)
  const hasGaps = fill.features.some(({ properties }) => properties.class === fillClasses.fallback.id)

  return (
    <div {...scrollRegion(t('workspace.legend_compact'))} className={`pointer-events-auto min-h-0 max-w-full max-h-[30%] @max-[520px]:max-h-[38%] ${open ? 'w-64' : 'w-auto'} shrink-3 overflow-y-auto rounded-lg @max-[380px]:shrink border border-slate-700/70 bg-slate-950/85 px-2.5 shadow-xl backdrop-blur`}>
      <div className="sticky top-0 z-10 bg-slate-950 rounded-t">
        <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-xs font-semibold text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
          aria-expanded={open} aria-controls={legendId} onClick={() => setOpen((before) => !before)}>
          {t('workspace.legend_compact')}<ChevronDown aria-hidden="true" className={`h-4 w-4 ${open ? '' : '-rotate-90'}`}/>
        </button>
      </div>
      <div id={legendId} hidden={!open} className="pb-2">
      <div className={HEADING}>Asset type</div>
      {assets.filter(({ visible }) => visible).map((entry) => <Kinds key={entry.id} entry={entry} />)}
      {events.visible && <div className="mt-1.5 border-t border-slate-800 pt-1.5"><Kinds entry={events} /></div>}
      {visibleAlerts.length > 0 && <>
        <div className={NEXT_HEADING}>Alert severity</div>
        {visibleAlerts.map((entry) => <div key={entry.id} className="mb-1">
          <p className="text-[11px] font-medium text-slate-400">{t(entry.layer.titleKey)}</p>
          {isKnown(entry) ? <Rows entry={entry} /> : <p className="text-xs">{t('workspace.legend_unknown')}</p>}
        </div>)}
      </>}
      {gauges.visible && <>
        <div className={NEXT_HEADING}>River gauges (NWS NWPS)</div>
        {isKnown(gauges) ? <Rows entry={gauges} /> : <p className="text-xs">{t('workspace.legend_unknown')}</p>}
      </>}
      {/* A specific thematic classification is not displayed without actual data. */}
      {isOnMap(fill) ? <>
        <div className={NEXT_HEADING}>{FILL_HEADINGS[fill.subject]}</div>
        <Rows entry={fill} items={hasGaps ? listClasses(fillClasses) : fillClasses.items} />
      </> : fill.visible && <div className="mt-1 text-xs text-slate-400">
        {t(fill.layer.titleKey)} · {isKnown(fill) ? 0 : t('workspace.legend_unknown')}
      </div>}
      {standIns.length > 0 && <div className="mt-1.5 border-t border-slate-800 pt-1.5 text-[11px] text-slate-300">
        <p className="flex items-center gap-2"><span aria-hidden="true" className="h-3 w-3 rounded-full border-2 border-slate-300" /><span>{t('mark.stand_in')}</span></p>
        {standIns.map(({ entry, count }) => <div key={entry.id} className="flex justify-between text-slate-400">
          <span>{t(entry.layer.titleKey)}</span><span className="tabular-nums">{count}</span>
        </div>)}
      </div>}
      {marks.length > 0 && <div className="mt-1.5 border-t border-slate-800 pt-1.5 text-[10px] text-slate-400">
        {[...new Set(marks)].map((labelKey) => <div key={labelKey}>{t(labelKey)}</div>)}
      </div>}
      {extra.length > 0 && <>
        <div className={NEXT_HEADING}>{t('workspace.legend_other_visible')}</div>
        {extra.map((entry) => <LegendLayer key={entry.id} entry={entry} />)}
      </>}
      </div>
    </div>
  )
}

/**
 * The two cards on the left. Where both do not fit, both get shorter and scroll, the legend more than the list of
 * layers, and neither covers the other.
 */
export function LeftCards({ insets, toolsOpen, toolsButtonRef, onToggleTools }) {
  const mode = useWorkspace((state) => state.mode)
  // Where the list of layers would hide more than half of the free map (a phone, a small laptop with both panels open)
  // it starts folded; after that it is the user's call.
  const [startsOpen] = useState(() => window.innerWidth - insets.left - insets.right >= 2 * CARD_WIDTH)
  return (
    // The bottom clears MapPage's "N of M assets mapped" note, passed in as children: two lines in a narrow frame. In a
    // still narrower one the assistant's button above the note takes that corner, and both cards stay above the island.
    <div className="pointer-events-none absolute bottom-16 left-3 top-3 flex max-w-[calc(100%-1.5rem)] flex-col items-start justify-between gap-2 @max-[520px]:bottom-20 @max-[380px]:bottom-36 @max-[380px]:justify-start @max-[380px]:gap-4">
      <LayerCard startsOpen={startsOpen} toolsOpen={toolsOpen} toolsButtonRef={toolsButtonRef} onToggleTools={onToggleTools} />
      {mode === 'overview' ? <LegendCard /> : <RegisteredLegend />}
    </div>
  )
}

// ── Note ──

/** The name of the municipio that is selected, or null. */
export function useSelectedMunicipio() {
  const type = useWorkspace((state) => state.selection?.recordType ?? null)
  const record = useSelectedRecord()
  return type === 'municipio' ? record?.properties.name ?? null : null
}

export function IntelCard() {
  const municipio = useSelectedMunicipio()
  const events = useLayer('service_events')
  return (
    <div className="ayl-map-intel pointer-events-auto absolute right-3 bottom-3 max-w-[280px] rounded-xl border border-slate-700/70 bg-slate-950/85 p-3 shadow-xl backdrop-blur">
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-100"><MapPinned className="h-3.5 w-3.5 text-sky-300" /> Map intelligence</div>
      <div className="mt-2 text-[11px] leading-relaxed text-slate-400">
        {municipio ? (
          <span><span className="text-slate-200">{municipio}</span> selected. Asset/event overlays remain source-derived; event markers are municipio/asset-position approximations when exact event geometry is unavailable.</span>
        ) : (
          <span>Hover a marker to preview its record; click it for the full record. Click a municipio for its page.</span>
        )}
      </div>
      {events.features.length > 0 && (
        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-amber-300"><Activity className="h-3 w-3" /> Event dots are a recent/approximate sample — use the "Density" municipio fill for the full corpus.</div>
      )}
    </div>
  )
}
