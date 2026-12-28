/**
 * Transport-neutral chat bridge for planner-backed authoring sessions.
 *
 * The standalone adapter only knows this interface; Harness supplies the
 * implementation through the adapter editor options.
 */

export interface AuthoringChatEvent {
  seq: number
  type: string
  [key: string]: unknown
}

export interface AuthoringChatSessionInfo {
  sessionId: string
  taskId: string
  workflowId: string
}

/** One user attachment sent with a chat message. */
export interface AuthoringChatAttachment {
  name: string
  mediaType?: string
  /** Base64-encoded file bytes. */
  data: string
}

/** UI context attached to one chat turn. */
export interface AuthoringChatContext {
  taskName?: string
  taskTitle?: string
  workflowId?: string
  workflowName?: string
  selectedNodeId?: string
  selectedNodeName?: string
  selectedNodeType?: string
  /** Whether generated workflow plans should apply automatically; defaults to true. */
  autoApply?: boolean
}

/** Provider/model (and optional reasoning effort) selected for a chat session. */
export interface AuthoringChatModelSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

/** Local-file read scope granted to one authoring chat session. */
export type AuthoringChatFileAccess =
  | { mode: 'off' }
  | { mode: 'scoped'; roots: string[] }
  | { mode: 'all' }

/** One directory offered by the in-app folder picker. */
export interface AuthoringLocalDirectoryEntry {
  name: string
  path: string
}

/** One page of the in-app folder picker. */
export interface AuthoringLocalDirectoryListing {
  path: string
  parent?: string
  home: string
  directories: AuthoringLocalDirectoryEntry[]
}

export interface AuthoringChatBridge {
  create(
    taskId: string,
    workflowId: string,
    options?: { fresh?: boolean },
  ): Promise<AuthoringChatSessionInfo>
  send(
    sessionId: string,
    text: string,
    attachments?: AuthoringChatAttachment[],
    context?: AuthoringChatContext,
  ): Promise<void>
  /** Events after `afterSeq`, for browser clients that poll instead of SSE. */
  /** Ensure persisted chat sessions are loaded before polling/events. */
  ready?(): Promise<void>
  /** Events after `afterSeq`, for browser clients that poll instead of SSE. */
  poll(sessionId: string, afterSeq: number): AuthoringChatEvent[]
  subscribe(
    sessionId: string,
    listener: (event: AuthoringChatEvent) => void,
  ): () => void
  close(sessionId: string): Promise<void>
  /** Stop the current agent turn while keeping the session available. */
  stop?(sessionId: string): Promise<void>
  /** Current provider/model selection for one chat session. */
  model(sessionId: string): Promise<AuthoringChatModelSelection | undefined>
  /** Switch the session model before the next turn. */
  selectModel(
    sessionId: string,
    selection: AuthoringChatModelSelection,
  ): Promise<AuthoringChatModelSelection>
  /** Current local-file read permission for one chat session. */
  fileAccess?(sessionId: string): Promise<AuthoringChatFileAccess>
  /** Replace the session's local-file read scope. */
  setFileAccess?(
    sessionId: string,
    access: AuthoringChatFileAccess,
  ): Promise<AuthoringChatFileAccess>
  /** List child directories for the in-app folder picker. */
  listLocalDirectories?(
    path?: string,
  ): Promise<AuthoringLocalDirectoryListing>
}

const NODE_MENTION_LINK_PATTERN = /\[([^\]\r\n]+)\]\((\$[^)\s]+)\)/gu
const WORKFLOW_MENTION_LINK_PATTERN =
  /\[([^\]\r\n]+)\]\(workflow:([^)\s]+)\)/gu

/**
 * Convert Markdown node/workflow mentions inserted by the editor into explicit
 * id mapping lines for planner/agent prompts.
 */
export function nodeMentionPromptSection(text: string): string {
  const sections: string[] = []
  const nodeSeen = new Set<string>()
  const nodeEntries: string[] = []
  for (const match of text.matchAll(NODE_MENTION_LINK_PATTERN)) {
    const label = match[1]!.trim()
    const path = match[2]!.trim()
    if (nodeSeen.has(path)) continue
    nodeSeen.add(path)
    nodeEntries.push(`- ${label}: 节点ID=${path.slice(1)}, 引用路径=${path}`)
  }
  if (nodeEntries.length > 0) {
    sections.push(
      '\n用户消息通过 Markdown 链接显式引用了以下当前流程节点（[显示名称]($节点ID)）：\n' +
        `${nodeEntries.join('\n')}\n`,
    )
  }
  const workflowSeen = new Set<string>()
  const workflowEntries: string[] = []
  for (const match of text.matchAll(WORKFLOW_MENTION_LINK_PATTERN)) {
    const label = match[1]!.trim()
    const workflowId = match[2]!.trim()
    if (workflowSeen.has(workflowId)) continue
    workflowSeen.add(workflowId)
    workflowEntries.push(`- ${label}: 流程ID=${workflowId}`)
  }
  if (workflowEntries.length > 0) {
    sections.push(
      '\n用户消息通过 Markdown 链接显式引用了以下任务流程（[流程名称](workflow:<流程ID>)）：\n' +
        `${workflowEntries.join('\n')}\n` +
        '这些是任务中的流程目标，不是当前流程节点；修改或规划该流程时，向 dm_chat_plan 传入对应的流程ID（workflowId）。\n',
    )
  }
  return sections.join('')
}
