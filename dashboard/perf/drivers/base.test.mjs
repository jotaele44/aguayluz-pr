// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import driver from './base.mjs'

// A wrong layer id or a forgotten part of a condition would only show in a real run: as a
// time-out, or as a clock that stops too early.
describe("the driver of today's interface", () => {
  afterEach(() => vi.unstubAllGlobals())
  const { routes, measures } = driver
  const asset = { asset_id: 'PWR00008', asset_name: 'Dos Bocas Hydroelectric' }

  it('waits for every layer that a page shows when nobody has touched it', () => {
    expect(routes).toEqual({
      map: { path: '/map', drawn: ['muni-fill', 'clusters', 'events-dot'] },
      water: { path: '/monitoring', drawn: ['aquifers-fill', 'waterbodies-fill', 'wells', 'springs', 'dams'] },
    })
  })

  it('stops the clock at exactly these conditions', async () => {
    const answer = vi.fn(async () => ({ json: async () => ({ tiles: ['north', 'south', 'east'] }) }))
    vi.stubGlobal('fetch', answer)
    const stops = {}
    for (const [id, { stop }] of Object.entries(measures)) stops[id] = await stop({ asset, base: 'http://127.0.0.1:4321' })
    expect(stops).toEqual({
      'layer_activation.barrios': { drawn: ['barrios-line'] },
      'layer_activation.gauges': { drawn: ['gauges-dot'] },
      'layer_activation.alerts': { drawn: ['alerts-dot'] },
      raster_tiles: { tiles: true },
      selection: { drawn: ['selected-ring'], text: ['Dos Bocas Hydroelectric', 'PWR00008'], within: '[role="dialog"]' },
      filter: { drawn: ['assets-dot'], hidden: { layer: 'assets-dot', filter: ['==', ['get', 'asset_type'], 'water'] } },
      // Every part of the island, not the first one that is there.
      large_vector_layer: { drawn: ['streams-north', 'streams-south', 'streams-east'] },
    })
    expect(answer).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:4321/hydro/stream-tiles')
  })

  // Every control the driver asks for, and what it then does with it.
  const pageWith = () => {
    const done = []
    const control = (role, { name }) => ({
      click: async () => { done.push({ click: role, name }) },
      waitFor: async () => { done.push({ waitFor: role, name }) },
    })
    return { done, page: { getByRole: control } }
  }

  it.each([['layer_activation.gauges', 'River gauges'], ['layer_activation.alerts', 'Alerts']])('waits for the data of %s before the click', async (id, label) => {
    const { done, page } = pageWith()
    await measures[id].prepare({ page })
    await measures[id].start({ page })
    expect(done.map((step) => Object.keys(step)[0])).toEqual(['waitFor', 'click'])
    const [awaited, clicked] = done.map(({ name }) => name)
    // The count beside the name is there once the data is.
    expect([`${label} 4499`, label, `${label} 0`, `All ${label} 7`].map((name) => awaited.test(name))).toEqual([true, false, false, false])
    expect([`${label} 4499`, label, `${label} today`].map((name) => clicked.test(name))).toEqual([true, true, false])
  })

  it('clicks where it should, and shows water again with the same button', async () => {
    const { done, page } = pageWith()
    await measures['layer_activation.barrios'].start({ page })
    await measures.filter.start({ page })
    await measures.filter.undo({ page })
    await measures.large_vector_layer.start({ page })
    expect(done.map(({ click }) => click)).toEqual(['button', 'button', 'button', 'checkbox'])
    expect(done[0].name.test('Barrios')).toBe(true)
    expect(done[1].name.test('Water 812')).toBe(true)
    expect(done[2].name).toEqual(done[1].name)
    expect(done[3].name).toBe('Stream reaches and canals')
  })

  it('leaves moving the map and pointing at the asset to the harness', async () => {
    const ctx = { jump: vi.fn(), click: vi.fn(), pointAtAsset: vi.fn(), showAsset: vi.fn(), showWholeIsland: vi.fn() }
    await measures.raster_tiles.start(ctx)
    await measures.selection.prepare(ctx)
    await measures.selection.start(ctx)
    await measures.filter.prepare(ctx)
    await measures.large_vector_layer.prepare(ctx)
    expect(ctx.jump).toHaveBeenCalledOnce()
    // Whatever else could lie over the asset would be clicked instead of it.
    expect(ctx.pointAtAsset).toHaveBeenCalledExactlyOnceWith(['assets-dot', 'events-dot', 'alerts-dot', 'gauges-dot'])
    expect(ctx.click).toHaveBeenCalledOnce()
    expect(ctx.showAsset).toHaveBeenCalledExactlyOnceWith(12)
    expect(ctx.showWholeIsland).toHaveBeenCalledOnce()
  })
})
