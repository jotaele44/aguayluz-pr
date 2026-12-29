// The spatial tools, in the order of their buttons. `runsOn` says where the answer is worked out: in this browser, or
// by this application's own server. No tool asks an outside service.
import { CLASSES } from './classes.js'

const tool = (id, runsOn, more) => ({ id, titleKey: `tool.${id}`, runsOn, ...more })

export const TOOLS = [
  tool('measure', 'browser'),
  tool('area', 'browser'),
  tool('buffer', 'browser'),
  tool('nearest', 'browser'),
  tool('identify', 'server'),
  tool('query', 'server'),
  // The classes tell a recorded link from one that only joins an asset to the nearest one.
  tool('trace', 'server', { classes: CLASSES.trace_links }),
  tool('scenario', 'server'),
  // While this tool is open a click picks the watershed under it, through a fill that nothing else uses.
  tool('watershed', 'server', { layerId: 'watersheds', pickLayer: 'watersheds-hit' }),
]
