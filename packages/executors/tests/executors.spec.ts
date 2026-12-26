import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createNodeInstance,
  type NodeExecutorContext,
  type NodeType,
  type RunContext,
} from '@datamarten/core'
import {
  HttpRequestExecutor,
  NodeExecutorRegistry,
  ScriptRunExecutor,
  createBuiltinExecutorRegistry,
} from '../src/index.ts'

const httpType: NodeType = {
  typeKey: 'http.request',
  title: 'HTTP',
  description: 'HTTP',
  version: 1,
  input: { fields: [{ name: 'url', valueType: 'string', required: true }] },
  output: { fields: [] },
  properties: { fields: [] },
}

const scriptType: NodeType = {
  typeKey: 'script.run',
  title: 'Script',
  description: 'Script',
  version: 1,
  input: { fields: [{ name: 'script', valueType: 'string', required: true }] },
  output: { fields: [] },
  properties: { fields: [] },
}

function context(
  type: NodeType,
  input: unknown,
  signal = new AbortController().signal,
): NodeExecutorContext {
  const runContext: RunContext = {
    runId: 'run-1',
    taskId: 'task-1',
    workflowId: 'wf-1',
    status: 'running',
    startedAt: new Date().toISOString(),
    nodeStates: {},
    variables: {},
  }
  return {
    node: createNodeInstance(type, { id: `node-${type.typeKey}` }),
    input,
    properties: {},
    signal,
    runContext,
  }
}

const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

async function startServer(): Promise<string> {
  const server = createServer((request, response) => {
    if (request.url === '/slow') {
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'text/plain' })
        response.end('slow')
      }, 500)
      return
    }
    if (request.url === '/missing') {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('nope')
      return
    }
    if (request.url === '/trickle') {
      response.writeHead(200, { 'content-type': 'text/plain' })
      let count = 0
      const interval = setInterval(() => {
        count += 1
        response.write('x')
        if (count >= 4) {
          clearInterval(interval)
          response.end()
        }
      }, 100)
      request.on('close', () => clearInterval(interval))
      return
    }
    if (request.url === '/binary') {
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
      })
      response.end(Buffer.from([1, 2, 3, 4]))
      return
    }
    if (request.url?.startsWith('/inspect')) {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(
          JSON.stringify({
            url: request.url,
            contentType: request.headers['content-type'] ?? '',
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      })
      return
    }
    if (request.url === '/echo') {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(Buffer.concat(chunks))
      })
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ok: true, method: request.method }))
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  return `http://127.0.0.1:${address.port}`
}

