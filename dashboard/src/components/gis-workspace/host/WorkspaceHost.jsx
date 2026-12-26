// Keeps the map view alive. It is mounted at the first visit to /map and stays mounted behind
// every other page, so that the map, its layers and its camera are the same on return.
//
// Pattern from skywatcher-pr `frontend/src/map/SharedMap.jsx` (MIT, same owner). Two versions
// differ: React 19 sets `inert` from a boolean and drops the empty string that React 18 needed,
// and maplibre-gl 6 is installed here where that file runs on 5.
//
// While another page is shown the host is hidden and inert, never `display: none`: a map without
// a box falls back to 400 × 300 and starts again when it returns (index.css, "Full-window map").
// For the same reason whatever loads late inside the page needs a Suspense of its own: the one
// here hides the whole page with `display: none` while it waits.
import { memo, Suspense, useLayoutEffect, useRef } from 'react'
import ErrorBoundary from '@/components/ErrorBoundary'
import PageFallback from '@/components/layout/PageFallback'
import { useWorkspaceMessages } from '../messages'

function Unavailable({ error, onRetry }) {
  const { t } = useWorkspaceMessages()
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-slate-300">
      <p>{t('map.unavailable', { reason: String(error?.message ?? error) })}</p>
      <button type="button" onClick={onRetry} className="min-h-11 rounded-lg border border-slate-600 px-4 text-slate-200 hover:bg-slate-800">
        {t('status.retry')}
      </button>
    </div>
  )
}

// The dashboard's own boundary, which also reports the error, with a text in both languages.
class WorkspaceBoundary extends ErrorBoundary {
  retry = () => {
    this.retried = this.state.error
    this.setState({ error: null })
  }

  componentDidCatch(error, info) {
    super.componentDidCatch(error, info)
    // The very same error again: the code of the map did not arrive. React keeps that answer for as
    // long as the page lives, so only loading the page once more asks for the code again.
    if (error === this.retried) window.location.reload()
  }

  render() {
    if (!this.state.error) return this.props.children
    return <Unavailable error={this.state.error} onRetry={this.retry} />
  }
}

/** `page`: the lazy page to keep. `active`: /map is the page being shown; the page gets it too. */
function WorkspaceHost({ page: Page, active }) {
  const { t } = useWorkspaceMessages()
  const hostRef = useRef(null)

  // The host spans the whole window, because the map does. What floats over the map is placed in
  // the box of <main>, which starts below the header and the summary strip; the strip can grow.
  useLayoutEffect(() => {
    if (!active) return undefined
    const host = hostRef.current
    const main = host.parentElement
    const place = () => host.style.setProperty('--gw-top', `${Math.max(0, main.getBoundingClientRect().top)}px`)
    place()
    window.addEventListener('resize', place)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    observer?.observe(main)
    return () => {
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [active])

  return (
    <section
      ref={hostRef}
      className="gw-host"
      data-testid="gw-host"
      data-active={active ? 'true' : 'false'}
      aria-label={t('map.region')}
      inert={!active}
    >
      <h1 className="sr-only">{t('map.heading')}</h1>
      <WorkspaceBoundary label="Map workspace">
        <Suspense fallback={<PageFallback />}>
          <Page active={active} />
        </Suspense>
      </WorkspaceBoundary>
    </section>
  )
}

// The navigation panel and the header change around the map all the time. None of that is a reason to draw it again.
export default memo(WorkspaceHost)
