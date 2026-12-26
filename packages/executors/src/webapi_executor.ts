/** Executes a workflow node bound to a managed WebAPI method. */

import type {
  WebApiMethod,
  WebApiParam,
  WebApiProvider,
} from '@datamarten/core'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export interface WebApiMethodDefinition {
  method: WebApiMethod
  provider: WebApiProvider
}

export interface WebApiDefinitionSource {
  resolveMethod(id: string): Promise<WebApiMethodDefinition | undefined>
}

export class WebApiMethodExecutor implements NodeExecutor {
  constructor(private readonly source: WebApiDefinitionSource) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = {
      ...((context.input != null && typeof context.input === 'object'
        ? context.input
        : {}) as Record<string, unknown>),
    }
    const methodId = String(input['method'] ?? '')
    if (methodId.length === 0) {
      throw new Error('api.method requires a selected WebAPI method')
    }
    delete input['method']
    const definition = await this.source.resolveMethod(methodId)
    if (definition === undefined) {
      throw new Error(`WebAPI method "${methodId}" does not exist`)
    }
    const { method, provider } = definition
    const timeoutSeconds =
      typeof input['timeoutSeconds'] === 'number'
        ? Math.max(1, Math.trunc(input['timeoutSeconds']))
        : 30
    delete input['timeoutSeconds']

    const pathParams: Record<string, unknown> = {}
    const query = new URLSearchParams()
    const headers: Record<string, string> = { ...provider.headers }
    const body = new Map<string, unknown>()
    for (const param of method.inputParams) {
      const value = input[param.name]
      if (value === undefined || value === null) {
        if (param.required === true) {
          throw new Error(`WebAPI parameter "${param.name}" is required`)
        }
        continue
      }
      switch (param.location ?? 'body') {
        case 'path':
          pathParams[param.name] = value
          break
        case 'query':
          appendQuery(query, param.name, value)
          break
        case 'header':
          headers[param.name] = String(value)
          break
        case 'body':
          body.set(param.name, value)
          break
      }
    }
    let path = method.path ?? ''
    for (const [name, value] of Object.entries(pathParams)) {
      path = path
        .replaceAll(`{${name}}`, encodeURIComponent(String(value)))
        .replaceAll(`:${name}`, encodeURIComponent(String(value)))
    }
    const baseUrl = provider.baseUrl ?? ''
    const url = new URL(
      /^https?:\/\//i.test(path)
        ? path
        : `${baseUrl.replace(/\/+$/u, '')}/${path.replace(/^\/+/u, '')}`,
    )
    for (const [name, value] of query) url.searchParams.append(name, value)

    const hasBody = body.size > 0
    let requestBody: string | undefined
    if (hasBody && method.httpMethod !== 'GET' && method.httpMethod !== 'HEAD') {
      const bodyObject: Record<string, unknown> = {}
      for (const [name, value] of body) bodyObject[name] = value
      const contentType = method.contentType || 'application/json'
      if (contentType.includes('application/x-www-form-urlencoded')) {
        const form = new URLSearchParams()
        for (const [name, value] of body) appendQuery(form, name, value)
        requestBody = form.toString()
      } else {
        requestBody = JSON.stringify(bodyObject)
      }
      if (
        !Object.keys(headers).some(
          (name) => name.toLowerCase() === 'content-type',
        )
      ) {
        headers['Content-Type'] = contentType
      }
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000)
    const onAbort = (): void => controller.abort()
    context.signal.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await fetch(url.toString(), {
        method: method.httpMethod,
        headers,
        ...(requestBody !== undefined ? { body: requestBody } : {}),
        signal: controller.signal,
      })
      const text = await response.text()
      const parsed = parseBody(text, response.headers.get('content-type'))
      return {
        response: {
          status: response.status,
          ok: response.ok,
          body: text,
          headers: Object.fromEntries(response.headers.entries()),
        },
        ...projectOutputs(method.outputParams, parsed),
      }
    } catch (error) {
      if (controller.signal.aborted && !context.signal.aborted) {
        throw new Error(`WebAPI request timed out after ${timeoutSeconds}s`)
      }
      throw error
    } finally {
      clearTimeout(timer)
      context.signal.removeEventListener('abort', onAbort)
    }
  }
}

function appendQuery(
  params: URLSearchParams,
  name: string,
  value: unknown,
): void {
  if (Array.isArray(value)) {
    for (const item of value) params.append(name, String(item))
    return
  }
  if (value !== null && typeof value === 'object') {
    params.append(name, JSON.stringify(value))
    return
  }
  params.append(name, String(value))
}

function parseBody(text: string, contentType: string | null): unknown {
  const trimmed = text.trim()
  if (trimmed.length === 0) return undefined
  if (
    contentType == null ||
    contentType.includes('json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[')
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return undefined
    }
  }
  return undefined
}

function projectOutputs(
  params: WebApiParam[],
  data: unknown,
): Record<string, unknown> {
  if (params.length === 0 || data === null || typeof data !== 'object') {
    return {}
  }
  const record = data as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const param of params) {
    if (param.name in record) result[param.name] = record[param.name]
  }
  return result
}
