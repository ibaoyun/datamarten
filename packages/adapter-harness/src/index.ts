/**
 * @datamarten/adapter-harness
 *
 * Harness Host plugin for DataMarten. This is the only DataMarten package
 * allowed to depend on `@deepseek-ai/*`.
 *
 * WP3.1 exposes the kernel identity as `ctx.datamarten`. Later work packages
 * add the AgentRuntime port, node tools, the agent node runner, and event
 * bridges behind the same service.
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  startStandaloneServer,
  startStaticServer,
  type ComponentAdminApi,
} from '@datamarten/adapter-standalone'
import {
  BuiltinCapabilityProvider,
  createBuiltinNodeUpgrades,
} from '@datamarten/builtin'
import { CapabilityCatalog } from '@datamarten/catalog'
import type {
  AgentRuntime,
  LlmRuntime,
} from '@datamarten/contracts'
import {
  CapabilityRegistry,
  createNodeInstance,
  DATAMARTEN_VERSION,
  GLOBAL_MEMORY_TASK_ID,
  kernelInfo,
  type RememberTaskMemoryInput,
} from '@datamarten/core'
import { TaskTableProvider } from '@datamarten/dataset'
import { FeatureLibraryService } from '@datamarten/feature-library'
import {
  BrowserSessionManager,
  ComponentManager,
  createBuiltinExecutorRegistry,
  fetchPageTitle,
  resetFlowCounter,
  type ComponentWriteInput,
} from '@datamarten/executors'
import { AuthoringService } from '@datamarten/planner'
import {
  McpService,
  WebApiService,
  WorkflowService,
} from '@datamarten/service'
import {
  FileGlobalTaskSettingsStore,
  FileMcpStore,
  FilePartitionStore,
  FilePartitionedRunRecordStore,
  FilePartitionedTaskRunStateStore,
  CoreEndpointStore,
  FileTaskDocumentStore,
  FileTaskMemoryStore,
  FileUiStateStore,
  FileWebApiStore,
  resolveDataMartenPaths,
  resolveTaskDirectory,
} from '@datamarten/storage'
import type { Context } from '@deepseek-ai/cordis'
import type { KernelInfo } from '@datamarten/core'
import { HarnessAgentRuntime } from './agent_runtime.ts'
import { HarnessAuthoringChat } from './authoring_chat.ts'
import { HarnessFeatureChat } from './feature_chat.ts'
import { createAuthoringTools } from './authoring_tools.ts'
import { startBootstrapServer } from './bootstrap_server.ts'
import { HarnessLlmRuntime } from './llm_runtime.ts'
import { LlmAgentRuntime } from './llm_agent_runtime.ts'
import { AiDebugRecorder } from './ai_debug.ts'
import { HarnessMcpRuntime } from './mcp_runtime.ts'
import { HarnessModelCatalog } from './model_catalog.ts'
import { createWorkflowTools } from './workflow_tools.ts'

export {
  HarnessLlmRuntime,
  llmTurnFailureMessage,
} from './llm_runtime.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** DataMarten Host facade, provided by this plugin. */
    datamarten: DataMartenHost
  }
}

