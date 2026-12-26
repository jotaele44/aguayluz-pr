import { webcrypto } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { WATERSHED_CLASSES_VERSION } from '../registry/classes'
import { pointAreaPlan, pointDigest, verifyPointArea } from './watershedArea'

const AREA={type:'watershed',id:'HUC10:2101000504',name:'Loiza'}
const HASH='a'.repeat(64), SHAPE='b'.repeat(64)
const digest=coordinates=>pointDigest(coordinates,webcrypto.subtle)
const point=coordinates=>({type:'Feature',geometry:{type:'Point',coordinates},
  properties:{asset_id:'public',asset_type:'power',asset_subtype:'Substation'}})
const manifest=()=>({layers:[
  {layer_id:'watersheds',source_manifestation_sha256:SHAPE,layer_version:'1',data_available:true,access_class:'PUBLIC',sensitivity_class:'PUBLIC'},
  {layer_id:'power_assets',data_available:true,access_class:'PUBLIC',sensitivity_class:'PUBLIC',source_manifestation_sha256:HASH},
  {layer_id:'water_monitoring_sites',data_available:true,access_class:'PUBLIC',sensitivity_class:'PUBLIC',source_manifestation_sha256:HASH},
  {layer_id:'wells',data_available:true,access_class:'PUBLIC',sensitivity_class:'SENSITIVE',source_manifestation_sha256:HASH},
]})
async function answer(){
  const row={record_id:'public',record_type:'asset',layer_id:'power_assets',class_input:{asset_subtype:'Substation'},class_id:'substation',
    point_sha256:await digest([-66.1,18.1])}
  const source={source:'utility_assets',status:'partial',method:'point_in_polygon',
    inputs:[{path:'data/utility_assets.jsonl',byte_sha256:HASH}],
    ledger:{source:2,retained:1,excluded:1,unresolved:0,accounted:2,delta:0,state:'PASS'},
    counts:{in_one:1,in_two:0,in_none:0,undetermined:0,no_location:0,unresolved:0,withheld:1},
    inside:{count:1,records:[row],class_status:'ready',class_counts:{power_assets:{substation:1}}}}
  return {contract_version:'gis-workspace-watershed/1.0',watershed:{id:AREA.id},simplified_polygons:true,layer_version:'1',
    watershed_input:{path:'data/geo/pr_watersheds.geojson',byte_sha256:SHAPE},source_denominator:22,source_count:22,
    source_totals_are_not_additive:true,class_registry:{contract_version:WATERSHED_CLASSES_VERSION,byte_sha256:HASH},
    sources:[source,...Array.from({length:21},(_,i)=>({source:'unavailable'+i,status:'unavailable',inside:null}))]}
}

describe('watershed public point area',()=>{
  it('binds exact source and point, not sensitive layers, and preserves true admitted zero',async()=>{
    const doc=await answer(),plan=pointAreaPlan(AREA,doc,manifest())
    expect(Object.keys(plan)).toEqual(['power_assets','water_monitoring_sites'])
    expect(plan.power_assets.partial).toBe(true)
    const result=await verifyPointArea(plan,{assets:{features:[point([-66.1,18.1]),{...point([-66,18]),properties:{asset_id:'withheld',asset_type:'power',asset_subtype:'Substation'}}]}},digest)
    expect(result).toEqual({power_assets:['public'],water_monitoring_sites:[]})
    expect(await verifyPointArea(plan,{},digest)).toEqual({})
  })
  it('does not give a stale, missing, duplicated or wrong-class point membership',async()=>{
    const p=pointAreaPlan(AREA,await answer(),manifest())
    for(const features of [
      [],[point([-66.1,18.11])],[point([-66.1,18.1]),point([-66.1,18.1])],
      [{...point([-66.1,18.1]),properties:{...point([]).properties,asset_subtype:'Generation (Coal)'}}],
      [{...point([-66.1,18.1]),geometry:{type:'Polygon',coordinates:[]}}],
    ])expect(await verifyPointArea(p,{assets:{features}},digest)).not.toHaveProperty('power_assets')
  })
  it('rejects malformed, wrong-watershed, stale or incomplete answer evidence',async()=>{
    const d=await answer()
    for(const bad of [{...d,watershed:{id:'HUC10:2101000701'}},{...d,source_count:21},{...d,sources:[...d.sources.slice(0,-1),null]},
      {...d,watershed_input:{...d.watershed_input,byte_sha256:HASH}}])expect(pointAreaPlan(AREA,bad,manifest())).toBeNull()
    const stale=manifest();stale.layers[1].source_manifestation_sha256=SHAPE
    expect(pointAreaPlan(AREA,d,stale)).not.toHaveProperty('power_assets')
    d.sources[0].inside.records[0].point_sha256='missing'
    expect(pointAreaPlan(AREA,d,manifest())).not.toHaveProperty('power_assets')
    d.sources[0].status='withheld';d.sources[0].inside=null
    expect(pointAreaPlan(AREA,d,manifest())).toEqual({})
  })
  it('cannot mistake unavailable or nonclosing ledger for zero',async()=>{
    const d=await answer()
    d.sources[0].ledger.delta=1
    expect(pointAreaPlan(AREA,d,manifest())).toEqual({})
    d.sources[0].ledger.delta=0;d.sources[0].inside.records=[null]
    expect(pointAreaPlan(AREA,d,manifest())).toEqual({})
  })
})
