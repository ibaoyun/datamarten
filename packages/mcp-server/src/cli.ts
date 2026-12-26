#!/usr/bin/env node
/** DataMarten MCP server over stdio. */

import { parseArgs } from 'node:util'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { createDataMartenMcpServer } from './index.ts'
import { connectToCore } from './remote_core.ts'
import { resolveDataMartenPaths } from '@datamarten/storage'

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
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
  const dataDir = paths.dataDir
  const rootDir = paths.rootDir
  const remote = await connectToCore(dataDir)
  const server = remote !== undefined
    ? createDataMartenMcpServer({
        service: remote.service,
        ...(remote.authoringService !== undefined
          ? { authoringService: remote.authoringService }
          : {}),
      })
    : createDataMartenMcpServer({ rootDir, dataDir })
  await server.connect(new StdioServerTransport())
}

const isEntryPoint =
  process.argv[1] != null &&
  (process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('cli.js'))

if (isEntryPoint) {
  void main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
