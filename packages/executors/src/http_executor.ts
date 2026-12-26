import { open, type FileHandle, writeFile } from 'node:fs/promises'
import { ensureDirectory } from './fs_utils.ts'
import { basename, join } from 'node:path'
import type {
  NodeExecutor,
  NodeExecutorContext,
} from '@datamarten/core'
import { systemDownloadsDir } from './downloads_dir.ts'

/** Input accepted by the `http.request` capability. */
export interface HttpRequestInput {
  url: string
  method?: string
  headers?: Record<string, unknown>
  /** Query parameters; `query` is the legacy field name. */
  params?: Record<string, unknown>
  query?: Record<string, unknown>
  /** Structured request body (JSON/form/multipart based on Content-Type). */
  data?: unknown
  /** Legacy raw body fields. */
  body?: string
  json?: unknown
  contentType?: string
  contentTypeExtra?: string
  followRedirects?: boolean
  timeoutSeconds?: number
  savePath?: string
  fileName?: string
  timeoutMs?: number
}

/**
 * Executes `http.request` using the platform fetch.
 *
 * Non-2xx responses are returned (status/body), not thrown; network failures,
 * timeouts and cancellation throw so the engine can apply its error action.
 */
export class HttpRequestExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as HttpRequestInput
    if (typeof input?.url !== 'string' || input.url.trim() === '') {
      throw new Error('http.request requires a non-empty url')
    }

    const method = (input.method ?? 'GET').toUpperCase()
    const timeoutRaw =
      typeof input.timeoutMs === 'number'
        ? input.timeoutMs
        : typeof input.timeoutSeconds === 'number'
          ? input.timeoutSeconds * 1000
          : 120000
    const timeoutMs = normalizeTimeout(timeoutRaw)
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(input.headers ?? {})) {
      if (typeof value === 'string') headers[key] = value
      else if (typeof value === 'number' || typeof value === 'boolean') {
        headers[key] = String(value)
      }
    }
    const hasUserContentType = Object.keys(headers).some(
      (key) => key.toLowerCase() === 'content-type',
    )

    const url = new URL(input.url)
    const queryParams = input.params ?? input.query ?? {}
    for (const [key, value] of Object.entries(queryParams)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value))
      }
    }

    const baseContentType =
      typeof input.contentType === 'string' && input.contentType.trim() !== ''
        ? input.contentType.trim()
        : 'application/json'
    const contentTypeExtra =
      typeof input.contentTypeExtra === 'string'
        ? input.contentTypeExtra.trim()
        : ''
    const contentType =
      contentTypeExtra === ''
        ? baseContentType
        : `${baseContentType}${contentTypeExtra.startsWith(';') ? '' : '; '}${contentTypeExtra}`
    if (!hasUserContentType) {
      headers['content-type'] = contentType
    }

    const rawData =
      input.data !== undefined
        ? input.data
        : input.body !== undefined
          ? input.body
          : input.json
    const lowerContentType = contentType.toLowerCase()
    const isForm = lowerContentType.includes(
      'application/x-www-form-urlencoded',
    )
    const isMultipart = lowerContentType.includes('multipart/form-data')
    let body: BodyInit | undefined
    if (
      method !== 'GET' &&
      method !== 'HEAD' &&
      rawData !== undefined &&
      rawData !== null
    ) {
      if (
        isMultipart &&
        typeof rawData === 'object' &&
        !Array.isArray(rawData)
      ) {
        const form = new FormData()
        for (const [name, value] of Object.entries(
          rawData as Record<string, unknown>,
        )) {
          form.append(name, String(value ?? ''))
        }
        body = form
        if (!hasUserContentType) delete headers['content-type']
      } else if (isForm) {
        body =
          typeof rawData === 'object' && !Array.isArray(rawData)
            ? new URLSearchParams(
                Object.entries(rawData as Record<string, unknown>).map(
                  ([key, value]) => [key, String(value ?? '')],
                ),
              ).toString()
            : String(rawData)
      } else {
        body = typeof rawData === 'string' ? rawData : JSON.stringify(rawData)
      }
    }

    const controller = new AbortController()
    let timedOut = false
    const onAbort = (): void => controller.abort()
    context.signal.addEventListener('abort', onAbort, { once: true })
    let timer: ReturnType<typeof setTimeout> | undefined
    const clearTimer = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
    const touch = (): void => {
      clearTimer()
      if (timeoutMs === null) return
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMs)
    }
    touch()

    try {
      const response = await fetch(url, {
        method,
        headers,
        signal: controller.signal,
        redirect: input.followRedirects === false ? 'manual' : 'follow',
        ...(body !== undefined ? { body } : {}),
      })
      touch()
      const responseContentType = response.headers.get('content-type') ?? ''
      const disposition = response.headers.get('content-disposition') ?? ''
      const isBinary =
        isBinaryContentType(responseContentType) ||
        disposition.toLowerCase().includes('attachment')
      const requested =
        typeof input.fileName === 'string' ? input.fileName.trim() : ''
      const savePath =
        typeof input.savePath === 'string' ? input.savePath.trim() : ''
      let outputFile: string | undefined
      let fileName: string | undefined
      let fileHandle: FileHandle | undefined
      if (isBinary) {
        const saveDir =
          savePath !== '' ? savePath : systemDownloadsDir()
        await ensureDirectory(saveDir)
        const urlName = basename(url.pathname)
        fileName =
          requested !== ''
            ? requested
            : urlName !== ''
              ? urlName
              : `download-${Date.now()}.bin`
        outputFile = join(saveDir, fileName)
        fileHandle = await open(outputFile, 'w')
      }
      const chunks: Buffer[] = []
      let totalSize = 0
      try {
        const reader = response.body?.getReader()
        if (reader === undefined) {
          const fallback = Buffer.from(await response.arrayBuffer())
          touch()
          totalSize = fallback.length
          if (fileHandle !== undefined) await fileHandle.write(fallback)
          else chunks.push(fallback)
        } else {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            touch()
            if (value === undefined) continue
            const chunk = Buffer.from(value)
            totalSize += chunk.length
            if (fileHandle !== undefined) await fileHandle.write(chunk)
            else chunks.push(chunk)
          }
        }
      } finally {
        if (fileHandle !== undefined) {
          await fileHandle.close().catch(() => undefined)
        }
      }
      if (isBinary && outputFile !== undefined && fileName !== undefined) {
        return {
          status: response.status,
          ok: response.ok,
          contentType: responseContentType,
          headers: Object.fromEntries(response.headers),
          outputFile,
          fileName,
          fileSize: totalSize,
        }
      }
      const buffer = Buffer.concat(chunks, totalSize)
      const text = buffer.toString('utf8')
      let json: unknown
      try {
        json = JSON.parse(text)
      } catch {
        json = undefined
      }
      let filePath: string | undefined
      if (savePath !== '') {
        await ensureDirectory(savePath)
        const name =
          requested !== ''
            ? requested
            : basename(url.pathname) !== ''
              ? basename(url.pathname)
              : `download-${Date.now()}`
        filePath = join(savePath, name)
        await writeFile(filePath, buffer)
      }
      return {
        status: response.status,
        ok: response.ok,
        contentType: responseContentType,
        headers: Object.fromEntries(response.headers),
        body: text,
        ...(json !== undefined ? { json } : {}),
        ...(filePath !== undefined ? { filePath } : {}),
      }
    } catch (error) {
      if (context.signal.aborted) throw new Error('http request cancelled')
      if (timedOut) {
        throw new Error(
          `http request timed out after ${timeoutMs}ms without response or data`,
        )
      }
      throw error
    } finally {
      clearTimer()
      context.signal.removeEventListener('abort', onAbort)
    }
  }
}

function normalizeTimeout(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 120000
  const milliseconds = Math.trunc(value)
  if (milliseconds <= 0) return null
  return Math.max(milliseconds, 100)
}

function isBinaryContentType(contentType: string): boolean {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (mime === '') return false
  if (
    mime === 'application/pdf' ||
    mime === 'application/octet-stream' ||
    mime === 'application/zip' ||
    mime === 'application/gzip' ||
    mime === 'application/x-7z-compressed' ||
    mime === 'application/x-rar-compressed' ||
    mime === 'application/x-tar'
  ) {
    return true
  }
  return (
    mime.startsWith('image/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    mime.startsWith('font/') ||
    mime.startsWith('application/msword') ||
    mime.startsWith('application/vnd.ms-') ||
    mime.startsWith('application/vnd.openxmlformats-officedocument')
  )
}
