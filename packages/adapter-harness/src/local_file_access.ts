/**
 * Permission-scoped, read-only access to local files for authoring chat.
 *
 * The model only sees dm_chat_* file tools. Every call resolves paths against
 * the session's granted roots and canonicalizes them before reading, so a
 * symlink inside an allowed folder cannot escape the granted scope.
 */

import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path'
import type {
  AuthoringChatFileAccess,
  AuthoringLocalDirectoryListing,
} from '@datamarten/adapter-standalone'

export const LOCAL_FILE_LIST_TOOL_NAME = 'dm_chat_list_local_files'
export const LOCAL_FILE_SEARCH_TOOL_NAME = 'dm_chat_search_local_files'
export const LOCAL_FILE_READ_TOOL_NAME = 'dm_chat_read_local_file'

export const LOCAL_FILE_TOOL_NAMES: ReadonlySet<string> = new Set([
  LOCAL_FILE_LIST_TOOL_NAME,
  LOCAL_FILE_SEARCH_TOOL_NAME,
  LOCAL_FILE_READ_TOOL_NAME,
])

const MAX_ROOT_COUNT = 20
const MAX_LIST_ENTRIES = 300
const READ_MAX_BYTES = 2 * 1024 * 1024
const READ_DEFAULT_LINES = 200
const READ_MAX_LINES = 500
const READ_MAX_LINE_CHARS = 4000
const READ_MAX_OUTPUT_CHARS = 60_000
const SEARCH_MAX_FILE_BYTES = 512 * 1024
const SEARCH_MAX_FILES_VISITED = 2000
const SEARCH_MAX_RESULTS = 100
const SEARCH_MAX_MATCHES_PER_FILE = 5
const PICKER_MAX_DIRECTORIES = 500
const IGNORED_SEARCH_DIRECTORIES = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  '.dart_tool',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'target',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  '.gradle',
  '.idea',
])

export function defaultFileAccess(): AuthoringChatFileAccess {
  return { mode: 'off' }
}

/** Normalize persisted or untrusted input into a valid-shaped permission. */
export function normalizeFileAccess(value: unknown): AuthoringChatFileAccess {
  if (value == null || typeof value !== 'object') return defaultFileAccess()
  const raw = value as { mode?: unknown; roots?: unknown }
  if (raw.mode === 'off') return { mode: 'off' }
  if (raw.mode === 'all') return { mode: 'all' }
  if (raw.mode === 'scoped' && Array.isArray(raw.roots)) {
    const seen = new Set<string>()
    const roots: string[] = []
    for (const item of raw.roots) {
      if (typeof item !== 'string') continue
      const trimmed = item.trim()
      if (trimmed.length === 0) continue
      const key =
        process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
      if (seen.has(key)) continue
      seen.add(key)
      roots.push(trimmed)
      if (roots.length >= MAX_ROOT_COUNT) break
    }
    return roots.length > 0 ? { mode: 'scoped', roots } : defaultFileAccess()
  }
  return defaultFileAccess()
}

function expandHome(input: string): string {
  if (input === '~') return homedir()
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return join(homedir(), input.slice(2))
  }
  return input
}

