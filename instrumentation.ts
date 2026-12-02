/**
 * Runs before the server accepts requests, so the schema and demo accounts
 * exist before the first sign-in attempt. If the database is unreachable the
 * app still starts in demo mode; public pages and the model do not need it.
 */
export async function register() {
  // `register` also runs for the edge runtime, where `pg` is unavailable.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  const { seed } = await import('./lib/db/seed')
  const attempts = Math.max(1, Number(process.env.DB_BOOT_ATTEMPTS ?? 10))
  const delayMs = Math.max(0, Number(process.env.DB_BOOT_RETRY_MS ?? 1500))

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await seed()
      console.log('[urbanflow] database ready — tables exist, demo accounts seeded')
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (attempt === attempts) {
        console.error(
          `[urbanflow] database unavailable after ${attempts} attempts: ${message}\n` +
            '[urbanflow] starting in degraded mode — sign-in and saved data will not work until DATABASE_URL is reachable.',
        )
        return
      }
      console.warn(
        `[urbanflow] database not ready (attempt ${attempt}/${attempts}): ${message}`,
      )
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}
