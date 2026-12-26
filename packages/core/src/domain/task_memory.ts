/**
 * Per-task long-lived memory entries.
 *
 * Task memory stores user-confirmed corrections, emphases, conventions, and
 * constraints that should survive across chat turns and restarts. Ephemeral
 * task details, secrets, and assistant guesses do not belong here.
 */

import { z } from 'zod'

export const TASK_MEMORY_KINDS = [
  'correction',
  'emphasis',
  'convention',
  'preference',
  'forbidden',
  'fact',
] as const
export type TaskMemoryKind = (typeof TASK_MEMORY_KINDS)[number]

export const TASK_MEMORY_PRIORITIES = ['high', 'normal'] as const
export type TaskMemoryPriority = (typeof TASK_MEMORY_PRIORITIES)[number]

export const TASK_MEMORY_STATUSES = [
  'active',
  'superseded',
  'archived',
] as const
export type TaskMemoryStatus = (typeof TASK_MEMORY_STATUSES)[number]

export const TASK_MEMORY_SOURCES = [
  'user-explicit',
  'user-correction',
  'assistant-inferred',
  'manual',
] as const
export type TaskMemorySource = (typeof TASK_MEMORY_SOURCES)[number]

/** Reserved memory owner id for global memories shared by every task. */
export const GLOBAL_MEMORY_TASK_ID = '__global__'

/** One persisted task-level memory entry. */
export interface TaskMemoryEntry {
  id: string
  taskId: string
  /** `task` or `workflow:<workflowId>`. */
  scope: string
  kind: TaskMemoryKind
  topic: string
  content: string
  priority: TaskMemoryPriority
  status: TaskMemoryStatus
  source: TaskMemorySource
  sourceText?: string
  supersedes?: string
  createdAt: string
  updatedAt: string
}

/** Serialized task memory document. */
export interface TaskMemoryDocument {
  version: 1
  taskId: string
  updatedAt: string
  entries: TaskMemoryEntry[]
}

export interface RememberTaskMemoryInput {
  kind: TaskMemoryKind
  topic: string
  content: string
  priority?: TaskMemoryPriority
  scope?: string
  source?: TaskMemorySource
  sourceText?: string
  /** Existing memory id replaced by this entry. */
  supersedes?: string
}

export interface UpdateTaskMemoryInput {
  kind?: TaskMemoryKind
  topic?: string
  content?: string
  priority?: TaskMemoryPriority
  scope?: string
  status?: TaskMemoryStatus
  sourceText?: string | null
}

/** Persistence contract for per-task memory. */
export interface TaskMemoryStore {
  list(taskId: string): Promise<TaskMemoryEntry[]>
  remember(
    taskId: string,
    input: RememberTaskMemoryInput,
  ): Promise<TaskMemoryEntry>
  update(
    taskId: string,
    id: string,
    input: UpdateTaskMemoryInput,
  ): Promise<TaskMemoryEntry>
  forget(taskId: string, id: string): Promise<boolean>
  clear(taskId: string): Promise<boolean>
}

const taskMemoryEntrySchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  scope: z.string().min(1),
  kind: z.enum(TASK_MEMORY_KINDS),
  topic: z.string().min(1),
  content: z.string().min(1),
  priority: z.enum(TASK_MEMORY_PRIORITIES),
  status: z.enum(TASK_MEMORY_STATUSES),
  source: z.enum(TASK_MEMORY_SOURCES),
  sourceText: z.string().optional(),
  supersedes: z.string().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})

const taskMemoryDocumentSchema = z.object({
  version: z.literal(1),
  taskId: z.string().min(1),
  updatedAt: z.string().min(1),
  entries: z.array(taskMemoryEntrySchema),
})

/** Validate and canonicalize one persisted task memory document. */
export function parseTaskMemoryDocument(input: unknown): TaskMemoryDocument {
  const parsed = taskMemoryDocumentSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error(
      `invalid task memory document: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ')}`,
    )
  }
  const data = parsed.data
  return {
    version: 1,
    taskId: data.taskId,
    updatedAt: data.updatedAt,
    entries: data.entries.map((entry) => ({
      id: entry.id,
      taskId: entry.taskId,
      scope: entry.scope,
      kind: entry.kind,
      topic: entry.topic,
      content: entry.content,
      priority: entry.priority,
      status: entry.status,
      source: entry.source,
      ...(entry.sourceText !== undefined
        ? { sourceText: entry.sourceText }
        : {}),
      ...(entry.supersedes !== undefined
        ? { supersedes: entry.supersedes }
        : {}),
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    })),
  }
}

/** Return active memories applicable to a task or one of its workflows. */
export function activeTaskMemories(
  entries: readonly TaskMemoryEntry[],
  options: { workflowId?: string; limit?: number } = {},
): TaskMemoryEntry[] {
  const workflowScope =
    options.workflowId === undefined
      ? undefined
      : `workflow:${options.workflowId}`
  const applicable = entries.filter((entry) => {
    if (entry.status !== 'active') return false
    if (entry.scope === 'global' || entry.scope === 'task') return true
    return workflowScope !== undefined && entry.scope === workflowScope
  })
  const sorted = [...applicable].sort((left, right) => {
    const priorityDifference =
      Number(right.priority === 'high') - Number(left.priority === 'high')
    if (priorityDifference !== 0) return priorityDifference
    const timeDifference = right.updatedAt.localeCompare(left.updatedAt)
    if (timeDifference !== 0) return timeDifference
    return left.id.localeCompare(right.id)
  })
  const limit = options.limit
  return limit === undefined ? sorted : sorted.slice(0, Math.max(0, limit))
}

const MEMORY_KIND_LABELS: Record<TaskMemoryKind, string> = {
  correction: '纠正',
  emphasis: '强调',
  convention: '约定',
  preference: '偏好',
  forbidden: '禁止',
  fact: '事实',
}

/**
 * Render active task memories as a compact prompt block.
 *
 * Returns an empty string when no applicable memory exists.
 */
export function renderTaskMemoryPrompt(
  entries: readonly TaskMemoryEntry[] | undefined,
  options: {
    workflowId?: string
    maxChars?: number
    maxEntries?: number
  } = {},
): string {
  const active = activeTaskMemories(entries ?? [], {
    ...(options.workflowId !== undefined
      ? { workflowId: options.workflowId }
      : {}),
    ...(options.maxEntries !== undefined ? { limit: options.maxEntries } : {}),
  })
  if (active.length === 0) return ''
  const maxChars = Math.max(400, options.maxChars ?? 6000)
  const lines = [
    '## 当前任务记忆（用户确认的规则，必须遵守）',
    '以下内容来自用户在本任务中的历史纠正或强调。若与本轮用户消息冲突，以本轮用户消息为准，并更新记忆。',
  ]
  let length = lines.reduce((total, line) => total + line.length + 1, 0)
  let included = 0
  for (const memory of active) {
    const priority = memory.priority === 'high' ? '[重要]' : ''
    const scope = memory.scope === 'global' ? '[全局]' : ''
    const label = MEMORY_KIND_LABELS[memory.kind]
    const line = `- ${priority}${scope}[${label}] ${memory.content}`
    if (included > 0 && length + line.length + 1 > maxChars) break
    lines.push(line.length > maxChars ? `${line.slice(0, maxChars)}…` : line)
    length += line.length + 1
    included += 1
  }
  const omitted = active.length - included
  if (omitted > 0) {
    lines.push(`- 另有 ${omitted} 条任务记忆因长度限制未展开。`)
  }
  return lines.join('\n')
}
