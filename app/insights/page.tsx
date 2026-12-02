import { InsightsDashboard } from '@/components/dashboard/insights-dashboard'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI: AI Insights' }

export default async function InsightsPage() {
  const { session, role } = await requireRole('admin', 'traffic-operator', 'service-staff')
  return <InsightsDashboard userName={session.user.name} role={role} />
}
