/**
 * Harness implementation of the AgentRuntime port.
 *
 * One request creates a fresh Session-backed Agent, optionally mounts a preset,
 * sends one follow-up message, waits for quiescence, and returns the final
 * assistant text plus optional structured output.
 */

import { randomUUID } from 'node:crypto'
import type {
  AgentRunRequest,
  AgentRunResult,
  AgentRuntime,
  AgentRuntimeEvent,
} from '@datamarten/contracts'
import type { CapabilityDefinition, NodeType } from '@datamarten/core'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type {
  SessionEvent,
  SessionLogOffset,
  UserMessage,
} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import {
  createNodeTypeTool,
  type NodeToolExecutor,
} from './node_tools.ts'

/** A preset registry subset this adapter needs. */
interface AgentPresetsLike {
  resolve(id?: string): Promise<{ id: string }>
  mount(ctx: Context, id?: string): Promise<unknown>
}

/** Stable failure codes for agent runs. */
export type AgentRuntimeErrorCode =
  | 'invalid-request'
  | 'preset-not-found'
  | 'aborted'
  | 'timeout'

/** Adapter-level agent failure. */
export class AgentRuntimeError extends Error {
  constructor(
    readonly code: AgentRuntimeErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'AgentRuntimeError'
  }
}

/** NodeType lookup for tool exposure. */
export interface NodeToolOptions {
  get(typeKey: string): NodeType | CapabilityDefinition | undefined
}

/** Construction options for the Harness agent runtime. */
export interface HarnessAgentRuntimeOptions {
  /** Capability source used when a request names `tools`. */
  nodeTypes?: NodeToolOptions
  /** Executor for exposed capability tools. */
  executeNodeType?: NodeToolExecutor
  /**
   * Pre-execute policy for DataMarten node tools. `allow` (default) bypasses
   * approval gates for those tools only; `inherit` lets Host policy decide.
   */
  nodeToolApproval?: 'allow' | 'inherit'
}

/** Run agents through Harness's AgentRegistry and AgentLoop. */
export class HarnessAgentRuntime implements AgentRuntime {
  constructor(
    private readonly ctx: Context,
    private readonly options: HarnessAgentRuntimeOptions = {},
  ) {}

