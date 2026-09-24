import { PublicLiveConditions } from '@/components/dashboard/live-conditions'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — Live Conditions' }

export default async function PlanLivePage() {
  const { session } = await requireRole('public-user', 'admin', 'traffic-operator', 'service-staff')
  return <PublicLiveConditions userName={session.user.name} />
}
