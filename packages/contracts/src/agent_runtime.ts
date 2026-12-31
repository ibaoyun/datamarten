/**
 * AgentRuntime port.
 *
 * The kernel asks an adapter to run one scoped agent step. Harness is the first
 * implementation; standalone and MCP adapters can provide their own.
 */

/** One committed event observed while an agent step runs. */
export type AgentRuntimeEvent =
  | {
      type: 'assistant'
      time: string
      text: string
    }
  | {
      type: 'tool_call'
      time: string
      callId: string
      name: string
      arguments: unknown
    }
  | {
      type: 'tool_result'
      time: string
      callId: string
      name?: string
      isError: boolean
      text: string
    }

/** One agent invocation owned by a workflow node or an AI-authoring step. */
export interface AgentRunRequest {
  /** User prompt for this step. */
  prompt: string
  /** Harness agent preset id; adapters may ignore it when unsupported. */
  preset?: string
  /** NodeType keys exposed to this step as tools, in addition to the preset's tools. */
  tools?: string[]
  /** Provider route; adapters may ignore it when the deployment fixes one. */
  provider?: string
  /** Model id interpreted by the provider route. */
  model?: string
  /**
   * Ask for a JSON value matching this JSON Schema. The adapter appends the
   * schema to the prompt and parses the final assistant text; full JSON Schema
   * validation remains the caller's responsibility until a validator port lands.
   */
  outputSchema?: Record<string, unknown>
  /** Cancellation for the entire step. */
  signal?: AbortSignal
  /** Wall-clock limit for the entire step. */
  timeoutMs?: number
  /** Live observer; implementations must isolate callback failures. */
  onEvent?: (event: AgentRuntimeEvent) => void
  /** Stable workflow identities for tracing the created agent session. */
  trace?: {
    runId?: string
    nodeId?: string
    taskId?: string
    workflowId?: string
  }
}

/** Result of one agent step. */
export interface AgentRunResult {
  /** Final assistant text, or the concatenation of assistant text blocks. */
  text: string
  /** Parsed JSON when `outputSchema` was requested and parsing succeeded. */
  structured?: unknown
  /** Set when structured output was requested but the final text was not JSON. */
  structuredError?: string
  /** Adapter session identity, when the runtime exposes one. */
  sessionId?: string
  /** Events observed during this step, in commit order. */
  events?: AgentRuntimeEvent[]
  /** Token usage when the runtime reports it. */
  usage?: {
    inputTokens?: number
    outputTokens?: number
  }
}

/** Port implemented by agent runtimes (Harness, standalone, MCP, ...). */
export interface AgentRuntime {
  run(request: AgentRunRequest): Promise<AgentRunResult>
}

/** One browser navigation request. */
export interface BrowserOpenRequest {
  url: string
  timeoutMs?: number
  signal?: AbortSignal
}

/** Browser page identity and content after navigation. */
export interface BrowserOpenResult {
  url?: string
  title?: string
  html?: string
  text?: string
  raw?: unknown
}

/** One content extraction request. */
export interface BrowserContentRequest {
  selector?: string
  format?: 'text' | 'html'
  signal?: AbortSignal
}

/** Extracted content; `items` is optional structured data from the adapter. */
export interface BrowserContentResult {
  text?: string
  html?: string
  items?: unknown[]
  raw?: unknown
}

/** One element action (click/fill). */
export interface BrowserActionRequest {
  selector: string
  timeoutMs?: number
  signal?: AbortSignal
}

/** Result of an element action. */
export interface BrowserActionResult {
  ok: boolean
  text?: string
  raw?: unknown
}

/** Fill one input-like element. */
export interface BrowserFillRequest extends BrowserActionRequest {
  text: string
}

/** Screenshot request. */
export interface BrowserScreenshotRequest {
  path?: string
  selector?: string
  fullPage?: boolean
  signal?: AbortSignal
}

/** Screenshot output. */
export interface BrowserScreenshotResult {
  path?: string
  raw?: unknown
}

/** Wait request; at least one condition is required. */
export interface BrowserWaitRequest {
  selector?: string
  text?: string
  url?: string
  loadState?: 'load' | 'domcontentloaded' | 'networkidle'
  function?: string
  timeoutMs?: number
  signal?: AbortSignal
}

/** One direct LLM completion (no agent loop/tools). */
export interface LlmCompletionRequest {
  prompt: string
  system?: string
  provider?: string
  model?: string
  temperature?: number
  maxTokens?: number
  /** Optional provider reasoning effort override (for example off/low/high/max). */
  reasoningEffort?: string
  outputSchema?: Record<string, unknown>
  timeoutMs?: number
  signal?: AbortSignal
}

/** Direct LLM completion result. */
export interface LlmCompletionResult {
  text: string
  structured?: unknown
  structuredError?: string
  model?: string
  usage?: {
    inputTokens?: number
    outputTokens?: number
  }
}

/** Port implemented by direct model runtimes. */
export interface LlmRuntime {
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResult>
}

/** Port implemented by browser runtimes (agent-browser, Harness browser tools, ...). */
export interface BrowserExecutor {
  open(request: BrowserOpenRequest): Promise<BrowserOpenResult>
  content(request?: BrowserContentRequest): Promise<BrowserContentResult>
  click(request: BrowserActionRequest): Promise<BrowserActionResult>
  fill(request: BrowserFillRequest): Promise<BrowserActionResult>
  screenshot(
    request?: BrowserScreenshotRequest,
  ): Promise<BrowserScreenshotResult>
  wait(request: BrowserWaitRequest): Promise<BrowserActionResult>
  /** Release the browser session, when the adapter owns one. */
  close?(): Promise<void>
}
