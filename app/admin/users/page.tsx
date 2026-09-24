import { UserAccessManager } from '@/components/dashboard/user-access'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — User Access' }

export default async function AdminUsersPage() {
  const { session } = await requireRole('admin')
  return <UserAccessManager userName={session.user.name} currentUserId={session.user.id} />
}
