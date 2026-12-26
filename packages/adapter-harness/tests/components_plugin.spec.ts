import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { apply } from '../src/index.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

describe('Harness component integration', () => {
  it('loads component files into the catalog and supports component CRUD', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-components-host-'))
    const dataDir = join(root, 'tasks')
    const componentsDir = join(root, 'components')
    const webRoot = join(root, 'web')
    await mkdir(componentsDir, { recursive: true })
    await mkdir(webRoot, { recursive: true })
    await writeFile(join(webRoot, 'index.html'), '<title>DataMarten</title>')
    await writeFile(
      join(componentsDir, 'hello.mjs'),
      `/* @datamarten-component
{"id":"hello","title":"Hello","description":"Say hello","input":{"fields":[{"name":"name","valueType":"string","title":"Name"}]},"output":{"fields":[{"name":"text","valueType":"string"}]}}
*/
const args = JSON.parse(process.env.DATAMARTEN_ARGS ?? '{}')
console.log(JSON.stringify({ text: 'hello ' + (args.name ?? '') }))
`,
    )
    const ctx = new Context()
    cleanups.push(async () => {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    })
    await apply(ctx, {
      dataDir,
      componentsDir,
      editor: {
        apiPort: 0,
        webPort: 0,
        bootstrapPort: 0,
        webRoot,
      },
    })
    const host = ctx.get('datamarten') as { bootstrapUrl?: string }
    expect(host.bootstrapUrl).toBeTypeOf('string')
    const response = await fetch(host.bootstrapUrl!, {
      headers: { origin: 'http://127.0.0.1:3080' },
    })
    const config = (await response.json()) as { apiUrl: string; token: string }
    const headers = {
      authorization: `Bearer ${config.token}`,
      'content-type': 'application/json',
    }

    const catalog = (await (
      await fetch(`${config.apiUrl}/v1/catalog`, { headers })
    ).json()) as { capabilities: Array<{ typeKey: string; category?: string }> }
    expect(
      catalog.capabilities.find((item) => item.typeKey === 'component.hello'),
    ).toMatchObject({ category: 'component' })

    const createdResponse = await fetch(`${config.apiUrl}/v1/components`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'double',
        title: 'Double',
        description: 'Double a number',
        inputFields: [{ name: 'value', valueType: 'number', required: true }],
        outputFields: [{ name: 'result', valueType: 'number' }],
        script:
          'const args = JSON.parse(process.env.DATAMARTEN_ARGS ?? "{}")\nconsole.log(JSON.stringify({ result: Number(args.value) * 2 }))',
      }),
    })
    expect(createdResponse.status).toBe(201)
    const afterCreate = (await (
      await fetch(`${config.apiUrl}/v1/catalog`, { headers })
    ).json()) as { capabilities: Array<{ typeKey: string }> }
    expect(
      afterCreate.capabilities.some((item) => item.typeKey === 'component.double'),
    ).toBe(true)
  })
})
