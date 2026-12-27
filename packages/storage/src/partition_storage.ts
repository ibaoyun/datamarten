import { randomUUID } from 'node:crypto'
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isValidTaskId } from '@datamarten/core'
import { FilePartitionStore, type StoredPartition } from './partition_store.ts'

/** Default partition id. */
export const DEFAULT_PARTITION_STORAGE_ID = 'default'

/** Root-level global JSON files that are not task documents. */
export const TASK_ROOT_GLOBAL_FILES = new Set([
  'partitions.json',
  'webapi.json',
  'mcp.json',
  'global-task-settings.json',
  'authoring-chat.json',
  'authoring-plans.json',
])

/** Reserved root-level directories under the tasks data directory. */
export const TASK_ROOT_RESERVED_DIRS = new Set([
  'runs',
  'task-run-states',
  'experience',
  '.runtime',
  '.locks',
])

const RESERVED_PARTITION_NAMES = new Set(
  [
    ...TASK_ROOT_GLOBAL_FILES,
    ...TASK_ROOT_RESERVED_DIRS,
    'components',
    'pwprofiles',
  ].map((name) => name.toLocaleLowerCase('en-US')),
)

const WINDOWS_RESERVED_DEVICE =
  /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/** Validate one partition name for use as a directory under tasks/. */
export function validatePartitionStorageName(name: string): void {
  if (name.length === 0) {
    throw new Error('partition name must not be empty')
  }
  if (name.trim() !== name) {
    throw new Error('partition name must not have leading or trailing spaces')
  }
  if (name === '.' || name === '..' || name.startsWith('.')) {
    throw new Error('partition name must not start with "."')
  }
  if (name.endsWith('.') || name.endsWith(' ')) {
    throw new Error('partition name must not end with a dot or space')
  }
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) {
    throw new Error(
      'partition name contains characters not allowed in file names',
    )
  }
  if (name.length > 120) {
    throw new Error('partition name is too long')
  }
  if (WINDOWS_RESERVED_DEVICE.test(name)) {
    throw new Error(`partition name "${name}" is a reserved device name`)
  }
  if (RESERVED_PARTITION_NAMES.has(name.toLocaleLowerCase('en-US'))) {
    throw new Error(`partition name "${name}" is reserved by DataMarten`)
  }
}

/** Case-insensitive key used to reject colliding partition names. */
export function partitionNameKey(name: string): string {
  return name.toLocaleLowerCase('en-US')
}

/** Read stored non-default partitions from `<dataDir>/partitions.json`. */
export async function readStoredPartitions(
  dataDir: string,
): Promise<StoredPartition[]> {
  return new FilePartitionStore(join(dataDir, 'partitions.json')).list()
}

/**
 * Resolve the directory that owns one partition's task-scoped files.
 * Default partition maps to `dataDir`; named partitions map to a subdirectory.
 */
export async function resolvePartitionDirectory(
  dataDir: string,
  partitionId: string | undefined,
): Promise<string> {
  if (
    partitionId === undefined ||
    partitionId === '' ||
    partitionId === DEFAULT_PARTITION_STORAGE_ID
  ) {
    return dataDir
  }
  const partitions = await readStoredPartitions(dataDir)
  const partition = partitions.find((item) => item.id === partitionId)
  if (partition === undefined) {
    throw new Error(`partition "${partitionId}" does not exist`)
  }
  validatePartitionStorageName(partition.name)
  return join(dataDir, partition.name)
}

/** Existing / configured partition roots: default dataDir first, then named dirs. */
export async function listPartitionRoots(dataDir: string): Promise<string[]> {
  const partitions = await readStoredPartitions(dataDir)
  return [
    dataDir,
    ...partitions
      .filter((partition) => partition.id !== DEFAULT_PARTITION_STORAGE_ID)
      .map((partition) => join(dataDir, partition.name)),
  ]
}

