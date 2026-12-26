/** File, encoding, URL and HTML utility nodes. */

import {
  access,
  appendFile,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { ensureDirectory } from './fs_utils.ts'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

function str(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} must be a non-empty string`)
  }
  return value
}

export class FilePathExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { path?: unknown }
    const filePath = str(input.path, 'path')
    const lastSlash = filePath.lastIndexOf('/')
    const lastBackslash =
      process.platform === 'win32' ? filePath.lastIndexOf('\\') : -1
    const lastSeparatorIndex = Math.max(lastSlash, lastBackslash)
    const path =
      lastSeparatorIndex >= 0
        ? filePath.substring(0, lastSeparatorIndex + 1)
        : ''
    const fileNameWithExt =
      lastSeparatorIndex >= 0
        ? filePath.substring(lastSeparatorIndex + 1)
        : filePath
    const lastDotIndex = fileNameWithExt.lastIndexOf('.')
    const fileName =
      lastDotIndex >= 0
        ? fileNameWithExt.substring(0, lastDotIndex)
        : fileNameWithExt
    const ext =
      lastDotIndex >= 0 ? fileNameWithExt.substring(lastDotIndex + 1) : ''
    return { path, fileName, fileNameWithExt, ext }
  }
}

export class FilesExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      path?: unknown
      includeSubdirectories?: unknown
      extensions?: unknown
    }
    const path = str(input.path, 'path')
    const includeSubdirectories = input.includeSubdirectories === true
    const rawExtensions = Array.isArray(input.extensions)
      ? input.extensions
      : typeof input.extensions === 'string'
        ? input.extensions.split(',')
        : []
    const extensions = new Set(
      rawExtensions
        .map((value) => String(value).trim().toLowerCase())
        .filter((value) => value.length > 0)
        .map((value) => (value.startsWith('.') ? value : `.${value}`)),
    )
    const files: string[] = []
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true })
      entries.sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of entries) {
        const entryPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (includeSubdirectories) {
            await walk(entryPath)
          }
          continue
        }
        if (!entry.isFile()) continue
        if (
          extensions.size > 0 &&
          !extensions.has(extname(entry.name).toLowerCase())
        ) {
          continue
        }
        files.push(entryPath)
      }
    }
    await walk(path)
    return { files, count: files.length }
  }
}

export class FileReadWriteExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      operation?: unknown
      path?: unknown
      encoding?: unknown
      text?: unknown
    }
    const path = str(input.path, 'path')
    const operation = typeof input.operation === 'string' ? input.operation : 'read'
    const encoding = input.encoding === 'base64' ? 'base64' : 'utf8'
    if (operation === 'read') {
      const data = await readFile(path, encoding)
      return { value: data, bytes: Buffer.byteLength(data, encoding) }
    }
    const text = String(input.text ?? '')
    await ensureDirectory(dirname(path))
    if (operation === 'append') {
      await appendFile(path, text, encoding)
    } else {
      await writeFile(path, text, encoding)
    }
    return { written: Buffer.byteLength(text, encoding), path }
  }
}

export class FolderCreateExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const path = str((context.input as { path?: unknown }).path, 'path')
    await ensureDirectory(path)
    return { path }
  }
}

export class FileDeleteExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { path?: unknown; recursive?: unknown }
    const path = str(input.path, 'path')
    await rm(path, { recursive: input.recursive !== false, force: true })
    return { deleted: path }
  }
}

export class PathExistsExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const path = str((context.input as { path?: unknown }).path, 'path')
    try {
      await access(path)
      const info = await stat(path)
      return { exists: true, isFile: info.isFile(), isDirectory: info.isDirectory(), size: info.size }
    } catch {
      return { exists: false, isFile: false, isDirectory: false, size: 0 }
    }
  }
}

export class Base64Executor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { operation?: unknown; value?: unknown }
    const value = String(input.value ?? '')
    return {
      value:
        input.operation === 'decode'
          ? Buffer.from(value, 'base64').toString('utf8')
          : Buffer.from(value, 'utf8').toString('base64'),
    }
  }
}

export class UrlEncodeExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { operation?: unknown; value?: unknown }
    const value = String(input.value ?? '')
    if (input.operation === 'decode') {
      try {
        return { value: decodeURIComponent(value) }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`invalid URL-encoded value: ${message}`)
      }
    }
    return { value: encodeURIComponent(value) }
  }
}

export class UrlParseExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const value = str((context.input as { value?: unknown }).value, 'value')
    let url: URL
    try {
      url = new URL(value)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`invalid URL "${value}": ${message}`)
    }
    return {
      protocol: url.protocol,
      host: url.host,
      hostname: url.hostname,
      port: url.port,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      query: Object.fromEntries(url.searchParams.entries()),
    }
  }
}

let gbkEncodeMap: Map<number, number[]> | null = null

function getGbkEncodeMap(): Map<number, number[]> {
  if (gbkEncodeMap !== null) return gbkEncodeMap
  const map = new Map<number, number[]>()
  const decoder = new TextDecoder('gbk')
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x40; trail <= 0xfe; trail += 1) {
      if (trail === 0x7f) continue
      const decoded = decoder.decode(Uint8Array.of(lead, trail))
      if (decoded.length === 1 && decoded !== '�') {
        const codePoint = decoded.codePointAt(0)
        if (codePoint !== undefined && !map.has(codePoint)) {
          map.set(codePoint, [lead, trail])
        }
      }
    }
  }
  const euro = decoder.decode(Uint8Array.of(0x80))
  if (euro.length === 1 && euro !== '�') {
    const codePoint = euro.codePointAt(0)
    if (codePoint !== undefined) map.set(codePoint, [0x80])
  }
  gbkEncodeMap = map
  return map
}

function encodeGbk(text: string): number[] {
  const map = getGbkEncodeMap()
  const bytes: number[] = []
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0x3f
    if (codePoint <= 0x7f) {
      bytes.push(codePoint)
      continue
    }
    const encoded = map.get(codePoint)
    if (encoded !== undefined) bytes.push(...encoded)
    else bytes.push(0x3f)
  }
  return bytes
}

export class GbkExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { operation?: unknown; value?: unknown }
    const operation =
      typeof input.operation === 'string' ? input.operation : 'encode'
    if (operation === 'decode') {
      if (!Array.isArray(input.value)) {
        throw new Error('GBK decode requires a byte array (number[])')
      }
      const bytes: number[] = []
      for (const item of input.value) {
        if (
          typeof item !== 'number' ||
          !Number.isInteger(item) ||
          item < 0 ||
          item > 255
        ) {
          throw new Error('GBK byte array must contain integers 0-255')
        }
        bytes.push(item)
      }
      return { value: new TextDecoder('gbk').decode(Uint8Array.from(bytes)) }
    }
    if (operation !== 'encode') {
      throw new Error(`unknown GBK operation "${operation}"`)
    }
    if (typeof input.value !== 'string') {
      throw new Error('GBK encode requires a string value')
    }
    return { value: encodeGbk(input.value) }
  }
}

interface HtmlCleanOptions {
  textOnly: boolean
  preserveTags: Set<string>
  clearAttributes: boolean
  preserveAttributes: string[]
  removeComments: boolean
  preserveSpaces: boolean
  preserveTabs: boolean
  preserveLineFeeds: boolean
  preserveCarriageReturns: boolean
  preserveOtherWhitespace: boolean
}

interface HtmlToken {
  kind: 'text' | 'comment' | 'open' | 'close' | 'declaration'
  raw: string
  name?: string
  attrs?: string
  selfClosing?: boolean
}

const HTML_COMPLETE_REMOVE_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'svg',
  'canvas',
  'object',
  'embed',
  'applet',
  'head',
])

const HTML_RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title'])

export class HtmlCleanExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      html?: unknown
      textOnly?: unknown
      preserveTags?: unknown
      clearAttributes?: unknown
      preserveAttributes?: unknown
      removeComments?: unknown
      preserveSpaces?: unknown
      preserveTabs?: unknown
      preserveLineFeeds?: unknown
      preserveCarriageReturns?: unknown
      preserveOtherWhitespace?: unknown
    }
    const html = String(input.html ?? '')
    if (html.length === 0) return { text: '' }
    const options: HtmlCleanOptions = {
      textOnly: input.textOnly === true,
      preserveTags: new Set(parseHtmlList(input.preserveTags)),
      clearAttributes: input.clearAttributes !== false,
      preserveAttributes: parseHtmlList(
        input.preserveAttributes === undefined
          ? 'id,name,href'
          : input.preserveAttributes,
        false,
      ),
      removeComments: input.removeComments !== false,
      preserveSpaces: input.preserveSpaces !== false,
      preserveTabs: input.preserveTabs !== false,
      preserveLineFeeds: input.preserveLineFeeds !== false,
      preserveCarriageReturns: input.preserveCarriageReturns === true,
      preserveOtherWhitespace: input.preserveOtherWhitespace !== false,
    }
    const tokens = tokenizeHtml(html)
    if (options.textOnly) {
      return { text: extractHtmlText(tokens, options) }
    }
    let result = ''
    let skippingTag: string | null = null
    let skipDepth = 0
    for (const token of tokens) {
      if (skipDepth > 0) {
        if (
          token.kind === 'open' &&
          token.name === skippingTag &&
          token.selfClosing !== true
        ) {
          skipDepth += 1
        } else if (token.kind === 'close' && token.name === skippingTag) {
          skipDepth -= 1
          if (skipDepth === 0) skippingTag = null
        }
        continue
      }
      if (token.kind === 'text') {
        result += cleanHtmlWhitespace(token.raw, options)
        continue
      }
      if (token.kind === 'declaration') {
        result += token.raw
        continue
      }
      if (token.kind === 'comment') {
        if (!options.removeComments) result += token.raw
        continue
      }
      const name = token.name ?? ''
      const shouldRemove = !options.preserveTags.has(name)
      if (token.kind === 'open') {
        if (shouldRemove) {
          if (
            token.selfClosing === true ||
            HTML_COMPLETE_REMOVE_TAGS.has(name)
          ) {
            if (token.selfClosing !== true) {
              skippingTag = name
              skipDepth = 1
            }
          }
          continue
        }
        const attrs = filterHtmlAttributes(
          token.attrs ?? '',
          options.clearAttributes,
          options.preserveAttributes,
        )
        result += `<${name}${attrs}${token.selfClosing === true ? ' /' : ''}>`
        continue
      }
      if (token.kind === 'close') {
        if (!shouldRemove) result += `</${name}>`
      }
    }
    return { text: result }
  }
}

function parseHtmlList(value: unknown, lowercase = true): string[] {
  if (typeof value !== 'string') return []
  return value
    .replaceAll('，', ',')
    .split(',')
    .map((item) => {
      const trimmed = item.trim().replace(/^<|>$/g, '')
      return lowercase ? trimmed.toLowerCase() : trimmed.toLowerCase()
    })
    .filter((item) => item.length > 0)
}

function findHtmlTagEnd(html: string, start: number): number {
  let quote: string | null = null
  for (let index = start; index < html.length; index += 1) {
    const char = html[index]
    if (quote !== null) {
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '>') return index
  }
  return html.length - 1
}

function tokenizeHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = []
  let index = 0
  while (index < html.length) {
    const lt = html.indexOf('<', index)
    if (lt === -1) {
      tokens.push({ kind: 'text', raw: html.slice(index) })
      break
    }
    if (lt > index) {
      tokens.push({ kind: 'text', raw: html.slice(index, lt) })
    }
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      const stop = end === -1 ? html.length : end + 3
      tokens.push({ kind: 'comment', raw: html.slice(lt, stop) })
      index = stop
      continue
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = findHtmlTagEnd(html, lt)
      tokens.push({ kind: 'declaration', raw: html.slice(lt, end + 1) })
      index = end + 1
      continue
    }
    if (html[lt + 1] === '/') {
      const end = findHtmlTagEnd(html, lt)
      const inner = html.slice(lt + 2, end).trim()
      const match = /^([a-zA-Z][\w:-]*)/.exec(inner)
      if (match !== null) {
        tokens.push({
          kind: 'close',
          name: match[1]!.toLowerCase(),
          raw: html.slice(lt, end + 1),
        })
      } else {
        tokens.push({ kind: 'text', raw: html.slice(lt, end + 1) })
      }
      index = end + 1
      continue
    }
    if (/[a-zA-Z]/.test(html[lt + 1] ?? '')) {
      const end = findHtmlTagEnd(html, lt)
      const inner = html.slice(lt + 1, end)
      const match = /^([a-zA-Z][\w:-]*)/.exec(inner)
      if (match === null) {
        tokens.push({ kind: 'text', raw: html.slice(lt, end + 1) })
        index = end + 1
        continue
      }
      const name = match[1]!.toLowerCase()
      let rest = inner.slice(match[0].length)
      let selfClosing = false
      if (/\/\s*$/.test(rest)) {
        selfClosing = true
        rest = rest.replace(/\/\s*$/, '')
      }
      tokens.push({
        kind: 'open',
        name,
        attrs: rest.trim(),
        selfClosing,
        raw: html.slice(lt, end + 1),
      })
      index = end + 1
      if (HTML_RAW_TEXT_TAGS.has(name) && !selfClosing) {
        const closePattern = new RegExp(`</${name}\\s*>`, 'ig')
        closePattern.lastIndex = index
        const closeMatch = closePattern.exec(html)
        if (closeMatch === null) {
          if (index < html.length) {
            tokens.push({ kind: 'text', raw: html.slice(index) })
          }
          index = html.length
        } else {
          if (closeMatch.index > index) {
            tokens.push({
              kind: 'text',
              raw: html.slice(index, closeMatch.index),
            })
          }
          tokens.push({
            kind: 'close',
            name,
            raw: closeMatch[0],
          })
          index = closeMatch.index + closeMatch[0].length
        }
      }
      continue
    }
    tokens.push({ kind: 'text', raw: '<' })
    index = lt + 1
  }
  return tokens
}

function filterHtmlAttributes(
  raw: string,
  clearAttributes: boolean,
  preserveAttributes: readonly string[],
): string {
  if (!clearAttributes) return raw.length > 0 ? ` ${raw}` : ''
  const kept: string[] = []
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g
  let match = pattern.exec(raw)
  while (match !== null) {
    const name = match[1]!.toLowerCase()
    if (matchesPreservedAttribute(name, preserveAttributes)) {
      kept.push(match[0].trim())
    }
    match = pattern.exec(raw)
  }
  return kept.length > 0 ? ` ${kept.join(' ')}` : ''
}

function matchesPreservedAttribute(
  name: string,
  patterns: readonly string[],
): boolean {
  for (const pattern of patterns) {
    if (pattern === '*') return true
    if (pattern.endsWith('*')) {
      if (name.startsWith(pattern.slice(0, -1))) return true
    } else if (name === pattern) {
      return true
    }
  }
  return false
}

function extractHtmlText(
  tokens: readonly HtmlToken[],
  options: HtmlCleanOptions,
): string {
  let text = ''
  let skippingTag: string | null = null
  let skipDepth = 0
  for (const token of tokens) {
    if (skipDepth > 0) {
      if (
        token.kind === 'open' &&
        token.name === skippingTag &&
        token.selfClosing !== true
      ) {
        skipDepth += 1
      } else if (token.kind === 'close' && token.name === skippingTag) {
        skipDepth -= 1
        if (skipDepth === 0) skippingTag = null
      }
      continue
    }
    if (token.kind === 'comment') continue
    if (token.kind === 'open') {
      const name = token.name ?? ''
      if (
        HTML_COMPLETE_REMOVE_TAGS.has(name) &&
        token.selfClosing !== true
      ) {
        skippingTag = name
        skipDepth = 1
      }
      continue
    }
    if (token.kind === 'text') {
      text += decodeHtmlEntities(token.raw)
    }
  }
  return cleanHtmlWhitespace(text, options)
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
  }
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase()
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16)
      if (Number.isFinite(code)) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return match
        }
      }
      return match
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10)
      if (Number.isFinite(code)) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return match
        }
      }
      return match
    }
    return named[lower] ?? match
  })
}

function cleanHtmlWhitespace(
  text: string,
  options: Pick<
    HtmlCleanOptions,
    | 'preserveSpaces'
    | 'preserveTabs'
    | 'preserveLineFeeds'
    | 'preserveCarriageReturns'
    | 'preserveOtherWhitespace'
  >,
): string {
  let result = text
  if (!options.preserveCarriageReturns) result = result.replace(/\r/g, '')
  if (!options.preserveLineFeeds) result = result.replace(/\n/g, '')
  if (!options.preserveTabs) result = result.replace(/\t/g, '')
  if (!options.preserveSpaces) result = result.replace(/ /g, '')
  if (!options.preserveOtherWhitespace) {
    result = result.replace(/[^\S \t\r\n]/g, '')
  }
  return result
}
