/** MCP client runtime backed by the official TypeScript SDK. */

import {
  Client,
  SSEClientTransport,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from '@modelcontextprotocol/client/stdio'
import { DATAMARTEN_VERSION, type McpCallResult, type McpServer } from '@datamarten/core'
import type {
  McpRuntime,
  McpRuntimeTool,
} from '@datamarten/service'

interface Session {
  client: Client
  transport: unknown
}

export class HarnessMcpRuntime implements McpRuntime {
  private readonly sessions = new Map<string, Session>()

  async listTools(server: McpServer): Promise<McpRuntimeTool[]> {
    const client = await this.clientFor(server)
    const result = await client.listTools()
    return result.tools.map((tool) => ({
      name: tool.name,
      ...(tool.title !== undefined ? { title: tool.title } : {}),
      ...(tool.description !== undefined
        ? { description: tool.description }
        : {}),
      ...(isRecord(tool.inputSchema)
        ? { inputSchema: tool.inputSchema }
        : {}),
      ...(isRecord(tool.outputSchema)
        ? { outputSchema: tool.outputSchema }
        : {}),
      ...(tool.annotations !== undefined
        ? {
            annotations: {
              ...(tool.annotations.readOnlyHint !== undefined
                ? { readOnlyHint: tool.annotations.readOnlyHint }
                : {}),
              ...(tool.annotations.destructiveHint !== undefined
                ? { destructiveHint: tool.annotations.destructiveHint }
                : {}),
              ...(tool.annotations.idempotentHint !== undefined
                ? { idempotentHint: tool.annotations.idempotentHint }
                : {}),
              ...(tool.annotations.openWorldHint !== undefined
                ? { openWorldHint: tool.annotations.openWorldHint }
                : {}),
            },
          }
        : {}),
    }))
  }

  async callTool(
    server: McpServer,
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpCallResult> {
    const client = await this.clientFor(server)
    const result = await client.callTool(
      { name: tool, arguments: args },
      { timeout: server.timeoutMs, ...(signal !== undefined ? { signal } : {}) },
    )
    const content = Array.isArray(result.content) ? result.content : []
    const text = content
      .filter(
        (block): block is { type: 'text'; text: string } =>
          block != null &&
          typeof block === 'object' &&
          (block as { type?: unknown }).type === 'text',
      )
      .map((block) => block.text)
      .join('\n')
    return {
      isError: result.isError === true,
      content,
      text:
        text.length > 0
          ? text
          : content.length > 0
            ? JSON.stringify(content)
            : '',
      ...(result.structuredContent !== undefined
        ? { structuredContent: result.structuredContent }
        : {}),
    }
  }

  async close(serverId: string): Promise<void> {
    const session = this.sessions.get(serverId)
    if (session === undefined) return
    this.sessions.delete(serverId)
    await session.client.close().catch(() => undefined)
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((id) => this.close(id)))
  }

  private async clientFor(server: McpServer): Promise<Client> {
    const existing = this.sessions.get(server.id)
    if (existing !== undefined) return existing.client
    const client = new Client(
      { name: 'datamarten', version: DATAMARTEN_VERSION },
      { capabilities: {} },
    )
    const transport = this.transportFor(server)
    await client.connect(transport as never)
    this.sessions.set(server.id, { client, transport })
    return client
  }

  private transportFor(server: McpServer): unknown {
    if (server.transport === 'stdio') {
      if (server.command == null || server.command.length === 0) {
        throw new Error(`MCP server "${server.name}" has no command`)
      }
      return new StdioClientTransport({
        command: server.command,
        args: server.args,
        env: { ...getDefaultEnvironment(), ...server.env },
        ...(server.cwd !== undefined ? { cwd: server.cwd } : {}),
        stderr: 'pipe',
      })
    }
    if (server.url == null || server.url.length === 0) {
      throw new Error(`MCP server "${server.name}" has no URL`)
    }
    const url = new URL(server.url)
    const requestInit = { headers: server.headers }
    return server.transport === 'sse'
      ? new SSEClientTransport(url, { requestInit })
      : new StreamableHTTPClientTransport(url, { requestInit })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}
