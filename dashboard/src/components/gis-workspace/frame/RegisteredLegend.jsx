// Counts are based on the filtered feature arrays used by the renderer, not a second query or a sum of datasets.
// Rendered symbols use the same registered colour/shape and the person's colour override.
import { useMemo } from 'react'
import { countByClass, countByPlacement } from '../data/classify'
import { useLayers } from '../data/WorkspaceData'
import { useWorkspaceMessages } from '../messages'
import { classesFor, swatchFor } from '../registry'
import { listClasses } from '../registry/classes'
import { useWorkspace, useWorkspaceActions } from '../state/WorkspaceProvider'
import { scrollRegion } from '../../../lib/scrollRegion'

const GROUP = (state) => state.group

/**
 * The sign of a class as the map draws it. A dot whose outline has the colour of the class (`stroke: 'class'`, the
 * alerts) is a ring on the map and a ring here, so that it differs from the filled dots of the assets.
 */
export function LegendMark({ color, swatch, size = 1 }) {
  const shape = swatch.shape
  const thickness = Math.max(1, Math.min(4, (swatch.width ?? 2) * size))
  const isRing = shape === 'dot' && swatch.stroke === 'class'
  const style = {
    backgroundColor: color,
    width: Math.max(7, Math.min(20, 12 * size)),
    height: Math.max(7, Math.min(20, 12 * size)),
    ...(shape === 'line' ? { height: thickness, borderTop: swatch.dash ? `${thickness}px dashed ${color}` : undefined, backgroundColor: swatch.dash ? 'transparent' : color } : {}),
    ...(shape === 'dot' ? { borderRadius: '50%' } : {}),
    ...(isRing ? { backgroundColor: 'transparent', borderWidth: 2, borderStyle: 'solid', borderColor: color } : {}),
    ...(shape === 'triangle' ? { clipPath: 'polygon(50% 0, 100% 100%, 0 100%)' } : {}),
  }
  return <span aria-hidden="true" className="inline-block h-3 w-3 shrink-0" style={style} />
}

export function LegendLayer({ entry }) {
  const { t } = useWorkspaceMessages()
  const group = useWorkspace(GROUP)
  const { selectGroup } = useWorkspaceActions()
  const { layer, subject, features, style, status, id } = entry
  const classes = classesFor(layer, subject)
  const swatch = swatchFor(layer, subject)
  const counts = useMemo(() => countByClass(features, classes), [features, classes])
  const placement = useMemo(() => countByPlacement(features, layer.recordType), [features, layer.recordType])
  const ready = ['ready', 'empty'].includes(status) && entry.located !== null
  return (
    <details className="border-t border-slate-800 first:border-t-0 text-xs text-slate-300">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2">
        <span>{t(layer.titleKey)}</span>
        <span className="shrink-0 text-slate-400">{ready ? features.length : t(`status.${status}`)}</span>
      </summary>
      {layer.network
        ? <p className="text-slate-400">{t('status.display_only')} · {layer.network.attribution}</p>
        : ready ? (
          <ul className="space-y-1 pb-2">
            {listClasses(classes).map(({ id: classId, labelKey, color }) => {
              const selected = group?.layerId === id && group.field === 'class' && group.value === classId
              return (
                <li key={classId}>
                  <button type="button" aria-pressed={Boolean(selected)} className="flex min-h-11 w-full items-center gap-2 rounded border border-slate-700 p-1.5 text-left hover:bg-slate-800"
                    onClick={() => selectGroup(selected ? null : { layerId: id, field: 'class', value: classId })}>
                    <LegendMark color={style.color ?? color} swatch={swatch} size={style.size} />
                    <span className="flex-1">{t(labelKey)}</span><span>{counts[classId] ?? 0}</span>
                  </button>
                </li>
              )
            })}
            {placement.stand_in > 0 && <li className="flex items-center gap-2 py-1"><span aria-hidden="true" className="h-3 w-3 rounded-full border-2 border-slate-300" />{t('mark.stand_in')} · {placement.stand_in}</li>}
            {layer.marks.filter((mark) => mark.id !== 'stand_in' && features.some(({ properties }) => properties[mark.field] === mark.value))
              .map((mark) => <li key={mark.id} className="py-1 text-slate-400">{t(mark.labelKey)}</li>)}
          </ul>
        ) : <p className="pb-2 text-xs text-slate-400">{t('workspace.legend_unknown')}</p>}
    </details>
  )
}

export default function RegisteredLegend() {
  const { t } = useWorkspaceMessages()
  const layers = useLayers().filter(({ visible }) => visible)
  return (
    <div {...scrollRegion(t('workspace.legend'))} className="pointer-events-auto w-64 max-w-full min-h-0 shrink-3 overflow-y-auto rounded-lg border border-slate-700/70 bg-slate-950/85 px-2.5 py-2 shadow-xl backdrop-blur">
      <h2 className="text-[10px] font-medium uppercase tracking-wide text-slate-400">{t('workspace.legend')}</h2>
      {layers.length
        ? layers.map((entry) => <LegendLayer key={entry.id} entry={entry} />)
        : <p className="py-2 text-xs text-slate-400">{t('workspace.legend_empty')}</p>}
    </div>
  )
}
