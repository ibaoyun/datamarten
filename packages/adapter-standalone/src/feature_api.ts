import type { IncomingMessage, ServerResponse } from 'node:http'
import type { FeatureLibraryService } from '@datamarten/feature-library'
import type { FeatureChatBridge } from './feature_chat.ts'
import {
  HttpError,
  corsHeaders,
  readJson,
  sendJson,
} from './http.ts'

const MAX_FEATURE_DB_BYTES = 64 * 1024 * 1024

async function readBinary(
  request: IncomingMessage,
  limit: number,
): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limit) {
      throw new HttpError(413, 'feature database is too large')
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function queryInt(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined
}

/**
 * Handle `/v1/features` routes. Returns true when the request matched.
 * @returns whether the path belonged to the feature-library API.
 */
export async function handleFeatureApi(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  featureLibrary: FeatureLibraryService | undefined,
  featureChat?: FeatureChatBridge,
): Promise<boolean> {
  const parts = url.pathname.split('/').filter((part) => part.length > 0)
  if (parts[0] !== 'v1' || parts[1] !== 'features') return false
  if (featureLibrary === undefined) {
    sendJson(response, 503, {
      ok: false,
      error: {
        code: 'feature-library-not-configured',
        message: 'feature library is not configured',
      },
    })
    return true
  }
  try {
    if (parts[2] === 'chat') {
      await routeFeatureChatApi(request, response, url, parts, featureChat)
    } else {
      await routeFeatureApi(request, response, url, parts, featureLibrary)
    }
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(response, error.status, {
        ok: false,
        error: { code: error.code, message: error.message },
      })
    } else {
      sendJson(response, 400, {
        ok: false,
        error: {
          code: 'feature-library-error',
          message: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }
  return true
}

async function routeFeatureApi(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  parts: string[],
  featureLibrary: FeatureLibraryService,
): Promise<void> {
  const method = request.method ?? 'GET'

  if (parts.length === 2) {
    if (method === 'GET') {
      const query = url.searchParams.get('query') ?? undefined
      const limit = queryInt(url.searchParams.get('limit')) ?? 200
      const offset = queryInt(url.searchParams.get('offset')) ?? 0
      const result = featureLibrary.list(query, limit, offset)
      sendJson(response, 200, { ok: true, ...result })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  if (parts.length === 3 && parts[2] === 'lookup') {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const body = asRecord(await readJson(request))
    const rawUrl = body['url']
    if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
      throw new HttpError(400, 'lookup requires url')
    }
    const pageRole =
      typeof body['pageRole'] === 'string' ? body['pageRole'] : undefined
    const features = featureLibrary.lookup(rawUrl, pageRole)
    sendJson(response, 200, { ok: true, features })
    return
  }

  if (parts.length === 3 && parts[2] === 'export') {
    if (method !== 'GET') throw new HttpError(405, 'method not allowed')
    const { bytes, exported } = featureLibrary.exportDatabaseBytes()
    response.writeHead(200, {
      ...corsHeaders,
      'content-type': 'application/vnd.sqlite3',
      'content-disposition':
        'attachment; filename="datamarten-features.sqlite"',
      'x-feature-count': String(exported),
    })
    response.end(bytes)
    return
  }

  if (parts.length === 3 && parts[2] === 'import') {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const bytes = await readBinary(request, MAX_FEATURE_DB_BYTES)
    if (bytes.length === 0) {
      throw new HttpError(400, 'import requires a SQLite database file')
    }
    const summary = featureLibrary.importDatabaseBytes(bytes)
    sendJson(response, 200, { ok: true, summary })
    return
  }

  if (parts.length === 3) {
    const featureKey = decodeURIComponent(parts[2]!)
    if (featureKey.trim().length === 0) {
      throw new HttpError(400, 'feature key must not be empty')
    }
    if (method === 'GET') {
      const feature = featureLibrary.get(featureKey)
      if (feature === undefined) {
        throw new HttpError(404, `feature "${featureKey}" does not exist`)
      }
      sendJson(response, 200, { ok: true, feature })
      return
    }
    if (method === 'PUT' || method === 'PATCH') {
      const body = asRecord(await readJson(request))
      if (!('content' in body)) {
        throw new HttpError(400, 'feature update requires content')
      }
      const result = featureLibrary.upsert(featureKey, body['content'], {
        ...(body['replace'] === true ? { replace: true } : {}),
      })
      sendJson(response, result.created ? 201 : 200, {
        ok: true,
        created: result.created,
        feature: result.record,
      })
      return
    }
    if (method === 'DELETE') {
      const deleted = featureLibrary.delete(featureKey)
      if (!deleted) {
        throw new HttpError(404, `feature "${featureKey}" does not exist`)
      }
      sendJson(response, 200, { ok: true, deleted: true, featureKey })
      return
    }
    throw new HttpError(405, 'method not allowed')
  }

  throw new HttpError(404, 'feature route not found')
}

async function routeFeatureChatApi(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  parts: string[],
  bridge: FeatureChatBridge | undefined,
): Promise<void> {
  if (bridge === undefined) {
    throw new HttpError(
      503,
      'feature library AI chat requires the Harness adapter editor bridge',
      'feature-chat-not-configured',
    )
  }
  const method = request.method ?? 'GET'
  // /v1/features/chat/sessions
  if (parts.length === 4 && parts[3] === 'sessions') {
    if (method !== 'POST') throw new HttpError(405, 'method not allowed')
    const body = asRecord(await readJson(request))
    const session = await bridge.create({
      ...(body['fresh'] === true ? { fresh: true } : {}),
    })
    sendJson(response, 201, { ok: true, ...session })
    return
  }
  if (parts.length >= 5 && parts[3] === 'sessions') {
    const sessionId = decodeURIComponent(parts[4]!)
    if (parts.length === 6 && parts[5] === 'messages') {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      const body = asRecord(await readJson(request))
      const text = body['text']
      if (typeof text !== 'string' || text.trim().length === 0) {
        throw new HttpError(400, 'message text must not be empty')
      }
      await bridge.send(sessionId, text)
      sendJson(response, 202, { ok: true })
      return
    }
    if (parts.length === 6 && parts[5] === 'stop') {
      if (method !== 'POST') throw new HttpError(405, 'method not allowed')
      await bridge.stop?.(sessionId)
      sendJson(response, 200, { ok: true })
      return
    }
    if (
      parts.length === 7 &&
      parts[5] === 'events' &&
      parts[6] === 'poll' &&
      method === 'GET'
    ) {
      const after = Number(url.searchParams.get('after') ?? '0')
      const events = bridge.poll(
        sessionId,
        Number.isFinite(after) ? after : 0,
      )
      sendJson(response, 200, { ok: true, events })
      return
    }
    if (parts.length === 6 && parts[5] === 'events' && method === 'GET') {
      response.writeHead(200, {
        ...corsHeaders,
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      })
      response.write(': connected\n\n')
      const unsubscribe = bridge.subscribe(sessionId, (event) => {
        response.write(`data: ${JSON.stringify(event)}\n\n`)
      })
      const heartbeat = setInterval(() => {
        response.write(': ping\n\n')
      }, 15_000)
      const cleanup = (): void => {
        clearInterval(heartbeat)
        unsubscribe()
      }
      request.once('close', cleanup)
      return
    }
    if (
      parts.length === 6 &&
      parts[5] === 'file-access' &&
      (method === 'GET' || method === 'POST')
    ) {
      if (method === 'GET') {
        const access =
          bridge.fileAccess == null
            ? ({ mode: 'read' } as const)
            : await bridge.fileAccess(sessionId)
        sendJson(response, 200, { ok: true, fileAccess: access })
        return
      }
      const setter = bridge.setFileAccess
      if (setter == null) {
        throw new HttpError(
          501,
          'local file access is not supported by this adapter',
        )
      }
      const body = asRecord(await readJson(request))
      const mode = body['mode'] === 'full' ? 'full' : 'read'
      const access = await setter.call(bridge, sessionId, { mode })
      sendJson(response, 200, { ok: true, fileAccess: access })
      return
    }
    if (
      parts.length === 6 &&
      parts[5] === 'model' &&
      (method === 'GET' || method === 'POST')
    ) {
      if (method === 'GET') {
        const selection = await bridge.model?.(sessionId)
        sendJson(response, 200, {
          ok: true,
          ...(selection !== undefined ? { selection } : {}),
        })
        return
      }
      if (bridge.selectModel === undefined) {
        throw new HttpError(501, 'model selection is not supported')
      }
      const body = asRecord(await readJson(request))
      const provider = body['provider']
      const model = body['model']
      if (typeof provider !== 'string' || typeof model !== 'string') {
        throw new HttpError(400, 'model selection requires provider and model')
      }
      const selection = await bridge.selectModel(sessionId, {
        provider,
        model,
        ...(typeof body['reasoningEffort'] === 'string'
          ? { reasoningEffort: body['reasoningEffort'] }
          : {}),
      })
      sendJson(response, 200, { ok: true, selection })
      return
    }
    if (parts.length === 5 && method === 'DELETE') {
      await bridge.close(sessionId)
      sendJson(response, 200, { ok: true })
      return
    }
  }
  throw new HttpError(404, 'feature chat route not found')
}
