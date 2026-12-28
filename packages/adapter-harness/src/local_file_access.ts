/**
 * Local-file permission helpers for authoring chat.
 *
 * Default permission (`read`) allows reading any local text file. The optional
 * `full` permission additionally allows creating, editing, and deleting files.
 * Internal DataMarten data and Harness session data stay protected in both
 * modes. Every path is canonicalized before access, so relative segments and
 * symlinks cannot bypass the protected-path checks.
 */

import {
  appendFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { AuthoringChatFileAccess } from '@datamarten/adapter-standalone'

export const LOCAL_FILE_LIST_TOOL_NAME = 'dm_chat_list_local_files'
export const LOCAL_FILE_SEARCH_TOOL_NAME = 'dm_chat_search_local_files'
export const LOCAL_FILE_READ_TOOL_NAME = 'dm_chat_read_local_file'
export const LOCAL_FILE_WRITE_TOOL_NAME = 'dm_chat_write_local_file'
export const LOCAL_FILE_EDIT_TOOL_NAME = 'dm_chat_edit_local_file'
export const LOCAL_FILE_CREATE_DIRECTORY_TOOL_NAME =
  'dm_chat_create_local_directory'
export const LOCAL_FILE_DELETE_TOOL_NAME = 'dm_chat_delete_local_path'

export const LOCAL_FILE_READ_TOOL_NAMES: ReadonlySet<string> = new Set([
  LOCAL_FILE_LIST_TOOL_NAME,
  LOCAL_FILE_SEARCH_TOOL_NAME,
  LOCAL_FILE_READ_TOOL_NAME,
])

export const LOCAL_FILE_MUTATION_TOOL_NAMES: ReadonlySet<string> = new Set([
  LOCAL_FILE_WRITE_TOOL_NAME,
  LOCAL_FILE_EDIT_TOOL_NAME,
  LOCAL_FILE_CREATE_DIRECTORY_TOOL_NAME,
  LOCAL_FILE_DELETE_TOOL_NAME,
])

export const LOCAL_FILE_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...LOCAL_FILE_READ_TOOL_NAMES,
  ...LOCAL_FILE_MUTATION_TOOL_NAMES,
])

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
  return { mode: 'read' }
}

/**
 * Normalize persisted or untrusted input. Older persisted shapes (`off`,
 * `all`, `scoped`) migrate to the default whole-computer read permission.
 */
export function normalizeFileAccess(value: unknown): AuthoringChatFileAccess {
  if (value != null && typeof value === 'object') {
    if ((value as { mode?: unknown }).mode === 'full') {
      return { mode: 'full' }
    }
  }
  return { mode: 'read' }
}

function requireFullAccess(access: AuthoringChatFileAccess): void {
  if (access.mode !== 'full') {
    throw new Error(
      '当前本地文件权限为只读（默认）。需要创建、修改或删除文件时，请提示用户在 DataMarten 对话输入区的“文件权限”中切换为“完全控制”。',
    )
  }
}

function expandHome(input: string): string {
  if (input === '~') return homedir()
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return join(homedir(), input.slice(2))
  }
  return input
}

function resolveInputPath(input: string): string {
  const expanded = expandHome(input)
  return isAbsolute(expanded) ? resolve(expanded) : resolve(homedir(), expanded)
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
        `该路径属于 DataMarten 内部数据或 Harness 会话数据，不允许访问：${target}`,
      )
    }
  }
}

async function resolveExistingPath(
  rawPath: string | undefined,
  protectedRoots: readonly string[],
  options: { allowEmpty?: boolean } = {},
): Promise<string> {
  const input = (rawPath ?? '').trim()
  if (input.length === 0 && options.allowEmpty !== true) {
    throw new Error('必须提供要访问的文件或目录路径。')
  }
  const candidate = input.length === 0 ? homedir() : resolveInputPath(input)
  const canonical = await canonicalIfExists(candidate)
  if (canonical === undefined) {
    throw new Error(`文件或目录不存在：${candidate}`)
  }
  assertNotProtected(canonical, await canonicalProtectedRoots(protectedRoots))
  return canonical
}

interface WritableTarget {
  path: string
  exists: boolean
}

