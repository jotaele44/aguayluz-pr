import { describe, expect, it } from 'vitest'
import { encodeMapState, readBookmarks, saveBookmark } from '../../../lib/gis/mapState.js'
import { FIXTURE } from './registry.fixture.js'
import { bookmarkView, encodeView, isLink, readLink, shareLink } from './urlState.js'
import { createWorkspaceStore } from './workspaceStore.js'

const CAMERA = { center: [-66.45123, 18.20456], zoom: 9.25, bearing: -30, pitch: 45 }
const ALL_IDS = FIXTURE.layers.map(({ id }) => id)

const setUp = (initial) => createWorkspaceStore({ registry: FIXTURE, initial })
const shown = (store) => Object.fromEntries(
  store.select.layers(store.getState()).filter((layer) => layer.visible).map(({ id, opacity }) => [id, opacity]),
)
/** What the router gives a page for an address. */
const locationOf = (address) => {
  const { search, hash } = new URL(address, 'https://example.test')
  return { search, hash }
}
const read = (address) => readLink(locationOf(address), FIXTURE)
/** A store that was opened with an address. */
const opened = (address) => {
  const store = setUp()
  const { view } = read(address)
  if (view) store.quietly(() => store.actions.applyView(view))
  return store
}
const share = (text) => `/map?view=v1.${encodeURIComponent(text)}`

