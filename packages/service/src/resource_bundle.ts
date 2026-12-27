import {
  mcpServerSchema,
  mcpToolSchema,
  webApiMethodSchema,
  webApiProviderSchema,
  type McpServer,
  type McpTool,
  type NodeExample,
  type NodeSideEffect,
  type ParamTreeSpec,
  type Task,
  type WebApiMethod,
  type WebApiProvider,
  type WebApiParam,
} from '@datamarten/core'
import type { McpService } from './mcp_service.ts'
import type { WebApiService } from './webapi_service.ts'

/** Portable custom-component definition referenced by a task. */
export interface ComponentResource {
  id: string
  title: string
  description: string
  version: number
  migrations: Array<{
    from: number
    to: number
    description?: string
    renameInputs?: Record<string, string>
    removeInputs?: string[]
    renameOutputs?: Record<string, string>
  }>
  tags: string[]
  input: ParamTreeSpec
  output: ParamTreeSpec
  whenToUse?: string
  whenNotToUse?: string
  examples: NodeExample[]
  sideEffects: NodeSideEffect[]
  idempotent: boolean
  retryable: boolean
  timeoutMs: number
  memoryMb: number
  script: string
}

/** Minimal component service surface needed for task export/import. */
export interface TaskComponentService {
  list(): Promise<Array<{ id: string }>>
  get(id: string): Promise<ComponentResource | undefined>
  create(input: ComponentResource): Promise<unknown>
  update(
    id: string,
    patch: Omit<Partial<ComponentResource>, 'id'>,
  ): Promise<unknown>
}

/** Global resources referenced by a task document. */
export interface TaskExportResources {
  webApis?: {
    providers: WebApiProvider[]
    methods: WebApiMethod[]
  }
  mcp?: {
    servers: McpServer[]
    tools: McpTool[]
  }
  components?: ComponentResource[]
}

export interface ImportedResourceResult {
  webApiMethods: number
  mcpServers: number
  components: number
  warnings: string[]
}

export type ResourceImportMode = 'merge' | 'sync'

function nodeParamValue(
  node: { input: { children: Array<{ name: string; value?: unknown }> } },
  name: string,
): string | undefined {
  const child = node.input.children.find((item) => item.name === name)
  return typeof child?.value === 'string' ? child.value : undefined
}

/** Collect only the global resources actually referenced by task nodes. */
export async function collectTaskExportResources(
  task: Task,
  webApis: WebApiService | undefined,
  mcp: McpService | undefined,
  components?: TaskComponentService,
): Promise<TaskExportResources | undefined> {
  const methodIds = new Set<string>()
  const serverIds = new Set<string>()
  const componentIds = new Set<string>()
  for (const workflow of task.workflows) {
    for (const node of Object.values(workflow.nodes)) {
      if (node.typeKey === 'api.method') {
        const methodId = nodeParamValue(node, 'method')
        if (methodId !== undefined && methodId.length > 0) methodIds.add(methodId)
      }
      if (node.typeKey === 'mcp.call') {
        const serverId = nodeParamValue(node, 'server')
        if (serverId !== undefined && serverId.length > 0) serverIds.add(serverId)
      }
      if (node.typeKey.startsWith('component.')) {
        const componentId = node.typeKey.slice('component.'.length)
        if (componentId.length > 0) componentIds.add(componentId)
      }
    }
  }

  const resources: TaskExportResources = {}
  if (methodIds.size > 0 && webApis != null) {
    const document = await webApis.list()
    const methods = document.methods.filter((method) =>
      methodIds.has(method.id),
    )
    const providerIds = new Set(methods.map((method) => method.providerId))
    const providers = document.providers.filter((provider) =>
      providerIds.has(provider.id),
    )
    if (methods.length > 0) {
      resources.webApis = {
        providers: structuredClone(providers),
        methods: structuredClone(methods),
      }
    }
  }
  if (serverIds.size > 0 && mcp != null) {
    const document = await mcp.list()
    const servers = document.servers.filter((server) =>
      serverIds.has(server.id),
    )
    if (servers.length > 0) {
      resources.mcp = {
        servers: structuredClone(servers),
        tools: structuredClone(
          document.tools.filter((tool) => serverIds.has(tool.serverId)),
        ),
      }
    }
  }
  if (componentIds.size > 0 && components != null) {
    const exported: ComponentResource[] = []
    for (const componentId of [...componentIds].sort()) {
      const detail = await components.get(componentId)
      if (detail !== undefined) exported.push(toComponentResource(detail))
    }
    if (exported.length > 0) resources.components = exported
  }
  return resources.webApis !== undefined ||
    resources.mcp !== undefined ||
    resources.components !== undefined
    ? resources
    : undefined
}

