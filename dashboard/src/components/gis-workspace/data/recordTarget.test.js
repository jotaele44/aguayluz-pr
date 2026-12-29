import { describe, expect, it } from 'vitest'
import { REGISTRY } from '../registry/index.js'
import { recordTarget } from './recordTarget.js'

describe('where a record opens in full', () => {
  it('is the page of an alert or a municipio, whatever its name is made of', () => {
    expect(recordTarget('alert', { alert_id: 'SDWIS:PR/1?a' })).toEqual({ type: 'page', path: '/alerts/SDWIS%3APR%2F1%3Fa' })
    expect(recordTarget('municipio', { geoid: '72113', name: 'Juana Díaz' })).toEqual({ type: 'page', path: '/municipios/Juana%20D%C3%ADaz' })
  })

  it('is the drawer of an asset, also for the river gauge that stands there', () => {
    expect(recordTarget('asset', { asset_id: 'A1' })).toEqual({ type: 'asset', id: 'A1' })
    expect(recordTarget('gauge', { lid: 'G1', asset_id: 'A1' })).toEqual({ type: 'asset', id: 'A1' })
    expect(recordTarget('gauge', { lid: 'G1', asset_id: null })).toBeNull()
  })

  it('is beside the map for every other kind of record', () => {
    const others = new Set(REGISTRY.layers.map(({ recordType }) => recordType).filter((type) => type && !['asset', 'alert', 'municipio', 'gauge'].includes(type)))
    expect(others.size).toBeGreaterThan(0)
    for (const type of others) expect(recordTarget(type, { id: 'X' }), type).toBeNull()
  })
})