describe('a share link', () => {
  it('is written as the contract says', () => {
    const store = setUp({ camera: CAMERA })
    store.actions.setLayerOpacity('river_gauges', 0.45)
    const text = [
      'map=9.25/18.20456/-66.45123/-30/45',
      'layers=municipio_status:1,municipios:1,water_monitoring_sites:1,water_infrastructure:1,river_gauges:0.45',
      'mode=overview', 'basemap=osm', 'subject=drought',
    ].join('&')
    expect(encodeView(store.getState(), FIXTURE)).toBe(`v1.${encodeURIComponent(text)}`)
    expect(shareLink(store.getState(), FIXTURE)).toBe(share(text))
    expect(shareLink(store.getState(), FIXTURE, 'https://example.test')).toBe(`https://example.test${share(text)}`)
  })

  it('waits for the camera', () => {
    expect(encodeView(setUp().getState(), FIXTURE)).toBeNull()
    expect(shareLink(setUp().getState(), FIXTURE)).toBeNull()
  })

  it('names a subject only while a layer with subjects is on the map', () => {
    const store = setUp({ camera: CAMERA })
    store.actions.setLayerVisible('municipio_status', false)
    expect(encodeView(store.getState(), FIXTURE)).not.toContain('subject')
  })

  it('brings back mode, layers, opacity, subject, basemap and place', () => {
    const sender = setUp({ mode: 'hydrology', camera: CAMERA })
    sender.actions.setLayerVisible('municipio_status', true)
    sender.actions.setSubject('municipio_status', 'drought')
    sender.actions.setLayerVisible('relief', true)
    sender.actions.setLayerOpacity('wells', 0.35)
    sender.actions.setLayerOpacity('barrios', 0.2) // not on the map, so not in the link
    sender.actions.setBasemap('local')
    const link = shareLink(sender.getState(), FIXTURE)
    expect(read(link)).toMatchObject({ kind: 'share', dropped: [] })
    const receiver = opened(link)
    expect(shown(receiver)).toEqual(shown(sender))
    expect(shown(receiver)).toEqual({ relief: 1, municipio_status: 1, watersheds: 1, wells: 0.35 })
    expect(receiver.getState()).toMatchObject({ mode: 'hydrology', camera: CAMERA })
    expect(receiver.select.layer(receiver.getState(), 'municipio_status').subject).toBe('drought')
    expect(receiver.select.basemap(receiver.getState())).toBe('local')
    // The link of what the link opened is the link.
    expect(shareLink(receiver.getState(), FIXTURE)).toBe(link)
    expect(receiver.getRevision()).toBe(0)
  })

  it('hides what the sender did not see, whatever the receiver had arranged', () => {
    const sender = setUp({ camera: CAMERA })
    sender.actions.isolateLayer('wells')
    const receiver = setUp()
    receiver.actions.showAll(ALL_IDS)
    receiver.actions.applyView(read(shareLink(sender.getState(), FIXTURE)).view)
    expect(shown(receiver)).toEqual({ wells: 0.6 })
  })

  it('can show an empty map', () => {
    const sender = setUp({ camera: CAMERA })
    sender.actions.hideAll()
    expect(shown(opened(shareLink(sender.getState(), FIXTURE)))).toEqual({})
  })

  it('carries no filter, no date, no selection and nothing a person saved', () => {
    const store = setUp({ camera: CAMERA })
    const { actions } = store
    const plain = shareLink(store.getState(), FIXTURE)
    actions.setLayerFilter('water_infrastructure', { text: 'SECRET' })
    actions.setAreaFilter({ type: 'municipio', id: 'SECRET', name: 'SECRET' })
    actions.setTime('hazard', { from: '2026-12-01', to: null })
    actions.select({ layerId: 'wells', recordType: 'hydro', recordId: 'SECRET', featureId: 'SECRET' })
    actions.selectGroup({ layerId: 'wells', field: 'class', value: 'SECRET' })
    actions.saveView('SECRET')
    actions.addGroup({ name: 'SECRET', layers: ['wells'] })
    actions.setStatus('wells', { state: 'error', reason: 'SECRET' })
    expect(shareLink(store.getState(), FIXTURE)).toBe(plain)
  })

  it('says what it could not use, and uses the rest', () => {
    const { view, dropped } = read(share(
      'map=9/18.2/-66.4/0/0&layers=wells:0.5,cave_karst:1,constructor:1,barrios:7,river_gauges:x,Bad-Id:1&mode=atlantis&basemap=bing&subject=ndvi',
    ))
    expect(view).toEqual({
      mode: 'overview', layers: { wells: { visible: true, opacity: 0.5 } }, basemap: 'osm', camera: { center: [-66.4, 18.2], zoom: 9, bearing: 0, pitch: 0 },
    })
    expect(dropped.sort()).toEqual(['Bad-Id:1', 'barrios:7', 'basemap=bing', 'cave_karst', 'constructor', 'mode=atlantis', 'river_gauges:x', 'subject=ndvi'].sort())
  })

  it('leads to no mode that cannot be selected', () => {
    expect(read(share('map=9/18.2/-66.4/0/0&layers=&mode=land_use'))).toMatchObject({ view: { mode: 'overview' }, dropped: ['mode=land_use'] })
  })

  it('takes the basemap of the mode when it names none', () => {
    expect(read(share('map=9/18.2/-66.4/0/0&layers=wells&mode=hydrology')).view).toEqual({
      mode: 'hydrology', layers: { wells: { visible: true, opacity: 1 } }, basemap: 'satellite', camera: { center: [-66.4, 18.2], zoom: 9, bearing: 0, pitch: 0 },
    })
  })

  it('gives no opacity to a layer whose opacity is fixed', () => {
    expect(read(share('map=9/18.2/-66.4/0/0&layers=relief:0.5')).view.layers).toEqual({ relief: { visible: true } })
  })

  it('still opens when a program has written its value a second time for an address', () => {
    const store = setUp({ camera: CAMERA })
    const twice = `/map?view=${encodeURIComponent(encodeView(store.getState(), FIXTURE))}`
    expect(read(twice)).toEqual(read(shareLink(store.getState(), FIXTURE)))
  })

  it('that cannot be read opens nothing and says so', () => {
    for (const value of [
      '', 'v1.', 'v2.map=9/18.2/-66.4/0/0', 'map=9/18.2/-66.4/0/0', 'v1.map=9/18.2', 'v1.map=99/18.2/-66.4/0/0', 'v1.map=9/x/-66.4/0/0', 'v1.%E0%A4%A', 'v1.layers=wells', 'nonsense',
    ]) {
      expect(read(`/map?view=${encodeURIComponent(value)}`), value).toEqual({ kind: 'share', view: null, dropped: ['view'] })
    }
  })

  // The sender's text always has a list, a mode and a basemap. Without the list nobody knows what it showed.
  it('that lost its list on the way is a place, and what else it still says', () => {
    const cut = 'map=8.50/18.2/-66.4/0/0'
    const camera = { center: [-66.4, 18.2], zoom: 8.5, bearing: 0, pitch: 0 }
    expect(read(share(cut))).toEqual({ kind: 'share', view: { camera }, dropped: [], isCut: true })
    expect(read(share(`${cut}&mode=hazards&basemap=satellite`)).view).toEqual({ camera, mode: 'hazards', basemap: 'satellite' })
    expect(read(share(`${cut}&mode=land_use&basemap=bing`))).toEqual({
      kind: 'share', view: { camera }, dropped: ['mode=land_use', 'basemap=bing'], isCut: true,
    })

    const { actions, getState, select } = setUp({ mode: 'hydrology' })
    actions.setLayerVisible('barrios', true)
    actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
    const before = getState()
    expect(actions.applyView(read(share(cut)).view)).toBe(true)
    expect(getState()).toEqual({ ...before, camera })
    actions.applyView(read(share(`${cut}&basemap=local`)).view)
    expect(select.basemap(getState())).toBe('local')
    expect(getState()).toMatchObject({ mode: 'hydrology', filters: before.filters })
    expect(select.layer(getState(), 'barrios').visible).toBe(true)
    actions.applyView(read(share(`${cut}&mode=overview&basemap=satellite`)).view)
    expect(getState().mode).toBe('overview')
    expect(select.basemap(getState())).toBe('satellite')
  })

  it('that was cut inside its list shows what is left, and says so', () => {
    const sender = setUp({ camera: CAMERA })
    const link = shareLink(sender.getState(), FIXTURE)
    expect(read(link)).not.toHaveProperty('isCut')
    const short = link.slice(0, link.indexOf('river_gauges') + 5)
    expect(read(short)).toMatchObject({ kind: 'share', dropped: ['river'], isCut: true })
    expect(shown(opened(short))).toEqual({ municipio_status: 1, municipios: 1, water_monitoring_sites: 1, water_infrastructure: 1 })
  })

  it('and an older one lead nowhere when a part of the place is missing', () => {
    // An empty part would be read as 0: the equator, or the whole world.
    for (const place of ['9//-66.4/0/0', '9/18.2//0/0', '/18.2/-66.4/0/0', '9/18.2/-66.4//0', '9/18.2/-66.4/0/', '9/ /-66.4/0/0']) {
      expect(read(share(`map=${place}&layers=wells`)), place).toMatchObject({ view: null, dropped: ['view'] })
      expect(read(`/map#map=${place}&layers=barrios`), place).toMatchObject({ view: null, dropped: ['map'] })
    }
  })

  it('comes before an older link in the same address', () => {
    expect(read(`${share('map=9/18.2/-66.4/0/0&layers=wells')}#map=5/18/-66/0/0`)).toMatchObject({ kind: 'share', view: { camera: { zoom: 9 } } })
  })
})