function comparablePath(input: string): string {
  const resolved = resolve(input)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isWithin(parent: string, child: string): boolean {
  const rel = relative(comparablePath(parent), comparablePath(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function canonicalIfExists(input: string): Promise<string | undefined> {
  try {
    return await realpath(input)
  } catch {
    return undefined
  }
}

async function canonicalProtectedRoots(
  protectedRoots: readonly string[] | undefined,
): Promise<string[]> {
  if (protectedRoots == null || protectedRoots.length === 0) return []
  const output: string[] = []
  for (const root of protectedRoots) {
    const expanded = resolve(expandHome(root))
    output.push((await canonicalIfExists(expanded)) ?? expanded)
  }
  return output
}

function assertNotProtected(
  target: string,
  protectedRoots: readonly string[],
): void {
  for (const root of protectedRoots) {
    if (isWithin(root, target)) {
      throw new Error(
        `该路径属于 DataMarten 内部数据或 Harness 会话数据，不允许读取：${target}`,
      )
    }
  }
}

async function canonicalRoots(roots: readonly string[]): Promise<string[]> {
  const canonical: string[] = []
  for (const root of roots) {
    const resolved = await canonicalIfExists(resolve(expandHome(root)))
    if (resolved !== undefined) canonical.push(resolved)
  }
  return canonical
}

interface ResolvedTarget {
  path: string
  roots: string[]
}

async function resolveAllowedTarget(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  protectedRoots: readonly string[],
  options: { allowEmpty: boolean },
): Promise<ResolvedTarget> {
  if (access.mode === 'off') {
    throw new Error(
      '本地文件读取权限未开启。请用户在 DataMarten 对话输入区的“文件权限”中授权读取范围后再试。',
    )
  }
  const input = (rawPath ?? '').trim()
  if (input.length === 0 && !options.allowEmpty) {
    throw new Error('必须提供要访问的文件或目录路径。')
  }
  if (access.mode === 'all') {
    const candidate =
      input.length === 0
        ? homedir()
        : isAbsolute(expandHome(input))
          ? resolve(expandHome(input))
          : resolve(homedir(), expandHome(input))
    const canonical = await canonicalIfExists(candidate)
    if (canonical === undefined) {
      throw new Error(`文件或目录不存在：${candidate}`)
    }
    const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
    assertNotProtected(canonical, protectedCanonical)
    return { path: canonical, roots: [] }
  }

  const roots = await canonicalRoots(access.roots)
  if (roots.length === 0) {
    throw new Error('已授权的本地目录当前不可用，请用户重新选择文件夹。')
  }
  let candidate: string
  const expandedInput = expandHome(input)
  if (input.length === 0) {
    candidate = roots[0]!
  } else if (isAbsolute(expandedInput)) {
    candidate = resolve(expandedInput)
  } else {
    candidate = resolve(roots[0]!, expandedInput)
    const direct = await canonicalIfExists(candidate)
    if (direct === undefined) {
      for (const root of roots.slice(1)) {
        const alt = resolve(root, expandedInput)
        const canonicalAlt = await canonicalIfExists(alt)
        if (canonicalAlt !== undefined) {
          candidate = alt
          break
        }
      }
    }
  }
  const canonical = await canonicalIfExists(candidate)
  if (canonical === undefined) {
    throw new Error(`文件或目录不存在：${candidate}`)
  }
  if (!roots.some((root) => isWithin(root, canonical))) {
    throw new Error(
      `路径不在授权的本地文件读取范围内：${canonical}。已授权目录：${roots.join('、')}`,
    )
  }
  const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
  assertNotProtected(canonical, protectedCanonical)
  return { path: canonical, roots }
}

export async function validateLocalFileAccess(
  input: AuthoringChatFileAccess,
  protectedRoots: readonly string[],
): Promise<AuthoringChatFileAccess> {
  const access = normalizeFileAccess(input)
  if (access.mode !== 'scoped') return access
  const canonicalRoots: string[] = []
  for (const rawRoot of access.roots) {
    const trimmed = rawRoot.trim()
    if (trimmed.length === 0) continue
    const expanded = expandHome(trimmed)
    if (!isAbsolute(expanded)) {
      throw new Error(`授权目录必须是绝对路径：${trimmed}`)
    }
    const canonical = await canonicalIfExists(resolve(expanded))
    if (canonical === undefined) {
      throw new Error(`授权目录不存在：${trimmed}`)
    }
    const info = await stat(canonical)
    if (!info.isDirectory()) {
      throw new Error(`授权路径不是文件夹：${trimmed}`)
    }
    const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
    if (protectedCanonical.some((root) => isWithin(root, canonical))) {
      throw new Error(`不能授权读取 DataMarten 内部数据或 Harness 会话数据：${trimmed}`)
    }
    if (canonicalRoots.some((root) => isWithin(root, canonical))) {
      // A child folder is already covered by its parent root.
      continue
    }
    const withoutChildren = canonicalRoots.filter(
      (root) => !isWithin(canonical, root),
    )
    withoutChildren.push(canonical)
    canonicalRoots.splice(0, canonicalRoots.length, ...withoutChildren)
  }
  if (canonicalRoots.length === 0) {
    throw new Error('请至少选择一个要授权读取的文件夹。')
  }
  if (canonicalRoots.length > MAX_ROOT_COUNT) {
    throw new Error(`最多授权 ${MAX_ROOT_COUNT} 个文件夹。`)
  }
  return { mode: 'scoped', roots: canonicalRoots }
}

interface ListedEntry {
  name: string
  path: string
  type: 'directory' | 'file' | 'symlink' | 'other'
  size?: number
  modifiedAt?: string
}

export async function listLocalFiles(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  const { path, roots } = await resolveAllowedTarget(
    access,
    rawPath,
    protectedRoots ?? [],
    { allowEmpty: true },
  )
  const info = await stat(path)
  if (!info.isDirectory()) {
    throw new Error(`不是文件夹：${path}`)
  }
  const dirents = await readdir(path, { withFileTypes: true })
  const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
  const entries: ListedEntry[] = []
  for (const dirent of dirents) {
    const entryPath = join(path, dirent.name)
    if (protectedCanonical.some((root) => isWithin(root, entryPath))) {
      continue
    }
    const entry: ListedEntry = {
      name: dirent.name,
      path: entryPath,
      type: dirent.isDirectory()
        ? 'directory'
        : dirent.isFile()
          ? 'file'
          : dirent.isSymbolicLink()
            ? 'symlink'
            : 'other',
    }
    if (dirent.isFile()) {
      try {
        const entryInfo = await stat(entryPath)
        entry.size = entryInfo.size
        entry.modifiedAt = entryInfo.mtime.toISOString()
      } catch {
        // Entry disappeared or is unreadable; keep the directory listing.
      }
    }
    entries.push(entry)
  }
  entries.sort((left, right) => {
    const leftDir = left.type === 'directory' ? 0 : 1
    const rightDir = right.type === 'directory' ? 0 : 1
    if (leftDir !== rightDir) return leftDir - rightDir
    return left.name.localeCompare(right.name)
  })
  const truncated = entries.length > MAX_LIST_ENTRIES
  return {
    ok: true,
    path,
    ...(access.mode === 'scoped' ? { allowedRoots: roots } : {}),
    entries: entries.slice(0, MAX_LIST_ENTRIES),
    totalEntries: entries.length,
    ...(truncated
      ? {
          truncated: true,
          hint: `目录项超过 ${MAX_LIST_ENTRIES} 个，请缩小范围或使用 dm_chat_search_local_files。`,
        }
      : {}),
  }
}

function decodeText(buffer: Buffer): { text: string; encoding: string } | undefined {
  if (buffer.length >= 2) {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) {
      return {
        text: new TextDecoder('utf-16le').decode(buffer.subarray(2)),
        encoding: 'utf-16le',
      }
    }
    if (buffer[0] === 0xfe && buffer[1] === 0xff) {
      return {
        text: new TextDecoder('utf-16be').decode(buffer.subarray(2)),
        encoding: 'utf-16be',
      }
    }
  }
  const sampleLength = Math.min(buffer.length, 8192)
  const sample = buffer.subarray(0, sampleLength)
  if (sample.includes(0)) return undefined
  let control = 0
  for (const byte of sample) {
    if (byte < 7 || (byte > 13 && byte < 32)) control += 1
  }
  if (sampleLength > 0 && control / sampleLength > 0.1) return undefined
  let text = buffer.toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  return { text, encoding: 'utf-8' }
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n|\r/u)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

export async function readLocalFile(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  offsetInput: unknown,
  limitInput: unknown,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  const { path, roots } = await resolveAllowedTarget(
    access,
    rawPath,
    protectedRoots ?? [],
    { allowEmpty: false },
  )
  const info = await stat(path)
  if (!info.isFile()) {
    throw new Error(`不是普通文件：${path}`)
  }
  if (info.size > READ_MAX_BYTES) {
    throw new Error(
      `文件过大（${(info.size / 1024 / 1024).toFixed(1)} MB），当前仅支持读取 ${READ_MAX_BYTES / 1024 / 1024} MB 以内的文本文件：${path}`,
    )
  }
  const buffer = await readFile(path)
  const decoded = decodeText(buffer)
  if (decoded === undefined) {
    throw new Error(`二进制文件无法按文本读取：${path}`)
  }
  const lines = splitLines(decoded.text)
  const totalLines = lines.length
  const rawOffset =
    typeof offsetInput === 'number' && Number.isFinite(offsetInput)
      ? Math.trunc(offsetInput)
      : 1
  const rawLimit =
    typeof limitInput === 'number' && Number.isFinite(limitInput)
      ? Math.trunc(limitInput)
      : READ_DEFAULT_LINES
  if (rawOffset < 1) throw new Error('offset 必须是从 1 开始的行号。')
  if (rawLimit < 1) throw new Error('limit 必须是正整数。')
  const offset = rawOffset
  const limit = Math.min(rawLimit, READ_MAX_LINES)
  const startIndex = offset - 1
  const contentLines: string[] = []
  let outputChars = 0
  let truncatedBySize = false
  let nextOffset: number | undefined
  for (
    let index = startIndex;
    index < totalLines && contentLines.length < limit;
    index += 1
  ) {
    let line = lines[index] ?? ''
    if (line.length > READ_MAX_LINE_CHARS) {
      line = `${line.slice(0, READ_MAX_LINE_CHARS)} … [超长行已截断]`
    }
    const rendered = `${index + 1}\t${line}`
    if (
      contentLines.length > 0 &&
      outputChars + rendered.length + 1 > READ_MAX_OUTPUT_CHARS
    ) {
      truncatedBySize = true
      nextOffset = index + 1
      break
    }
    contentLines.push(rendered)
    outputChars += rendered.length + 1
  }
  if (nextOffset === undefined) {
    const consumed = Math.max(0, startIndex) + contentLines.length
    if (consumed < totalLines) nextOffset = consumed + 1
  }
  const truncated = truncatedBySize || nextOffset !== undefined
  return {
    ok: true,
    filePath: path,
    ...(access.mode === 'scoped' ? { allowedRoots: roots } : {}),
    encoding: decoded.encoding,
    offset,
    limit,
    totalLines,
    content: contentLines.join('\n'),
    ...(startIndex >= totalLines
      ? { hint: `offset 超出文件总行数（共 ${totalLines} 行）。` }
      : {}),
    truncated,
    ...(nextOffset !== undefined
      ? {
          nextOffset,
          hint: `还有更多内容，使用 offset=${nextOffset} 继续读取。`,
        }
      : {}),
  }
}

interface SearchMatch {
  type: 'filename' | 'content'
  path: string
  line?: number
  text?: string
}

export async function searchLocalFiles(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  rawQuery: string | undefined,
  maxResultsInput: unknown,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  const query = (rawQuery ?? '').trim()
  if (query.length === 0) {
    throw new Error('必须提供搜索关键词 query。')
  }
  if (query.length > 200) {
    throw new Error('搜索关键词过长，请控制在 200 个字符以内。')
  }
  const requestedResults =
    typeof maxResultsInput === 'number' && Number.isFinite(maxResultsInput)
      ? Math.trunc(maxResultsInput)
      : 50
  const maxResults = Math.min(
    Math.max(1, requestedResults),
    SEARCH_MAX_RESULTS,
  )
  const { path, roots } = await resolveAllowedTarget(
    access,
    rawPath,
    protectedRoots ?? [],
    { allowEmpty: true },
  )
  const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
  const needle = query.toLowerCase()
  const matches: SearchMatch[] = []
  let filesVisited = 0
  let ignoredDirectories = false
  let truncated = false

  const searchFile = async (filePath: string): Promise<void> => {
    const canonical = await canonicalIfExists(filePath)
    if (canonical === undefined) return
    if (
      access.mode === 'scoped' &&
      !roots.some((root) => isWithin(root, canonical))
    ) {
      return
    }
    if (protectedCanonical.some((root) => isWithin(root, canonical))) return
    const info = await stat(canonical).catch(() => undefined)
    if (info === undefined || !info.isFile()) return
    const nameMatch = basename(canonical).toLowerCase().includes(needle)
    if (nameMatch) {
      matches.push({ type: 'filename', path: canonical })
      if (matches.length >= maxResults) {
        truncated = true
        return
      }
    }
    if (info.size > SEARCH_MAX_FILE_BYTES || info.size === 0) return
    const buffer = await readFile(canonical).catch(() => undefined)
    if (buffer === undefined) return
    const decoded = decodeText(buffer)
    if (decoded === undefined) return
    let fileMatches = 0
    const lines = splitLines(decoded.text)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      if (!line.toLowerCase().includes(needle)) continue
      matches.push({
        type: 'content',
        path: canonical,
        line: index + 1,
        text:
          line.length > 400 ? `${line.slice(0, 400)} … [已截断]` : line,
      })
      fileMatches += 1
      if (matches.length >= maxResults) {
        truncated = true
        return
      }
      if (fileMatches >= SEARCH_MAX_MATCHES_PER_FILE) break
    }
  }

  const targetInfo = await stat(path)
  if (targetInfo.isFile()) {
    await searchFile(path)
  } else if (targetInfo.isDirectory()) {
    const pendingDirectories = [path]
    while (pendingDirectories.length > 0 && !truncated) {
      const directory = pendingDirectories.shift()!
      const dirents = await readdir(directory, { withFileTypes: true }).catch(
        () => [],
      )
      dirents.sort((left, right) => left.name.localeCompare(right.name))
      for (const dirent of dirents) {
        if (truncated) break
        const entryPath = join(directory, dirent.name)
        if (dirent.isSymbolicLink()) continue
        if (dirent.isDirectory()) {
          if (IGNORED_SEARCH_DIRECTORIES.has(dirent.name)) {
            ignoredDirectories = true
            continue
          }
          const canonicalDirectory = await canonicalIfExists(entryPath)
          if (canonicalDirectory === undefined) continue
          if (
            access.mode === 'scoped' &&
            !roots.some((root) => isWithin(root, canonicalDirectory))
          ) {
            continue
          }
          if (
            protectedCanonical.some((root) =>
              isWithin(root, canonicalDirectory),
            )
          ) {
            continue
          }
          pendingDirectories.push(canonicalDirectory)
          continue
        }
        if (!dirent.isFile()) continue
        filesVisited += 1
        if (filesVisited > SEARCH_MAX_FILES_VISITED) {
          truncated = true
          break
        }
        await searchFile(entryPath)
      }
    }
  } else {
    throw new Error(`不支持搜索该路径类型：${path}`)
  }

  return {
    ok: true,
    path,
    ...(access.mode === 'scoped' ? { allowedRoots: roots } : {}),
    query,
    matches: matches.slice(0, maxResults),
    filesVisited,
    truncated,
    ...(ignoredDirectories
      ? {
          ignoredDirectories: [...IGNORED_SEARCH_DIRECTORIES],
        }
      : {}),
    ...(truncated
      ? { hint: '结果已截断，请缩小 path 范围或使用更具体的关键词。' }
      : {}),
  }
}

export async function listLocalDirectoriesForPicker(
  rawPath?: string,
): Promise<AuthoringLocalDirectoryListing> {
  const home = (await canonicalIfExists(homedir())) ?? resolve(homedir())
  const input = (rawPath ?? '').trim()
  const requested =
    input.length === 0 ? home : resolve(expandHome(input))
  const canonical = await canonicalIfExists(requested)
  if (canonical === undefined) {
    throw new Error(`文件夹不存在：${requested}`)
  }
  const info = await stat(canonical)
  if (!info.isDirectory()) {
    throw new Error(`不是文件夹：${canonical}`)
  }
  const dirents = await readdir(canonical, { withFileTypes: true }).catch(
    () => [],
  )
  const directories = dirents
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => ({
      name: dirent.name,
      path: join(canonical, dirent.name),
    }))
    .sort((left, right) =>
      left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }),
    )
    .slice(0, PICKER_MAX_DIRECTORIES)
  const parentCandidate = dirname(canonical)
  const parent =
    comparablePath(parentCandidate) === comparablePath(canonical)
      ? undefined
      : parentCandidate
  return {
    path: canonical,
    ...(parent !== undefined ? { parent } : {}),
    home,
    directories,
  }
}
