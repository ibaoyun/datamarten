/**
 * AgentRuntime backed directly by a single-shot LLM call.
 *
 * Planner steps are prompt -> structured JSON and need no agent loop, tools,
 * session history, or Harness preset. Reusing LlmRuntime avoids creating a
 * fresh Harness Agent for every planning/repair round.
 */

import type {
  AgentRunRequest,
  AgentRunResult,
  AgentRuntime,
  LlmRuntime,
} from '@datamarten/contracts'

export interface PlannerCallDebugRecord {
  readonly request: AgentRunRequest
  readonly result?: AgentRunResult
  readonly error?: string
  readonly startedAt: string
  readonly finishedAt: string
  readonly durationMs: number
}

export interface LlmAgentRuntimeOptions {
  /** Optional local diagnostic hook; must never affect planning. */
  readonly onCall?: (record: PlannerCallDebugRecord) => void
}

export class LlmAgentRuntime implements AgentRuntime {
  constructor(
    private readonly llm: LlmRuntime,
    private readonly options: LlmAgentRuntimeOptions = {},
  ) {}

  async run(request: AgentRunRequest): Promise<AgentRunResult> {
    const started = Date.now()
    const startedAt = new Date(started).toISOString()
    try {
      const completion = await this.llm.complete({
        prompt: request.prompt,
        ...(request.provider !== undefined
          ? { provider: request.provider }
          : {}),
        ...(request.model !== undefined ? { model: request.model } : {}),
        ...(request.outputSchema !== undefined
          ? { outputSchema: request.outputSchema }
          : {}),
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
        ...(request.timeoutMs !== undefined
          ? { timeoutMs: request.timeoutMs }
          : {}),
      })
      const result: AgentRunResult = {
        text: completion.text,
        ...(completion.structured !== undefined
          ? { structured: completion.structured }
          : {}),
        ...(completion.structuredError !== undefined
          ? { structuredError: completion.structuredError }
          : {}),
        ...(completion.usage !== undefined ? { usage: completion.usage } : {}),
      }
      const finished = Date.now()
      this.recordDebug({
        request,
        result,
        startedAt,
        finishedAt: new Date(finished).toISOString(),
        durationMs: finished - started,
      })
      return result
    } catch (error) {
      const finished = Date.now()
      this.recordDebug({
        request,
        error: error instanceof Error ? error.message : String(error),
        startedAt,
        finishedAt: new Date(finished).toISOString(),
        durationMs: finished - started,
      })
      throw error
    }
  }

  private recordDebug(record: PlannerCallDebugRecord): void {
    try {
      this.options.onCall?.(record)
    } catch {
      // Diagnostic capture must not affect planning.
    }
  }
}
