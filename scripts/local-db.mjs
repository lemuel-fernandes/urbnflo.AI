#!/usr/bin/env node
/**
 * Starts a project-local PostgreSQL server for development, so you can run the
 * app with `pnpm dev` without installing PostgreSQL system-wide or using Docker.
 *
 *   corepack pnpm db:local
 *
 * The connection details come from DATABASE_URL in `.env.local` (then `.env`),
 * defaulting to postgresql://urbanflow:urbanflow@localhost:5432/urbanflow — the
 * same URL the README and run.md use. Only localhost URLs are handled.
 *
 * Data lives in `.tmp/pgdata` and survives restarts. Delete that folder to
 * start from an empty cluster; the app recreates its tables and demo accounts
 * on the next boot.
 *
 * Leave this running in its own terminal, then start the app with `pnpm dev`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import EmbeddedPostgres from 'embedded-postgres'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Minimal KEY=VALUE reader. Next.js precedence: `.env.local` overrides `.env`. */
function readEnvFile(file) {
  try {
    const values = {}
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
      if (!match) continue
      let value = match[2].trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      values[match[1]] = value
    }
    return values
  } catch {
    return {}
  }
}

const fileEnv = {
  ...readEnvFile(path.join(projectRoot, '.env')),
  ...readEnvFile(path.join(projectRoot, '.env.local')),
}

const rawUrl =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.DATABASE_URL ||
  fileEnv.DATABASE_URL_UNPOOLED ||
  fileEnv.DATABASE_URL ||
  'postgresql://urbanflow:urbanflow@localhost:5432/urbanflow'

let url
try {
  url = new URL(rawUrl)
} catch {
  console.error('[local-db] DATABASE_URL is not a valid URL.')
  process.exit(1)
}

const host = url.hostname || 'localhost'
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(
    `[local-db] DATABASE_URL points at "${host}", which is not local. ` +
      'Nothing to start locally — the app will connect to that database directly.',
  )
  process.exit(1)
}

const port = Number(url.port || 5432)
const user = decodeURIComponent(url.username || 'urbanflow')
const password = decodeURIComponent(url.password || 'urbanflow')
const database = decodeURIComponent(url.pathname.replace(/^\//, '')) || 'urbanflow'
const dataDir = path.resolve(projectRoot, process.env.LOCAL_DB_DIR || '.tmp/pgdata')
const verbose = process.env.LOCAL_DB_VERBOSE === '1'

if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
  console.log(`[local-db] first run — creating a PostgreSQL cluster in ${path.relative(projectRoot, dataDir)}`)
}

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  port,
  user,
  password,
  authMethod: 'password',
  persistent: true,
  onLog: verbose ? (message) => process.stdout.write(`[postgres] ${message}`) : () => {},
  onError: (message) => console.error('[postgres]', message instanceof Error ? message.message : message),
})

try {
  if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
    await pg.initialise()
  }

  await pg.start()

  // initdb only creates the `postgres` maintenance database, so create ours.
  try {
    await pg.createDatabase(database)
    console.log(`[local-db] created database "${database}"`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/already exists/i.test(message)) {
      console.warn(`[local-db] could not create database "${database}": ${message}`)
    }
  }
} catch (error) {
  console.error('[local-db] failed to start PostgreSQL:', error instanceof Error ? error.message : error)
  process.exit(1)
}

console.log(
  `[local-db] PostgreSQL ready at postgresql://${user}:${password ? '****' : ''}@localhost:${port}/${database}`,
)
console.log('[local-db] leave this terminal open, then run: corepack pnpm dev')
console.log('[local-db] press Ctrl+C to stop the database (data is kept)')

// Keep the process alive; the library's exit hook stops postgres on shutdown.
const keepAlive = setInterval(() => {}, 2 ** 30)
const shutdown = async () => {
  clearInterval(keepAlive)
  console.log('\n[local-db] stopping PostgreSQL…')
  try {
    await pg.stop()
  } catch (error) {
    console.error('[local-db] stop failed:', error instanceof Error ? error.message : error)
  }
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
