import { AuditLogView } from '@/components/dashboard/audit-log'
import { requireRole } from '@/lib/roles'

export const metadata = { title: 'UrbanFlow AI — System Audit' }

export default async function AdminAuditPage() {
  const { session } = await requireRole('admin')
  return <AuditLogView userName={session.user.name} />
}
