import { describe, expect, it } from 'vitest'
import { REGISTRY } from '../registry'
import { CLASSES, WATERSHED_CLASSES_VERSION, WATERSHED_CLASS_LAYERS } from '../registry/classes'
import { verifiedClassBuckets } from './watershedScope'

describe('scoped watershed shared classes', () => {
  it('all shared definitions are actually the sets used by the map registry', () => {
    for (const [layerId, setId] of Object.entries(WATERSHED_CLASS_LAYERS)) {
      expect(REGISTRY.layerById[layerId].classes).toBe(CLASSES[setId])
    }
  })
  it('verifies per-layer server counts and returns no misleading count on mismatch', () => {
    const inside = { count: 2, class_status: 'ready',
      class_counts: { hazard_alerts: { severity_2: 1 }, other_alerts: { severity_2: 1 } },
      records: [{ layer_id: 'hazard_alerts', class_input: {severity: 2}, class_id: 'severity_2' },
                { layer_id: 'other_alerts', class_input: {severity: 2}, class_id: 'severity_2' }] }
    expect(verifiedClassBuckets(inside, WATERSHED_CLASSES_VERSION).map(b=>[b.key,b.count])).toEqual([['hazard_alerts:severity_2',1],['other_alerts:severity_2',1]])
    expect(verifiedClassBuckets(inside, 'wrong-version')).toBeNull()
    expect(verifiedClassBuckets({...inside,class_counts:{hazard_alerts:{severity_2:2}}}, WATERSHED_CLASSES_VERSION)).toBeNull()
    expect(verifiedClassBuckets({...inside,records:[{...inside.records[0],class_id:'other'},inside.records[1]]}, WATERSHED_CLASSES_VERSION)).toBeNull()
    expect(verifiedClassBuckets({count:0,records:[],class_status:'ready',class_counts:{}},WATERSHED_CLASSES_VERSION)).toEqual([])
  })
})
