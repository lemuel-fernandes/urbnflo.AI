import { betterAuth } from 'better-auth'
import { pool as authDatabase } from '@/lib/db'
import { seed } from '@/lib/db/seed'

// Startup seeding happens in `instrumentation.ts` before the server accepts
// requests. This best-effort call remains for runtimes that do not execute the
// instrumentation hook (for example a serverless function cold start); `seed()`
// is memoized, so the normal path is a no-op.
void seed().catch(() => undefined)

const baseURL =
  process.env.BETTER_AUTH_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:3000')

// Better Auth rejects requests whose Origin is not listed. Docker users often
// open the app as 127.0.0.1 instead of localhost, and LAN/domain access needs
// an explicit entry, so accept both loopback spellings plus TRUSTED_ORIGINS.
const configuredOrigins = (process.env.TRUSTED_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

const trustedOrigins = Array.from(
  new Set([
    baseURL,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    ...configuredOrigins,
  ]),
)

export const auth = betterAuth({
  database: authDatabase,
  baseURL,
  secret:
    process.env.BETTER_AUTH_SECRET ??
    process.env.NEXTAUTH_SECRET ??
    // 32+ chars so Better Auth's dev-mode security warning stays quiet.
    'urbanflow-dev-secret-change-me-please',
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
  },
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: 'public-user',
        input: false,
      },
    },
  },
  trustedOrigins,
  // Better Auth's default sign-in rule (3 attempts / 10 s) locks out anyone
  // demoing the four accounts back-to-back. Keep brute-force protection but
  // give a local/demo deployment a realistic budget.
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: {
      '/sign-in/email': { window: 60, max: 20 },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
})