async function resolveWritablePath(
  rawPath: string | undefined,
  protectedRoots: readonly string[],
): Promise<WritableTarget> {
  const input = (rawPath ?? '').trim()
  if (input.length === 0) {
    throw new Error('必须提供目标文件或目录路径。')
  }
  const candidate = resolveInputPath(input)
  const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
  assertNotProtected(candidate, protectedCanonical)
  const existing = await canonicalIfExists(candidate)
  if (existing !== undefined) {
    assertNotProtected(existing, protectedCanonical)
    return { path: existing, exists: true }
  }
  try {
    const linkInfo = await lstat(candidate)
    if (linkInfo.isSymbolicLink()) {
      throw new Error(`无法写入无效的符号链接：${candidate}`)
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('无效的符号链接')) {
      throw error
    }
  }
  let ancestor = dirname(candidate)
  const suffix = [basename(candidate)]
  while (true) {
    const canonicalAncestor = await canonicalIfExists(ancestor)
    if (canonicalAncestor !== undefined) {
      const target = join(canonicalAncestor, ...suffix.reverse())
      assertNotProtected(target, protectedCanonical)
      return { path: target, exists: false }
    }
    const parent = dirname(ancestor)
    if (parent === ancestor) {
      throw new Error(`无法解析目标路径：${candidate}`)
    }
    suffix.push(basename(ancestor))
    ancestor = parent
  }
}

async function assertSafeToDelete(
  target: string,
  protectedRoots: readonly string[],
): Promise<void> {
  const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
  assertNotProtected(target, protectedCanonical)
  if (comparablePath(target) === comparablePath(dirname(target))) {
    throw new Error('不能删除磁盘根目录。')
  }
  if (comparablePath(target) === comparablePath(homedir())) {
    throw new Error('不能删除用户主目录。')
  }
  for (const root of protectedCanonical) {
    if (isWithin(target, root)) {
      throw new Error(
        '不能删除包含 DataMarten 内部数据或 Harness 会话数据的目录。',
      )
    }
  }
}

interface ListedEntry {
  name: string
  path: string
  type: 'directory' | 'file' | 'symlink' | 'other'
  size?: number
  modifiedAt?: string
}

