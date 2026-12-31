/**
 * @datamarten/adapter-standalone
 *
 * Local-only HTTP surface for the standalone runtime. The server binds to
 * loopback, uses an ephemeral port, and requires a per-launch bearer token.
 * It never imports Harness.
 */

import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ServerResponse } from 'node:http'
import { createDataMartenMcpHttpHandler } from '@datamarten/mcp-server'
import { kernelInfo } from '@datamarten/core'
import type { FeatureLibraryService } from '@datamarten/feature-library'
import type { AuthoringService } from '@datamarten/planner'
import type {
  McpService,
  WebApiService,
  WorkflowService,
} from '@datamarten/service'
import type { AuthoringChatBridge } from './authoring_chat.ts'
import type { FeatureChatBridge } from './feature_chat.ts'
import { corsHeaders, sendJson } from './http.ts'
import { handleFeatureApi } from './feature_api.ts'
import type { ModelCatalog } from './model_catalog.ts'
import {
  handleWorkflowApi,
  type PageTitleFetcher,
  type ComponentAdminApi,
} from './workflow_api.ts'

export type {
  AuthoringChatAttachment,
  AuthoringChatBridge,
  AuthoringChatContext,
  AuthoringChatEvent,
  AuthoringChatFileAccess,
  AuthoringChatModelSelection,
  AuthoringChatSessionInfo,
} from './authoring_chat.ts'
export type {
  FeatureChatBridge,
  FeatureChatEvent,
  FeatureChatModelSelection,
  FeatureChatSessionInfo,
} from './feature_chat.ts'
export { nodeMentionPromptSection } from './authoring_chat.ts'
export type { ModelCatalog, ModelOption } from './model_catalog.ts'
export type {
  ComponentAdminApi,
  PageTitleFetcher,
  PageTitleResult,
} from './workflow_api.ts'
export type { FeatureLibraryService } from '@datamarten/feature-library'
export * from './standalone_llm.ts'
export * from './standalone_authoring_chat.ts'
export { handleFeatureApi } from './feature_api.ts'

/** Options for the standalone server. */
export interface StandaloneServerOptions {
  /** Loopback host. Defaults to 127.0.0.1. */
  host?: string
  /** Port; 0 selects an ephemeral port. */
  port?: number
  /** Bearer token; generated when omitted. */
  token?: string
  /** Optional workflow API mounted under `/v1`. */
  workflowService?: WorkflowService
  /** Optional global WebAPI management API mounted under `/v1`. */
  webApiService?: WebApiService
  /** Optional MCP connector API mounted under `/v1`. */
  mcpService?: McpService
  /** Optional planner-backed authoring API mounted under `/v1`. */
  authoringService?: AuthoringService
  /** Optional persistent authoring chat bridge (Harness-backed). */
  authoringChat?: AuthoringChatBridge
  /** Optional provider/model catalog for editor selectors. */
  modelCatalog?: ModelCatalog
  /** Optional custom component management API for editor/AI tools. */
  components?: ComponentAdminApi
  /** Optional global SQLite feature library. */
  featureLibrary?: FeatureLibraryService
  /** Optional AI chat bridge for managing the feature library. */
  featureChat?: FeatureChatBridge
  /** Optional Playwright-backed page title fetcher for quick task creation. */
  pageTitleFetcher?: PageTitleFetcher
}

/** Handle returned once the server is listening. */
export interface StandaloneServerHandle {
  url: string
  port: number
  host: string
  token: string
  close(): Promise<void>
}

/**
 * Start the standalone DataMarten runtime.
 * @param options - host, port, token and workflow-service overrides.
 * @returns A handle exposing the URL, token and a close function.
 */
