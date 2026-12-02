import { DigitalTwinDashboard } from '@/components/dashboard/digital-twin'
import { optionalSession } from '@/lib/roles'
import type { Role } from '@/lib/types'

export const metadata = { title: 'UrbanFlow AI: Bengaluru Digital Twin' }

export default async function TwinPage() {
  const session = await optionalSession()
  const role = session?.user ? ((session.user.role ?? 'public-user') as Role) : null
  return <DigitalTwinDashboard userName={session?.user.name} role={role} />
}
