/**
 * Transport-neutral AI chat bridge for managing the global feature library.
 * The standalone adapter exposes routes; Harness supplies the agent runtime.
 */

import type { AuthoringChatFileAccess } from './authoring_chat.ts'

export interface FeatureChatEvent {
  seq: number
  type: string
  [key: string]: unknown
}

export interface FeatureChatSessionInfo {
  sessionId: string
}

export interface FeatureChatModelSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

export interface FeatureChatBridge {
  create(options?: { fresh?: boolean }): Promise<FeatureChatSessionInfo>
  send(sessionId: string, text: string): Promise<void>
  poll(sessionId: string, afterSeq: number): FeatureChatEvent[]
  subscribe(
    sessionId: string,
    listener: (event: FeatureChatEvent) => void,
  ): () => void
  stop?(sessionId: string): Promise<void>
  model?(sessionId: string): Promise<FeatureChatModelSelection | undefined>
  selectModel?(
    sessionId: string,
    selection: FeatureChatModelSelection,
  ): Promise<FeatureChatModelSelection>
  /** Current local-file permission for one feature chat session. */
  fileAccess?(sessionId: string): Promise<AuthoringChatFileAccess>
  /** Replace the session's local-file permission (`read` or `full`). */
  setFileAccess?(
    sessionId: string,
    access: AuthoringChatFileAccess,
  ): Promise<AuthoringChatFileAccess>
  close(sessionId: string): Promise<void>
}
