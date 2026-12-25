// The clock inside the page. Playwright sends the function to the page as text and
// runs it before the page's own scripts, so it may use nothing from outside itself.
//
// A stop condition is plain data, so that a driver can describe it:
//   drawn    layer ids that must each return a feature from queryRenderedFeatures
//   atLeast  { layer: n }: layers that must return n features, where one says too little
//   hidden   { layer, filter }: features that must no longer be returned
//   tiles    true: every tile in view must have loaded
//   text     strings that must be readable inside the element `within`
//   sourceFeatures { sourceId: exact count }: GeoJSON sources must hold the timed result and be loaded
//   control  { selector, attribute, value }: DOM control has the expected value/attribute
//   frame    { selector, width }: measured uncovered frame geometry, in CSS pixels
//   startEvent { type, selector?, key? }: capture the specific real change/keypress (default click)
//   finishAt "frame": layout-only measures finish at two consecutive matching animation frames
//   retainView true: the original map instance and camera must remain unchanged
// Everything about drawn map data is judged at MapLibre's `idle` event, never between two:
// before `idle` some tiles or a fade can still be missing on screen.

export function installPageClock(ready) {
  const perf = (window.__perf ??= {})
  const maps = (perf.maps ??= [])
  const loadedAt = new WeakMap()
  const onIdle = new Set()

  // Without its WebGL context a map draws nothing more, and every wait for it would only
  // end at its time limit.
  let lose
  const lost = new Promise((_, reject) => { lose = reject })
  lost.catch(() => {})
  const orLost = (work) => Promise.race([work, lost])

  // The wrapper of probe-plugin.mjs pushes a map right after constructing it, which
  // is early enough to hear its first `load` and `idle`. A map the page has removed
  // is let go again: holding it would show up in the heap measure.
  maps.push = (map) => {
    map.once('load', () => loadedAt.set(map, performance.now()))
    map.once('remove', () => maps.splice(maps.indexOf(map), 1))
    map.on('webglcontextlost', () => lose(new Error('the map lost its WebGL context')))
    // A page can keep these to itself. The harness reads the console.
    map.on('error', ({ error }) => console.error(`map error: ${error?.message ?? error}`))
    map.on('idle', () => {
      const at = performance.now()
      for (const check of [...onIdle]) check(at)
    })
    return Array.prototype.push.call(maps, map)
  }

  const currentMap = () => maps.at(-1)

  const count = (map, layer, filter) =>
    map.getLayer(layer) ? map.queryRenderedFeatures({ layers: [layer], ...(filter && { filter }) }).length : 0

  // How many features each layer must at least return.
  const leastOf = ({ drawn = [], atLeast }) => ({ ...Object.fromEntries(drawn.map((layer) => [layer, 1])), ...atLeast })
  const featuresOf = (map, condition) =>
    Object.fromEntries(Object.keys(leastOf(condition)).map((layer) => [layer, count(map, layer)]))

  // What the map still lacks, in words, for the message of a measure that times out.
  const lacking = (map, condition, features) => {
    const { hidden, tiles, control, frame, sourceFeatures } = condition
    const few = Object.entries(leastOf(condition)).filter(([layer, least]) => features[layer] < least)
    const sourceLacks = Object.entries(sourceFeatures ?? {}).flatMap(([id, expected]) => {
      const actual = map.getStyle()?.sources?.[id]?.data?.features?.length
      return actual === expected && map.isSourceLoaded(id) ? [] : [`${id} has ${actual ?? 'unavailable'} of ${expected} source features, or is still loading`]
    })
    const element = control && document.querySelector(control.selector)
    const value = element && (control.attribute ? element.getAttribute(control.attribute) : element.value)
    const width = frame && document.querySelector(frame.selector)?.getBoundingClientRect().width
    return [
      ...few.map(([layer, least]) => (features[layer] ? `${layer} draws ${features[layer]} of at least ${least} features` : `${layer} is not drawn`)),
      ...(hidden && count(map, hidden.layer, hidden.filter) > 0 ? [`${hidden.layer} still draws what was hidden`] : []),
      ...(tiles && !map.areTilesLoaded() ? ['tiles are still loading'] : []),
      ...sourceLacks,
      ...(control && value !== control.value ? ['the timed control did not reach its requested value'] : []),
      ...(frame && (!Number.isFinite(width) || Math.abs(width - frame.width) > 1) ? ['the uncovered frame did not reach its requested width'] : []),
    ]
  }

  // Inside the window and on top there: a panel that is still sliding in, or that
  // lies under another one, cannot be read yet.
  const isReadable = (node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (!box.width || box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) return false
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return Boolean(top) && (top.contains(node) || node.parentElement.contains(top))
  }
  const unreadable = ({ text, within }) => {
    const left = new Set(text)
    for (const root of document.querySelectorAll(within)) {
      const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (left.size && nodes.nextNode()) {
        for (const wanted of left) {
          if (nodes.currentNode.data.includes(wanted) && isReadable(nodes.currentNode)) left.delete(wanted)
        }
      }
    }
    return [...left]
  }

  // Starts waiting for `condition`. The clock starts at `startedAt`, at begin(), or
  // at the next click: the event's own time stamp, so that a busy page cannot hide
  // the time a click spent in the queue.
  perf.arm = (condition, startedAt = null) => {
    let start = startedAt
    let drawnAt = null
    let readAt = null
    let features = {}
    let left = ['the map has not been idle']
    let unread = condition.text ?? []
    let observed = null
    const originalMap = currentMap()
    const camera = (map) => {
      const center = map.getCenter()
      return [center.lng, center.lat, map.getZoom(), map.getBearing(), map.getPitch()]
    }
    const originalCamera = condition.retainView ? camera(originalMap) : null
    const originalCanvas = condition.retainView ? originalMap.getCanvas() : null
    const originalSources = condition.sourceFeatures && Object.fromEntries(Object.keys(condition.sourceFeatures).map((id) => [id, originalMap.getStyle()?.sources?.[id]?.data?.features?.length ?? null]))
    const look = () => {
      const map = currentMap()
      features = featuresOf(map, condition)
      const left = lacking(map, condition, features)
      if (originalCamera && (map !== originalMap || map.getCanvas() !== originalCanvas || camera(map).some((v, i) => Math.abs(v - originalCamera[i]) > 1e-7))) {
        left.push('the workspace replaced its map or moved its camera')
      }
      if (!left.length && (condition.sourceFeatures || condition.frame || originalCamera)) {
        observed = {
          ...(condition.sourceFeatures && { sourceFeaturesBefore: originalSources, sourceFeatures: Object.fromEntries(Object.keys(condition.sourceFeatures).map((id) => [id, map.getStyle().sources[id].data.features.length])) }),
          ...(condition.frame && { frameWidth: document.querySelector(condition.frame.selector).getBoundingClientRect().width }),
          ...(originalCamera && { retainedMapAndCamera: true, retainedCanvas: true }),
        }
      }
      return left
    }
    const isRead = () => readAt !== null || !condition.text

    const { type = 'click', selector, key } = condition.startEvent ?? {}
    if (!['click', 'change', 'keydown'].includes(type)) throw new Error('unsupported timing start event: ' + type)
    const begin = (event) => {
      if (selector && !event.target?.closest?.(selector)) return
      if (key && event.key !== key) return
      start ??= event.timeStamp
      window.removeEventListener(type, begin, true)
    }
    perf.begin = () => { start = performance.now(); window.removeEventListener(type, begin, true) }
    if (start === null) {
      // Such a condition would hold at the first `idle` after the click, whatever the
      // click did. Tiles are different: they are always loaded until the map moves.
      if (!condition.tiles && !look().length && !(condition.text && unreadable(condition).length)) {
        throw new Error('what the measure waits for is there before it starts')
      }
      window.addEventListener(type, begin, true)
    }
    perf.status = () => (start === null ? ['the clock was not started'] : [
      ...(drawnAt === null ? left : []),
      ...(isRead() ? [] : unread.map((wanted) => `"${wanted}" cannot be read`)),
    ])
    perf.run = orLost(new Promise((resolve) => {
      const finish = () => {
        if (drawnAt === null || !isRead()) return
        window.removeEventListener(type, begin, true)
        resolve({ start, stop: Math.max(drawnAt, readAt ?? 0), drawnAt, readAt, features, ...(observed && { observed }) })
      }
      const check = (at) => {
        if (start === null || at < start) return
        left = look()
        if (left.length) return
        drawnAt = at
        onIdle.delete(check)
        finish()
      }
      if (condition.finishAt === 'frame') {
        // Dock geometry is a layout change, not a new map source; the full-viewport
        // canvas may not redraw. Require two consecutive animation frames at target.
        let matches = 0
        const frame = () => {
          if (start === null) return requestAnimationFrame(frame)
          left = look()
          matches = left.length ? 0 : matches + 1
          if (matches < 2) return requestAnimationFrame(frame)
          drawnAt = performance.now()
          finish()
        }
        requestAnimationFrame(frame)
      } else onIdle.add(check)
      const read = () => {
        if (start !== null) unread = unreadable(condition)
        if (start === null || unread.length) return requestAnimationFrame(read)
        readAt = performance.now()
        finish()
      }
      if (condition.text) requestAnimationFrame(read)
    }))
    // Whoever waits for it gets the error; an uncaught one would be reported a second time.
    perf.run.catch(() => {})
  }
  perf.arm(ready, 0)

  perf.times = () => ({
    constructed: performance.getEntriesByName('perf:map-construct').at(-1).startTime,
    loaded: loadedAt.get(currentMap()),
  })
  perf.size = () => {
    const { sources, layers } = currentMap().getStyle()
    return { sources: Object.keys(sources).length, layers: layers.length }
  }

  // Resolves once the map has drawn nothing for `ms`. Late answers of the server
  // redraw it, and an action measured among them would be charged for them.
  perf.quiet = (ms) => orLost(new Promise((resolve) => {
    const map = currentMap()
    let timer
    const wait = () => { clearTimeout(timer); timer = setTimeout(done, ms) }
    const done = () => { map.off('render', wait); resolve() }
    map.on('render', wait)
    wait()
  }))

  // The place nearest the middle of the window where a click reaches the map and
  // not a panel over it. Found on the page, so that no driver has to know it.
  perf.freePoint = (margin) => {
    const canvas = currentMap().getCanvas()
    const reaches = (x, y) => document.elementFromPoint(x, y) === canvas
    const points = []
    for (let x = margin; x <= innerWidth - margin; x += 20) {
      for (let y = margin; y <= innerHeight - margin; y += 20) points.push({ x, y, far: Math.hypot(x - innerWidth / 2, y - innerHeight / 2) })
    }
    const free = points.sort((a, b) => a.far - b.far).find(({ x, y }) =>
      [-margin, 0, margin].every((dx) => [-margin, 0, margin].every((dy) => reaches(x + dx, y + dy))))
    if (!free) throw new Error('no part of the map is free to click')
    return { x: free.x, y: free.y }
  }

  perf.canvasSize = () => {
    const { width, height } = currentMap().getCanvas()
    return `${width} × ${height}`
  }

  perf.fit = (bounds) => { currentMap().fitBounds(bounds, { duration: 0, essential: true }) }

  // Shows `center` at `point` of the window, without a camera flight.
  perf.show = (center, zoom, point) => {
    const map = currentMap()
    const box = map.getContainer().getBoundingClientRect()
    const offset = point ? [point.x - box.left - box.width / 2, point.y - box.top - box.height / 2] : [0, 0]
    map.easeTo({ center, zoom, offset, duration: 0, essential: true })
  }

  perf.pinsAt = ({ x, y }, layers) => {
    const map = currentMap()
    const box = map.getContainer().getBoundingClientRect()
    return map.queryRenderedFeatures([x - box.left, y - box.top], { layers: layers.filter((layer) => map.getLayer(layer)) }).map((pin) => pin.layer.id)
  }

  // Runs the camera path. Returns the time from each frame the map drew to the next, and
  // the number of animation frames the browser gave it, of which a map can leave some out.
  perf.travel = (legs) => orLost((async () => {
    const map = currentMap()
    const drawn = [performance.now()]
    let animationFrames = 0
    let on = true
    const draw = () => { drawn.push(performance.now()) }
    const tick = () => { if (on) { animationFrames += 1; requestAnimationFrame(tick) } }
    map.on('render', draw)
    requestAnimationFrame(tick)
    for (const leg of legs) {
      await new Promise((resolve) => {
        map.once('moveend', resolve)
        map.easeTo({ ...leg, easing: (t) => t, essential: true })
      })
    }
    on = false
    map.off('render', draw)
    return { intervals: drawn.slice(1).map((at, i) => at - drawn[i]), animationFrames }
  })())

  const isBlank = (canvas) => {
    const { width, height } = canvas
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    const pixels = new Uint32Array(width * height)
    const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer))
    gl.bindFramebuffer(gl.FRAMEBUFFER, bound)
    return pixels.every((pixel) => pixel === pixels[0])
  }

  // Fails unless something is on the map while it moves: a map that draws nothing is the
  // fastest of all. Not part of travel(), because reading pixels holds up the drawing.
  perf.watch = (leg) => orLost(new Promise((resolve, reject) => {
    const map = currentMap()
    let frames = 0
    const look = () => {
      frames += 1
      // What a page switches off for a movement can still be in the first one.
      if (frames < 2) return
      map.off('render', look)
      try {
        if (isBlank(map.getCanvas())) throw new Error('the map shows nothing while it moves')
        resolve()
      } catch (error) { reject(error) }
    }
    map.on('render', look)
    map.once('moveend', () => reject(new Error('the map drew no second frame while it moved')))
    map.easeTo({ ...leg, essential: true })
  }))
}