/** Create the directory for a non-default partition immediately. */
export async function ensurePartitionDirectory(
  dataDir: string,
  partitionId: string,
): Promise<string> {
  if (partitionId === DEFAULT_PARTITION_STORAGE_ID) return dataDir
  const dir = await resolvePartitionDirectory(dataDir, partitionId)
  await mkdir(dir, { recursive: true })
  return dir
}

/** Rename a partition directory; creates it when no files exist yet. */
export async function renamePartitionDirectory(
  dataDir: string,
  oldName: string,
  newName: string,
): Promise<void> {
  validatePartitionStorageName(oldName)
  validatePartitionStorageName(newName)
  if (oldName === newName) return
  const oldDir = join(dataDir, oldName)
  const newDir = join(dataDir, newName)
  const oldInfo = await stat(oldDir).catch(() => undefined)
  const samePathIgnoringCase =
    resolve(oldDir).toLocaleLowerCase('en-US') ===
    resolve(newDir).toLocaleLowerCase('en-US')
  const newInfo = samePathIgnoringCase
    ? undefined
    : await stat(newDir).catch(() => undefined)
  if (newInfo !== undefined) {
    throw new Error(`partition directory "${newName}" already exists`)
  }
  if (oldInfo === undefined) {
    await mkdir(newDir, { recursive: true })
    return
  }
  await mkdir(dirname(newDir), { recursive: true })
  await rename(oldDir, newDir)
}

/** Remove an empty partition directory after its tasks moved to default. */
export async function removePartitionDirectory(
  dataDir: string,
  name: string,
): Promise<void> {
  validatePartitionStorageName(name)
  const dir = join(dataDir, name)
  const info = await stat(dir).catch(() => undefined)
  if (info === undefined) return
  const entries = await readdir(dir, { withFileTypes: true })
  const leftoverTasks = entries.filter(
    (entry) =>
      entry.isFile() &&
      entry.name.endsWith('.json') &&
      isValidTaskId(entry.name.slice(0, -'.json'.length)),
  )
  if (leftoverTasks.length > 0) {
    throw new Error(
      `partition directory "${name}" still contains tasks: ${leftoverTasks
        .map((entry) => entry.name)
        .join(', ')}`,
    )
  }
  // Remove now-empty task-scoped subdirectories and any leftover locks.
  await rm(dir, { recursive: true, force: true })
}

/** Parse the partitionId from a serialized task document. */
export function partitionIdFromTaskDocument(
  content: string,
): string | undefined {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>
    const payload =
      parsed.payload != null && typeof parsed.payload === 'object'
        ? (parsed.payload as Record<string, unknown>)
        : parsed
    const task =
      payload.task != null && typeof payload.task === 'object'
        ? (payload.task as Record<string, unknown>)
        : payload
    const partitionId = task.partitionId
    return typeof partitionId === 'string' && partitionId.length > 0
      ? partitionId
      : undefined
  } catch {
    return undefined
  }
}

/** Find one task document across default root and partition directories. */
export async function findTaskDocumentPath(
  dataDir: string,
  taskId: string,
): Promise<string | undefined> {
  if (!isValidTaskId(taskId)) return undefined
  const fileName = `${taskId}.json`
  for (const root of await listPartitionRoots(dataDir)) {
    const candidate = join(root, fileName)
    const info = await stat(candidate).catch(() => undefined)
    if (info?.isFile() === true) return candidate
  }
  return undefined
}

/** Resolve the directory owning a task's files. */
export async function resolveTaskDirectory(
  dataDir: string,
  taskId: string,
): Promise<string> {
  const documentPath = await findTaskDocumentPath(dataDir, taskId)
  return documentPath === undefined ? dataDir : dirname(documentPath)
}