describe('a link from before the workspace', () => {
  // What stayed on the map without being listed: the assets, and the fill of the municipios.
  const always = { municipio_status: 1, water_monitoring_sites: 1, water_infrastructure: 1 }

  it('shows the layers it lists with their opacity, and hides the others it could have listed', () => {
    const link = '/map#map=9.50/18.20000/-66.40000/10/30&layers=municipios:0.8,barrios:0.5'
    expect(read(link)).toMatchObject({ kind: 'legacy', dropped: [] })
    const store = opened(link)
    expect(shown(store)).toEqual({ ...always, municipios: 0.8, barrios: 0.5 })
    expect(store.getState()).toMatchObject({ mode: 'overview', camera: { center: [-66.4, 18.2], zoom: 9.5, bearing: 10, pitch: 30 } })
  })

  it('switches on both layers that share an old id', () => {
    expect(shown(opened('/map#map=9/18.2/-66.4/0/0&layers=alerts:0.4'))).toEqual({ ...always, other_alerts: 0.4, hazard_alerts: 0.4 })
    expect(shown(opened('/map#map=9/18.2/-66.4/0/0&layers=water_assets:0.3'))).toEqual({
      municipio_status: 1, water_monitoring_sites: 0.3, water_infrastructure: 0.3,
    })
  })

  it('names what it does not know', () => {
    const { view, dropped } = read('/map#map=9/18.2/-66.4/0/0&layers=municipios,flights:1,barrios:9')
    expect(dropped.sort()).toEqual(['barrios:9', 'flights'])
    expect(view.layers.municipios).toEqual({ visible: true, opacity: 1 })
    expect(view.layers).not.toHaveProperty('barrios')
  })

  it('is only a place when it lists no layers, and an empty list is a list', () => {
    const { view } = read('/map#map=12/18.2/-66.4/0/0')
    expect(view).toEqual({ camera: { center: [-66.4, 18.2], zoom: 12, bearing: 0, pitch: 0 } })
    const store = setUp()
    store.actions.setLayerVisible('barrios', true)
    store.actions.applyView(view)
    expect(shown(store)).toHaveProperty('barrios')
    expect(shown(opened('/map#map=12/18.2/-66.4/0/0&layers='))).toEqual(always)
  })

  it('opens again from what this version writes for the same map', () => {
    const store = opened(`/map#${encodeMapState({ ...CAMERA, layers: { municipios: 0.5, river_gauges: 0.25 } })}`)
    expect(shown(opened(shareLink(store.getState(), FIXTURE)))).toEqual(shown(store))
  })

  it('that cannot be read opens nothing and says so', () => {
    for (const hash of ['#map=', '#map=9/18', '#map=9/95/-66/0/0', '#map=a/b/c/d/e&layers=barrios']) {
      expect(read(`/map${hash}`), hash).toEqual({ kind: 'legacy', view: null, dropped: ['map'] })
    }
  })

  it('is not seen in an address that names no view', () => {
    for (const address of ['/map', '/map?flyTo=A-1&lat=18.2&lon=-66.4', '/map#top', '/map#layers=barrios', '/map?tab=1#']) {
      expect(read(address), address).toEqual({ kind: null, view: null, dropped: [] })
    }
  })
})

