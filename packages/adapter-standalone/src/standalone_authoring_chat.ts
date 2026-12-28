/**
 * Standalone authoring chat backed by the deterministic DataMarten planner and
 * a configured OpenAI-compatible LLM. No Harness AgentRuntime is required.
 */

import { randomUUID } from 'node:crypto'
import type { AuthoringService } from '@datamarten/planner'
import {
  nodeMentionPromptSection,
  type AuthoringChatAttachment,
  type AuthoringChatBridge,
  type AuthoringChatContext,
  type AuthoringChatEvent,
  type AuthoringChatFileAccess,
  type AuthoringChatModelSelection,
  type AuthoringChatSessionInfo,
} from './authoring_chat.ts'
import type { StandaloneLlmConfig } from './standalone_llm.ts'

interface ChatSession {
  info: AuthoringChatSessionInfo
  events: AuthoringChatEvent[]
  listeners: Set<(event: AuthoringChatEvent) => void>
  seq: number
  selection: AuthoringChatModelSelection
  abort?: AbortController | undefined
}

export interface StandaloneAuthoringChatOptions {
  authoring: AuthoringService
  config: StandaloneLlmConfig
  /** Maximum retained sessions; oldest is evicted. Defaults to 50. */
  maxSessions?: number
}

function attachmentText(
  attachments: readonly AuthoringChatAttachment[] | undefined,
): { promptText: string; names: string[] } {
  if (attachments == null || attachments.length === 0) {
    return { promptText: '', names: [] }
  }
  const sections: string[] = []
  const names: string[] = []
  for (const attachment of attachments.slice(0, 5)) {
    const name = attachment.name.trim() || 'attachment'
    names.push(name)
    const mediaType = attachment.mediaType ?? ''
    const isImage =
      mediaType.startsWith('image/') ||
      /\.(png|jpe?g|webp|gif)$/iu.test(name)
    if (isImage) {
      sections.push(`### ${name}\n[图片附件；独立桌面版当前仅支持文本附件内容]`)
      continue
    }
    const buffer = Buffer.from(attachment.data, 'base64')
    if (buffer.byteLength > 2 * 1024 * 1024) {
      sections.push(`### ${name}\n[附件超过 2MB，未展开内容]`)
      continue
    }
    let text = buffer.toString('utf8').slice(0, 200_000)
    if (/[\u0000-\u0008\u000e-\u001f]/u.test(text.slice(0, 4096))) {
      sections.push(
        `### ${name}\n[二进制附件，${buffer.byteLength} 字节；当前仅支持文本类附件内容提取]`,
      )
    } else {
      sections.push(`### ${name}\n\`\`\`\n${text}\n\`\`\``)
    }
  }
  return {
    promptText:
      sections.length === 0
        ? ''
        : `\n\n## 用户附件\n${sections.join('\n\n')}`,
    names,
  }
}

function contextText(
  taskId: string,
  workflowId: string,
  context: AuthoringChatContext | undefined,
): string {
  return (
    `任务: ${context?.taskTitle ?? context?.taskName ?? '(未提供)'} ` +
    `(name=${context?.taskName ?? '(未提供)'}, id=${taskId})；` +
    `流程: ${context?.workflowName ?? '(未提供)'} (${workflowId})；` +
    (context?.selectedNodeId === undefined
      ? '当前未选中节点。'
      : `选中节点: ${context.selectedNodeName ?? context.selectedNodeId} ` +
        `(${context.selectedNodeType ?? 'unknown'}, id=${context.selectedNodeId})。`)
  )
}

export class StandaloneAuthoringChat implements AuthoringChatBridge {
  private readonly sessions = new Map<string, ChatSession>()

  constructor(private readonly options: StandaloneAuthoringChatOptions) {}

  async create(
    taskId: string,
    workflowId: string,
    options: { fresh?: boolean } = {},
  ): Promise<AuthoringChatSessionInfo> {
    const candidates = [...this.sessions.values()].filter(
      (session) => session.info.taskId === taskId,
    )
    const existing =
      candidates
        .filter((session) =>
          session.events.some((event) => event.type === 'message'),
        )
        .at(-1) ?? candidates.at(-1)
    if (existing !== undefined && options.fresh !== true) {
      existing.info.workflowId = workflowId
      return existing.info
    }
    if (existing !== undefined) await this.close(existing.info.sessionId)
    this.pruneSessions()
    const sessionId = randomUUID()
    const info: AuthoringChatSessionInfo = { sessionId, taskId, workflowId }
    const session: ChatSession = {
      info,
      events: [],
      listeners: new Set<(event: AuthoringChatEvent) => void>(),
      seq: 0,
      selection: {
        provider: this.options.config.provider,
        model: this.options.config.model,
      },
    }
    this.sessions.set(sessionId, session)
    this.emit(session, {
      type: 'session',
      sessionId,
      taskId,
      workflowId,
    })
    return info
  }