/** Plugin configuration accepted from the Cordis loader. */
export interface Config {
  /** Disable the plugin without removing the profile row. */
  enabled?: boolean
  /** Unified DataMarten root; defaults to `DATAMARTEN_ROOT` or `~/.datamarten`. */
  rootDir?: string
  /** Task/data directory override; defaults to `<rootDir>/tasks`. */
  dataDir?: string
  /** Custom component directory override; defaults to `<rootDir>/components`. */
  componentsDir?: string
  /** Approval policy for DataMarten node tools; defaults to `allow`. */
  toolApproval?: 'allow' | 'inherit'
  /**
   * Serve the Flutter Web editor and the workflow HTTP API beside Harness so
   * the client plugin iframe can load it. Omit to keep only ctx.datamarten.
   */
  /** DataMarten MCP server auto-registered with Harness. */
  mcp?: {
    /** Disable auto-registration without removing the profile row. */
    enabled?: boolean
    /** Harness MCP server name; defaults to `datamarten`. */
    serverName?: string
    /** Tool loading mode; defaults to `on-demand`. */
    toolLoading?: 'on-demand' | 'eager'
  }
  editor?: {
    /** Loopback API port; 0 selects a random port. Defaults to 0. */
    apiPort?: number
    /** Loopback editor port; 0 selects a random port. Defaults to 0. */
    webPort?: number
    /** Flutter Web build directory. */
    webRoot?: string
    /** Optional Flutter Web dev-server URL; falls back to webRoot when unreachable. */
    webUrl?: string
    /** Bearer token; generated per launch when omitted. */
    token?: string
    /** Fixed loopback bootstrap port for the Harness client. Defaults to 8767. */
    bootstrapPort?: number
  }
}

/** Host-visible DataMarten identity and storage location. */
export interface DataMartenHost {
  readonly name: 'datamarten'
  readonly version: string
  readonly rootDir: string
  readonly dataDir: string
  readonly componentsDir: string
  readonly pwProfilesDir: string
  readonly featureLibraryPath: string
  readonly kernel: KernelInfo & { readonly harness: true }
  /** Agent step execution backed by the Harness AgentLoop. */
  readonly agentRuntime: AgentRuntime
  /** Direct single-shot LLM completion. */
  readonly llmRuntime: LlmRuntime
  /** Task/workflow service over the same data directory. */
  readonly workflowService: WorkflowService
  /** Planner-backed plan/apply/undo sessions. */
  readonly authoringService: AuthoringService
  /** Global SQLite-backed site feature library. */
  readonly featureLibrary: FeatureLibraryService
  /** Dedicated AI chat bridge for managing the feature library. */
  readonly featureChat: HarnessFeatureChat
  /** Loopback core API URL. */
  apiUrl?: string
  /** Loopback Streamable HTTP MCP endpoint URL. */
  mcpUrl?: string
  /** Editor URL when `config.editor` started the local API/static servers. */
  editorUrl?: string
  /** Loopback bootstrap URL used by the Harness client. */
  bootstrapUrl?: string
}

/** Cordis plugin name. */
export const name = 'datamarten'

/** The adapter drives Harness agents and direct LLM calls. */
export const inject = ['agents', 'llm', 'agentDefaultModel'] as const

/**
 * Mount the DataMarten Host facade.
 * @param ctx Host plugin context.
 * @param config Loader-owned configuration.
 */
