/**
 * Output location resolution for FFmpeg preset nodes.
 *
 * Outputs are configured with a directory (`path`) and an optional file name
 * (`filename`). When the directory is empty the system Downloads folder is
 * used. When the name is empty it is derived from the input file or download
 * source; GUID is the last resort. Extensions are normalized per operation so
 * FFmpeg can infer the right container/format, including downloads whose URL
 * does not expose an extension.
 */

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { systemDownloadsDir } from './downloads_dir.ts'

export type FfmpegOutputOperation =
  | 'transcode'
  | 'trim'
  | 'extract_audio'
  | 'gif'
  | 'download'

const MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.flv',
  '.wmv',
  '.mpg',
  '.mpeg',
  '.ts',
  '.m2ts',
  '.3gp',
  '.ogv',
  '.ogg',
  '.oga',
  '.mp3',
  '.m4a',
  '.aac',
  '.wav',
  '.opus',
  '.flac',
  '.wma',
  '.amr',
  '.gif',
])

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.flv',
  '.wmv',
  '.mpg',
  '.mpeg',
  '.ts',
  '.m2ts',
  '.3gp',
  '.ogv',
])

const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/x-m4v': '.m4v',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/webm': '.webm',
  'video/x-msvideo': '.avi',
  'video/x-flv': '.flv',
  'video/x-ms-wmv': '.wmv',
  'video/mpeg': '.mpg',
  'video/mp2t': '.ts',
  'video/3gpp': '.3gp',
  'video/ogg': '.ogv',
  'image/gif': '.gif',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.webm',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/opus': '.opus',
  'audio/x-ms-wma': '.wma',
  'application/vnd.apple.mpegurl': '.mp4',
  'application/x-mpegurl': '.mp4',
  'audio/mpegurl': '.mp4',
}

interface NameParts {
  stem: string
  extension?: string
}

interface LocalSource {
  stem?: string
  extension?: string
}

interface DownloadSource {
  fileName?: string
  extension: string
}

/** Resolve the absolute (or legacy relative) output file for one ffmpeg verb. */
export async function resolveFfmpegOutputFile(
  operation: FfmpegOutputOperation,
  input: Record<string, unknown>,
): Promise<string> {
  const pathInput = optionalString(input.path)
  const filenameInput = optionalString(input.filename)
  const legacyOutputFile = optionalString(input.outputFile)

  let directory = pathInput ?? ''
  let filename = filenameInput ?? ''
  let legacyMode = false
  if (
    legacyOutputFile !== undefined &&
    pathInput === undefined &&
    filenameInput === undefined
  ) {
    legacyMode = true
    const split = splitPath(legacyOutputFile)
    directory = split.directory
    filename = split.filename
  }

  const source =
    operation === 'download'
      ? await resolveDownloadSource(
          optionalString(input.url),
          filename,
          filenameInput !== undefined,
        )
      : resolveLocalSource(optionalString(input.inputFile))

  const finalName = buildFilename(operation, input, filename, source)
  const finalDirectory = directory.trim().length > 0
    ? directory.trim()
    : legacyMode
      ? ''
      : systemDownloadsDir()
  return finalDirectory === '' ? finalName : join(finalDirectory, finalName)
}

