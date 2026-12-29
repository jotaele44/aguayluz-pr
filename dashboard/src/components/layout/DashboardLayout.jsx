import { Suspense, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import PageFallback from './PageFallback'
import StatsBar from '@/components/StatsBar'
import AiQueryPanel from '@/components/AiQueryPanel'
import WorkspaceHost from '@/components/gis-workspace/host/WorkspaceHost'
import { setHeaderSlot } from '@/components/gis-workspace/shell'
import { Toaster } from '@/components/ui/toaster'
import { SIDEBAR_ID, SidebarProvider, useSidebar } from '@/contexts/SidebarContext'
import { PanelLeft } from 'lucide-react'
import brandMark from "@/assets/icon-64.png?inline";
import HomeBrand from "./HomeBrand.js"
import { pageFont } from '@/lib/page-font'
import { scrollRegion } from '@/lib/scrollRegion';

function Inner({ workspace }) {
  // `covered`: the full-screen mobile overlay is open. Nothing behind it may take focus;
  // what floats above the page (assistant, messages) would lie on it, so it is hidden too.
  const { open, mobile, covered, instant, toggle, onMap, mapOnly } = useSidebar()

  const { pathname } = useLocation()
  // The floating panel pushes the page over while it is open on a wide screen. On the map it lies
  // over the page instead (GUI standard section 4.2), and index.css moves what it would cover.
  const paddingLeft = open && !mobile && !onMap ? 'calc(var(--fd-layout-sidebar-panel) + 0.75rem)' : 0

  // The map view is mounted at the first visit and kept from then on (WorkspaceHost). It is the
  // fixed backdrop of the whole window on /map, and this chrome floats over it; every other page
  // keeps the usual scrolling layout.
  const [visited, setVisited] = useState(onMap)
  if (onMap && !visited) setVisited(true)

  return (
    <div
      className="ayl-shell flex h-screen bg-slate-950 text-slate-200 overflow-hidden"
      data-map-backdrop={onMap ? 'true' : undefined}
      data-map-only={mapOnly ? 'true' : undefined}
      data-sidebar-open={open ? 'true' : undefined}
    >
      <Sidebar />

      <div
        inert={covered}
        className="ayl-page flex flex-col flex-1 min-w-0"
        data-instant={instant ? 'true' : undefined}
        style={{ paddingLeft }}
      >
        <header className="ayl-chrome ayl-header flex items-center gap-3 px-3 py-2 border-b border-slate-800 bg-slate-900/80 shrink-0">
          <div className="ayl-brand flex shrink-0 items-center gap-3">
            <button
              type="button"
              data-sidebar-toggle
              onClick={toggle}
              aria-label={open ? 'Close navigation' : 'Open navigation'}
              aria-expanded={open}
              aria-controls={SIDEBAR_ID}
              aria-keyshortcuts="Control+Backslash Meta+Backslash"
              className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <PanelLeft className="h-5 w-5" />
            </button>
            <HomeBrand brandMark={brandMark} />
          </div>
          {/* The workspace draws its own controls in here (gis-workspace/shell.js). */}
          {onMap && <div ref={setHeaderSlot} data-testid="gw-header" className="ayl-header-slot flex-1 min-w-0" />}
        </header>

        <section className="ayl-chrome ayl-strip shrink-0" aria-label="System status summary">
          <StatsBar />
        </section>
        <main {...scrollRegion()} data-display={pageFont(pathname)} className={`flex-1 min-h-0 ${onMap ? 'overflow-hidden' : 'overflow-auto'}`}>
          <Suspense fallback={<PageFallback />}>
            <Outlet />
          </Suspense>
          {workspace && visited && <WorkspaceHost page={workspace} active={onMap} />}
        </main>
      </div>
      <AiQueryPanel covered={covered} />
      <div inert={covered} className={covered ? 'invisible' : undefined}><Toaster /></div>
    </div>
  )
}

/** `workspace`: the lazy page of the map view. It is not a route element, because it outlives its route. */
export default function DashboardLayout({ workspace }) {
  return (
    <SidebarProvider>
      <Inner workspace={workspace} />
    </SidebarProvider>
  )
}
