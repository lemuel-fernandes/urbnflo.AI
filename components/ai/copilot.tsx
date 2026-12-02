'use client'

import { useEffect, useRef, useState } from 'react'
import { Bot, Loader2, Send, Sparkles, X } from 'lucide-react'

type Message = {
  role: 'user' | 'assistant'
  content: string
  intent?: string
  mode?: 'llm' | 'rules'
  facts?: string[]
  pending?: boolean
  error?: boolean
}

const STARTERS = [
  'Which junctions are worst right now?',
  'Forecast Silk Board for tonight',
  'Nearest hospital to Hebbal',
  'How accurate is the prediction model?',
]

/**
 * Floating AI copilot available on every dashboard. Answers are grounded in the
 * live city state + trained models (rules engine), or phrased by an LLM when a
 * key is configured.
 */
export function AiCopilot() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ provider: string; model: string | null } | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open || status) return
    fetch('/api/ai/chat')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data?.llm) return
        setStatus({ provider: data.llm.provider, model: data.llm.model })
      })
      .catch(() => undefined)
  }, [open, status])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, busy])

  async function ask(question: string) {
    const text = question.trim()
    if (!text || busy) return
    setInput('')
    setBusy(true)
    const history = messages
      .filter((message) => !message.pending)
      .map((message) => ({ role: message.role, content: message.content }))
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text },
      { role: 'assistant', content: '', pending: true },
    ])
    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, history }),
      })
      const data = await response.json()
      setMessages((prev) => {
        const next = [...prev]
        next[next.length - 1] = {
          role: 'assistant',
          content: data.answer ?? data.error ?? 'No answer returned.',
          intent: data.intent,
          mode: data.mode,
          facts: data.facts,
          error: !response.ok,
        }
        return next
      })
    } catch {
      setMessages((prev) => {
        const next = [...prev]
        next[next.length - 1] = { role: 'assistant', content: 'Network error: the copilot could not reach the API.', error: true }
        return next
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-brand px-4 py-3 text-xs font-semibold text-brand-ink shadow-lg shadow-black/25 transition hover:brightness-110"
          aria-label="Open AI copilot"
        >
          <Sparkles size={15} />
          Ask UrbanFlow AI
        </button>
      )}

      {open && (
        <div className="fixed bottom-4 right-4 z-40 flex h-[min(560px,calc(100vh-2rem))] w-[min(400px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-black/30">
          <header className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-lg bg-brand/15 text-brand">
                <Bot size={16} />
              </span>
              <div>
                <div className="text-xs font-semibold">UrbanFlow copilot</div>
                <div className="text-[10px] text-foreground/40">
                  {status ? `LLM · ${status.provider}${status.model ? ` · ${status.model}` : ''}` : 'Uses current city data'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-1.5 text-foreground/50 transition hover:bg-foreground/5 hover:text-foreground"
              aria-label="Close copilot"
            >
              <X size={15} />
            </button>
          </header>

          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {messages.length === 0 && (
              <div className="space-y-2">
                <p className="text-[11px] leading-relaxed text-foreground/50">
                  Ask about congestion, forecasts, incidents, emergency facilities or the model itself. Answers use the live junction
                  state and the trained delay model: no invented numbers.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {STARTERS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => void ask(starter)}
                      className="rounded-full border border-border px-2.5 py-1.5 text-[10px] text-foreground/60 transition hover:border-brand/50 hover:text-foreground"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message, index) => (
              <div key={index} className={message.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className={`max-w-[88%] rounded-xl px-3 py-2 text-[11px] leading-relaxed ${
                    message.role === 'user'
                      ? 'bg-brand/15 text-foreground'
                      : message.error
                        ? 'border border-danger/30 bg-danger/10 text-err'
                        : 'border border-border bg-foreground/3 text-foreground/80'
                  }`}
                >
                  {message.pending ? (
                    <span className="flex items-center gap-2 text-foreground/50">
                      <Loader2 size={12} className="animate-spin" /> Reading live traffic…
                    </span>
                  ) : (
                    <>
                      <p className="whitespace-pre-wrap">{message.content}</p>
                      {message.role === 'assistant' && (message.intent || message.mode) && (
                        <div className="mt-1.5 flex items-center gap-2 text-[9px] uppercase tracking-wide text-foreground/35">
                          {message.intent && <span>{message.intent}</span>}
                          {message.mode && <span>· {message.mode === 'llm' ? 'LLM' : 'rule engine'}</span>}
                        </div>
                      )}
                      {message.facts && message.facts.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 border-t border-border/60 pt-1.5 text-[10px] text-foreground/45">
                          {message.facts.slice(0, 4).map((fact, factIndex) => (
                            <li key={factIndex}>• {fact}</li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault()
              void ask(input)
            }}
            className="flex items-center gap-2 border-t border-border px-3 py-2.5"
          >
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Ask about traffic, forecasts, incidents…"
              className="min-w-0 flex-1 rounded-lg border border-border bg-foreground/3 px-3 py-2 text-[11px] outline-none focus:border-brand"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="grid size-8 place-items-center rounded-lg bg-brand text-brand-ink transition disabled:opacity-50"
              aria-label="Send"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            </button>
          </form>
        </div>
      )}
    </>
  )
}