describe('a link to a mode', () => {
  it('switches the mode and leaves everything else as it was', () => {
    expect(read('/map?mode=hazards')).toEqual({ kind: 'mode', view: { mode: 'hazards' }, dropped: [] })
    const { actions, getState } = setUp({ mode: 'hydrology', camera: CAMERA, favourites: ['wells'] })
    actions.setLayerOpacity('wells', 0.35)
    actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
    const before = getState()
    expect(actions.applyView(read('/map?mode=hazards').view)).toBe(true)
    expect(getState()).toEqual({ ...before, mode: 'hazards' })
    expect(getState().overrides).toBe(before.overrides)
  })

  it('leads to no mode that cannot be selected, and says so', () => {
    for (const mode of ['land_use', 'atlantis', '']) expect(read(`/map?mode=${mode}`), mode).toEqual({ kind: 'mode', view: null, dropped: [`mode=${mode}`] })
  })

  it('stands behind a link that shows more', () => {
    expect(read(`${share('map=9/18.2/-66.4/0/0&layers=&mode=hydrology')}&mode=hazards`)).toMatchObject({ kind: 'share', view: { mode: 'hydrology' } })
    expect(read('/map?mode=hazards#map=9/18.2/-66.4/0/0')).toMatchObject({ kind: 'legacy', view: { camera: { zoom: 9 } } })
  })
})