  async send(
    sessionId: string,
    text: string,
    attachments?: AuthoringChatAttachment[],
    context?: AuthoringChatContext,
  ): Promise<void> {
    const session = this.requireSession(sessionId)
    if (context?.workflowId !== undefined) {
      session.info.workflowId = context.workflowId
    }
    const processed = attachmentText(attachments)
    this.emit(session, {
      type: 'message',
      role: 'user',
      text,
      ...(processed.names.length > 0
        ? {
            attachments: processed.names.map((name) => ({ name })),
          }
        : {}),
    })
    this.emit(session, { type: 'status', state: 'running' })
    const taskId = session.info.taskId
    const workflowId = session.info.workflowId
    const controller = new AbortController()
    session.abort?.abort()
    session.abort = controller
    void (async () => {
      try {
        const goal =
          `${text}${processed.promptText}${nodeMentionPromptSection(text)}\n\n[上下文] ` +
          contextText(taskId, workflowId, context)
        const plan = await this.options.authoring.plan({
          taskId,
          workflowId,
          goal,
          provider: session.selection.provider,
          model: session.selection.model,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        this.emit(session, {
          type: 'message',
          role: 'assistant',
          text: plan.plan.summary,
        })
        this.emit(session, {
          type: 'plan',
          planId: plan.planId,
          taskId,
          workflowId,
          expectedRevision: plan.expectedRevision,
          goal: plan.goal,
          summary: plan.plan.summary,
          steps: plan.plan.steps,
          connections: plan.plan.connections ?? [],
          commandCount: plan.batch.commands.length,
          previewDiffText: plan.previewDiffText,
          attempts: plan.attempts,
        })
      } catch (error) {
        if (!controller.signal.aborted) {
          this.emit(session, {
            type: 'error',
            message: error instanceof Error ? error.message : String(error),
          })
        }
      } finally {
        if (session.abort === controller) session.abort = undefined
        this.emit(session, { type: 'status', state: 'idle' })
      }
    })()
  }

  async stop(sessionId: string): Promise<void> {
    const session = this.requireSession(sessionId)
    session.abort?.abort()
    this.emit(session, { type: 'stopped' })
  }

  async model(
    sessionId: string,
  ): Promise<AuthoringChatModelSelection | undefined> {
    return this.requireSession(sessionId).selection
  }

  async selectModel(
    sessionId: string,
    selection: AuthoringChatModelSelection,
  ): Promise<AuthoringChatModelSelection> {
    const session = this.requireSession(sessionId)
    session.selection = {
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort !== undefined
        ? { reasoningEffort: selection.reasoningEffort }
        : {}),
    }
    return session.selection
  }

  async fileAccess(): Promise<AuthoringChatFileAccess> {
    return { mode: 'read' }
  }

  async setFileAccess(
    sessionId: string,
    access: AuthoringChatFileAccess,
  ): Promise<AuthoringChatFileAccess> {
    this.requireSession(sessionId)
    if (access.mode === 'full') {
      throw new Error('完全控制文件权限仅在 Harness 桌面版的 AI 对话中可用。')
    }
    return { mode: 'read' }
  }

  poll(sessionId: string, afterSeq: number): AuthoringChatEvent[] {
    const session = this.requireSession(sessionId)
    return session.events.filter((event) => event.seq > afterSeq)
  }

  subscribe(
    sessionId: string,
    listener: (event: AuthoringChatEvent) => void,
  ): () => void {
    const session = this.requireSession(sessionId)
    for (const event of session.events) listener(event)
    session.listeners.add(listener)
    return () => {
      session.listeners.delete(listener)
    }
  }

  async close(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return
    session.listeners.clear()
    this.sessions.delete(sessionId)
  }

  async dispose(): Promise<void> {
    for (const session of this.sessions.values()) session.listeners.clear()
    this.sessions.clear()
  }

  private requireSession(sessionId: string): ChatSession {
    const session = this.sessions.get(sessionId)
    if (session === undefined) {
      throw new Error(`authoring chat session "${sessionId}" does not exist`)
    }
    return session
  }

  private pruneSessions(): void {
    const max = Math.max(1, this.options.maxSessions ?? 50)
    while (this.sessions.size >= max) {
      const oldest = this.sessions.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.sessions.delete(oldest)
    }
  }

  private emit(
    session: ChatSession,
    event: { type: string } & Record<string, unknown>,
  ): void {
    session.seq += 1
    const next = { seq: session.seq, ...event } as AuthoringChatEvent
    session.events.push(next)
    if (session.events.length > 500) session.events.shift()
    for (const listener of session.listeners) {
      try {
        listener(next)
      } catch {
        // Ignore subscriber errors.
      }
    }
  }
}
