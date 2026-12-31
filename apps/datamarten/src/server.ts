/** Standalone HTTP server entry shared by `serve` and the default process. */

import { fetchPageTitle } from '@datamarten/executors'
import { startStandaloneServer } from '@datamarten/adapter-standalone'
import type { StandaloneServerHandle } from '@datamarten/adapter-standalone'
import {
  createRuntime,
  type DataMartenRuntime,
  type RuntimeOptions,
} from './runtime.ts'

export interface ServeOptions extends RuntimeOptions {
  port?: number
  token?: string
}

export interface ServeHandle {
  runtime: DataMartenRuntime
  server: StandaloneServerHandle
}

/** Create the kernel and start the local-only HTTP API. */
export async function startRuntimeServer(
  options: ServeOptions = {},
): Promise<ServeHandle> {
  const runtime = await createRuntime({
    ...(options.rootDir !== undefined ? { rootDir: options.rootDir } : {}),
    ...(options.dataDir !== undefined ? { dataDir: options.dataDir } : {}),
    seed: options.seed ?? true,
  })
  const server = await startStandaloneServer({
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.token !== undefined ? { token: options.token } : {}),
    workflowService: runtime.workflowService,
    featureLibrary: runtime.featureLibrary,
    pageTitleFetcher: (url) =>
      fetchPageTitle(runtime.pageTitleBrowserSessionManager, url),
  })
  const closeServer = server.close
  return {
    runtime,
    server: {
      ...server,
      close: async () => {
        await closeServer()
        await runtime.pageTitleBrowserSessionManager.closeAll()
        await runtime.browserSessionManager.closeAll()
      },
    },
  }
}