function toComponentResource(detail: ComponentResource): ComponentResource {
  return {
    id: detail.id,
    title: detail.title,
    description: detail.description,
    version: detail.version,
    migrations: structuredClone(detail.migrations ?? []),
    tags: [...(detail.tags ?? [])],
    input: structuredClone(detail.input),
    output: structuredClone(detail.output),
    ...(detail.whenToUse !== undefined
      ? { whenToUse: detail.whenToUse }
      : {}),
    ...(detail.whenNotToUse !== undefined
      ? { whenNotToUse: detail.whenNotToUse }
      : {}),
    examples: structuredClone(detail.examples ?? []),
    sideEffects: [...(detail.sideEffects ?? [])],
    idempotent: detail.idempotent ?? false,
    retryable: detail.retryable ?? false,
    timeoutMs: detail.timeoutMs ?? 30000,
    memoryMb: detail.memoryMb ?? 128,
    script: detail.script,
  }
}

/** Validate and import referenced resources, remapping ids in the task. */
export async function importTaskExportResources(
  task: Task,
  raw: unknown,
  webApis: WebApiService | undefined,
  mcp: McpService | undefined,
  components: TaskComponentService | undefined,
  idFactory: () => string,
  options: { mode?: ResourceImportMode } = {},
): Promise<ImportedResourceResult> {
  const resources = parseResources(raw)
  const mode = options.mode ?? 'merge'
  const warnings: string[] = []
  let importedMethods = 0
  let importedServers = 0
  let importedComponents = 0

  if (
    resources.webApis != null &&
    (resources.webApis.providers.length > 0 ||
      resources.webApis.methods.length > 0)
  ) {
    if (webApis == null) {
      throw new Error('WebAPI management is not available in this environment')
    }
    importedMethods = await importWebApis(
      task,
      resources.webApis,
      webApis,
      idFactory,
      warnings,
      mode,
    )
  }

  if (resources.mcp != null && resources.mcp.servers.length > 0) {
    if (mcp == null) {
      throw new Error('MCP management is not available in this environment')
    }
    importedServers = await importMcp(
      task,
      resources.mcp,
      mcp,
      idFactory,
      warnings,
      mode,
    )
  }

  if (resources.components != null && resources.components.length > 0) {
    if (components == null) {
      throw new Error(
        'component management is not available in this environment',
      )
    }
    importedComponents = await importComponents(
      task,
      resources.components,
      components,
      warnings,
      mode,
    )
  }

  return {
    webApiMethods: importedMethods,
    mcpServers: importedServers,
    components: importedComponents,
    warnings,
  }
}

