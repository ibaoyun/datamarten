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

export class LlmAgentRuntime implements AgentRuntime {
  constructor(private readonly llm: LlmRuntime) {}

  async run(request: AgentRunRequest): Promise<AgentRunResult> {
    const result = await this.llm.complete({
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
    return {
      text: result.text,
      ...(result.structured !== undefined
        ? { structured: result.structured }
        : {}),
      ...(result.structuredError !== undefined
        ? { structuredError: result.structuredError }
        : {}),
      ...(result.usage !== undefined ? { usage: result.usage } : {}),
    }
  }
}
