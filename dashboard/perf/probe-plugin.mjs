// The measurement patch: the one difference between a measured build and the
// build that ships. Both builds of a comparison get this same file and its hash
// goes into the results, so it cannot favour either side.
//
// Application code that imports `maplibre-gl` gets a wrapper whose Map marks the
// moment its construction starts and leaves the instance on `window.__perf.maps`,
// where the harness can listen to it. No source file of a measured tree changes.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const PACKAGE = 'maplibre-gl'
// The leading NUL keeps other plugins from treating the id as a file.
const WRAPPER = '\0perf-maplibre-gl'

export const CONSTRUCT_MARK = 'perf:map-construct'

// A local export wins over the same name in `export *`. The package publishes the
// class under two names, so both are replaced.
const WRAPPER_SOURCE = `
import { Map as PackageMap } from '${PACKAGE}'
export * from '${PACKAGE}'
class ProbedMap extends PackageMap {
  constructor(...args) {
    performance.mark('${CONSTRUCT_MARK}')
    super(...args)
    window.__perf ??= {}
    window.__perf.maps ??= []
    window.__perf.maps.push(this)
  }
}
export { ProbedMap as Map, ProbedMap as MapLibreMap }
`

const isPackageCode = (importer) => /[\\/]node_modules[\\/]/.test(importer)

export function probePlugin() {
  return {
    name: 'perf-probe',
    enforce: 'pre',
    // Only the bare package name: the worker (`maplibre-gl/dist/…?worker&url`) and
    // the style sheet keep resolving as they do in the shipped build.
    resolveId(source, importer) {
      if (source !== PACKAGE || !importer) return undefined
      if (importer === WRAPPER || isPackageCode(importer)) return undefined
      return WRAPPER
    },
    load(id) {
      return id === WRAPPER ? WRAPPER_SOURCE : undefined
    },
  }
}

export const probeHash = () => createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')