export async function startStandaloneServer(
  options: StandaloneServerOptions = {},
): Promise<StandaloneServerHandle> {
  const host = options.host ?? '127.0.0.1'
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error('the standalone server binds to loopback only')
  }
  const port = options.port ?? 0
  const token = options.token ?? randomBytes(24).toString('base64url')
  const mcpHandler =
    options.workflowService !== undefined
      ? createDataMartenMcpHttpHandler({
          service: options.workflowService,
          ...(options.authoringService !== undefined
            ? { authoringService: options.authoringService }
            : {}),
        })
      : undefined

  const server = createServer((request, response) => {
    void handleRequest(
      request,
      response,
      token,
      options.workflowService,
      options.authoringService,
      options.authoringChat,
      options.modelCatalog,
      options.webApiService,
      options.mcpService,
      options.components,
      mcpHandler,
      options.featureLibrary,
      options.featureChat,
      options.pageTitleFetcher,
    ).catch((error: unknown) => {
      console.error(error)
      sendJson(response, 500, {
        ok: false,
        error: { code: 'internal', message: 'internal error' },
      })
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })

  const address = server.address() as AddressInfo
  const url = `http://${host}:${address.port}`

  return {
    url,
    port: address.port,
    host,
    token,
    close: async () => {
      await mcpHandler?.close()
      await closeServer(server)
    },
  }
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  token: string,
  workflowService: WorkflowService | undefined,
  authoringService: AuthoringService | undefined,
  authoringChat: AuthoringChatBridge | undefined,
  modelCatalog: ModelCatalog | undefined,
  webApiService: WebApiService | undefined,
  mcpService: McpService | undefined,
  components: ComponentAdminApi | undefined,
  mcpHandler:
    | import('@datamarten/mcp-server').DataMartenMcpHttpHandler
    | undefined,
  featureLibrary: FeatureLibraryService | undefined,
  featureChat?: FeatureChatBridge,
  pageTitleFetcher?: PageTitleFetcher,
): Promise<void> {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, corsHeaders)
    response.end()
    return
  }

  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const authorized =
    request.headers.authorization === `Bearer ${token}` ||
    (url.pathname === '/v1/events' && url.searchParams.get('token') === token)
  if (!authorized) {
    sendJson(response, 401, { ok: false, error: 'unauthorized' })
    return
  }

  if (url.pathname === '/v1/models') {
    if (request.method !== 'GET') {
      sendJson(response, 405, {
        ok: false,
        error: { code: 'method-not-allowed', message: 'method not allowed' },
      })
      return
    }
    if (modelCatalog == null) {
      sendJson(response, 503, {
        ok: false,
        error: {
          code: 'model-catalog-not-configured',
          message: 'no model catalog is attached to this runtime',
        },
      })
      return
    }
    const models = await modelCatalog.list()
    sendJson(response, 200, { ok: true, models })
    return
  }

  if (
    workflowService != null &&
    url.pathname === '/v1/events' &&
    request.method === 'GET'
  ) {
    const after = Number(
      url.searchParams.get('after') ??
        request.headers['last-event-id'] ??
        '0',
    )
    const taskFilter = url.searchParams.get('taskId')
    response.writeHead(200, {
      ...corsHeaders,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    response.write(': connected\n\n')
    let closed = false
    const unsubscribe = workflowService.events.subscribe(
      Number.isFinite(after) ? after : 0,
      (event) => {
        if (closed) return
        if (taskFilter != null && event.taskId !== taskFilter) return
        response.write(`id: ${event.seq}\n`)
        response.write(`data: ${JSON.stringify(event)}\n\n`)
      },
    )
    const heartbeat = setInterval(() => {
      if (!closed) response.write(': ping\n\n')
    }, 15_000)
    request.once('close', () => {
      closed = true
      clearInterval(heartbeat)
      unsubscribe()
    })
    return
  }

  if (mcpHandler !== undefined && url.pathname === '/mcp') {
    await mcpHandler.handle(request, response)
    return
  }

  if (
    await handleFeatureApi(request, response, url, featureLibrary, featureChat)
  ) {
    return
  }

  if (workflowService != null && url.pathname.startsWith('/v1/')) {
    const handled = await handleWorkflowApi(
      request,
      response,
      url,
      workflowService,
      authoringService,
      authoringChat,
      webApiService,
      mcpService,
      components,
      pageTitleFetcher,
    )
    if (handled) return
  }

  if (request.method === 'GET' && url.pathname === '/health') {
    sendJson(response, 200, {
      ok: true,
      service: 'datamarten',
      ...kernelInfo(),
      pid: process.pid,
    })
    return
  }

  if (request.method === 'GET' && url.pathname === '/v1/hello') {
    sendJson(response, 200, {
      ok: true,
      message: 'Hello DataMarten',
      service: 'datamarten',
      ...kernelInfo(),
    })
    return
  }

  sendJson(response, 404, { ok: false, error: 'not_found' })
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

export {
  startStaticServer,
  type StaticServerHandle,
  type StaticServerOptions,
} from './static_server.ts'
