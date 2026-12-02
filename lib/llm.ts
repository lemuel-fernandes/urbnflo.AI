/**
 * Optional LLM bridge for the UrbanFlow copilot.
 *
 * The copilot is fully functional without a key (it answers from live data with
 * a deterministic intent engine). When a key is configured, the same grounded
 * context is sent to an OpenAI-compatible chat-completions endpoint so answers
 * can be phrased more naturally.
 *
 * Defaults target Z.ai's GLM models (OpenAI-compatible, low cost, free credits);
 * any OpenAI-compatible provider works via LLM_* env vars.
 */

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export type LlmConfig = {
  apiKey: string | null
  baseUrl: string
  model: string
  provider: string
}

export function llmConfig(): LlmConfig {
  const genericKey = process.env.LLM_API_KEY
  if (genericKey) {
    return {
      apiKey: genericKey,
      baseUrl: (process.env.LLM_BASE_URL ?? 'https://api.z.ai/api/paas/v4').replace(/\/$/, ''),
      model: process.env.LLM_MODEL ?? 'glm-4-flash',
      provider: 'custom',
    }
  }
  const zaiKey = process.env.ZAI_API_KEY
  if (zaiKey) {
    return {
      apiKey: zaiKey,
      baseUrl: (process.env.ZAI_API_BASE ?? 'https://api.z.ai/api/paas/v4').replace(/\/$/, ''),
      model: process.env.LLM_MODEL ?? 'glm-4-flash',
      provider: 'z.ai',
    }
  }
  const openaiKey = process.env.OPENAI_API_KEY
  if (openaiKey) {
    return {
      apiKey: openaiKey,
      baseUrl: (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
      model: process.env.LLM_MODEL ?? 'gpt-4o-mini',
      provider: 'openai',
    }
  }
  return { apiKey: null, baseUrl: '', model: '', provider: 'none' }
}

export function llmEnabled(): boolean {
  return Boolean(llmConfig().apiKey)
}

/** Returns the assistant text, or null when no key is set / the call fails. */
export async function chatCompletion(messages: ChatMessage[], timeoutMs = 20_000): Promise<string | null> {
  const config = llmConfig()
  if (!config.apiKey) return null
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.2,
        max_tokens: 500,
      }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    })
    if (!response.ok) return null
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] }
    const content = data.choices?.[0]?.message?.content?.trim()
    return content ? content : null
  } catch {
    return null
  }
}
