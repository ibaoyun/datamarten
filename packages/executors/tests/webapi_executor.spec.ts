import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  WebApiMethodExecutor,
  type WebApiDefinitionSource,
} from '../src/webapi_executor.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

function context(input: Record<string, unknown>): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'node', typeKey: 'api.method', version: 1 },
    runContext: {
      runId: 'run',
      taskId: 'task',
      workflowId: 'workflow',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

describe('WebApiMethodExecutor', () => {
  it('builds the request from method input locations', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ list: [1], total: 1 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    const source: WebApiDefinitionSource = {
      async resolveMethod() {
        return {
          provider: {
            id: 'provider',
            name: '公告服务',
            baseUrl: 'https://api.example.com',
            headers: { Authorization: 'Bearer token' },
          },
          method: {
            id: 'method',
            providerId: 'provider',
            name: 'search',
            httpMethod: 'POST',
            path: '/notices/{id}',
            contentType: 'application/json',
            inputParams: [
              {
                id: 'p1',
                name: 'id',
                valueType: 'string',
                location: 'path',
                children: [],
              },
              {
                id: 'p2',
                name: 'page',
                valueType: 'integer',
                location: 'query',
                children: [],
              },
              {
                id: 'p3',
                name: 'category',
                valueType: 'string',
                location: 'body',
                children: [],
              },
            ],
            outputParams: [
              { id: 'o1', name: 'list', valueType: 'array', children: [] },
              { id: 'o2', name: 'total', valueType: 'integer', children: [] },
            ],
          },
        }
      },
    }
    const result = (await new WebApiMethodExecutor(source).execute(
      context({
        method: 'method',
        id: 'n-1',
        page: 2,
        category: 'notice',
      }),
    )) as Record<string, unknown>
    expect(calls.length).toBe(1)
    expect(calls[0]!.url).toBe(
      'https://api.example.com/notices/n-1?page=2',
    )
    expect(calls[0]!.init.method).toBe('POST')
    expect(calls[0]!.init.headers).toMatchObject({
      Authorization: 'Bearer token',
      'Content-Type': 'application/json',
    })
    expect(calls[0]!.init.body).toBe('{"category":"notice"}')
    expect(result).toMatchObject({
      response: {
        status: 200,
        ok: true,
      },
      list: [1],
      total: 1,
    })
    expect(
      (result['response'] as Record<string, unknown>)['data'],
    ).toBeUndefined()
  })
})
