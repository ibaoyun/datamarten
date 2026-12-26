import { describe, expect, it } from 'vitest'
import {
  McpService,
  MemoryMcpStore,
  type McpRuntime,
} from '../src/mcp_service.ts'

function runtime(): McpRuntime {
  return {
    async listTools() {
      return [
        {
          name: 'search',
          title: '搜索',
          inputSchema: {
            type: 'object',
            properties: { keyword: { type: 'string' } },
          },
        },
      ]
    },
    async callTool(_server, tool) {
      return { isError: false, content: [], text: `called:${tool}` }
    },
    async close() {},
  }
}

describe('McpService', () => {
  it('caches tools and enforces the allowlist', async () => {
    const service = new McpService(
      new MemoryMcpStore(),
      runtime(),
      () => 'server-1',
    )
    const server = await service.createServer({
      name: '公告服务',
      transport: 'http',
      url: 'https://example.com/mcp',
      toolAllowlist: ['search'],
    })
    expect(server.id).toBe('server-1')
    const tools = await service.refreshTools(server.id)
    expect(tools.map((tool) => tool.name)).toEqual(['search'])
    expect(await service.listTools(server.id)).toHaveLength(1)
    await expect(
      service.callTool(server.id, 'delete', {}),
    ).rejects.toThrow(/not allowed/)
    expect(await service.callTool(server.id, 'search', {})).toMatchObject({
      isError: false,
      text: 'called:search',
    })
  })
})