function parseResources(raw: unknown): TaskExportResources {
  if (raw == null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('export resources must be an object')
  }
  const value = raw as {
    webApis?: { providers?: unknown; methods?: unknown }
    mcp?: { servers?: unknown; tools?: unknown }
    components?: unknown
  }
  const providers = webApiProviderSchema.array().safeParse(
    value.webApis?.providers ?? [],
  )
  const methods = webApiMethodSchema.array().safeParse(
    value.webApis?.methods ?? [],
  )
  const servers = mcpServerSchema.array().safeParse(
    value.mcp?.servers ?? [],
  )
  const tools = mcpToolSchema.array().safeParse(value.mcp?.tools ?? [])
  if (!providers.success) {
    throw new Error(`invalid exported WebAPI providers: ${providers.error.message}`)
  }
  if (!methods.success) {
    throw new Error(`invalid exported WebAPI methods: ${methods.error.message}`)
  }
  if (!servers.success) {
    throw new Error(`invalid exported MCP servers: ${servers.error.message}`)
  }
  if (!tools.success) {
    throw new Error(`invalid exported MCP tools: ${tools.error.message}`)
  }
  const rawComponents = value.components ?? []
  if (!Array.isArray(rawComponents)) {
    throw new Error('invalid exported components: expected an array')
  }
  const components = rawComponents.map((item, index) => {
    if (item == null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`invalid exported component at index ${index}`)
    }
    const record = item as Record<string, unknown>
    const id = record['id']
    const script = record['script']
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error(`invalid exported component at index ${index}: missing id`)
    }
    if (typeof script !== 'string' || script.trim().length === 0) {
      throw new Error(
        `invalid exported component "${id}": missing script`,
      )
    }
    return structuredClone({ ...record, id, script }) as unknown as ComponentResource
  })
  return {
    ...(providers.data.length > 0 || methods.data.length > 0
      ? {
          webApis: {
            providers: providers.data,
            methods: methods.data,
          },
        }
      : {}),
    ...(servers.data.length > 0
      ? {
          mcp: { servers: servers.data, tools: tools.data },
        }
      : {}),
    ...(components.length > 0 ? { components } : {}),
  }
}

async function importWebApis(
  task: Task,
  resources: NonNullable<TaskExportResources['webApis']>,
  service: WebApiService,
  idFactory: () => string,
  warnings: string[],
  mode: ResourceImportMode,
): Promise<number> {
  const document = await service.list()
  const providers = new Map(
    document.providers.map((provider) => [provider.id, provider]),
  )
  const methods = new Map(document.methods.map((method) => [method.id, method]))
  const providerIds = new Set(providers.keys())
  const methodIds = new Set(methods.keys())
  const providerMap = new Map<string, string>()
  const methodMap = new Map<string, string>()

  for (const provider of resources.providers) {
    const existing = providers.get(provider.id)
    if (existing == null) {
      await service.createProvider(structuredClone(provider))
      providers.set(provider.id, provider)
      providerMap.set(provider.id, provider.id)
      continue
    }
    if (sameProvider(existing, provider)) {
      providerMap.set(provider.id, provider.id)
      continue
    }
    if (mode === 'sync') {
      const updated = await service.updateProvider(provider.id, {
        name: provider.name,
        baseUrl: provider.baseUrl,
        description: provider.description,
        headers: provider.headers,
      })
      providers.set(updated.id, updated)
      providerMap.set(provider.id, provider.id)
      continue
    }
    const nextId = uniqueId(providerIds, idFactory)
    const created = await service.createProvider({
      ...structuredClone(provider),
      id: nextId,
      name: `${provider.name}（导入）`,
    })
    providers.set(created.id, created)
    providerMap.set(provider.id, created.id)
  }

  for (const method of resources.methods) {
    const providerId =
      providerMap.get(method.providerId) ?? method.providerId
    const existing = methods.get(method.id)
    if (existing == null) {
      const created = await service.createMethod({
        ...structuredClone(method),
        id: method.id,
        providerId,
      })
      methods.set(created.id, created)
      methodMap.set(method.id, created.id)
      continue
    }
    if (
      existing.providerId === providerId &&
      sameMethod(existing, method)
    ) {
      methodMap.set(method.id, method.id)
      continue
    }
    if (mode === 'sync') {
      const updated = await service.updateMethod(method.id, {
        providerId,
        name: method.name,
        title: method.title,
        description: method.description,
        httpMethod: method.httpMethod,
        path: method.path,
        contentType: method.contentType,
        inputParams: method.inputParams,
        outputParams: method.outputParams,
      })
      methods.set(updated.id, updated)
      methodMap.set(method.id, method.id)
      continue
    }
    const nextId = uniqueId(methodIds, idFactory)
    const created = await service.createMethod({
      ...structuredClone(method),
      id: nextId,
      providerId,
      name: `${method.name}_imported`,
    })
    methods.set(created.id, created)
    methodMap.set(method.id, created.id)
  }

  for (const workflow of task.workflows) {
    for (const node of Object.values(workflow.nodes)) {
      if (node.typeKey !== 'api.method') continue
      const child = node.input.children.find((item) => item.name === 'method')
      if (child == null || typeof child.value !== 'string') continue
      const mapped = methodMap.get(child.value)
      if (mapped !== undefined) child.value = mapped
      else if (!resources.methods.some((item) => item.id === child.value)) {
        warnings.push(`WebAPI method "${child.value}" was not included`)
      }
    }
  }
  return methodMap.size
}

