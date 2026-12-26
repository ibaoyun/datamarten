import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vitest'
import { createMcpService } from '@datamarten/mcp-server'
import { startStandaloneServer } from '../src/index.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

describe('standalone MCP endpoint', () => {
  it('rejects unauthorized requests and serves MCP task tools over /mcp', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-mcp-http-'))
    const { service } = createMcpService({ dataDir })
    await service.createTask({ name: 'HTTP Task' })
    const server = await startStandaloneServer({
      workflowService: service,
    })
    cleanups.push(async () => {
      await server.close()
      await rm(dataDir, { recursive: true, force: true })
    })

    const unauthorized = await fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      }),
    })
    expect(unauthorized.status).toBe(401)

    const transport = new StreamableHTTPClientTransport(
      new URL(`${server.url}/mcp`),
      {
        requestInit: {
          headers: { Authorization: `Bearer ${server.token}` },
        },
      },
    )
    const client = new Client(
      { name: 'mcp-http-test', version: '1.0.0' },
      { capabilities: {}, versionNegotiation: { mode: 'auto' } },
    )
    cleanups.push(async () => {
      await client.close()
    })
    await client.connect(transport)

    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        'task_list',
        'task_status',
        'task_run',
        'task_stop',
        'task_continue',
        'task_pause',
        'task_result',
        'partition_list',
      ]),
    )
    const listed = await client.callTool({
      name: 'task_list',
      arguments: {},
    })
    const text = (
      listed.content as Array<{ type?: string; text?: string }>
    ).find((block) => block.type === 'text')?.text
    expect(JSON.parse(text ?? '{}').tasks).toHaveLength(1)
  })
})
