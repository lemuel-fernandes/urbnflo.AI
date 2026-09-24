import { JunctionControls } from '@/components/dashboard/junction-controls'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — Junction Controls' }

export default async function TrafficJunctionsPage() {
  const { session } = await requireRole('traffic-operator')
  return <JunctionControls userName={session.user.name} />
}