/** List all task ids across default root and partition directories. */
export async function listTaskDocumentIds(dataDir: string): Promise<string[]> {
  await mkdir(dataDir, { recursive: true })
  const ids = new Set<string>()
  for (const root of await listPartitionRoots(dataDir)) {
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      if (root === dataDir && TASK_ROOT_GLOBAL_FILES.has(entry.name)) continue
      const stem = entry.name.slice(0, -'.json'.length)
      if (isValidTaskId(stem)) ids.add(stem)
    }
  }
  return [...ids].sort()
}

async function moveFileIfExists(
  source: string,
  target: string,
): Promise<boolean> {
  const info = await stat(source).catch(() => undefined)
  if (info?.isFile() !== true) return false
  const targetInfo = await stat(target).catch(() => undefined)
  if (targetInfo !== undefined) {
    throw new Error(`target file already exists: ${target}`)
  }
  await mkdir(dirname(target), { recursive: true })
  try {
    await rename(source, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await writeFileCopy(source, target)
    await unlink(source)
  }
  return true
}

async function writeFileCopy(source: string, target: string): Promise<void> {
  await writeFile(target, await readFile(source))
}

async function removeFileIfExists(path: string): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await unlink(path)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      if (attempt === 4) throw error
      await new Promise((resolveDelay) =>
        setTimeout(resolveDelay, 25 * (attempt + 1)),
      )
    }
  }
  return false
}

/** Remove task-scoped files (tables, memories, run state, runs) from one task directory. */
export async function deleteTaskScopedFiles(
  taskId: string,
  taskDir: string,
): Promise<{ deletedFiles: number; deletedRuns: number }> {
  let deletedFiles = 0
  for (const suffix of ['.db', '.db-wal', '.db-shm', '.memories.json']) {
    if (await removeFileIfExists(join(taskDir, `${taskId}${suffix}`))) {
      deletedFiles += 1
    }
  }
  if (
    await removeFileIfExists(
      join(taskDir, 'task-run-states', `${taskId}.json`),
    )
  ) {
    deletedFiles += 1
  }

  let deletedRuns = 0
  const runsDir = join(taskDir, 'runs')
  const entries = await readdir(runsDir).catch(() => [])
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue
    const runFile = join(runsDir, entry)
    const info = await stat(runFile).catch(() => undefined)
    if (info?.isFile() !== true) continue
    try {
      const record = JSON.parse(await readFile(runFile, 'utf8')) as {
        taskId?: unknown
      }
      if (record.taskId !== taskId) continue
    } catch {
      continue
    }
    if (await removeFileIfExists(runFile)) deletedRuns += 1
  }
  return { deletedFiles, deletedRuns }
}

/**
 * Move task-scoped files (tables, run state, run records) between partitions.
 * The task document itself is moved by FileTaskDocumentStore.write.
 */
export async function moveTaskScopedFiles(
  taskId: string,
  fromDir: string,
  toDir: string,
): Promise<{ movedFiles: number; movedRuns: number }> {
  if (resolve(fromDir) === resolve(toDir)) {
    return { movedFiles: 0, movedRuns: 0 }
  }
  await mkdir(toDir, { recursive: true })
  let movedFiles = 0
  for (const suffix of [
    '.db',
    '.db-wal',
    '.db-shm',
    '.memories.json',
  ]) {
    const moved = await moveFileIfExists(
      join(fromDir, `${taskId}${suffix}`),
      join(toDir, `${taskId}${suffix}`),
    )
    if (moved) movedFiles += 1
  }
  const stateMoved = await moveFileIfExists(
    join(fromDir, 'task-run-states', `${taskId}.json`),
    join(toDir, 'task-run-states', `${taskId}.json`),
  )
  if (stateMoved) movedFiles += 1

  let movedRuns = 0
  const fromRunsDir = join(fromDir, 'runs')
  const entries = await readdir(fromRunsDir).catch(() => [])
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue
    const runFile = join(fromRunsDir, entry)
    const info = await stat(runFile).catch(() => undefined)
    if (info?.isFile() !== true) continue
    try {
      const record = JSON.parse(await readFile(runFile, 'utf8')) as {
        taskId?: unknown
      }
      if (record.taskId !== taskId) continue
    } catch {
      continue
    }
    const moved = await moveFileIfExists(
      runFile,
      join(toDir, 'runs', entry),
    )
    if (moved) movedRuns += 1
  }
  return { movedFiles, movedRuns }
}

