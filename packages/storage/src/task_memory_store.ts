/**
 * Task-scoped memory persistence beside the task document.
 *
 * Default partition files live at `<dataDir>/<taskId>.memories.json`; named
 * partitions keep the file in `<dataDir>/<partitionName>/<taskId>.memories.json`.
 */

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  isValidTaskId,
  parseTaskMemoryDocument,
  TASK_MEMORY_KINDS,
  TASK_MEMORY_PRIORITIES,
  TASK_MEMORY_SOURCES,
  TASK_MEMORY_STATUSES,
  type RememberTaskMemoryInput,
  type TaskMemoryDocument,
  type TaskMemoryEntry,
  type TaskMemoryKind,
  type TaskMemoryPriority,
  type TaskMemorySource,
  type TaskMemoryStatus,
  type TaskMemoryStore,
  type UpdateTaskMemoryInput,
} from '@datamarten/core'
import { FileStore } from './file_store.ts'
import {
  listPartitionRoots,
  resolveTaskDirectory,
  withPartitionLock,
} from './partition_storage.ts'

const MAX_TOPIC_CHARS = 120
const MAX_CONTENT_CHARS = 2000
const MAX_SOURCE_TEXT_CHARS = 1000

function assertTaskId(taskId: string): void {
  if (!isValidTaskId(taskId)) {
    throw new Error(
      `invalid task id "${taskId}": expected letters, digits, "_" or "-"`,
    )
  }
}

function normalizeText(
  value: string,
  field: string,
  maxChars: number,
): string {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new Error(`task memory ${field} must not be empty`)
  }
  if (trimmed.length > maxChars) {
    throw new Error(
      `task memory ${field} exceeds ${maxChars} characters`,
    )
  }
  return trimmed
}

function normalizeScope(value: string | undefined): string {
  if (value === undefined || value.trim().length === 0) return 'task'
  const trimmed = value.trim()
  if (trimmed === 'task' || trimmed === 'global') return trimmed
  if (trimmed.startsWith('workflow:') && trimmed.length > 'workflow:'.length) {
    return trimmed
  }
  throw new Error(
    'task memory scope must be "task", "global", or "workflow:<workflowId>"',
  )
}

function assertKind(value: unknown): TaskMemoryKind {
  if (TASK_MEMORY_KINDS.includes(value as TaskMemoryKind)) {
    return value as TaskMemoryKind
  }
  throw new Error(`invalid task memory kind "${String(value)}"`)
}

function assertPriority(value: unknown): TaskMemoryPriority {
  if (TASK_MEMORY_PRIORITIES.includes(value as TaskMemoryPriority)) {
    return value as TaskMemoryPriority
  }
  throw new Error(`invalid task memory priority "${String(value)}"`)
}

function assertStatus(value: unknown): TaskMemoryStatus {
  if (TASK_MEMORY_STATUSES.includes(value as TaskMemoryStatus)) {
    return value as TaskMemoryStatus
  }
  throw new Error(`invalid task memory status "${String(value)}"`)
}

function assertSource(value: unknown): TaskMemorySource {
  if (TASK_MEMORY_SOURCES.includes(value as TaskMemorySource)) {
    return value as TaskMemorySource
  }
  throw new Error(`invalid task memory source "${String(value)}"`)
}

function cloneEntry(entry: TaskMemoryEntry): TaskMemoryEntry {
  return { ...entry }
}

/** Filesystem store for per-task memory documents. */
export class FileTaskMemoryStore implements TaskMemoryStore {
  private readonly files = new FileStore()

