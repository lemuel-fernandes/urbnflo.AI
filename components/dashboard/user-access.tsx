'use client'

import { useCallback, useEffect, useState } from 'react'
import { Users } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard/shell'
import { Notice, PageIntro, StatusBadge } from '@/components/dashboard/ui'
import type { Role } from '@/lib/types'

type UserRow = {
  id: string
  name: string
  email: string
  role: string
  createdAt: string
  sessions: number
}

const ROLES: Role[] = ['admin', 'traffic-operator', 'service-staff', 'public-user']

export function UserAccessManager({ userName, currentUserId }: { userName: string; currentUserId: string }) {
  const [users, setUsers] = useState<UserRow[]>([])
  const [byRole, setByRole] = useState<Record<string, number> | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/users', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Could not load users.')
        return
      }
      setUsers(data.users ?? [])
      setByRole(data.byRole ?? null)
      setError('')
    } catch {
      setError('Network error while loading users.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function changeRole(id: string, role: string) {
    setNotice('')
    setError('')
    try {
      const response = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, role }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Could not change the role.')
        return
      }
      setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, role: data.user.role } : u)))
      setNotice(`${data.user.name} is now ${data.user.role}.`)
      void load()
    } catch {
      setError('Network error while changing the role.')
    }
  }

  return (
    <DashboardShell role="admin" userName={userName}>
      <PageIntro
        title="User access"
        description="Assign workspace roles. Changes take effect on the user's next page load."
        action="Refresh"
        onAction={() => void load()}
        actionPending={loading}
      />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {ROLES.map((role) => (
          <div key={role} className="rounded-xl border border-border bg-card p-4">
            <div className="text-xs capitalize text-foreground/45">{role.replace('-', ' ')}s</div>
            <div className="mt-3 text-2xl font-semibold">{byRole?.[role] ?? '—'}</div>
            <div className="mt-1 text-[10px] text-foreground/35">Assigned accounts</div>
          </div>
        ))}
      </div>

      <section className="mt-5 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Users size={15} className="text-brand" /> Accounts
          </h2>
          <span className="text-[10px] text-foreground/35">{users.length} total</span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-foreground/30">
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Email</th>
                <th className="px-3 py-2 font-medium">Role</th>
                <th className="px-3 py-2 font-medium">Sessions</th>
                <th className="px-3 py-2 font-medium">Joined</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-t border-border">
                  <td className="px-3 py-2.5">
                    {user.name}
                    {user.id === currentUserId && <span className="ml-2 text-[10px] text-brand">(you)</span>}
                  </td>
                  <td className="px-3 py-2.5 text-foreground/50">{user.email}</td>
                  <td className="px-3 py-2.5">
                    {user.id === currentUserId ? (
                      <StatusBadge value={user.role} />
                    ) : (
                      <select
                        value={user.role}
                        onChange={(e) => void changeRole(user.id, e.target.value)}
                        className="rounded-md border border-border bg-foreground/3 px-2 py-1.5 text-[11px] text-foreground outline-none focus:border-brand"
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role.replace('-', ' ')}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-foreground/50">{user.sessions}</td>
                  <td className="px-3 py-2.5 text-foreground/50">{formatDate(user.createdAt)}</td>
                </tr>
              ))}
              {users.length === 0 && !loading && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-foreground/40">
                    No users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </DashboardShell>
  )
}

function formatDate(value: string) {
  try {
    return new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
  } catch {
    return '—'
  }
}