  async run(request: AgentRunRequest): Promise<AgentRunResult> {
    if (request.prompt.trim().length === 0) {
      throw new AgentRuntimeError('invalid-request', 'prompt must not be empty')
    }

    const controller = new AbortController()
    let timedOut = false
    const onAbort = (): void => controller.abort()
    request.signal?.addEventListener('abort', onAbort, { once: true })
    if (request.signal?.aborted === true) controller.abort()

    const timeout = request.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true
          controller.abort()
        }, Math.max(1, request.timeoutMs))

    let handle: AgentHandle | undefined
    try {
      const presets = this.ctx.get('agentPresets') as
        | AgentPresetsLike
        | undefined
      if (request.preset !== undefined && presets == null) {
        throw new AgentRuntimeError(
          'preset-not-found',
          'this Harness deployment has no agent preset registry',
        )
      }
      const preset =
        presets == null
          ? undefined
          : await presets.resolve(request.preset).catch((error: unknown) => {
              // Without an explicit request, a deployment with no default still
              // runs the bare agent rather than failing every step.
              if (request.preset === undefined) return undefined
              throw new AgentRuntimeError(
                'preset-not-found',
                `agent preset "${request.preset}" is not available: ${
                  error instanceof Error ? error.message : String(error)
                }`,
                { cause: error },
              )
            })

      const tools = this.resolveTools(request.tools)
      const prompt =
        request.outputSchema === undefined
          ? request.prompt
          : `${request.prompt}\n\nRespond only with one JSON value matching this JSON Schema:\n${JSON.stringify(request.outputSchema)}`
      const defaults = (
        this.ctx.get('agentDefaultModel') as
          | {
              currentSelection(): {
                provider: string
                model: string
                reasoningEffort?: string
              }
            }
          | undefined
      )?.currentSelection()
      const agentOptions =
        request.provider !== undefined || request.model !== undefined
          ? {
              ...(request.provider !== undefined
                ? { provider: request.provider }
                : defaults !== undefined
                  ? { provider: defaults.provider }
                  : {}),
              ...(request.model !== undefined
                ? { model: request.model }
                : defaults !== undefined
                  ? { model: defaults.model }
                  : {}),
            }
          : defaults !== undefined
            ? {
                provider: defaults.provider,
                model: defaults.model,
                ...(defaults.reasoningEffort !== undefined
                  ? { reasoningEffort: defaults.reasoningEffort as never }
                  : {}),
              }
            : undefined

      handle = await this.ctx.agents.create({
        sessionId: randomUUID() as never,
        ...(preset !== undefined
          ? { meta: { agentPreset: preset.id } }
          : {}),
        ...(agentOptions !== undefined ? { agentOptions } : {}),
        signal: controller.signal,
        setup: async (agentCtx) => {
          if (preset !== undefined && presets != null) {
            await presets.mount(agentCtx, preset.id)
          }
          for (const tool of tools) {
            agentCtx.tools.register(tool)
          }
          if (
            tools.length > 0 &&
            (this.options.nodeToolApproval ?? 'allow') === 'allow'
          ) {
            const names = new Set(tools.map((tool) => tool.name))
            agentCtx.on(
              'tools/pre-execute',
              (exec, next) =>
                names.has(exec.name)
                  ? Promise.resolve({ kind: 'allow' as const })
                  : next(),
              { prepend: true },
            )
          }
        },
      })

      const agent = handle.agent
      const cancel = (): void => agent.cancel({ kind: 'user' })
      controller.signal.addEventListener('abort', cancel, { once: true })
      const observed: AgentRuntimeEvent[] = []
      let agentError: unknown
      const disposeEvents = agent.ctx.on('session/event', (session, event) => {
        if (session !== agent.session) return
        const mapped = toRuntimeEvent(event)
        if (mapped === undefined) return
        observed.push(mapped)
        try {
          request.onEvent?.(mapped)
        } catch {
          // Observer failures must not affect agent execution.
        }
      })
      const disposeErrors = agent.ctx.on(
        'agent/error',
        ({ agent: subject, error }) => {
          if (subject === agent && agentError === undefined) {
            agentError = error
          }
        },
      )
      try {
        if (controller.signal.aborted) {
          throw this.abortError(timedOut, request.timeoutMs)
        }
        const startSeq = agent.session.seq as SessionLogOffset
        agent.followup(userMessage(prompt))
        await agent.whenIdle()
        if (controller.signal.aborted) {
          throw this.abortError(timedOut, request.timeoutMs)
        }
        if (agentError !== undefined) {
          throw agentError instanceof Error
            ? agentError
            : new Error(String(agentError))
        }

        // oxlint-disable-next-line typescript/no-deprecated -- final read after quiescence
        const sessionEvents = agent.session.snapshotEvents(startSeq)
        return {
          ...this.resultFrom(
            sessionEvents,
            agent.session.id as string,
            request.outputSchema !== undefined,
          ),
          ...(observed.length > 0 ? { events: observed } : {}),
        }
      } finally {
        disposeErrors()
        disposeEvents()
        controller.signal.removeEventListener('abort', cancel)
      }
    } finally {
      request.signal?.removeEventListener('abort', onAbort)
      if (timeout !== undefined) clearTimeout(timeout)
      await handle?.dispose().catch(() => undefined)
    }
  }

  private resolveTools(typeKeys: readonly string[] | undefined) {
    if (typeKeys == null || typeKeys.length === 0) return []
    if (
      this.options.nodeTypes == null ||
      this.options.executeNodeType == null
    ) {
      throw new AgentRuntimeError(
        'invalid-request',
        'this adapter has no node capability source for tools',
      )
    }
    return typeKeys.map((typeKey) => {
      const type = this.options.nodeTypes!.get(typeKey)
      if (type == null) {
        throw new AgentRuntimeError(
          'invalid-request',
          `unknown node capability tool "${typeKey}"`,
        )
      }
      return createNodeTypeTool(type, this.options.executeNodeType!)
    })
  }

  private abortError(
    timedOut: boolean,
    timeoutMs: number | undefined,
  ): AgentRuntimeError {
    return timedOut
      ? new AgentRuntimeError(
          'timeout',
          `agent run exceeded its ${timeoutMs ?? 0}ms timeout`,
        )
      : new AgentRuntimeError('aborted', 'agent run was cancelled')
  }

  private resultFrom(
    events: readonly SessionEvent[],
    sessionId: string,
    structuredRequested: boolean,
  ): AgentRunResult {
    let text = ''
    let structured: unknown
    let structuredError: string | undefined
    let usage: AgentRunResult['usage']

    for (const event of events) {
      if (event.type !== 'assistant/message') continue
      const blocks = event.data.message.content
      const messageText = blocks
        .filter(
          (block): block is { type: 'text'; text: string } =>
            block.type === 'text',
        )
        .map((block) => block.text)
        .join('')
      if (messageText.length > 0) text = messageText
      if (event.data.usage !== undefined) {
        usage = {
          inputTokens: event.data.usage.inputTokens,
          outputTokens: event.data.usage.outputTokens,
        }
      }
    }

    if (structuredRequested) {
      if (text.length === 0) structuredError = 'agent produced no text output'
      else {
        const parsed = parseStructured(text)
        if (parsed.ok) structured = parsed.value
        else structuredError = parsed.error
      }
    }

    return {
      text,
      ...(structured !== undefined ? { structured } : {}),
      ...(structuredError !== undefined ? { structuredError } : {}),
      sessionId,
      ...(usage !== undefined ? { usage } : {}),
    }
  }
}

function toRuntimeEvent(
  event: SessionEvent,
): AgentRuntimeEvent | undefined {
  const time = new Date().toISOString()
  if (event.type === 'assistant/message') {
    const text = event.data.message.content
      .filter(
        (block): block is { type: 'text'; text: string } =>
          block.type === 'text',
      )
      .map((block) => block.text)
      .join('')
    return text.length > 0 ? { type: 'assistant', time, text } : undefined
  }
  if (event.type === 'tool/call') {
    let args: unknown = event.data.arguments
    try {
      args = JSON.parse(event.data.arguments)
    } catch {
      // Keep malformed model JSON as the raw string.
    }
    return {
      type: 'tool_call',
      time,
      callId: String(event.data.callId),
      name: event.data.name,
      arguments: args,
    }
  }
  if (event.type === 'tool/result') {
    const message = event.data.message
    const text = message.content
      .filter(
        (block): block is { type: 'text'; text: string } =>
          block.type === 'text',
      )
      .map((block) => block.text)
      .join('')
    return {
      type: 'tool_result',
      time,
      callId: String(message.toolCallId),
      isError: message.isError === true,
      text,
    }
  }
  return undefined
}

function userMessage(text: string): UserMessage {
  return {
    id: randomUUID() as never,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

function parseStructured(
  text: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  let candidate = text.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/u.exec(candidate)
  if (fenced != null) candidate = fenced[1]!.trim()
  try {
    return { ok: true, value: JSON.parse(candidate) }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
