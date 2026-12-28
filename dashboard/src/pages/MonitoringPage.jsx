import ErrorBoundary from '@/components/ErrorBoundary'
import PageHeader from '@/components/common/PageHeader'
import MonitoringBoard from '@/components/monitoring/MonitoringBoard'

export default function MonitoringPage() {
  return (
    <div className="flex flex-col h-full min-h-0">
      <PageHeader
        title="Live monitoring"
        subtitle="One tab for each kind of stream: water, rain, power and incidents. Observed values only, with their source and age."
      />
      <ErrorBoundary label="Live monitoring">
        <MonitoringBoard />
      </ErrorBoundary>
    </div>
  )
}
