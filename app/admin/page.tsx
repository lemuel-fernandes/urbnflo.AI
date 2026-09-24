import { AdminDashboard } from '@/components/dashboard/admin-dashboard'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — Admin' }

export default async function AdminPage() {
  const { session } = await requireRole('admin')
  return <AdminDashboard userName={session.user.name} />
}
