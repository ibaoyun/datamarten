/** `llm.complete` executor: one direct model call with optional retries. */

import type {
  LlmCompletionRequest,
  LlmCompletionResult,
  LlmRuntime,
} from '@datamarten/contracts'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export interface LlmCompleteInput {
  prompt?: unknown
  variables?: unknown
  system?: unknown
  provider?: unknown
  model?: unknown
  temperature?: unknown
  maxTokens?: unknown
  reasoningEffort?: unknown
  outputSchema?: unknown
  timeoutMs?: unknown
  retries?: unknown
}

export class LlmCompleteExecutor implements NodeExecutor {
  constructor(private readonly runtime: LlmRuntime) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as LlmCompleteInput
    if (typeof input.prompt !== 'string' || input.prompt.trim() === '') {
      throw new Error('llm.complete requires a non-empty prompt')
    }
    const timeoutMs = clampTimeout(input.timeoutMs)
    const retries = integer(input.retries, 0, 0, 5)
    const variables =
      input.variables != null &&
      typeof input.variables === 'object' &&
      !Array.isArray(input.variables)
        ? (input.variables as Record<string, unknown>)
        : {}
    const request: LlmCompletionRequest = {
      prompt: renderPromptTemplate(input.prompt, variables),
      ...(typeof input.system === 'string' && input.system.length > 0
        ? { system: renderPromptTemplate(input.system, variables) }
        : {}),
      ...(typeof input.provider === 'string' && input.provider.length > 0
        ? { provider: input.provider }
        : {}),
      ...(typeof input.model === 'string' && input.model.length > 0
        ? { model: input.model }
        : {}),
      ...(typeof input.temperature === 'number'
        ? { temperature: input.temperature }
        : {}),
      ...(typeof input.maxTokens === 'number'
        ? { maxTokens: Math.max(1, Math.trunc(input.maxTokens)) }
        : {}),
      ...(typeof input.reasoningEffort === 'string' &&
      input.reasoningEffort.trim().length > 0
        ? { reasoningEffort: input.reasoningEffort.trim() }
        : {}),
      ...(input.outputSchema != null &&
      typeof input.outputSchema === 'object' &&
      !Array.isArray(input.outputSchema)
        ? { outputSchema: input.outputSchema as Record<string, unknown> }
        : {}),
      signal: context.signal,
    }

    let lastError: unknown
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const controller = new AbortController()
      const onAbort = (): void => controller.abort()
      context.signal.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const result = await this.runtime.complete({
          ...request,
          signal: controller.signal,
        })
        if (result.structuredError !== undefined) {
          throw new Error(
            `llm structured output parse failed: ${result.structuredError}`,
          )
        }
        if (
          request.outputSchema !== undefined &&
          result.structured === undefined
        ) {
          throw new Error(
            'llm structured output parse failed: model returned no structured JSON value',
          )
        }
        return project(result)
      } catch (error) {
        lastError = error
        if (context.signal.aborted || controller.signal.aborted) {
          throw new Error(
            context.signal.aborted
              ? 'llm completion cancelled'
              : `llm completion timed out after ${timeoutMs}ms`,
          )
        }
        if (attempt < retries) {
          await delay(250 * (attempt + 1))
        }
      } finally {
        clearTimeout(timer)
        context.signal.removeEventListener('abort', onAbort)
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(String(lastError))
  }
}

function project(result: LlmCompletionResult): unknown {
  return {
    text: result.text,
    ...(result.structured !== undefined
      ? { structured: result.structured }
      : {}),
    ...(result.structuredError !== undefined
      ? { structuredError: result.structuredError }
      : {}),
    ...(result.model !== undefined ? { model: result.model } : {}),
    ...(result.usage?.inputTokens !== undefined
      ? { inputTokens: result.usage.inputTokens }
      : {}),
    ...(result.usage?.outputTokens !== undefined
      ? { outputTokens: result.usage.outputTokens }
      : {}),
  }
}

function renderPromptTemplate(
  template: string,
  variables: Record<string, unknown>,
): string {
  return template.replace(
    /\{\{\s*([\w$.[\]]+)\s*\}\}/g,
    (match, path: string) => {
      let current: unknown = variables
      for (const segment of path.split(/[.[\]]/u).filter(
        (part) => part.length > 0,
      )) {
        if (current == null || typeof current !== 'object') return match
        current = (current as Record<string, unknown>)[segment]
      }
      if (current === undefined) return match
      return current != null && typeof current === 'object'
        ? JSON.stringify(current)
        : String(current)
    },
  )
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function integer(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function clampTimeout(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 60_000
  return Math.min(Math.max(Math.trunc(value), 100), 600_000)
}