describe('a bookmark', () => {
  const kept = (name, state) => {
    window.localStorage.clear()
    saveBookmark(window.localStorage, name, state)
    const [bookmark] = readBookmarks(window.localStorage)
    window.localStorage.clear()
    return bookmark
  }

  it('from before the workspace opens with its opacity and its exact place', () => {
    const { view, dropped } = bookmarkView(kept('Old one', { ...CAMERA, bearing: -30.4, layers: { barrios: 0.55, alerts: 0.4 } }), FIXTURE)
    expect(dropped).toEqual([])
    const store = setUp()
    store.actions.applyView(view)
    expect(shown(store)).toMatchObject({ barrios: 0.55, other_alerts: 0.4, hazard_alerts: 0.4 })
    expect(store.getState().camera).toEqual({ ...CAMERA, bearing: -30.4 })
  })

  // It never held more than some layers, so it cannot say anything about the rest.
  it('from before the workspace changes only what it names', () => {
    const store = setUp({
      mode: 'hydrology', filters: { area: { type: 'municipio', id: 'Ponce', name: 'Ponce' } }, time: { hazard: { from: '2026-12-01', to: null } },
    })
    store.actions.setLayerVisible('wells', false)
    store.actions.setLayerStyle('barrios', { size: 2 })
    store.actions.setBasemap('local')
    const before = store.getState()
    const { view } = bookmarkView(kept('Old one', { ...CAMERA, layers: { barrios: 0.55, municipios: 1 } }), FIXTURE)
    expect(store.actions.applyView(view)).toBe(true)
    expect(shown(store)).toEqual({ watersheds: 1, municipios: 1, barrios: 0.55 })
    expect(store.getState()).toEqual({
      ...before,
      camera: CAMERA,
      overrides: { hydrology: { ...before.overrides.hydrology, layers: { ...before.overrides.hydrology.layers, municipios: { visible: true }, barrios: { visible: true, opacity: 0.55, style: { size: 2 } } } } },
    })
  })

  it('names a layer it does not know', () => {
    expect(bookmarkView({ name: 'x', state: { ...CAMERA, layers: { flights: 1 } } }, FIXTURE).dropped).toEqual(['flights'])
  })

  it('that was saved in the workspace brings back all that was on the map', () => {
    const sender = setUp({ mode: 'hydrology', camera: CAMERA })
    sender.actions.setLayerFilter('wells', { classes: ['active'] })
    sender.actions.setLayerStyle('wells', { size: 2 })
    sender.actions.setLayerVisible('relief', true)
    sender.actions.setBasemap('local')
    sender.actions.setTime('hazard', { from: '2026-12-01', to: null })
    const { view, dropped } = bookmarkView(kept('New one', { ...CAMERA, layers: {}, view: sender.getView() }), FIXTURE)
    expect(dropped).toEqual([])
    const receiver = setUp()
    receiver.actions.showAll(ALL_IDS)
    receiver.actions.applyView(view)
    expect(receiver.select.layers(receiver.getState()).filter(({ visible }) => visible)).toEqual(sender.select.layers(sender.getState()).filter(({ visible }) => visible))
    expect(receiver.getState()).toMatchObject({ mode: 'hydrology', camera: CAMERA, time: { hazard: { from: '2026-12-01', to: null } } })
    expect(receiver.select.basemap(receiver.getState())).toBe('local')
  })

  it.each([
    ['none', undefined, []], ['one that is null', null, []], ['one that cannot be read', { center: 'here', zoom: 9 }, ['camera']],
  ])('that was saved in the workspace still leads to its place when its view has %s', (_, camera, dropped) => {
    const sender = setUp({ mode: 'hydrology', camera: CAMERA })
    const saved = { ...sender.getView(), camera }
    if (camera === undefined) delete saved.camera
    const there = { center: [-67.1, 18.4], zoom: 11, bearing: 0, pitch: 0 }
    const bookmark = bookmarkView({ name: 'New one', state: { ...there, layers: {}, view: saved } }, FIXTURE)
    expect(bookmark.dropped).toEqual(dropped)
    const receiver = setUp({ camera: CAMERA })
    receiver.actions.applyView(bookmark.view)
    expect(receiver.getState()).toMatchObject({ mode: 'hydrology', camera: there })
  })

  it('that was saved in the workspace says what is gone since, and without its mode is one of the older sort', () => {
    const view = { ...setUp({ camera: CAMERA }).getView(), basemap: 'bing' }
    view.layers = { ...view.layers, gone: { visible: true } }
    expect(bookmarkView({ state: { ...CAMERA, layers: {}, view } }, FIXTURE)).toMatchObject({ view: { mode: 'overview' }, dropped: ['layers.gone', 'basemap'] })
    expect(bookmarkView({ state: { ...CAMERA, layers: { barrios: 1 }, view: { ...view, mode: 'gone' } } }, FIXTURE)).toEqual({
      view: { camera: CAMERA, layers: { barrios: { visible: true, opacity: 1 } }, keepsOthers: true }, dropped: ['view'],
    })
  })
})