function buildFilename(
  operation: FfmpegOutputOperation,
  input: Record<string, unknown>,
  configuredRaw: string,
  source: LocalSource | DownloadSource,
): string {
  const configured = sanitizeFilename(configuredRaw)
  const parts = configured.length > 0 ? splitName(configured) : undefined
  const local = source as LocalSource

  switch (operation) {
    case 'transcode': {
      const extension =
        parts?.extension !== undefined &&
        VIDEO_EXTENSIONS.has(parts.extension)
          ? parts.extension
          : '.mp4'
      const stem = parts?.stem ?? local.stem ?? randomUUID()
      return `${stem || randomUUID()}${extension}`
    }
    case 'trim': {
      const fallbackExtension =
        local.extension !== undefined &&
        MEDIA_EXTENSIONS.has(local.extension)
          ? local.extension
          : '.mp4'
      const extension =
        parts?.extension !== undefined &&
        MEDIA_EXTENSIONS.has(parts.extension)
          ? parts.extension
          : fallbackExtension
      const stem = parts !== undefined
        ? parts.stem
        : local.stem ?? randomUUID()
      return `${stem || randomUUID()}${extension}`
    }
    case 'extract_audio': {
      const format = (optionalString(input.format) ?? 'mp3').toLowerCase()
      if (format === 'copy') {
        const fallbackExtension =
          local.extension !== undefined &&
          MEDIA_EXTENSIONS.has(local.extension)
            ? local.extension
            : '.mp3'
        const extension =
          parts?.extension !== undefined &&
          MEDIA_EXTENSIONS.has(parts.extension)
            ? parts.extension
            : fallbackExtension
        const stem = parts !== undefined
          ? parts.stem
          : local.stem ?? randomUUID()
        return `${stem || randomUUID()}${extension}`
      }
      const extension = audioFormatExtension(format)
      const stem = parts !== undefined
        ? parts.stem
        : local.stem ?? randomUUID()
      return `${stem || randomUUID()}${extension}`
    }
    case 'gif': {
      const stem = parts !== undefined
        ? parts.stem
        : local.stem ?? randomUUID()
      return `${stem || randomUUID()}.gif`
    }
    case 'download': {
      const download = source as DownloadSource
      if (parts !== undefined) {
        const extension =
          parts.extension !== undefined && MEDIA_EXTENSIONS.has(parts.extension)
            ? parts.extension
            : download.extension
        return `${parts.stem || randomUUID()}${extension}`
      }
      const candidate = sanitizeFilename(download.fileName ?? '')
      if (candidate.length > 0) {
        const candidateParts = splitName(candidate)
        const extension =
          candidateParts.extension !== undefined &&
          MEDIA_EXTENSIONS.has(candidateParts.extension)
            ? candidateParts.extension
            : download.extension
        return `${candidateParts.stem || randomUUID()}${extension}`
      }
      return `${randomUUID()}${download.extension}`
    }
    default:
      return `${parts?.stem ?? randomUUID()}.mp4`
  }
}

function resolveLocalSource(inputFile: string | undefined): LocalSource {
  if (inputFile === undefined) return {}
  const normalized = inputFile.replace(/\\/gu, '/')
  const baseRaw = normalized.slice(normalized.lastIndexOf('/') + 1)
  const base = sanitizeFilename(baseRaw)
  if (base.length === 0) return {}
  const parts = splitName(base)
  return {
    ...(parts.stem.length > 0 ? { stem: parts.stem } : {}),
    ...(parts.extension !== undefined ? { extension: parts.extension } : {}),
  }
}

async function resolveDownloadSource(
  url: string | undefined,
  configuredFilename: string,
  hasConfiguredFilename: boolean,
): Promise<DownloadSource> {
  const urlName = urlFilename(url)
  const urlExtension = mediaExtension(urlName)
  const configuredParts = hasConfiguredFilename
    ? splitName(sanitizeFilename(configuredFilename))
    : undefined
  const configuredExtension =
    configuredParts?.extension !== undefined &&
    MEDIA_EXTENSIONS.has(configuredParts.extension)
      ? configuredParts.extension
      : undefined

  if (configuredExtension !== undefined) {
    return {
      ...(urlName !== undefined ? { fileName: urlName } : {}),
      extension: configuredExtension,
    }
  }
  if (urlExtension !== undefined) {
    return {
      ...(urlName !== undefined ? { fileName: urlName } : {}),
      extension: urlExtension,
    }
  }

  let probe: { fileName?: string; extension?: string } = {}
  if (url !== undefined && /^https?:\/\//iu.test(url)) {
    probe = await probeHttpSource(url)
  }
  const sourceName = probe.fileName ?? urlName
  const extension =
    mediaExtension(probe.fileName) ??
    probe.extension ??
    urlExtension ??
    '.mp4'
  return {
    ...(sourceName !== undefined ? { fileName: sourceName } : {}),
    extension,
  }
}

