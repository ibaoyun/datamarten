/**
 * DataMarten standalone runtime entry.
 *
 * Starts the local-only editing and execution API without Harness. CLI commands
 * are handled by `cli.ts`; the HTTP server is the default process personality.
 */

import { startRuntimeServer } from './server.ts'

async function main(): Promise<void> {
  const port = Number(process.env.DATAMARTEN_PORT ?? 0)
  const token = process.env.DATAMARTEN_TOKEN
  const dataDir = process.env.DATAMARTEN_DATA_DIR

  const { runtime, server } = await startRuntimeServer({
    port,
    ...(token !== undefined ? { token } : {}),
    ...(dataDir !== undefined ? { dataDir } : {}),
  })

  console.log('DataMarten Runtime (standalone)')
  console.log(`URL:   ${server.url}`)
  console.log(`Token: ${server.token}`)
  console.log(`Data:  ${runtime.dataDir}`)
  if (runtime.seeded != null) {
    console.log(`Seeded: ${runtime.seeded.name} (${runtime.seeded.id})`)
  }
  console.log('Press Ctrl+C to stop.')

  let closing = false
  const shutdown = async (): Promise<void> => {
    if (closing) return
    closing = true
    await server.close()
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
