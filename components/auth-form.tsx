'use client'

import { FormEvent, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ShieldCheck, TrafficCone, BarChart3, Globe2, Zap } from 'lucide-react'
import { authClient } from '@/lib/auth-client'

const roles = [
  { id: 'admin', label: 'Admin', description: 'Full command access', icon: ShieldCheck },
  { id: 'traffic-operator', label: 'Traffic Operator', description: 'Live network operations', icon: TrafficCone },
  { id: 'service-staff', label: 'Service Staff', description: 'Emergency routes and incident reports', icon: TrafficCone },
  { id: 'public-user', label: 'Public User', description: 'Public traffic view', icon: Globe2 },
]

export function AuthForm({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const router = useRouter()
  const [role, setRole] = useState('public-user')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setPending(true)
    const result = mode === 'sign-in'
      ? await authClient.signIn.email({ email, password })
      : await authClient.signUp.email({ email, password, name: name || 'UrbanFlow User' })
    setPending(false)
    if (result.error) {
      setError('We could not authenticate with those details. Please check your credentials and try again.')
      return
    }
    router.push('/')
    router.refresh()
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#090d12] px-4 py-8 text-[#ecf2f7]">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-white/[.08] bg-[#0e141b] shadow-2xl lg:grid-cols-[.92fr_1.08fr]">
        <section className="hidden flex-col justify-between bg-[#101c20] p-10 lg:flex">
          <div><div className="flex items-center gap-3"><div className="grid size-10 place-items-center rounded-xl bg-[#42d6a0]/15 text-[#42d6a0]"><Zap size={19} fill="currentColor" /></div><div className="text-lg font-semibold">UrbanFlow <span className="text-[#42d6a0]">AI</span></div></div><p className="mt-16 max-w-sm text-4xl font-semibold leading-tight tracking-tight">The city moves better when intelligence moves first.</p><p className="mt-5 max-w-sm text-sm leading-6 text-white/45">Bangalore&apos;s operational command center for live traffic, predictive congestion, and safer roads.</p></div>
          <div className="text-xs text-white/30">Secure access for Bangalore urban mobility teams</div>
        </section>
        <section className="p-6 sm:p-10"><div className="mx-auto max-w-md"><div className="lg:hidden"><div className="flex items-center gap-3 text-lg font-semibold"> <div className="grid size-9 place-items-center rounded-xl bg-[#42d6a0]/15 text-[#42d6a0]"><Zap size={18} fill="currentColor" /></div>UrbanFlow <span className="text-[#42d6a0]">AI</span></div></div><div className="mt-8 lg:mt-0"><p className="text-xs uppercase tracking-[.18em] text-[#42d6a0]">Bangalore command</p><h1 className="mt-3 text-3xl font-semibold tracking-tight">{mode === 'sign-in' ? 'Welcome back' : 'Create your access'}</h1><p className="mt-2 text-sm text-white/45">{mode === 'sign-in' ? 'Sign in to your UrbanFlow workspace.' : 'Start with a secure public account. Elevated roles are assigned by administrators.'}</p></div>
          <form onSubmit={submit} className="mt-8 flex flex-col gap-4">{mode === 'sign-up' && <label className="flex flex-col gap-2 text-xs text-white/55">Your name<input value={name} onChange={(e) => setName(e.target.value)} required className="rounded-xl border border-white/[.1] bg-white/[.03] px-3 py-3 text-sm text-white outline-none focus:border-[#42d6a0]" placeholder="Aarav Kumar" /></label>}<label className="flex flex-col gap-2 text-xs text-white/55">Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="rounded-xl border border-white/[.1] bg-white/[.03] px-3 py-3 text-sm text-white outline-none focus:border-[#42d6a0]" placeholder="you@city.gov.in" /></label><label className="flex flex-col gap-2 text-xs text-white/55">Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required className="rounded-xl border border-white/[.1] bg-white/[.03] px-3 py-3 text-sm text-white outline-none focus:border-[#42d6a0]" placeholder="At least 8 characters" /></label>
            {mode === 'sign-in' && <div><p className="mb-2 text-xs text-white/45">Select your workspace role</p><div className="grid grid-cols-2 gap-2">{roles.map(({ id, label, description, icon: Icon }) => <button type="button" key={id} onClick={() => setRole(id)} className={`flex items-start gap-2 rounded-xl border p-3 text-left transition ${role === id ? 'border-[#42d6a0]/70 bg-[#42d6a0]/10' : 'border-white/[.08] bg-white/[.02] hover:bg-white/[.05]'}`}><Icon size={15} className={role === id ? 'text-[#42d6a0]' : 'text-white/40'} /><span><span className="block text-xs font-medium">{label}</span><span className="mt-1 block text-[10px] text-white/35">{description}</span></span></button>)}</div><p className="mt-2 text-[10px] text-white/30">Role access is verified from your server-side account.</p></div>}
            {error && <p role="alert" className="rounded-lg border border-[#fb5b55]/30 bg-[#fb5b55]/10 px-3 py-2 text-xs text-[#ffaaa5]">{error}</p>}<button disabled={pending} className="mt-2 rounded-xl bg-[#42d6a0] px-4 py-3 text-sm font-semibold text-[#07110e] transition hover:bg-[#66e0b3] disabled:cursor-not-allowed disabled:opacity-60">{pending ? 'Authenticating…' : mode === 'sign-in' ? 'Enter command center' : 'Create public account'}</button></form>
          <p className="mt-6 text-center text-xs text-white/40">{mode === 'sign-in' ? 'New to UrbanFlow? ' : 'Already have access? '}<a className="text-[#42d6a0] hover:underline" href={mode === 'sign-in' ? '/sign-up' : '/sign-in'}>{mode === 'sign-in' ? 'Create an account' : 'Sign in'}</a></p>
        </div></section>
      </div>
    </main>
  )
}
