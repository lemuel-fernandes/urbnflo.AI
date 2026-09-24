import { IncidentBoard } from '@/components/dashboard/incident-board'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — Incident Board' }

export default async function RespondIncidentsPage() {
  const { session } = await requireRole('service-staff', 'admin')
  return <IncidentBoard userName={session.user.name} />
}