describe('HTTP executor', () => {
  it('returns status, headers and parsed JSON', async () => {
    const base = await startServer()
    const executor = new HttpRequestExecutor()
    const result = (await executor.execute(
      context(httpType, { url: base }),
    )) as Record<string, unknown>

    expect(result.status).toBe(200)
    expect(result.json).toEqual({ ok: true, method: 'GET' })
    expect(result.body).toContain('"ok":true')
    expect(result.headers).toBeTypeOf('object')
  })

  it('sends a POST body', async () => {
    const base = await startServer()
    const executor = new HttpRequestExecutor()
    const result = (await executor.execute(
      context(httpType, {
        url: `${base}/echo`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"x":1}',
      }),
    )) as Record<string, unknown>

    expect(result.status).toBe(200)
    expect(result.json).toEqual({ x: 1 })
  })

  it('builds query params and serializes a JSON body', async () => {
    const base = await startServer()
    const result = (await new HttpRequestExecutor().execute(
      context(httpType, {
        url: `${base}/inspect`,
        method: 'POST',
        query: { q: '公告', page: 2 },
        json: { ok: true },
      }),
    )) as Record<string, unknown>
    const json = result.json as {
      url: string
      contentType: string
      body: string
    }
    expect(result.ok).toBe(true)
    expect(result.contentType).toContain('application/json')
    expect(json.url).toContain('/inspect?q=%E5%85%AC%E5%91%8A&page=2')
    expect(json.contentType).toContain('application/json')
    expect(JSON.parse(json.body)).toEqual({ ok: true })
  })

  it('uses Playwright-style params, data and contentTypeExtra', async () => {
    const base = await startServer()
    const result = (await new HttpRequestExecutor().execute(
      context(httpType, {
        url: `${base}/inspect`,
        method: 'POST',
        params: { q: '公告', page: 2 },
        data: { ok: true },
        contentType: 'application/json',
        contentTypeExtra: 'charset=utf-8',
      }),
    )) as Record<string, unknown>
    const json = result.json as {
      url: string
      contentType: string
      body: string
    }
    expect(json.url).toContain('/inspect?q=%E5%85%AC%E5%91%8A&page=2')
    expect(json.contentType.toLowerCase()).toContain(
      'application/json; charset=utf-8',
    )
    expect(JSON.parse(json.body)).toEqual({ ok: true })
  })

  it('saves binary responses without returning body', async () => {
    const base = await startServer()
    const dir = await mkdtemp(join(tmpdir(), 'dm-http-'))
    try {
      const result = (await new HttpRequestExecutor().execute(
        context(httpType, {
          url: `${base}/binary`,
          savePath: dir,
          fileName: 'demo.bin',
        }),
      )) as Record<string, unknown>
      expect(result.body).toBeUndefined()
      expect(result.fileName).toBe('demo.bin')
      expect(result.fileSize).toBe(4)
      expect(String(result.outputFile)).toContain('demo.bin')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('returns a non-2xx response instead of throwing', async () => {
    const base = await startServer()
    const executor = new HttpRequestExecutor()
    const result = (await executor.execute(
      context(httpType, { url: `${base}/missing` }),
    )) as Record<string, unknown>
    expect(result.status).toBe(404)
    expect(result.body).toBe('nope')
  })

  it('rejects on timeout and cancellation', async () => {
    const base = await startServer()
    const executor = new HttpRequestExecutor()
    await expect(
      executor.execute(
        context(httpType, { url: `${base}/slow`, timeoutMs: 100 }),
      ),
    ).rejects.toThrow(/timed out/)

    const controller = new AbortController()
    const pending = executor.execute(
      context(httpType, { url: `${base}/slow`, timeoutMs: 2000 }, controller.signal),
    )
    setTimeout(() => controller.abort(), 20)
    await expect(pending).rejects.toThrow(/cancelled/)

    const unlimited = (await executor.execute(
      context(httpType, { url: `${base}/slow`, timeoutMs: 0 }),
    )) as Record<string, unknown>
    expect(unlimited.status).toBe(200)

    const trickle = (await executor.execute(
      context(httpType, { url: `${base}/trickle`, timeoutMs: 250 }),
    )) as Record<string, unknown>
    expect(trickle.status).toBe(200)
    expect(trickle.body).toBe('xxxx')
  })

  it('rejects an empty URL', async () => {
    await expect(
      new HttpRequestExecutor().execute(context(httpType, { url: '' })),
    ).rejects.toThrow(/url/)
  })
})

describe('script executor', () => {
  it('runs a script with args and returns output', async () => {
    const executor = new ScriptRunExecutor()
    const result = (await executor.execute(
      context(scriptType, {
        script:
          'console.log(JSON.stringify(JSON.parse(process.env.DATAMARTEN_ARGS)))',
        args: { a: 1 },
      }),
    )) as Record<string, unknown>

    expect(result.exitCode).toBe(0)
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ a: 1 })
    expect(result.json).toBeUndefined()
    expect(result.a).toBe(1)
    expect(result.durationMs).toBeTypeOf('number')
    expect(String(result.stdout).trim()).toBe('{"a":1}')
    expect(result.stderr).toBe('')
  })

  it('returns string data for non-object stdout', async () => {
    const result = (await new ScriptRunExecutor().execute(
      context(scriptType, {
        script: "console.log('plain result')",
      }),
    )) as Record<string, unknown>
    expect(result.ok).toBe(true)
    expect(result.data).toBe('plain result\n')
  })

  it('returns non-zero exit codes and stderr', async () => {
    const executor = new ScriptRunExecutor()
    const result = (await executor.execute(
      context(scriptType, {
        script: "console.error('bad'); process.exit(3)",
      }),
    )) as Record<string, unknown>

    expect(result.exitCode).toBe(3)
    expect(result.ok).toBe(false)
    expect(result.data).toBe('')
    expect(String(result.stderr)).toContain('bad')
  })

  it('denies filesystem reads outside the script directory', async () => {
    const result = (await new ScriptRunExecutor().execute(
      context(scriptType, {
        script: [
          "import { readFileSync } from 'node:fs'",
          'try {',
          '  readFileSync(process.execPath)',
          "  console.log('read')",
          '} catch (error) {',
          '  console.error(error.code)',
          '  process.exit(5)',
          '}',
        ].join('\n'),
      }),
    )) as Record<string, unknown>
    expect(result.exitCode).toBe(5)
    expect(String(result.stderr)).toContain('ERR_ACCESS_DENIED')
  })

  it('can disable the sandbox explicitly', async () => {
    const result = (await new ScriptRunExecutor({ sandbox: false }).execute(
      context(scriptType, {
        script:
          "import { readFileSync } from 'node:fs'; console.log(readFileSync(process.execPath).length > 0)",
      }),
    )) as Record<string, unknown>
    expect(result.ok).toBe(true)
    expect(String(result.stdout).trim()).toBe('true')
  })

  it('kills a timed-out script', async () => {
    await expect(
      new ScriptRunExecutor().execute(
        context(scriptType, {
          script: 'setTimeout(() => {}, 5000)',
          timeoutMs: 30,
        }),
      ),
    ).rejects.toThrow(/timed out/)
  })

  it('kills a cancelled script', async () => {
    const controller = new AbortController()
    const executor = new ScriptRunExecutor()
    const pending = executor.execute(
      context(
        scriptType,
        { script: 'setTimeout(() => {}, 5000)', timeoutMs: 5000 },
        controller.signal,
      ),
    )
    setTimeout(() => controller.abort(), 20)
    await expect(pending).rejects.toThrow(/cancelled/)
  })

  it('rejects an empty script', async () => {
    await expect(
      new ScriptRunExecutor().execute(context(scriptType, { script: '' })),
    ).rejects.toThrow(/script/)
  })
})

describe('executor registry', () => {
  it('exposes the built-in executors', () => {
    const registry = createBuiltinExecutorRegistry()
    expect(registry.get('http.request')).toBeInstanceOf(HttpRequestExecutor)
    expect(registry.get('script.run')).toBeInstanceOf(ScriptRunExecutor)
    expect(registry.resolve({ typeKey: 'missing.type' })).toBeUndefined()
  })

  it('rejects duplicate registrations', () => {
    const registry = new NodeExecutorRegistry()
    registry.register('x.y', new HttpRequestExecutor())
    expect(() => registry.register('x.y', new HttpRequestExecutor())).toThrow(
      /already registered/,
    )
  })
})
