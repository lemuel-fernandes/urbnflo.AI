'use client'

import { useEffect, useState } from 'react'
import { Ambulance, Sparkles } from 'lucide-react'

type TriageSuggestion = {
  kind: string
  kindConfidence: number
  severity: 'low' | 'medium' | 'high'
  severityConfidence: number
  clearanceMinutes: number
  recommendedUnit: string
  fallback: boolean
}

/**
 * Shared incident report form used by staff and public dashboards.
 * Captures geolocation when available, asks the triage classifier to suggest a
 * category/severity from the description (never overriding a manual choice),
 * then posts to /api/incidents.
 */
export function IncidentReportForm({ onDone }: { onDone: (message: string) => void }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [address, setAddress] = useState('')
  const [kind, setKind] = useState('collision')
  const [severity, setSeverity] = useState<'low' | 'medium' | 'high'>('medium')
  const [kindTouched, setKindTouched] = useState(false)
  const [severityTouched, setSeverityTouched] = useState(false)
  const [suggestion, setSuggestion] = useState<TriageSuggestion | null>(null)
  const [triagePending, setTriagePending] = useState(false)
  const [pending, setPending] = useState(false)
  const [formError, setFormError] = useState('')

  // Debounced auto-triage while the reporter describes what they see.
  useEffect(() => {
    const text = `${title}. ${description}`.trim()
    if (text.length < 12) {
      setSuggestion(null)
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setTriagePending(true)
      fetch('/api/ml/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: (TriageSuggestion & { error?: string }) | null) => {
          if (!data || data.error) return
          setSuggestion(data)
          if (!data.fallback) {
            if (!kindTouched) setKind(data.kind)
            if (!severityTouched) setSeverity(data.severity)
          }
        })
        .catch(() => undefined)
        .finally(() => setTriagePending(false))
    }, 650)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [title, description, kindTouched, severityTouched])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!title.trim()) return
    setPending(true)
    setFormError('')
    try {
      let coords: { lat: number; lon: number } | null = null
      if (navigator.geolocation) {
        coords = await new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (position) => resolve({ lat: position.coords.latitude, lon: position.coords.longitude }),
            () => resolve(null),
            { timeout: 4000 },
          )
        })
      }
      const response = await fetch('/api/incidents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description, kind, severity, address: address || undefined, lat: coords?.lat, lon: coords?.lon }),
      })
      const data = await response.json()
      if (!response.ok) {
        setFormError(data.error ?? 'Could not submit the incident.')
        return
      }
      setTitle('')
      setDescription('')
      setAddress('')
      setSuggestion(null)
      setKindTouched(false)
      setSeverityTouched(false)
      onDone(`Incident "${data.incident.title}" reported to the control room.`)
    } catch {
      setFormError('Network error while submitting the incident.')
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2 rounded-lg border border-border bg-foreground/2 p-3">
      <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="Incident title (e.g. Two-wheel collision)" className="w-full rounded-lg border border-border bg-foreground/3 px-3 py-2 text-xs text-foreground outline-none focus:border-brand" />
      <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Location (e.g. Silk Board Junction)" className="w-full rounded-lg border border-border bg-foreground/3 px-3 py-2 text-xs text-foreground outline-none focus:border-brand" />
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is happening on site?" className="min-h-16 w-full rounded-lg border border-border bg-foreground/3 p-3 text-xs text-foreground outline-none focus:border-brand" />
      <div className="flex gap-2">
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value)
            setKindTouched(true)
          }}
          className="flex-1 rounded-lg border border-border bg-foreground/3 px-3 py-2 text-xs text-foreground outline-none"
        >
          <option value="collision">Collision</option>
          <option value="breakdown">Breakdown</option>
          <option value="flood">Flooding</option>
          <option value="fire">Fire</option>
          <option value="medical">Medical</option>
          <option value="signal">Signal fault</option>
          <option value="other">Other</option>
        </select>
        <select
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value as 'low' | 'medium' | 'high')
            setSeverityTouched(true)
          }}
          className="flex-1 rounded-lg border border-border bg-foreground/3 px-3 py-2 text-xs text-foreground outline-none"
        >
          <option value="low">Low severity</option>
          <option value="medium">Medium severity</option>
          <option value="high">High severity</option>
        </select>
      </div>
      {triagePending && <p className="text-[10px] text-foreground/35">Classifying the report…</p>}
      {suggestion && !suggestion.fallback && (
        <p className="flex items-start gap-1.5 rounded-md border border-brand/20 bg-brand/5 px-2 py-1.5 text-[10px] text-brand-em">
          <Sparkles size={11} className="mt-0.5 shrink-0" />
          <span>
            AI triage suggests <strong className="font-semibold">{suggestion.kind}</strong> ·{' '}
            {suggestion.severity} severity ({suggestion.kindConfidence}% confidence). Recommended:{' '}
            {suggestion.recommendedUnit}, ~{suggestion.clearanceMinutes} min clearance.
            {!kindTouched || !severityTouched ? ' Applied to the form: change it if it is wrong.' : ''}
          </span>
        </p>
      )}
      {formError && <p className="text-[10px] text-err">{formError}</p>}
      <button type="submit" disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2.5 text-xs font-semibold text-brand-ink disabled:opacity-60">
        {pending && <Ambulance size={13} className="animate-pulse" />}
        {pending ? 'Submitting…' : 'Submit incident'}
      </button>
    </form>
  )
}
