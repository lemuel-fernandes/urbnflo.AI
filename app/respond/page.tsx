import { ServiceDashboard } from '@/components/dashboard/service-dashboard'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — Emergency Response' }

export default async function RespondPage() {
  const { session } = await requireRole('service-staff', 'admin')
  return <ServiceDashboard userName={session.user.name} />
}