  constructor(
    private readonly dataDir: string,
    private readonly idFactory: () => string = randomUUID,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async list(taskId: string): Promise<TaskMemoryEntry[]> {
    assertTaskId(taskId)
    const path = await this.findMemoryPath(taskId)
    if (path === undefined) return []
    const text = await this.files.read(path)
    if (text === undefined) return []
    const document = parseTaskMemoryDocument(JSON.parse(text))
    if (document.taskId !== taskId) {
      throw new Error(
        `task memory file belongs to "${document.taskId}", expected "${taskId}"`,
      )
    }
    return document.entries.map(cloneEntry)
  }

  async remember(
    taskId: string,
    input: RememberTaskMemoryInput,
  ): Promise<TaskMemoryEntry> {
    assertTaskId(taskId)
    const kind = assertKind(input.kind)
    const topic = normalizeText(input.topic, 'topic', MAX_TOPIC_CHARS)
    const content = normalizeText(input.content, 'content', MAX_CONTENT_CHARS)
    const priority =
      input.priority === undefined ? 'normal' : assertPriority(input.priority)
    const source =
      input.source === undefined ? 'user-explicit' : assertSource(input.source)
    const scope = normalizeScope(input.scope)
    const sourceText =
      input.sourceText === undefined
        ? undefined
        : normalizeText(
            input.sourceText,
            'sourceText',
            MAX_SOURCE_TEXT_CHARS,
          )
    return this.withLock(taskId, async () => {
      const path = await this.memoryPathForWrite(taskId)
      const document = await this.readDocumentAt(path, taskId)
      const now = this.now()
      if (input.supersedes !== undefined) {
        const previous = document.entries.find(
          (entry) => entry.id === input.supersedes,
        )
        if (previous === undefined) {
          throw new Error(`task memory "${input.supersedes}" does not exist`)
        }
        previous.status = 'superseded'
        previous.updatedAt = now
      }
      const existing = document.entries.find(
        (entry) =>
          entry.status === 'active' &&
          entry.kind === kind &&
          entry.scope === scope &&
          entry.content.replace(/\s+/gu, ' ').trim() ===
            content.replace(/\s+/gu, ' ').trim(),
      )
      if (existing !== undefined && input.supersedes === undefined) {
        existing.topic = topic
        if (priority === 'high') existing.priority = 'high'
        if (sourceText !== undefined) existing.sourceText = sourceText
        existing.updatedAt = now
        document.updatedAt = now
        await this.writeDocument(path, document)
        return cloneEntry(existing)
      }
      const entry: TaskMemoryEntry = {
        id: this.idFactory(),
        taskId,
        scope,
        kind,
        topic,
        content,
        priority,
        status: 'active',
        source,
        ...(sourceText !== undefined ? { sourceText } : {}),
        ...(input.supersedes !== undefined
          ? { supersedes: input.supersedes }
          : {}),
        createdAt: now,
        updatedAt: now,
      }
      document.entries.push(entry)
      document.updatedAt = now
      await this.writeDocument(path, document)
      return cloneEntry(entry)
    })
  }

  async update(
    taskId: string,
    id: string,
    input: UpdateTaskMemoryInput,
  ): Promise<TaskMemoryEntry> {
    assertTaskId(taskId)
    return this.withLock(taskId, async () => {
      const path = await this.memoryPathForWrite(taskId)
      const document = await this.readDocumentAt(path, taskId)
      const entry = document.entries.find((item) => item.id === id)
      if (entry === undefined) {
        throw new Error(`task memory "${id}" does not exist`)
      }
      if (input.kind !== undefined) entry.kind = assertKind(input.kind)
      if (input.topic !== undefined) {
        entry.topic = normalizeText(input.topic, 'topic', MAX_TOPIC_CHARS)
      }
      if (input.content !== undefined) {
        entry.content = normalizeText(
          input.content,
          'content',
          MAX_CONTENT_CHARS,
        )
      }
      if (input.priority !== undefined) {
        entry.priority = assertPriority(input.priority)
      }
      if (input.scope !== undefined) entry.scope = normalizeScope(input.scope)
      if (input.status !== undefined) entry.status = assertStatus(input.status)
      if (input.sourceText === null) {
        delete entry.sourceText
      } else if (input.sourceText !== undefined) {
        entry.sourceText = normalizeText(
          input.sourceText,
          'sourceText',
          MAX_SOURCE_TEXT_CHARS,
        )
      }
      const now = this.now()
      entry.updatedAt = now
      document.updatedAt = now
      await this.writeDocument(path, document)
      return cloneEntry(entry)
    })
  }

  async forget(taskId: string, id: string): Promise<boolean> {
    assertTaskId(taskId)
    return this.withLock(taskId, async () => {
      const path = await this.findMemoryPath(taskId)
      if (path === undefined) return false
      const document = await this.readDocumentAt(path, taskId)
      const index = document.entries.findIndex((entry) => entry.id === id)
      if (index < 0) return false
      document.entries.splice(index, 1)
      if (document.entries.length === 0) {
        return this.files.delete(path)
      }
      document.updatedAt = this.now()
      await this.writeDocument(path, document)
      return true
    })
  }

  async clear(taskId: string): Promise<boolean> {
    assertTaskId(taskId)
    return this.withLock(taskId, async () => {
      const path = await this.findMemoryPath(taskId)
      if (path === undefined) return false
      return this.files.delete(path)
    })
  }

  private withLock<T>(taskId: string, fn: () => Promise<T>): Promise<T> {
    return withPartitionLock(
      join(this.dataDir, '.locks', 'task-memory'),
      taskId,
      'task memory lock',
      fn,
    )
  }

  private async findMemoryPath(taskId: string): Promise<string | undefined> {
    for (const root of await listPartitionRoots(this.dataDir)) {
      const candidate = join(root, `${taskId}.memories.json`)
      const text = await this.files.read(candidate)
      if (text !== undefined) return candidate
    }
    return undefined
  }

  private async memoryPathForWrite(taskId: string): Promise<string> {
    const existing = await this.findMemoryPath(taskId)
    if (existing !== undefined) return existing
    const taskDir = await resolveTaskDirectory(this.dataDir, taskId)
    return join(taskDir, `${taskId}.memories.json`)
  }

  private async readDocumentAt(
    path: string,
    taskId: string,
  ): Promise<TaskMemoryDocument> {
    const text = await this.files.read(path)
    if (text === undefined) {
      return {
        version: 1,
        taskId,
        updatedAt: this.now(),
        entries: [],
      }
    }
    const parsed = parseTaskMemoryDocument(JSON.parse(text))
    if (parsed.taskId !== taskId) {
      throw new Error(
        `task memory file belongs to "${parsed.taskId}", expected "${taskId}"`,
      )
    }
    return parsed
  }

  private async writeDocument(
    path: string,
    document: TaskMemoryDocument,
  ): Promise<void> {
    await this.files.write(path, `${JSON.stringify(document, null, 2)}\n`)
  }
}