export async function listLocalFiles(
  _access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
  const path = await resolveExistingPath(rawPath, protectedRoots ?? [], {
    allowEmpty: true,
  })
  const info = await stat(path)
  if (!info.isDirectory()) {
    throw new Error(`不是文件夹：${path}`)
  }
  const dirents = await readdir(path, { withFileTypes: true })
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

function decodeText(
  buffer: Buffer,
): { text: string; encoding: string; bom: boolean } | undefined {
  if (buffer.length >= 2) {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) {
      return {
        text: new TextDecoder('utf-16le').decode(buffer.subarray(2)),
        encoding: 'utf-16le',
        bom: true,
      }
    }
    if (buffer[0] === 0xfe && buffer[1] === 0xff) {
      return {
        text: new TextDecoder('utf-16be').decode(buffer.subarray(2)),
        encoding: 'utf-16be',
        bom: true,
      }
    }
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf
  ) {
    return {
      text: buffer.subarray(3).toString('utf8'),
      encoding: 'utf-8',
      bom: true,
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
  return {
    text: buffer.toString('utf8'),
    encoding: 'utf-8',
    bom: false,
  }
}

function encodeText(text: string, encoding: string, bom: boolean): Buffer {
  if (encoding === 'utf-16le') {
    const body = Buffer.from(text, 'utf16le')
    return bom ? Buffer.concat([Buffer.from([0xff, 0xfe]), body]) : body
  }
  if (encoding === 'utf-16be') {
    const little = Buffer.from(text, 'utf16le')
    const big = Buffer.alloc(little.length)
    for (let index = 0; index + 1 < little.length; index += 2) {
      big[index] = little[index + 1]!
      big[index + 1] = little[index]!
    }
    return bom ? Buffer.concat([Buffer.from([0xfe, 0xff]), big]) : big
  }
  const body = Buffer.from(text, 'utf8')
  return bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n|\r/u)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

export async function readLocalFile(
  _access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  offsetInput: unknown,
  limitInput: unknown,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  const path = await resolveExistingPath(rawPath, protectedRoots ?? [])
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
  _access: AuthoringChatFileAccess,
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
  const protectedCanonical = await canonicalProtectedRoots(protectedRoots)
  const path = await resolveExistingPath(rawPath, protectedRoots ?? [], {
    allowEmpty: true,
  })
  const needle = query.toLowerCase()
  const matches: SearchMatch[] = []
  let filesVisited = 0
  let ignoredDirectories = false
  let truncated = false

  const searchFile = async (filePath: string): Promise<void> => {
    const canonical = await canonicalIfExists(filePath)
    if (canonical === undefined) return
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
        text: line.length > 400 ? `${line.slice(0, 400)} … [已截断]` : line,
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

export async function writeLocalFile(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  content: unknown,
  appendInput: unknown,
  createParentsInput: unknown,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  requireFullAccess(access)
  if (typeof content !== 'string') {
    throw new Error('content 必须是字符串。')
  }
  const { path, exists } = await resolveWritablePath(
    rawPath,
    protectedRoots ?? [],
  )
  if (exists) {
    const info = await stat(path)
    if (info.isDirectory()) {
      throw new Error(`目标路径是文件夹，不能作为文件写入：${path}`)
    }
  }
  const append = appendInput === true
  const createParents = createParentsInput !== false
  if (!exists) {
    const parent = dirname(path)
    if ((await canonicalIfExists(parent)) === undefined) {
      if (!createParents) {
        throw new Error(`父目录不存在：${parent}`)
      }
      await mkdir(parent, { recursive: true })
    }
  }
  const data = Buffer.from(content, 'utf8')
  if (append) {
    await appendFile(path, data)
  } else {
    await writeFile(path, data)
  }
  return {
    ok: true,
    path,
    bytesWritten: data.length,
    created: !exists,
    append,
  }
}

export async function editLocalFile(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  oldStringInput: unknown,
  newStringInput: unknown,
  replaceAllInput: unknown,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  requireFullAccess(access)
  if (typeof oldStringInput !== 'string' || oldStringInput.length === 0) {
    throw new Error('old_string 必须是非空字符串。')
  }
  if (typeof newStringInput !== 'string') {
    throw new Error('new_string 必须是字符串。')
  }
  const path = await resolveExistingPath(rawPath, protectedRoots ?? [])
  const info = await stat(path)
  if (!info.isFile()) {
    throw new Error(`不是普通文件：${path}`)
  }
  if (info.size > READ_MAX_BYTES) {
    throw new Error(
      `文件过大（${(info.size / 1024 / 1024).toFixed(1)} MB），当前仅支持编辑 ${READ_MAX_BYTES / 1024 / 1024} MB 以内的文本文件：${path}`,
    )
  }
  const buffer = await readFile(path)
  const decoded = decodeText(buffer)
  if (decoded === undefined) {
    throw new Error(`二进制文件无法按文本编辑：${path}`)
  }
  const oldString = oldStringInput
  const newString = newStringInput
  let count = 0
  let searchFrom = 0
  while (true) {
    const found = decoded.text.indexOf(oldString, searchFrom)
    if (found === -1) break
    count += 1
    searchFrom = found + oldString.length
  }
  if (count === 0) {
    throw new Error(`未找到要替换的文本：${path}`)
  }
  if (count > 1 && replaceAllInput !== true) {
    throw new Error(
      `要替换的文本在文件中出现了 ${count} 次；请提供更多上下文，或设置 replace_all=true。`,
    )
  }
  let nextText: string
  if (replaceAllInput === true) {
    nextText = decoded.text.split(oldString).join(newString)
  } else {
    const index = decoded.text.indexOf(oldString)
    nextText =
      decoded.text.slice(0, index) +
      newString +
      decoded.text.slice(index + oldString.length)
  }
  await writeFile(path, encodeText(nextText, decoded.encoding, decoded.bom))
  return {
    ok: true,
    path,
    replacements: replaceAllInput === true ? count : 1,
  }
}

export async function createLocalDirectory(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  createParentsInput: unknown,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  requireFullAccess(access)
  const { path, exists } = await resolveWritablePath(
    rawPath,
    protectedRoots ?? [],
  )
  if (exists) {
    const info = await stat(path)
    if (info.isDirectory()) {
      return { ok: true, path, created: false }
    }
    throw new Error(`同名文件已存在，无法创建文件夹：${path}`)
  }
  const createParents = createParentsInput !== false
  const parent = dirname(path)
  if (
    (await canonicalIfExists(parent)) === undefined &&
    !createParents
  ) {
    throw new Error(`父目录不存在：${parent}`)
  }
  await mkdir(path, { recursive: createParents })
  return { ok: true, path, created: true }
}

export async function deleteLocalPath(
  access: AuthoringChatFileAccess,
  rawPath: string | undefined,
  recursiveInput: unknown,
  protectedRoots?: readonly string[],
): Promise<Record<string, unknown>> {
  requireFullAccess(access)
  const path = await resolveExistingPath(rawPath, protectedRoots ?? [])
  await assertSafeToDelete(path, protectedRoots ?? [])
  const info = await stat(path)
  if (info.isDirectory()) {
    if (recursiveInput === true) {
      await rm(path, { recursive: true, force: false })
    } else {
      try {
        await rmdir(path)
      } catch {
        throw new Error(
          `目录非空；删除非空目录需要设置 recursive=true：${path}`,
        )
      }
    }
    return { ok: true, path, deleted: true, type: 'directory' }
  }
  await unlink(path)
  return { ok: true, path, deleted: true, type: 'file' }
}