async function probeHttpSource(
  url: string,
): Promise<{ fileName?: string; extension?: string }> {
  for (const method of ['HEAD', 'GET'] as const) {
    try {
      const response = await fetch(url, {
        method,
        redirect: 'follow',
        ...(method === 'GET' ? { headers: { Range: 'bytes=0-0' } } : {}),
        signal: AbortSignal.timeout(4000),
      })
      if (method === 'GET') {
        try {
          await response.body?.cancel()
        } catch {
          // Ignore body cancellation errors.
        }
      }
      if (!response.ok && method === 'HEAD') continue
      const disposition = filenameFromContentDisposition(
        response.headers.get('content-disposition') ?? undefined,
      )
      const finalUrlName = urlFilename(response.url)
      const fileName = disposition ?? finalUrlName
      const extension =
        extensionFromContentType(response.headers.get('content-type')) ??
        mediaExtension(disposition) ??
        mediaExtension(finalUrlName)
      if (fileName !== undefined || extension !== undefined) {
        return {
          ...(fileName !== undefined ? { fileName } : {}),
          ...(extension !== undefined ? { extension } : {}),
        }
      }
    } catch {
      // Header probing is best effort; fall through to URL/guid resolution.
    }
  }
  return {}
}

function urlFilename(url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  try {
    const pathname = new URL(url).pathname
    const segment = pathname.split('/').filter((part) => part.length > 0).at(-1)
    if (segment === undefined) return undefined
    let decoded = segment
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      // Keep the raw segment when it is not valid percent encoding.
    }
    const sanitized = sanitizeFilename(decoded)
    return sanitized.length > 0 ? sanitized : undefined
  } catch {
    return undefined
  }
}

function filenameFromContentDisposition(
  value: string | undefined,
): string | undefined {
  if (value === undefined || value.trim().length === 0) return undefined
  const extended = /filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;]+)/iu.exec(value)
  if (extended !== null) {
    let candidate = extended[1]!.trim().replace(/^["']|["']$/gu, '')
    try {
      candidate = decodeURIComponent(candidate)
    } catch {
      // Keep raw value.
    }
    const sanitized = sanitizeFilename(candidate)
    if (sanitized.length > 0) return sanitized
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/iu.exec(value)
  if (plain !== null) {
    const candidate = (plain[1] ?? plain[2] ?? '').trim()
    const sanitized = sanitizeFilename(candidate)
    if (sanitized.length > 0) return sanitized
  }
  return undefined
}

function extensionFromContentType(value: string | null): string | undefined {
  if (value == null) return undefined
  const mime = value.split(';')[0]?.trim().toLowerCase() ?? ''
  return CONTENT_TYPE_EXTENSIONS[mime]
}

function mediaExtension(name: string | undefined): string | undefined {
  if (name === undefined) return undefined
  const extension = splitName(name).extension
  return extension !== undefined && MEDIA_EXTENSIONS.has(extension)
    ? extension
    : undefined
}

function audioFormatExtension(format: string): string {
  switch (format) {
    case 'wav':
      return '.wav'
    case 'aac':
      return '.aac'
    case 'm4a':
      return '.m4a'
    case 'opus':
      return '.opus'
    case 'ogg':
      return '.ogg'
    case 'flac':
      return '.flac'
    case 'mp3':
    default:
      return '.mp3'
  }
}

function splitName(name: string): NameParts {
  const index = name.lastIndexOf('.')
  if (index > 0 && index < name.length - 1) {
    const extension = name.slice(index).toLowerCase()
    if (/^\.[a-z0-9]{1,10}$/u.test(extension)) {
      return { stem: name.slice(0, index), extension }
    }
  }
  return { stem: name }
}

function sanitizeFilename(value: string): string {
  let name = value
    .trim()
    .replace(/^["']|["']$/gu, '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/gu, '_')
    .replace(/[. ]+$/gu, '')
    .trim()
  if (name === '.' || name === '..') return ''
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)) {
    name = `_${name}`
  }
  return name
}

function splitPath(raw: string): { directory: string; filename: string } {
  const normalized = raw.replace(/\\/gu, '/')
  const index = normalized.lastIndexOf('/')
  if (index < 0) return { directory: '', filename: raw }
  return {
    directory: raw.slice(0, index + 1).trim(),
    filename: raw.slice(index + 1).trim(),
  }
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}
