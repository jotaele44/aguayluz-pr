import { Outlet, useMatch } from 'react-router-dom'
import Sidebar from './Sidebar'
import StatsBar from '@/components/StatsBar'
import AiQueryPanel from '@/components/AiQueryPanel'
import { Toaster } from '@/components/ui/toaster'
import { SidebarProvider, useSidebar } from '@/contexts/SidebarContext'
import { PanelLeft } from 'lucide-react'
import brandMark from "@/assets/icon-64.png?inline";
import { scrollRegion } from '@/lib/scrollRegion';

function Inner() {
  // `covered`: the full-screen mobile overlay is open. Nothing behind it may take focus;
  // what floats above the page (assistant, messages) would lie on it, so it is hidden too.
  const { open, mobile, covered, instant, toggle } = useSidebar()

  // The floating panel pushes the page over while it is open on a wide screen.
  const paddingLeft = open && !mobile ? 'calc(var(--fd-layout-sidebar-panel) + 0.75rem)' : 0
  // On /map the map is a fixed full-window backdrop (MapPage) and this chrome
  // floats over it; every other page keeps the usual scrolling layout.
  const mapBackdrop = Boolean(useMatch('/map'))

  return (
    <div
      className="ayl-shell flex h-screen bg-slate-950 text-slate-200 overflow-hidden"
      data-map-backdrop={mapBackdrop ? 'true' : undefined}
    >
      <Sidebar />

      <div
        inert={covered}
        className="ayl-page flex flex-col flex-1 min-w-0"
        data-instant={instant ? 'true' : undefined}
        style={{ paddingLeft }}
      >
        <div className="ayl-chrome flex items-center gap-3 px-3 py-2 border-b border-slate-800 bg-slate-900/80 shrink-0 z-20">
          <button
            type="button"
            data-sidebar-toggle
            onClick={toggle}
            aria-label={open ? 'Close navigation' : 'Open navigation'}
            aria-expanded={open}
            aria-keyshortcuts="Control+Backslash Meta+Backslash"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <PanelLeft className="h-5 w-5" />
          </button>
          <img src={brandMark} alt="" aria-hidden="true" className="h-6 w-6 rounded-md" />
          <span className="text-sm font-semibold text-slate-100">AguaYLuz-PR</span>
        </div>

        <div className="ayl-chrome shrink-0">
          <StatsBar />
        </div>
        <main {...scrollRegion()} className={`flex-1 min-h-0 ${mapBackdrop ? 'overflow-hidden' : 'overflow-auto'}`}>
          <Outlet />
        </main>
      </div>
      <AiQueryPanel covered={covered} />
      <div inert={covered} className={covered ? 'invisible' : undefined}><Toaster /></div>
    </div>
  )
}

export default function DashboardLayout() {
  return (
    <SidebarProvider>
      <Inner />
    </SidebarProvider>
  )
}
