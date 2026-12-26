/**
 * Move existing flat task files into their partition subdirectories.
 *
 * Usage:
 *   pnpm exec tsx scripts/migrate-datamarten-partitions.ts
 *   pnpm exec tsx scripts/migrate-datamarten-partitions.ts --root-dir <dir>
 *   pnpm exec tsx scripts/migrate-datamarten-partitions.ts --data-dir <dir>
 */

import { parseArgs } from 'node:util'
import {
  migrateTasksToPartitions,
  resolveDataMartenPaths,
} from '../packages/storage/src/index.ts'

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      'root-dir': { type: 'string' },
      'data-dir': { type: 'string' },
    },
  })
  const paths = resolveDataMartenPaths({
    ...(values['root-dir'] !== undefined
      ? { rootDir: values['root-dir'] }
      : {}),
    ...(values['data-dir'] !== undefined
      ? { dataDir: values['data-dir'] }
      : {}),
  })
  const report = await migrateTasksToPartitions(paths.dataDir)
  console.log(
    JSON.stringify(
      {
        rootDir: paths.rootDir,
        dataDir: paths.dataDir,
        ...report,
      },
      null,
      2,
    ),
  )
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
