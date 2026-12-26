import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/index.ts'

describe('DataMarten Harness MCP auto-registration', () => {
  it('registers the local MCP endpoint with Harness and cleans it up', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-mcp-plugin-'))
    const ctx = new Context()
    const dispose = vi.fn()
    let registered:
      | {
          name: string
          entry: {
            transport: string
            url: string
            headers: Record<string, string>
            toolLoading: string
          }
        }
      | undefined
    ctx.provide(
      'mcpManager' as never,
      {
        register(
          name: string,
          entry: {
            transport: string
            url: string
            headers: Record<string, string>
            toolLoading: string
          },
        ) {
          registered = { name, entry }
          return dispose
        },
      } as never,
    )
    const section = vi.fn()
    ctx.provide(
      'systemPrompt' as never,
      {
        getSectionOrder: () => 40,
        section,
      } as never,
    )
    try {
      await apply(ctx, { dataDir, mcp: { toolLoading: 'eager' } })
      const host = ctx.get('datamarten') as {
        apiUrl?: string
        mcpUrl?: string
      }
      expect(host.apiUrl).toContain('http://127.0.0.1:')
      expect(host.mcpUrl).toBe(`${host.apiUrl}/mcp`)
      await vi.waitFor(() => {
        expect(registered).toBeDefined()
      })
      expect(registered?.name).toBe('datamarten')
      expect(registered?.entry).toMatchObject({
        transport: 'streamable-http',
        url: host.mcpUrl,
        toolLoading: 'eager',
      })
      expect(registered?.entry.headers.Authorization).toMatch(
        /^Bearer .+/,
      )
      const initialized = await fetch(registered!.entry.url, {
        method: 'POST',
        headers: {
          ...registered!.entry.headers,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'plugin-test', version: '1.0.0' },
          },
        }),
      })
      expect(initialized.status).toBe(200)
      expect(initialized.headers.get('mcp-session-id')).toBeTypeOf('string')
      await initialized.body?.cancel()
      await vi.waitFor(() => {
        expect(section).toHaveBeenCalled()
      })
      expect(section.mock.calls[0]?.[0]).toMatchObject({
        name: 'datamarten',
      })
      expect(String(section.mock.calls[0]?.[0]?.text)).toContain(
        'mcp__datamarten__',
      )
      await ctx.fiber.dispose()
      expect(dispose).toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps the plugin mounted when MCP registration conflicts', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-mcp-conflict-'))
    const ctx = new Context()
    ctx.provide(
      'mcpManager' as never,
      {
        register() {
          throw new Error('server "datamarten" is already configured')
        },
      } as never,
    )
    try {
      await apply(ctx, { dataDir })
      expect(ctx.get('datamarten')).toBeDefined()
      const host = ctx.get('datamarten') as { apiUrl?: string }
      expect(host.apiUrl).toContain('http://127.0.0.1:')
    } finally {
      await ctx.fiber.dispose()
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
