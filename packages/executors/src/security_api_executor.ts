/** HMAC signatures, JWT, API signing/plugin calls and MCP JSON-RPC. */

import { createHmac, timingSafeEqual } from 'node:crypto'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

function str(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} must be a non-empty string`)
  }
  return value
}

function encode(value: string): string {
  return Buffer.from(value).toString('base64url')
}

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const header = encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = encode(JSON.stringify(payload))
  const signature = createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url')
  return `${header}.${body}.${signature}`
}

export class SignatureExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      algorithm?: unknown
      secret?: unknown
      payload?: unknown
      encoding?: unknown
    }
    const algorithm = (
      typeof input.algorithm === 'string' ? input.algorithm : 'sha256'
    ).toLowerCase()
    const secret = str(input.secret, 'secret')
    const payload = String(input.payload ?? '')
    let hmac: ReturnType<typeof createHmac>
    try {
      hmac = createHmac(algorithm, secret)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`unsupported HMAC algorithm "${algorithm}": ${message}`)
    }
    return {
      signature: hmac
        .update(payload)
        .digest(input.encoding === 'base64' ? 'base64' : 'hex'),
      algorithm,
    }
  }
}

export class JwtExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      operation?: unknown
      secret?: unknown
      payload?: unknown
      token?: unknown
      expiresInSeconds?: unknown
    }
    const secret = str(input.secret, 'secret')
    const operation =
      typeof input.operation === 'string' ? input.operation : 'sign'
    if (operation === 'verify') {
      const token = str(input.token, 'token')
      const [header, body, signature] = token.split('.')
      if (header === undefined || body === undefined || signature === undefined) {
        return { valid: false, reason: 'malformed token' }
      }
      const expected = createHmac('sha256', secret)
        .update(`${header}.${body}`)
        .digest('base64url')
      const expectedBytes = Buffer.from(expected)
      const actualBytes = Buffer.from(signature)
      const matches =
        expectedBytes.length === actualBytes.length &&
        timingSafeEqual(expectedBytes, actualBytes)
      if (!matches) return { valid: false, reason: 'signature mismatch' }
      let payload: Record<string, unknown>
      try {
        const decodedHeader = JSON.parse(
          Buffer.from(header, 'base64url').toString('utf8'),
        ) as Record<string, unknown>
        if (decodedHeader.alg !== 'HS256') {
          return { valid: false, reason: 'unsupported algorithm' }
        }
        payload = JSON.parse(
          Buffer.from(body, 'base64url').toString('utf8'),
        ) as Record<string, unknown>
      } catch {
        return { valid: false, reason: 'malformed token' }
      }
      if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) {
        return { valid: false, reason: 'expired', payload }
      }
      return { valid: true, payload }
    }
    if (operation !== 'sign') {
      throw new Error(`unsupported JWT operation "${operation}"`)
    }
    const payload: Record<string, unknown> = {
      ...(input.payload !== null &&
      typeof input.payload === 'object' &&
      !Array.isArray(input.payload)
        ? (input.payload as Record<string, unknown>)
        : {}),
      iat: Math.floor(Date.now() / 1000),
    }
    if (typeof input.expiresInSeconds === 'number') {
      payload.exp = Math.floor(Date.now() / 1000) + input.expiresInSeconds
    }
    return { token: signJwt(payload, secret), payload }
  }
}

export class ApiPluginExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      url?: unknown
      method?: unknown
      headers?: unknown
      body?: unknown
    }
    const url = str(input.url, 'url')
    const method = String(input.method ?? 'GET').toUpperCase()
    const headers = input.headers != null && typeof input.headers === 'object'
      ? (input.headers as Record<string, string>)
      : {}
    const response = await fetch(url, {
      method,
      headers,
      ...(input.body !== undefined ? { body: String(input.body) } : {}),
    })
    return {
      status: response.status,
      ok: response.ok,
      body: await response.text(),
    }
  }
}
