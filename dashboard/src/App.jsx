import { lazy, Suspense } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom'
import DashboardLayout from './components/layout/DashboardLayout'
import PageFallback from './components/layout/PageFallback'
import ScrollToTop from './components/ScrollToTop'

const IONOSPHERE_PREVIEW = import.meta.env.VITE_IONOSPHERE_PREVIEW === '1'
const IonospherePage = lazy(() => import('./pages/IonospherePage'))

const OFFLINE = import.meta.env.VITE_OFFLINE === '1'
const Router = OFFLINE ? HashRouter : BrowserRouter

// Routes are code-split so the initial bundle stays small (MapLibre and Recharts
// are the heavy chunks, pulled only when their route is visited). The offline
// single-file export inlines these async chunks back into one index.html.
const OverviewPage = lazy(() => import('./pages/OverviewPage'))
const MapPage = lazy(() => import('./pages/MapPage'))
const DroughtPage = lazy(() => import('./pages/DroughtPage'))
const AssetsPage = lazy(() => import('./pages/AssetsPage'))
const AlertsPage = lazy(() => import('./pages/AlertsPage'))
const AlertDetailPage = lazy(() => import('./pages/AlertDetailPage'))
const SystemPage = lazy(() => import('./pages/SystemPage'))
const SourceIntelligencePage = lazy(() => import('./pages/SourceIntelligencePage'))
const OutagesPage = lazy(() => import('./pages/OutagesPage'))
const GridStatusPage = lazy(() => import('./pages/GridStatusPage'))
const MonitoringPage = lazy(() => import('./pages/MonitoringPage'))
const CaveKarstPage = lazy(() => import('./pages/CaveKarstPage'))
const RegulatoryPage = lazy(() => import('./pages/RegulatoryPage'))
const RegulatoryReviewPage = lazy(() => import('./pages/RegulatoryReviewPage'))
const EnvironmentalExposurePage = lazy(() => import('./pages/EnvironmentalExposurePage'))
const HydrometPage = lazy(() => import('./pages/HydrometPage'))
const HydroIntelligencePage = lazy(() => import('./pages/HydroIntelligencePage'))
const ElectricityPage = lazy(() => import('./pages/ElectricityPage'))
const AquiferBandsPage = lazy(() => import('./pages/AquiferBandsPage'))
const WaterUsePage = lazy(() => import('./pages/WaterUsePage'))
const HydroInventoryPage = lazy(() => import('./pages/HydroInventoryPage'))
const PrIomPage = lazy(() => import('./pages/PrIomPage'))
const ReviewPage = lazy(() => import('./pages/ReviewPage'))
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'))
const LiveLogsPage = lazy(() => import('./pages/LiveLogsPage'))
const WaterDisruption = lazy(() => import('./pages/WaterDisruption'))
const SectorDetailPage = lazy(() => import('./pages/SectorDetailPage'))
const EventDetailPage = lazy(() => import('./pages/EventDetailPage'))
const MunicipioDetailPage = lazy(() => import('./pages/MunicipioDetailPage'))
const PageNotFound = lazy(() => import('./lib/PageNotFound'))

function App() {
  return (
    <QueryClientProvider client={queryClientInstance}>
      {/* Search boxes on several pages take their value from the URL. By default
          the router commits a new location inside React.startTransition, so a key
          pressed before that commit lands on the old value and earlier characters
          are lost. useTransitions={false} commits each navigation synchronously. */}
      <Router useTransitions={false}>
        <ScrollToTop />
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route element={<DashboardLayout workspace={MapPage} />}>
              <Route path="/" element={<OverviewPage />} />
              {/* The layout keeps the map view mounted, so its route has nothing left to draw. */}
              <Route path="/map" element={null} />
              <Route path="/drought" element={<DroughtPage />} />
              <Route path="/assets" element={<AssetsPage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/alerts/:id" element={<AlertDetailPage />} />
              <Route path="/outages" element={<OutagesPage />} />
              <Route path="/grid-status" element={<GridStatusPage />} />
              <Route path="/monitoring" element={<MonitoringPage />} />
              <Route path="/cave-karst" element={<CaveKarstPage />} />
              <Route path="/regulatory" element={<RegulatoryPage />} />
              <Route path="/regulatory/review" element={<RegulatoryReviewPage />} />
              <Route path="/environmental-exposure" element={<EnvironmentalExposurePage />} />
              <Route path="/hydromet" element={<HydrometPage />} />
              <Route path="/hydro-intelligence" element={<HydroIntelligencePage />} />
              <Route path="/electricity" element={<ElectricityPage />} />
              {IONOSPHERE_PREVIEW && <Route path="/ionosphere" element={<IonospherePage />} />}
              <Route path="/aquifer-bands" element={<AquiferBandsPage />} />
              <Route path="/water-use" element={<WaterUsePage />} />
              <Route path="/hydro-inventory" element={<HydroInventoryPage />} />
              <Route path="/pr-iom" element={<PrIomPage />} />
              <Route path="/review" element={<ReviewPage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/logs" element={<LiveLogsPage />} />
              <Route path="/system" element={<SystemPage />} />
              <Route path="/source-intelligence" element={<SourceIntelligencePage />} />
              <Route path="/water-disruption" element={<WaterDisruption />} />
              <Route path="/sector/:sector" element={<SectorDetailPage />} />
              <Route path="/events/:id" element={<EventDetailPage />} />
              <Route path="/municipios/:name" element={<MunicipioDetailPage />} />
              <Route path="*" element={<PageNotFound />} />
            </Route>
          </Routes>
        </Suspense>
      </Router>
    </QueryClientProvider>
  )
}

export default App
