// Bounded public point-area scope. A server answer describes admitted identities,
// not all records or exposure. A manifest hash binds its source bytes, and the
// point hash prevents cached/moved client points from inheriting membership.
import { REGISTRY, classesFor } from '../registry'
import { WATERSHED_CLASSES_VERSION } from '../registry/classes'
import { recordIdOf } from '../state/selection'
import { verifiedClassBuckets } from './watershedScope'

export const POINT_AREA_SOURCES = Object.freeze({
  power_assets: ['utility_assets', 'data/utility_assets.jsonl'],
  water_monitoring_sites: ['utility_assets', 'data/utility_assets.jsonl'],
  hazard_alerts: ['alerts_without_seed', 'data/alert_events.jsonl'],
  other_alerts: ['alerts_without_seed', 'data/alert_events.jsonl'],
  springs: ['inventory_spring', 'data/hydro/features_spring.jsonl'],
  dams: ['inventory_dam', 'data/hydro/features_dam.jsonl'],
  inventory_gauges: ['inventory_gauge', 'data/hydro/features_gauge.jsonl'],
})
const sha = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const nonnegative = (value) => Number.isSafeInteger(value) && value >= 0
const countKeys = ['in_one','in_two','in_none','undetermined','no_location','unresolved','withheld']
const CONTRACT = 'gis-workspace-watershed/1.0'
const sourceReady = (s) => ['ready','partial'].includes(s?.status) && s.ledger?.delta === 0 &&
  nonnegative(s.ledger.source) && s.counts && countKeys.every(k => nonnegative(s.counts[k])) &&
  countKeys.reduce((n,k)=>n+s.counts[k],0) === s.ledger.source &&
  s.ledger.retained===s.counts.in_one+s.counts.in_two &&
  s.ledger.excluded===s.counts.in_none+s.counts.no_location+s.counts.withheld &&
  s.ledger.unresolved===s.counts.undetermined+s.counts.unresolved &&
  s.ledger.accounted===s.ledger.source && s.ledger.state==='PASS' &&
  nonnegative(s.inside?.count) && s.inside.count<=s.ledger.retained
const classesValid=(source,version)=>{
  try {
    const rows=source.inside?.records
    return Array.isArray(rows)&&rows.every(r=>r&&typeof r.record_id==='string'&&r.record_id.trim()&&r.class_input&&typeof r.class_input==='object'&&!Array.isArray(r.class_input)) &&
      new Set(rows.map(r=>r.record_id)).size===rows.length &&
      verifiedClassBuckets(source.inside,version)!==null
  } catch { return false }
}

