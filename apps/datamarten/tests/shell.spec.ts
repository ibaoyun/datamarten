import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startStaticServer } from '@datamarten/adapter-standalone'
import { startStandaloneShell } from '../src/shell.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function webRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-shell-'))
  await writeFile(
    join(dir, 'index.html'),
    '<!doctype html><title>DataMarten</title>',
  )
  await writeFile(join(dir, 'main.dart.js'), 'console.log("editor")')
  return dir
}

describe('standalone shell', () => {
  it('serves the editor build with SPA fallback', async () => {
    const root = await webRoot()
    const server = await startStaticServer({ rootDir: root })
    cleanups.push(async () => {
      await server.close()
      await rm(root, { recursive: true, force: true })
    })

    const index = await fetch(`${server.url}/`)
    expect(index.status).toBe(200)
    expect(await index.text()).toContain('DataMarten')

    const js = await fetch(`${server.url}/main.dart.js`)
    expect(js.headers.get('content-type')).toContain('javascript')

    const fallback = await fetch(`${server.url}/some/route`)
    expect(await fallback.text()).toContain('DataMarten')
  })

  it('starts runtime and editor together without opening a browser', async () => {
    const root = await webRoot()
    const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-shell-data-'))
    const shell = await startStandaloneShell({
      webRoot: root,
      dataDir,
      open: false,
    })
    cleanups.push(async () => {
      await shell.close()
      await rm(root, { recursive: true, force: true })
      await rm(dataDir, { recursive: true, force: true })
    })

    expect(shell.editorUrl).toContain('api=')
    expect(shell.editorUrl).toContain('token=')
    const editor = await fetch(shell.editorUrl)
    expect(editor.status).toBe(200)
    expect(await editor.text()).toContain('DataMarten')

    const health = await fetch(`${shell.runtime.server.url}/health`, {
      headers: {
        authorization: `Bearer ${shell.runtime.server.token}`,
      },
    })
    expect(health.status).toBe(200)
  })
})