async function importMcp(
  task: Task,
  resources: NonNullable<TaskExportResources['mcp']>,
  service: McpService,
  idFactory: () => string,
  warnings: string[],
  mode: ResourceImportMode,
): Promise<number> {
  const document = await service.list()
  const servers = new Map(document.servers.map((server) => [server.id, server]))
  const serverIds = new Set(servers.keys())
  const serverMap = new Map<string, string>()

  for (const server of resources.servers) {
    const existing = servers.get(server.id)
    if (existing == null) {
      const created = await service.createServer(structuredClone(server))
      servers.set(created.id, created)
      serverMap.set(server.id, server.id)
      continue
    }
    if (sameServer(existing, server)) {
      serverMap.set(server.id, server.id)
      continue
    }
    if (mode === 'sync') {
      const updated = await service.updateServer(server.id, {
        name: server.name,
        description: server.description,
        transport: server.transport,
        command: server.command,
        args: server.args,
        cwd: server.cwd,
        env: server.env,
        url: server.url,
        headers: server.headers,
        enabled: server.enabled,
        timeoutMs: server.timeoutMs,
        toolAllowlist: server.toolAllowlist,
      })
      servers.set(updated.id, updated)
      serverMap.set(server.id, server.id)
      continue
    }
    const nextId = uniqueId(serverIds, idFactory)
    const created = await service.createServer({
      ...structuredClone(server),
      id: nextId,
      name: `${server.name}（导入）`,
    })
    servers.set(created.id, created)
    serverMap.set(server.id, created.id)
  }

  for (const [oldServerId, newServerId] of serverMap) {
    const tools = resources.tools
      .filter((tool) => tool.serverId === oldServerId)
      .map((tool) => ({ ...structuredClone(tool), serverId: newServerId }))
    if (tools.length > 0 || mode === 'sync') {
      await service.importTools(newServerId, tools, {
        replaceAll: mode === 'sync',
      })
    }
  }

  for (const workflow of task.workflows) {
    for (const node of Object.values(workflow.nodes)) {
      if (node.typeKey !== 'mcp.call') continue
      const child = node.input.children.find((item) => item.name === 'server')
      if (child == null || typeof child.value !== 'string') continue
      const mapped = serverMap.get(child.value)
      if (mapped !== undefined) child.value = mapped
      else if (!resources.servers.some((item) => item.id === child.value)) {
        warnings.push(`MCP server "${child.value}" was not included`)
      }
    }
  }
  return serverMap.size
}

function uniqueId(existing: Set<string>, idFactory: () => string): string {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const id = idFactory()
    if (!existing.has(id)) {
      existing.add(id)
      return id
    }
  }
  throw new Error('could not allocate a unique resource id')
}