export function pointAreaPlan(area, doc, manifest) {
  if (area?.type !== 'watershed' || !/^HUC10:\d{10}$/.test(area.id) ||
      doc?.contract_version !== CONTRACT || doc.watershed?.id !== area.id ||
      doc.simplified_polygons !== true || doc.source_denominator !== 22 ||
      doc.source_totals_are_not_additive !== true || !Array.isArray(doc.sources) || !doc.sources.every(s=>s&&typeof s.source==='string') ||
      ![22,23].includes(doc.sources.length) || doc.source_count !== doc.sources.length ||
      new Set(doc.sources.map(s=>s?.source)).size !== doc.sources.length ||
      doc.class_registry?.contract_version !== WATERSHED_CLASSES_VERSION || !sha(doc.class_registry?.byte_sha256) ||
      doc.watershed_input?.path!=='data/geo/pr_watersheds.geojson' || !sha(doc.watershed_input?.byte_sha256) ||
      !Array.isArray(manifest?.layers) || !manifest.layers.every(l=>l&&typeof l.layer_id==='string')) return null
  const byLayer = new Map(manifest.layers.map(l=>[l.layer_id,l]))
  if (byLayer.size !== manifest.layers.length || byLayer.get('watersheds')?.data_available!==true ||
      byLayer.get('watersheds')?.access_class!=='PUBLIC' || byLayer.get('watersheds')?.sensitivity_class!=='PUBLIC' ||
      byLayer.get('watersheds')?.source_manifestation_sha256 !== doc.watershed_input.byte_sha256 ||
      byLayer.get('watersheds')?.layer_version !== doc.layer_version) return null
  const sources = new Map(doc.sources.map(s=>[s.source,s]))
  const plan = {}
  for (const [id,[sourceName,path]] of Object.entries(POINT_AREA_SOURCES)) {
    // A layer that is taken off the map (registry/withheld.js) is not drawn, so it has no points to scope.
    if (!REGISTRY.layerById[id]) continue
    const source=sources.get(sourceName), layer=byLayer.get(id)
    if (!sourceReady(source) || !layer?.data_available ||
        layer.sensitivity_class !== 'PUBLIC' || layer.access_class !== 'PUBLIC' ||
        !sha(layer.source_manifestation_sha256) ||
        !Array.isArray(source.inputs) || !source.inputs.every(x=>x&&typeof x.path==='string'&&sha(x.byte_sha256)) ||
        new Set(source.inputs.map(x=>x.path)).size!==source.inputs.length ||
        source.inputs.filter(x=>x.path===path).length !== 1 ||
        source.inputs.find(x=>x.path===path).byte_sha256 !== layer.source_manifestation_sha256 ||
        !classesValid(source,doc.class_registry.contract_version)) continue
    if (source.method === 'stored_huc10' && (source.boundary_current !== true || doc.boundary_check?.current !== true)) continue
    if (!['point_in_polygon','stored_huc10'].includes(source.method)) continue
    // Alert admission also depends on the linked assets source, not just alerts.
    if (sourceName === 'alerts_without_seed' &&
        (source.inputs.filter(x=>x.path==='data/utility_assets.jsonl').length!==1 ||
         !sha(byLayer.get('power_assets')?.source_manifestation_sha256) ||
         source.inputs.find(x=>x.path==='data/utility_assets.jsonl').byte_sha256!==byLayer.get('power_assets').source_manifestation_sha256)) continue
    const rows=source.inside.records.filter(row=>row.layer_id===id)
    const layerRegistry=REGISTRY.layerById[id]
    if (rows.some(r=>typeof r.record_id!=='string'||!r.record_id.trim()||!sha(r.point_sha256)||
         r.record_type!==layerRegistry.recordType||
         (source.method==='stored_huc10'&&!['AGREES','AGREES_NEAR_BOUNDARY'].includes(r.boundary_state))) ||
         new Set(rows.map(r=>r.record_id)).size!==rows.length) continue
    plan[id]={rows, partial:source.status==='partial' || source.counts.undetermined>0 || source.counts.no_location>0}
  }
  return plan
}

export async function pointDigest(coordinates, subtle=globalThis.crypto?.subtle) {
  if (!subtle || !Array.isArray(coordinates) || coordinates.length<2 ||
      !coordinates.slice(0,2).every(Number.isFinite)) return null
  const bytes=new ArrayBuffer(16), view=new DataView(bytes)
  view.setFloat64(0,coordinates[0],false);view.setFloat64(8,coordinates[1],false)
  return Array.from(new Uint8Array(await subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
}

/** Only apply a layer if every admitted row matches one canonical rendered
 * identity, class and point. Unknown/stale/duplicate/non-point -> unfiltered,
 * explicitly disclosed, never an apparent known zero. No geometry is invented. */
export async function verifyPointArea(plan, data, digest=pointDigest) {
  const index={}
  if (!plan) return index
  for (const [id,{rows}] of Object.entries(plan)) {
    const layer=REGISTRY.layerById[id]
    const features=data[layer.dataKey]?.features
    if (!Array.isArray(features)) continue
    const found=new Map(), duplicate=new Set()
    const wanted=new Set(rows.map(r=>r.record_id))
    for (const feature of features) {
      if (!feature?.properties || (layer.include&&!layer.include(feature))) continue
      const key=recordIdOf(layer,feature.properties)
      if (!wanted.has(key)) continue
      if (found.has(key)) duplicate.add(key)
      found.set(key,feature)
    }
    if (found.size!==rows.length || duplicate.size) continue
    const matching=await Promise.all(rows.map(async row=>{
      const f=found.get(row.record_id)
      if (f?.geometry?.type!=='Point' || classesFor(layer)?.classOf(f.properties)!==row.class_id) return false
      try { return await digest(f.geometry.coordinates)===row.point_sha256 } catch { return false }
    }))
    if (matching.every(Boolean)) index[id]=rows.map(r=>r.record_id)
  }
  return index
}
