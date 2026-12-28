import { describe, expect, it, vi } from 'vitest'
import { EngineMap } from '../../../test/engineMap.js'
import { createViewHistory } from './viewHistory.js'

const OPENING = { center: [-66.4, 18.2], zoom: 8, bearing: 0, pitch: 0 }
const PONCE = { center: [-66.6, 18], zoom: 12, bearing: 30, pitch: 55 }
const VIEQUES = { center: [-65.4, 18.1], zoom: 10, bearing: 0, pitch: 0 }

function setUp() {
  const map = new EngineMap({ ...OPENING, locale: { 'Map.Title': 'Map' }, container: document.createElement('div') })
  map.load({ version: 8, sources: {}, layers: [] })
  const onChange = vi.fn()
  const end = createViewHistory(map, onChange)
  const steps = () => onChange.mock.lastCall[0]
  return { map, onChange, end, steps }
}

describe('the views before and after this one', () => {
  it('are found again with their tilt and turn', () => {
    const { map, steps } = setUp()
    expect(steps()).toMatchObject({ canBack: false, canForward: false })
    map.jumpTo(PONCE)
    map.jumpTo(VIEQUES)
    steps().back()
    expect(map.camera).toEqual(PONCE)
    expect(steps()).toMatchObject({ canBack: true, canForward: true })
    steps().back()
    expect(map.camera).toEqual(OPENING)
    expect(steps()).toMatchObject({ canBack: false, canForward: true })
    steps().back()
    expect(map.camera).toEqual(OPENING)
    steps().forward()
    steps().forward()
    expect(map.camera).toEqual(VIEQUES)
    expect(steps()).toMatchObject({ canBack: true, canForward: false })
  })

  it('end where a new move begins', () => {
    const { map, steps } = setUp()
    map.jumpTo(PONCE)
    steps().back()
    map.jumpTo(VIEQUES)
    expect(steps()).toMatchObject({ canBack: true, canForward: false })
    steps().back()
    expect(map.camera).toEqual(OPENING)
  })

  it('are told only when a step becomes possible or ends to be, and no more after the end', () => {
    const { map, onChange, end } = setUp()
    map.jumpTo(PONCE)
    map.jumpTo(VIEQUES)
    map.jumpTo(PONCE)
    expect(onChange).toHaveBeenCalledTimes(2)
    end()
    onChange.mock.lastCall[0].back()
    onChange.mockClear()
    map.jumpTo(OPENING)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('do not count a tilt in place, a change of the box, or a place on the way', () => {
    const { map, steps } = setUp()
    map.jumpTo(PONCE)
    map.easeTo({ pitch: 0 })
    map.fire('moveend', {})
    steps().back()
    expect(map.camera).toEqual(OPENING)
    // The flight forward is stopped by a person who then goes somewhere else.
    const { flyTo } = map
    map.flyTo = () => map.jumpTo({ ...PONCE, zoom: 9 })
    steps().forward()
    map.flyTo = flyTo
    map.jumpTo(VIEQUES)
    steps().back()
    expect(map.camera).toEqual({ ...PONCE, pitch: 0 })
  })

  it('begin with the view that a move had reached when a person goes back before its end', () => {
    const { map, steps } = setUp()
    map.jumpTo(PONCE)
    map.stop = () => {
      map.stop = () => {}
      map.jumpTo(VIEQUES)
    }
    steps().back()
    expect(map.camera).toEqual(PONCE)
    steps().forward()
    expect(map.camera).toEqual(VIEQUES)
  })

  it('are fifty at most', () => {
    const { map, steps } = setUp()
    for (let zoom = 1; zoom <= 60; zoom += 1) map.jumpTo({ ...PONCE, zoom: zoom / 5 })
    let count = 1
    while (steps().canBack) {
      steps().back()
      count += 1
    }
    expect(count).toBe(50)
  })
})
