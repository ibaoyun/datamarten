/** Calls one tool on a managed MCP server. */

import type {
  McpCallResult,
  McpServer,
  McpTool,
} from '@datamarten/core'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export interface McpToolSource {
  resolve(
    serverId: string,
    tool: string,
  ): Promise<{ server: McpServer; tool: McpTool } | undefined>
  call(
    serverId: string,
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpCallResult>
}

export class McpToolExecutor implements NodeExecutor {
  constructor(private readonly source: McpToolSource) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = {
      ...((context.input != null && typeof context.input === 'object'
        ? context.input
        : {}) as Record<string, unknown>),
    }
    const serverId = String(input['server'] ?? '')
    const toolName = String(input['tool'] ?? '')
    if (serverId.length === 0) throw new Error('mcp.call requires a server')
    if (toolName.length === 0) throw new Error('mcp.call requires a tool')
    delete input['server']
    delete input['tool']
    delete input['timeoutMs']
    const resolved = await this.source.resolve(serverId, toolName)
    if (resolved === undefined) {
      throw new Error(`MCP tool "${toolName}" does not exist on "${serverId}"`)
    }
    const result = await this.source.call(
      serverId,
      toolName,
      input,
      context.signal,
    )
    return {
      ok: !result.isError,
      isError: result.isError,
      text: result.text,
      content: result.content,
      ...(result.structuredContent !== undefined
        ? { structured: result.structuredContent }
        : {}),
    }
  }
}
