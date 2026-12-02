import { redirect } from 'next/navigation'
import { homeForRole, optionalSession } from '@/lib/roles'

export default async function Page() {
  const session = await optionalSession()
  if (!session?.user) redirect('/sign-in')
  redirect(homeForRole(session.user.role))
}
