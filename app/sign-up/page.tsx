import { redirect } from 'next/navigation'
import { AuthForm } from '@/components/auth-form'
import { optionalSession } from '@/lib/roles'

export default async function SignUpPage() {
  const session = await optionalSession()
  if (session?.user) redirect('/')
  return <AuthForm mode="sign-up" />
}