describe('any address', () => {
  it('is a link when it says what the map should show, for the router, the browser and the export that opens from a file', () => {
    const at = (address) => {
      const { search, hash } = new URL(address, 'http://localhost')
      return isLink({ search, hash })
    }
    for (const address of [
      '/map?view=v9.x', '/map?mode=hazards', '/map?mode=', '/map?flyTo=A1&lat=18&lon=-66', '/map#map=9/18/-66/0/0',
      '/export.html#/map?view=v1.x', '/export.html#/map?flyTo=A1', '/export.html#/map#map=9/18/-66/0/0',
    ]) expect(at(address), address).toBe(true)
    for (const address of ['/map', '/map?q=mode', '/map?q=view%3D1', '/export.html#/map', '/map#top', '/']) expect(at(address), address).toBe(false)
    expect(isLink({})).toBe(false)
  })

  it('never throws and leads to a valid state', () => {
    const pieces = ['v1.', 'v1.map=', '9/18/-66/0/0', '&layers=', 'wells:', '0.5', ',', '%', '%25', '%E0', '=', '&', '#', 'mode=', '__proto__', 'constructor:1', '/', 'NaN', '1e999', '\u0000', '💧', 'map=9/18/-66/0/0']
    let value = 7
    const pick = () => {
      value = (value * 1103515245 + 12345) % 2147483648
      return pieces[Math.floor((value / 2147483648) * pieces.length)]
    }
    const store = setUp()
    for (let round = 0; round < 3000; round += 1) {
      const text = Array.from({ length: 1 + (round % 9) }, pick).join('')
      const { view, dropped } = readLink(round % 2 ? { search: `?view=${text}` } : { hash: `#map=${text}` }, FIXTURE)
      expect(Array.isArray(dropped)).toBe(true)
      if (view) {
        expect(store.actions.applyView(view), text).toBe(true)
        expect(encodeView(store.getState(), FIXTURE), text).not.toBeNull()
      } else expect(dropped.length, text).toBeGreaterThan(0)
    }
  })

  it('names no more than a limited number of things it left out', () => {
    const layers = Array.from({ length: 5000 }, (_, id) => `gone_${id}`).join(',')
    const { view, dropped } = read(share(`map=9/18.2/-66.4/0/0&layers=${layers}`))
    expect(view.layers).toEqual({})
    expect(dropped.length).toBeLessThanOrEqual(50)
  })
})
