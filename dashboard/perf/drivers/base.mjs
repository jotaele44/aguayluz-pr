// Today's interface: the map page with its Layers card, and the monitoring page with
// a map of its own.
//
// A driver holds routes, control names and layer ids and nothing else. Waiting,
// counting and timing are in ../scenarios.mjs, the same for every driver.

// The card writes a count after some names ("Alerts 4499"), and other controls of the
// page start with the same words, so the name is matched as a whole.
const layerButton = (page, name) => page.getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) })

// A control's count shows that its data has arrived; before that a click would time
// the download as well, on some runs and not on others.
const withData = (name) => async ({ page }) => {
  await page.getByRole('button', { name: new RegExp(`^${name} [1-9]\\d*$`) }).waitFor()
}

const switchesOn = (name, layer, prepare) => ({
  prepare,
  start: ({ page }) => layerButton(page, name).click(),
  stop: () => ({ drawn: [layer] }),
})

export default {
  name: 'base',
  // `drawn` are the layers a page shows when nobody has touched it.
  routes: {
    map: { path: '/map', drawn: ['muni-fill', 'clusters', 'events-dot'] },
    water: { path: '/monitoring', drawn: ['aquifers-fill', 'waterbodies-fill', 'wells', 'springs', 'dams'] },
  },
  measures: {
    'layer_activation.barrios': switchesOn('Barrios', 'barrios-line'),
    'layer_activation.gauges': switchesOn('River gauges', 'gauges-dot', withData('River gauges')),
    'layer_activation.alerts': switchesOn('Alerts', 'alerts-dot', withData('Alerts')),
    raster_tiles: {
      start: ({ jump }) => jump(),
      stop: () => ({ tiles: true }),
    },
    selection: {
      prepare: ({ pointAtAsset }) => pointAtAsset(['assets-dot', 'events-dot', 'alerts-dot', 'gauges-dot']),
      start: ({ click }) => click(),
      stop: ({ asset }) => ({ drawn: ['selected-ring'], text: [asset.asset_name, asset.asset_id], within: '[role="dialog"]' }),
    },
    filter: {
      prepare: ({ showAsset }) => showAsset(12),
      start: ({ page }) => layerButton(page, 'Water').click(),
      stop: () => ({ drawn: ['assets-dot'], hidden: { layer: 'assets-dot', filter: ['==', ['get', 'asset_type'], 'water'] } }),
      // The same button shows them again.
      undo: ({ page }) => layerButton(page, 'Water').click(),
    },
    large_vector_layer: {
      // This page's map is small and leaves out the eastern islands, which have a part
      // of the layer of their own.
      prepare: ({ showWholeIsland }) => showWholeIsland(),
      start: ({ page }) => page.getByRole('checkbox', { name: 'Stream reaches and canals' }).click(),
      // The page adds one layer for each part of the island the server names.
      stop: async ({ base }) => {
        const { tiles } = await (await fetch(`${base}/hydro/stream-tiles`)).json()
        return { drawn: tiles.map((tile) => `streams-${tile}`) }
      },
    },
  },
}