async function importComponents(
  task: Task,
  resources: ComponentResource[],
  service: TaskComponentService,
  warnings: string[],
  mode: ResourceImportMode,
): Promise<number> {
  const existingComponents = new Map(
    (await service.list()).map((component) => [component.id, component]),
  )
  const ids = new Set(existingComponents.keys())
  let imported = 0

  for (const component of resources) {
    const existing = existingComponents.get(component.id)
    if (existing == null) {
      await service.create(component)
      existingComponents.set(component.id, { id: component.id })
      ids.add(component.id)
      imported += 1
      continue
    }
    const existingDetail = await service.get(component.id)
    if (
      existingDetail !== undefined &&
      sameComponent(existingDetail, component)
    ) {
      continue
    }
    if (mode === 'sync') {
      const { id: _id, ...patch } = component
      void _id
      await service.update(component.id, patch)
      imported += 1
      continue
    }
    let nextId = `${component.id}_imported`
    let suffix = 2
    while (ids.has(nextId)) {
      nextId = `${component.id}_imported_${suffix}`
      suffix += 1
    }
    const copied: ComponentResource = { ...structuredClone(component), id: nextId }
    await service.create(copied)
    warnings.push(
      `component "${component.id}" already exists; imported as "${nextId}"`,
    )
    existingComponents.set(nextId, { id: nextId })
    ids.add(nextId)
    for (const workflow of task.workflows) {
      for (const node of Object.values(workflow.nodes)) {
        if (node.typeKey === `component.${component.id}`) {
          node.typeKey = `component.${nextId}`
        }
      }
    }
    imported += 1
  }
  return imported
}

function sameComponent(
  left: ComponentResource,
  right: ComponentResource,
): boolean {
  const signature = (component: ComponentResource) =>
    JSON.stringify({
      title: component.title,
      description: component.description,
      version: component.version,
      migrations: component.migrations ?? [],
      tags: component.tags ?? [],
      input: component.input,
      output: component.output,
      whenToUse: component.whenToUse,
      whenNotToUse: component.whenNotToUse,
      examples: component.examples ?? [],
      sideEffects: component.sideEffects ?? [],
      idempotent: component.idempotent,
      retryable: component.retryable,
      timeoutMs: component.timeoutMs,
      memoryMb: component.memoryMb,
      script: component.script,
    })
  return signature(left) === signature(right)
}

function stableMap(value: Record<string, string> | undefined): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(value ?? {}).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
  )
}

function sameProvider(left: WebApiProvider, right: WebApiProvider): boolean {
  return (
    left.name === right.name &&
    left.baseUrl === right.baseUrl &&
    left.description === right.description &&
    stableMap(left.headers) === stableMap(right.headers)
  )
}

function normalizeParams(params: readonly WebApiParam[] | undefined): unknown[] {
  return (params ?? []).map((param) => ({
    name: param.name,
    title: param.title,
    valueType: param.valueType,
    location: param.location,
    required: param.required,
    description: param.description,
    defaultValue: param.defaultValue,
    children: normalizeParams(param.children),
  }))
}

function sameMethod(left: WebApiMethod, right: WebApiMethod): boolean {
  return (
    left.name === right.name &&
    left.title === right.title &&
    left.description === right.description &&
    left.httpMethod === right.httpMethod &&
    left.path === right.path &&
    left.contentType === right.contentType &&
    JSON.stringify(normalizeParams(left.inputParams)) ===
      JSON.stringify(normalizeParams(right.inputParams)) &&
    JSON.stringify(normalizeParams(left.outputParams)) ===
      JSON.stringify(normalizeParams(right.outputParams))
  )
}

function sameServer(left: McpServer, right: McpServer): boolean {
  return (
    left.name === right.name &&
    left.transport === right.transport &&
    left.command === right.command &&
    JSON.stringify(left.args) === JSON.stringify(right.args) &&
    left.cwd === right.cwd &&
    stableMap(left.env) === stableMap(right.env) &&
    left.url === right.url &&
    stableMap(left.headers) === stableMap(right.headers) &&
    left.enabled === right.enabled &&
    left.timeoutMs === right.timeoutMs &&
    JSON.stringify(left.toolAllowlist) === JSON.stringify(right.toolAllowlist)
  )
}