/** Migrate existing flat tasks into their partition directories. */
export async function migrateTasksToPartitions(
  dataDir: string,
): Promise<{
  movedTasks: Array<{ taskId: string; partitionId: string; directory: string }>
  movedFiles: number
  movedRuns: number
}> {
  const partitions = await readStoredPartitions(dataDir)
  for (const partition of partitions) {
    validatePartitionStorageName(partition.name)
    await mkdir(join(dataDir, partition.name), { recursive: true })
  }
  const entries = await readdir(dataDir, { withFileTypes: true }).catch(
    () => [],
  )
  const movedTasks: Array<{
    taskId: string
    partitionId: string
    directory: string
  }> = []
  let movedFiles = 0
  let movedRuns = 0
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    if (TASK_ROOT_GLOBAL_FILES.has(entry.name)) continue
    const taskId = entry.name.slice(0, -'.json'.length)
    if (!isValidTaskId(taskId)) continue
    const content = await readFile(join(dataDir, entry.name), 'utf8')
    const partitionId = partitionIdFromTaskDocument(content)
    if (
      partitionId === undefined ||
      partitionId === DEFAULT_PARTITION_STORAGE_ID
    ) {
      continue
    }
    const partition = partitions.find((item) => item.id === partitionId)
    if (partition === undefined) continue
    const toDir = join(dataDir, partition.name)
    const moved = await moveTaskScopedFiles(taskId, dataDir, toDir)
    movedFiles += moved.movedFiles
    movedRuns += moved.movedRuns
    await moveFileIfExists(
      join(dataDir, entry.name),
      join(toDir, entry.name),
    )
    movedFiles += 1
    movedTasks.push({ taskId, partitionId, directory: toDir })
  }
  return { movedTasks, movedFiles, movedRuns }
}

/** Shared exclusive lock file helper for partition-aware stores. */
export async function withPartitionLock<T>(
  lockDir: string,
  key: string,
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  await mkdir(lockDir, { recursive: true })
  const safeKey = key.replace(/[^A-Za-z0-9_-]/g, '_')
  const lockPath = join(lockDir, `${safeKey}.lock`)
  const token = `${process.pid}-${randomUUID()}`
  const timeoutMs = 15_000
  const staleMs = 30_000
  const deadline = Date.now() + timeoutMs
  let acquired = false
  while (!acquired) {
    try {
      const handle = await open(lockPath, 'wx')
      try {
        await handle.writeFile(
          JSON.stringify({ token, pid: process.pid, at: Date.now() }),
          'utf8',
        )
      } finally {
        await handle.close()
      }
      acquired = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const info = await stat(lockPath).catch(() => undefined)
      if (info !== undefined && Date.now() - info.mtimeMs > staleMs) {
        await unlink(lockPath).catch(() => undefined)
        continue
      }
      if (Date.now() > deadline) {
        throw new Error(
          `timed out acquiring ${label} "${key}" after ${timeoutMs}ms`,
        )
      }
      await new Promise((resolve) =>
        setTimeout(resolve, 15 + Math.floor(Math.random() * 20)),
      )
    }
  }
  try {
    return await fn()
  } finally {
    const raw = await readFile(lockPath, 'utf8').catch(() => undefined)
    let ownsLock = true
    if (raw !== undefined) {
      try {
        ownsLock = (JSON.parse(raw) as { token?: string }).token === token
      } catch {
        ownsLock = true
      }
    }
    if (ownsLock) await unlink(lockPath).catch(() => undefined)
  }
}
