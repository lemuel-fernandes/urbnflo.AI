import { OperatorDashboard } from '@/components/dashboard/operator-dashboard'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — Traffic Operations' }

export default async function TrafficPage() {
  const { session } = await requireRole('traffic-operator')
  return <OperatorDashboard userName={session.user.name} />
}