export async function apply(
  ctx: Context,
  config: Config = {},
): Promise<void> {
  if (config.enabled === false) return

  const paths = resolveDataMartenPaths({
    ...(config.rootDir !== undefined ? { rootDir: config.rootDir } : {}),
    ...(config.dataDir !== undefined ? { dataDir: config.dataDir } : {}),
    ...(config.componentsDir !== undefined
      ? { componentsDir: config.componentsDir }
      : {}),
  })
  const rootDir = paths.rootDir
  const dataDir = paths.dataDir
  const componentsDir = paths.componentsDir
  const pwProfilesDir = paths.pwProfilesDir
  const kernel: KernelInfo & { readonly harness: true } = {
    ...kernelInfo(),
    harness: true,
  }
  const runtime = await createHostRuntime(
    ctx,
    rootDir,
    dataDir,
    componentsDir,
    pwProfilesDir,
    paths.featureLibraryPath,
    config.toolApproval,
    config.editor !== undefined,
  )
  const host: DataMartenHost = {
    name: 'datamarten',
    version: DATAMARTEN_VERSION,
    rootDir,
    dataDir,
    componentsDir,
    pwProfilesDir,
    featureLibraryPath: paths.featureLibraryPath,
    kernel,
    agentRuntime: runtime.agentRuntime,
    llmRuntime: runtime.llmRuntime,
    workflowService: runtime.workflowService,
    authoringService: runtime.authoringService,
    featureLibrary: runtime.featureLibrary,
    featureChat: runtime.featureChat,
  }
  ctx.provide('datamarten', host)
  let reviewUrl:
    | ((taskId: string, workflowId?: string) => string | undefined)
    | undefined
  const toolOptions = {
    reviewUrl: (taskId: string, workflowId?: string) =>
      reviewUrl?.(taskId, workflowId),
  }
  // Host-scoped tools stay visible to default agents and presets without
  // requiring every caller to repeat an explicit tool list.
  ctx.inject(['tools'], (scope) => {
    for (const tool of createWorkflowTools(
      runtime.workflowService,
      runtime.authoringService,
      toolOptions,
    )) {
      scope.tools.register(tool)
    }
    for (const tool of createAuthoringTools(
      runtime.authoringService,
      toolOptions,
    )) {
      scope.tools.register(tool)
    }
  })
  ctx.effect(() => () => {
    void runtime.authoringChat.dispose()
  })
  await runtime.refreshComponents()
  ctx.logger.info(`DataMarten host adapter mounted (${dataDir})`)

  const mcpConfig = config.mcp ?? {}
  const mcpEnabled = mcpConfig.enabled !== false
  const mcpServerName =
    (mcpConfig.serverName ?? 'datamarten').trim() || 'datamarten'
  const mcpToolLoading = mcpConfig.toolLoading ?? 'on-demand'
  const editorConfig = config.editor
  const token =
    editorConfig?.token ?? randomBytes(24).toString('base64url')
  let api:
    | Awaited<ReturnType<typeof startStandaloneServer>>
    | undefined
  let webServer:
    | Awaited<ReturnType<typeof startStaticServer>>
    | undefined
  let bootstrapServer:
    | Awaited<ReturnType<typeof startBootstrapServer>>
    | undefined
  let endpointStore: CoreEndpointStore | undefined
  let endpointInfo:
    | {
        url: string
        token: string
        pid: number
        startedAt: string
        authoring: boolean
        mcpUrl: string
      }
    | undefined
  try {
    api = await startStandaloneServer({
      port: editorConfig?.apiPort ?? 0,
      token,
      workflowService: runtime.workflowService,
      authoringService: runtime.authoringService,
      authoringChat: runtime.authoringChat,
      modelCatalog: runtime.modelCatalog,
      webApiService: runtime.webApiService,
      mcpService: runtime.mcpService,
      components: componentAdminApi(runtime.componentManager),
      featureLibrary: runtime.featureLibrary,
      featureChat: runtime.featureChat,
      pageTitleFetcher: (url) =>
        fetchPageTitle(runtime.pageTitleBrowserSessionManager, url),
    })
    const apiUrl = api.url
    const mcpUrl = `${apiUrl}/mcp`
    host.apiUrl = apiUrl
    host.mcpUrl = mcpUrl

    endpointStore = new CoreEndpointStore(dataDir)
    endpointInfo = {
      url: apiUrl,
      token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      authoring: true,
      mcpUrl,
    }
    await endpointStore.write(endpointInfo).catch((error: unknown) => {
      ctx.logger.warn(
        `DataMarten core endpoint discovery file was not written: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    })
    const writtenEndpoint = endpointInfo
    const writtenEndpointStore = endpointStore
    ctx.effect(() => async () => {
      await writtenEndpointStore
        .deleteIf(
          (current) =>
            current.pid === writtenEndpoint.pid &&
            current.startedAt === writtenEndpoint.startedAt,
        )
        .catch(() => false)
      if (bootstrapServer !== undefined) {
        await bootstrapServer.close().catch(() => undefined)
      }
      if (webServer !== undefined) {
        await webServer.close().catch(() => undefined)
      }
      if (api !== undefined) {
        await api.close().catch(() => undefined)
      }
    })

    if (mcpEnabled) {
      ctx.inject(['mcpManager'], (scope) => {
        try {
          const manager = (
            scope as unknown as {
              mcpManager?: {
                register(
                  name: string,
                  entry: {
                    transport: 'streamable-http'
                    url: string
                    headers: Record<string, string>
                    toolLoading: 'on-demand' | 'eager'
                    startupTimeoutMs: number
                  },
                ): () => void
              }
            }
          ).mcpManager
          if (manager === undefined) return
          const dispose = manager.register(mcpServerName, {
            transport: 'streamable-http',
            url: mcpUrl,
            headers: { Authorization: `Bearer ${token}` },
            toolLoading: mcpToolLoading,
            startupTimeoutMs: 15_000,
          })
          scope.effect(() => () => dispose(), `datamarten mcp ${mcpServerName}`)
          ctx.logger.info(
            `DataMarten MCP server registered as "${mcpServerName}" at ${mcpUrl}`,
          )
        } catch (error) {
          ctx.logger.warn(
            `DataMarten MCP server was not registered: ${
              error instanceof Error ? error.message : String(error)
            }`,
          )
        }
      })
      ctx.inject(['systemPrompt'], (scope) => {
        try {
          const prompt = (
            scope as unknown as {
              systemPrompt?: {
                section(input: {
                  name: string
                  order: number
                  text: string
                }): void
                getSectionOrder(name: string): number
              }
            }
          ).systemPrompt
          if (
            typeof prompt?.section !== 'function' ||
            typeof prompt?.getSectionOrder !== 'function'
          ) {
            return
          }
          prompt.section({
            name: mcpServerName,
            order: prompt.getSectionOrder('MCP_SERVERS'),
            text:
              `Tools named \`mcp__${mcpServerName}__*\` come from the DataMarten plugin. ` +
              'Use them for DataMarten task operations such as task_list, task_run, task_stop, task_continue, task_pause, task_status, task_result, and partition_list. ' +
              'In user-facing replies, call it DataMarten, not MCP.',
          })
        } catch (error) {
          ctx.logger.warn(
            `DataMarten MCP prompt guidance was not added: ${
              error instanceof Error ? error.message : String(error)
            }`,
          )
        }
      })
    }

    if (editorConfig !== undefined) {
      try {
        const webPort = editorConfig.webPort ?? 0
        const bootstrapPort = editorConfig.bootstrapPort ?? 8767
        const requestedWebUrl = (
          editorConfig.webUrl ??
          process.env.DATAMARTEN_WEB_URL ??
          ''
        )
          .trim()
          .replace(/\/+$/, '')
        const devWebUrl =
          requestedWebUrl.length > 0 ? requestedWebUrl : undefined
        let editorBase: string
        try {
          try {
            const webRoot = resolveEditorWebRoot(editorConfig.webRoot)
            webServer = await startStaticServer({
              rootDir: webRoot,
              port: webPort,
            })
            editorBase = webServer.url
          } catch (staticError) {
            if (
              devWebUrl === undefined ||
              !(await isWebUrlReachable(devWebUrl))
            ) {
              throw staticError
            }
            editorBase = devWebUrl
          }
          if (
            devWebUrl !== undefined &&
            (await isWebUrlReachable(devWebUrl))
          ) {
            editorBase = devWebUrl
          }
          bootstrapServer = await startBootstrapServer(
            {
              editorUrl: editorBase,
              ...(devWebUrl !== undefined
                ? { devEditorUrl: devWebUrl }
                : {}),
              apiUrl,
              token,
            },
            bootstrapPort,
          )
        } catch (error) {
          if (webServer !== undefined) {
            await webServer.close().catch(() => undefined)
            webServer = undefined
          }
          throw error
        }
        host.editorUrl = editorBase
        host.bootstrapUrl = bootstrapServer.url
        const editorBaseUrl = editorBase
        reviewUrl = (taskId: string, workflowId?: string) => {
          const params = new URLSearchParams({
            api: apiUrl,
            token,
            task: taskId,
          })
          if (workflowId !== undefined && workflowId.length > 0) {
            params.set('workflow', workflowId)
          }
          return `${editorBaseUrl.replace(/\/+$/, '')}/?${params.toString()}`
        }
        ctx.logger.info(
          `DataMarten editor mounted at ${editorBase}${editorBase === devWebUrl ? ' (Flutter dev server)' : ''} (API ${apiUrl}, bootstrap ${bootstrapServer.url})`,
        )
      } catch (error) {
        if (webServer !== undefined) {
          await webServer.close().catch(() => undefined)
          webServer = undefined
        }
        if (bootstrapServer !== undefined) {
          await bootstrapServer.close().catch(() => undefined)
          bootstrapServer = undefined
        }
        ctx.logger.warn(
          `DataMarten editor was not started: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      }
    }
  } catch (error) {
    ctx.logger.warn(
      `DataMarten core API was not started: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

async function isWebUrlReachable(url: string): Promise<boolean> {
  try {
    const target = new URL(url)
    if (target.hostname !== '127.0.0.1' && target.hostname !== 'localhost') {
      return false
    }
    const response = await fetch(target, {
      signal: AbortSignal.timeout(800),
    })
    return response.status < 500
  } catch {
    return false
  }
}

function componentAdminApi(manager: ComponentManager): ComponentAdminApi {
  return {
    directory: manager.directory,
    list: () => manager.list(),
    get: (id) => manager.get(id),
    create: (input) =>
      manager.create(input as unknown as ComponentWriteInput),
    update: (id, patch) =>
      manager.update(
        id,
        patch as unknown as Partial<Omit<ComponentWriteInput, 'id'>>,
      ),
    remove: (id) => manager.remove(id),
    refresh: () => manager.refresh({ notify: true }),
  }
}

function resolveEditorWebRoot(explicit?: string): string {
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const candidates = [
    explicit,
    process.env.DATAMARTEN_WEB_ROOT,
    join(packageRoot, 'web'),
    join(process.cwd(), '..', 'build', 'web'),
    join(process.cwd(), 'build', 'web'),
    join(dirname(process.execPath), 'web'),
  ].filter((candidate): candidate is string => candidate !== undefined)
  for (const candidate of candidates) {
    const root = resolve(candidate)
    if (existsSync(join(root, 'index.html'))) return root
  }
  throw new Error(
    'Flutter Web build not found; build the editor or set editor.webRoot',
  )
}

const GLOBAL_MEMORY_SEED_MARKER = '.global-memory-seeded'

const DEFAULT_GLOBAL_MEMORIES: RememberTaskMemoryInput[] = [
  {
    kind: 'convention',
    topic: 'playwright-close',
    content:
      'Playwright 关闭节点只需要在任务结束时使用一次即可，不需要在流程中频繁使用。',
    priority: 'high',
    scope: 'global',
    source: 'user-explicit',
  },
]

async function seedDefaultGlobalMemories(
  store: FileTaskMemoryStore,
  dataDir: string,
): Promise<void> {
  const marker = join(dataDir, GLOBAL_MEMORY_SEED_MARKER)
  if (existsSync(marker)) return
  for (const memory of DEFAULT_GLOBAL_MEMORIES) {
    await store
      .remember(GLOBAL_MEMORY_TASK_ID, memory)
      .catch(() => undefined)
  }
  try {
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(marker, `${new Date().toISOString()}\n`, 'utf8')
  } catch {
    // Seeding is best-effort; memory remains usable in memory if the marker
    // cannot be written.
  }
}

async function createHostRuntime(
  ctx: Context,
  rootDir: string,
  dataDir: string,
  componentsDir: string,
  pwProfilesDir: string,
  featureLibraryPath: string,
  toolApproval: 'allow' | 'inherit' | undefined,
  autoStartNode: boolean,
): Promise<{
  agentRuntime: AgentRuntime
  llmRuntime: LlmRuntime
  workflowService: WorkflowService
  webApiService: WebApiService
  mcpService: McpService
  authoringService: AuthoringService
  authoringChat: HarnessAuthoringChat
  modelCatalog: HarnessModelCatalog
  componentManager: ComponentManager
  featureLibrary: FeatureLibraryService
  featureChat: HarnessFeatureChat
  browserSessionManager: BrowserSessionManager
  pageTitleBrowserSessionManager: BrowserSessionManager
  refreshComponents: () => Promise<void>
}> {
  const capabilities = new CapabilityRegistry()
  capabilities.registerProvider(new BuiltinCapabilityProvider())
  await capabilities.refreshProviders()
  const catalog = new CapabilityCatalog(capabilities)

  // Tool calls must not expose agent.run recursively, so this registry omits
  // the agent runtime; the workflow registry below includes it.
  const browserSessionManager = new BrowserSessionManager()
  ctx.effect(() => () => {
    void browserSessionManager.closeAll()
  })
  // Quick task creation opens pages in a separate headless browser so it never
  // replaces or closes the browser currently running a task.
  const pageTitleBrowserSessionManager = new BrowserSessionManager()
  ctx.effect(() => () => {
    void pageTitleBrowserSessionManager.closeAll()
  })
  const resolveTaskDir = (taskId: string): Promise<string> =>
    resolveTaskDirectory(dataDir, taskId)
  const toolExecutors = createBuiltinExecutorRegistry({
    dataDir,
    resolveTaskDir,
    browserSessionManager,
  })
  const executable = new Map(
    capabilities
      .listDefinitions()
      .filter((definition) => toolExecutors.has(definition.typeKey))
      .map((definition) => [definition.typeKey, definition]),
  )

  const agentRuntime = new HarnessAgentRuntime(ctx, {
    ...(toolApproval !== undefined
      ? { nodeToolApproval: toolApproval }
      : {}),
    nodeTypes: {
      get: (typeKey) => executable.get(typeKey),
    },
    executeNodeType: async (typeKey, input, signal) => {
      const type = capabilities.require(typeKey)
      const executor = toolExecutors.get(typeKey)
      if (executor == null) {
        throw new Error(`no executor for node type "${typeKey}"`)
      }
      const node = createNodeInstance(type, { id: `tool-${randomUUID()}` })
      const runId = `agent-tool-${randomUUID()}`
      return executor.execute({
        node,
        input,
        properties: {},
        signal,
        runContext: {
          runId,
          taskId: 'agent-tools',
          workflowId: 'agent-tools',
          status: 'running',
          startedAt: new Date().toISOString(),
          nodeStates: {},
          variables: {},
        },
      })
    },
  })

  const llmRuntime = new HarnessLlmRuntime(ctx)
  const aiDebug = new AiDebugRecorder(dataDir)
  const plannerRuntime = new LlmAgentRuntime(llmRuntime, {
    onCall: (record) => {
      aiDebug.record({ kind: 'planner_call', ...record })
    },
  })
  const webApiService = new WebApiService(
    new FileWebApiStore(join(dataDir, 'webapi.json')),
  )
  const mcpRuntime = new HarnessMcpRuntime()
  ctx.effect(() => () => {
    void mcpRuntime.closeAll()
  })
  const mcpService = new McpService(
    new FileMcpStore(join(dataDir, 'mcp.json')),
    mcpRuntime,
  )
  const nodeUpgrades = createBuiltinNodeUpgrades()
  const workflowExecutors = createBuiltinExecutorRegistry({
    dataDir,
    resolveTaskDir,
    llmRuntime,
    browserSessionManager,
    mcpSource: {
      async resolve(serverId, toolName) {
        const document = await mcpService.list()
        const server = document.servers.find((item) => item.id === serverId)
        const tool = document.tools.find(
          (item) => item.serverId === serverId && item.name === toolName,
        )
        return server === undefined || tool === undefined
          ? undefined
          : { server, tool }
      },
      call(serverId, toolName, args, signal) {
        return mcpService.callTool(serverId, toolName, args, signal)
      },
    },
    webApiSource: {
      async resolveMethod(id) {
        const document = await webApiService.list()
        const method = document.methods.find((item) => item.id === id)
        if (method === undefined) return undefined
        const provider = document.providers.find(
          (item) => item.id === method.providerId,
        )
        return provider === undefined ? undefined : { method, provider }
      },
    },
  })
  const componentManager = new ComponentManager({
    directory: componentsDir,
    capabilities,
    executors: [workflowExecutors, toolExecutors],
    nodeUpgrades,
    onChange: (change) => {
      workflowService.events.publish({
        type: 'component.changed',
        payload: change,
      })
    },
  })
  const refreshComponents = async (): Promise<void> => {
    await componentManager.refresh()
    for (const definition of capabilities.listDefinitions()) {
      if (toolExecutors.has(definition.typeKey)) {
        executable.set(definition.typeKey, definition)
      }
    }
  }
  const taskMemoryStore = new FileTaskMemoryStore(dataDir)
  await seedDefaultGlobalMemories(taskMemoryStore, dataDir)
  const workflowService = new WorkflowService({
    store: new FileTaskDocumentStore(dataDir),
    capabilities,
    autoStartNode,
    executors: (node) => workflowExecutors.resolve(node),
    runs: new FilePartitionedRunRecordStore(dataDir),
    taskRunStates: new FilePartitionedTaskRunStateStore(dataDir),
    partitions: new FilePartitionStore(join(dataDir, 'partitions.json')),
    settings: new FileGlobalTaskSettingsStore(
      join(dataDir, 'global-task-settings.json'),
    ),
    uiState: new FileUiStateStore(join(dataDir, 'ui-state.json')),
    tables: new TaskTableProvider(dataDir, { resolveTaskDir }),
    taskMemories: taskMemoryStore,
    webApis: webApiService,
    mcp: mcpService,
    components: componentManager,
    resetCounter: resetFlowCounter,
    nodeUpgrades,
    pwProfilesDir,
    rootDir,
    dataDir,
  })
  const stopBrowserSettingsListener = workflowService.events.subscribe(
    0,
    (event) => {
      if (event.type !== 'task.settings.changed' &&
          event.type !== 'task.browser.changed') {
        return
      }
      if (event.type === 'task.browser.changed') {
        if (event.taskId !== undefined) {
          void browserSessionManager.release(event.taskId)
        }
        return
      }
      if (
        event.type === 'task.settings.changed' &&
        (event.payload as { scope?: unknown }).scope === 'global-browser'
      ) {
        void browserSessionManager.closeAll()
      }
    },
  )
  ctx.effect(() => stopBrowserSettingsListener)

  const featureLibrary = new FeatureLibraryService({
    dbPath: featureLibraryPath,
  })
  ctx.effect(() => () => featureLibrary.close())
  const featureChat = new HarnessFeatureChat(ctx, {
    library: featureLibrary,
    dataDir,
    browserSessionManager,
    pwProfilesDir,
  })
  ctx.effect(() => () => {
    void featureChat.dispose()
  })
  const authoringService = new AuthoringService({
    service: workflowService,
    catalog,
    nodeTypes: capabilities,
    runtime: plannerRuntime,
    webApiService,
    mcpService,
    taskMemoryStore,
    featureLibrary,
    plansPath: join(dataDir, 'authoring-plans.json'),
  })
  const authoringChat = new HarnessAuthoringChat(ctx, {
    service: workflowService,
    authoring: authoringService,
    browserSessionManager,
    webApiService,
    mcpService,
    componentManager,
    featureLibrary,
    memoryStore: taskMemoryStore,
    dataDir,
    debugRecorder: aiDebug,
    pwProfilesDir,
  })
  const modelCatalog = new HarnessModelCatalog(ctx)
  return {
    agentRuntime,
    llmRuntime,
    workflowService,
    webApiService,
    mcpService,
    authoringService,
    authoringChat,
    modelCatalog,
    componentManager,
    featureLibrary,
    featureChat,
    browserSessionManager,
    pageTitleBrowserSessionManager,
    refreshComponents,
  }
}
