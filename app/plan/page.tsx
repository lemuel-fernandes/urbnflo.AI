import { PublicDashboard } from '@/components/dashboard/public-dashboard'
import { requireSession } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — Plan a Route' }

export default async function PlanPage() {
  const session = await requireSession()
  return <PublicDashboard userName={session.user.name} />
}
