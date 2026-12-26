import { createHash, randomUUID } from 'node:crypto'
import {
  mcpDocumentSchema,
  mcpServerSchema,
  type McpCallResult,
  type McpDocument,
  type McpServer,
  type McpTool,
} from '@datamarten/core'

export interface McpRuntimeTool {
  name: string
  title?: string
  description?: string
  inputSchema?: Record<string, unknown>
  outputSchema?: Record<string, unknown>
  annotations?: McpTool['annotations']
}

export interface McpRuntime {
  listTools(server: McpServer): Promise<McpRuntimeTool[]>
  callTool(
    server: McpServer,
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpCallResult>
  close(serverId: string): Promise<void>
}

export interface McpStore {
  read(): Promise<McpDocument>
  write(document: McpDocument): Promise<void>
}

export class MemoryMcpStore implements McpStore {
  private document: McpDocument = { servers: [], tools: [] }

  async read(): Promise<McpDocument> {
    return structuredClone(this.document)
  }

  async write(document: McpDocument): Promise<void> {
    this.document = structuredClone(document)
  }
}

export class McpService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly store: McpStore,
    private readonly runtime: McpRuntime,
    private readonly idFactory: () => string = randomUUID,
  ) {}

  async list(): Promise<McpDocument> {
    return this.store.read()
  }

  async listServers(): Promise<McpServer[]> {
    return (await this.store.read()).servers
  }

  async listTools(serverId: string): Promise<McpTool[]> {
    return (await this.store.read()).tools.filter(
      (tool) => tool.serverId === serverId,
    )
  }

  async getTool(serverId: string, tool: string): Promise<McpTool | undefined> {
    return (await this.store.read()).tools.find(
      (item) => item.serverId === serverId && item.name === tool,
    )
  }

  async createServer(
    input: Partial<McpServer> & { name: string },
  ): Promise<McpServer> {
    return this.mutate((document) => {
      const now = new Date().toISOString()
      const server = mcpServerSchema.parse({
        id: input.id ?? this.idFactory(),
        name: input.name,
        description: input.description,
        transport: input.transport ?? 'stdio',
        command: input.command,
        args: input.args ?? [],
        cwd: input.cwd,
        env: input.env ?? {},
        url: input.url,
        headers: input.headers ?? {},
        enabled: input.enabled !== false,
        timeoutMs: input.timeoutMs ?? 30000,
        toolAllowlist: input.toolAllowlist ?? [],
        createdAt: now,
        updatedAt: now,
      })
      if (document.servers.some((item) => item.id === server.id)) {
        throw new Error(`MCP server "${server.id}" already exists`)
      }
      document.servers.push(server)
      return server
    })
  }

  async updateServer(
    id: string,
    patch: Partial<McpServer>,
  ): Promise<McpServer> {
    return this.mutate((document) => {
      const index = document.servers.findIndex((item) => item.id === id)
      if (index < 0) throw new Error(`MCP server "${id}" does not exist`)
      const next = mcpServerSchema.parse({
        ...document.servers[index],
        ...patch,
        id,
        updatedAt: new Date().toISOString(),
      })
      document.servers[index] = next
      return next
    })
  }

  async deleteServer(id: string): Promise<boolean> {
    const deleted = await this.mutate((document) => {
      const index = document.servers.findIndex((item) => item.id === id)
      if (index < 0) return false
      document.servers.splice(index, 1)
      document.tools = document.tools.filter((tool) => tool.serverId !== id)
      return true
    })
    await this.runtime.close(id).catch(() => undefined)
    return deleted
  }

  /** Merge tools restored from an exported task document into the cache. */
  async importTools(
    serverId: string,
    tools: readonly McpTool[],
    options: { replaceAll?: boolean } = {},
  ): Promise<McpTool[]> {
    return this.mutate((document) => {
      if (!document.servers.some((server) => server.id === serverId)) {
        throw new Error(`MCP server "${serverId}" does not exist`)
      }
      const names = new Set(tools.map((tool) => tool.name))
      document.tools = [
        ...document.tools.filter(
          (tool) =>
            tool.serverId !== serverId ||
            (!options.replaceAll && !names.has(tool.name)),
        ),
        ...structuredClone(
          tools.map((tool) => ({
            ...tool,
            serverId,
          })),
        ),
      ]
      return document.tools.filter((tool) => tool.serverId === serverId)
    })
  }

  /** Connect, fetch tools, and replace the cached list. */
  async refreshTools(serverId: string): Promise<McpTool[]> {
    const document = await this.store.read()
    const server = document.servers.find((item) => item.id === serverId)
    if (server === undefined) {
      throw new Error(`MCP server "${serverId}" does not exist`)
    }
    if (!server.enabled) throw new Error(`MCP server "${server.name}" is disabled`)
    const tools = await this.runtime.listTools(server)
    const fetchedAt = new Date().toISOString()
    const cached = tools.map((tool) => ({
      serverId,
      name: tool.name,
      ...(tool.title !== undefined ? { title: tool.title } : {}),
      ...(tool.description !== undefined
        ? { description: tool.description }
        : {}),
      ...(tool.inputSchema !== undefined
        ? { inputSchema: tool.inputSchema }
        : {}),
      ...(tool.outputSchema !== undefined
        ? { outputSchema: tool.outputSchema }
        : {}),
      ...(tool.annotations !== undefined
        ? { annotations: tool.annotations }
        : {}),
      schemaHash: hashSchema(tool.inputSchema),
      fetchedAt,
    }))
    await this.mutate((value) => {
      value.tools = [
        ...value.tools.filter((tool) => tool.serverId !== serverId),
        ...cached,
      ]
    })
    return cached
  }

  async callTool(
    serverId: string,
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpCallResult> {
    const document = await this.store.read()
    const server = document.servers.find((item) => item.id === serverId)
    if (server === undefined) {
      throw new Error(`MCP server "${serverId}" does not exist`)
    }
    if (!server.enabled) throw new Error(`MCP server "${server.name}" is disabled`)
    if (
      server.toolAllowlist.length > 0 &&
      !server.toolAllowlist.includes(tool)
    ) {
      throw new Error(`MCP tool "${tool}" is not allowed on this server`)
    }
    return this.runtime.callTool(server, tool, args, signal)
  }

  private mutate<T>(apply: (document: McpDocument) => T): Promise<T> {
    const next = this.queue.then(async () => {
      const document = mcpDocumentSchema.parse(await this.store.read())
      const result = apply(document)
      await this.store.write(document)
      return result
    })
    this.queue = next.catch(() => undefined)
    return next
  }
}

function hashSchema(schema: Record<string, unknown> | undefined): string {
  return createHash('sha256')
    .update(JSON.stringify(schema ?? {}))
    .digest('hex')
    .slice(0, 16)
}
