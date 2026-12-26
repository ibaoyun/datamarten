import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DATAMARTEN_VERSION } from '@datamarten/core'
import { apply, name } from '../src/index.ts'

describe('adapter-harness skeleton', () => {
  it('provides the DataMarten host facade', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-host-facade-'))
    const ctx = new Context()
    try {
      await apply(ctx, { dataDir })

      expect(name).toBe('datamarten')
      expect(ctx.get('datamarten')).toMatchObject({
        name: 'datamarten',
        version: DATAMARTEN_VERSION,
        dataDir,
        kernel: { name: 'datamarten', harness: true },
        agentRuntime: expect.anything(),
        workflowService: expect.anything(),
      })
    } finally {
      await ctx.fiber.dispose()
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('can be disabled without removing the profile row', () => {
    const ctx = new Context()
    apply(ctx, { enabled: false })
    expect(ctx.get('datamarten')).toBeUndefined()
  })

  it('starts the editor and API when configured', async () => {
    const webRoot = await mkdtemp(join(tmpdir(), 'datamarten-editor-'))
    await writeFile(join(webRoot, 'index.html'), '<title>DataMarten</title>')
    const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-host-'))
    const ctx = new Context()
    try {
      await apply(ctx, {
        dataDir,
        editor: {
          apiPort: 0,
          webPort: 0,
          bootstrapPort: 0,
          webRoot,
        },
      })
      const host = ctx.get('datamarten') as {
        editorUrl?: string
        bootstrapUrl?: string
      }
      expect(host.editorUrl).toBeTypeOf('string')
      expect(host.bootstrapUrl).toContain('/bootstrap')
      const response = await fetch(host.editorUrl!)
      expect(await response.text()).toContain('DataMarten')

      const bootstrap = await fetch(host.bootstrapUrl!, {
        headers: { origin: 'http://127.0.0.1:3080' },
      })
      expect(bootstrap.status).toBe(200)
      const config = (await bootstrap.json()) as {
        editorUrl: string
        apiUrl: string
        token: string
      }
      expect(config.editorUrl).toContain('http://127.0.0.1:')
      expect(config.apiUrl).toContain('http://127.0.0.1:')
      expect(config.token.length).toBeGreaterThan(20)

      const denied = await fetch(host.bootstrapUrl!)
      expect(denied.status).toBe(403)
    } finally {
      await ctx.fiber.dispose()
      await rm(webRoot, { recursive: true, force: true })
      await rm(dataDir, { recursive: true, force: true })
    }
  })
  it('derives tasks, components and profiles from one rootDir', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-root-'))
    const ctx = new Context()
    try {
      await apply(ctx, { rootDir: root })
      const host = ctx.get('datamarten') as {
        rootDir: string
        dataDir: string
        componentsDir: string
        pwProfilesDir: string
      }
      expect(host.rootDir).toBe(root)
      expect(host.dataDir).toBe(join(root, 'tasks'))
      expect(host.componentsDir).toBe(join(root, 'components'))
      expect(host.pwProfilesDir).toBe(join(root, 'pwprofiles'))
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })

})
