/**
 * Harness direct-LLM adapter.
 *
 * Uses `ctx.llm.stream()` with hand-built messages, assembles text blocks, and
 * optionally parses structured JSON. No agent loop, tools, or session is
 * created; callers that need those use AgentRuntime.
 */

import type {
  LlmCompletionRequest,
  LlmCompletionResult,
  LlmRuntime,
} from '@datamarten/contracts'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'

export class HarnessLlmRuntime implements LlmRuntime {
  constructor(private readonly ctx: Context) {}

  async complete(
    request: LlmCompletionRequest,
  ): Promise<LlmCompletionResult> {
    if (request.prompt.trim().length === 0) {
      throw new Error('llm completion requires a non-empty prompt')
    }
    const selection = await this.resolveSelection(
      request.provider,
      request.model,
    )
    if (selection === undefined) {
      throw new Error(
        'llm completion has no model available; configure a model provider or select a model',
      )
    }
    const prompt =
      request.outputSchema === undefined
        ? request.prompt
        : `${request.prompt}\n\nRespond only with one JSON value matching this JSON Schema:\n${JSON.stringify(request.outputSchema)}`

    const blocks = new Map<number, string>()
    let usage: { inputTokens?: number; outputTokens?: number } | undefined
    const controller = new AbortController()
    let timedOut = false
    const onAbort = (): void => controller.abort()
    if (request.signal !== undefined) {
      if (request.signal.aborted) controller.abort()
      else request.signal.addEventListener('abort', onAbort, { once: true })
    }
    const timeout =
      request.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true
            controller.abort()
          }, Math.max(1, request.timeoutMs))
    try {
      const stream = this.ctx.llm.stream({
        provider: selection.provider,
        model: selection.model,
        ...(request.system !== undefined ? { system: request.system } : {}),
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: prompt }],
          },
        ],
        ...(request.temperature !== undefined
          ? { temperature: request.temperature }
          : {}),
        ...(request.maxTokens !== undefined
          ? { maxTokens: request.maxTokens }
          : {}),
        signal: controller.signal,
      })

      for await (const chunk of stream) {
        if (controller.signal.aborted) break
        if (chunk.type === 'text-delta') {
          blocks.set(chunk.index, (blocks.get(chunk.index) ?? '') + chunk.text)
        } else if (chunk.type === 'block-end') {
          if (chunk.block.type === 'text') {
            blocks.set(chunk.index, chunk.block.text)
          }
        } else if (chunk.type === 'usage') {
          usage = {
            inputTokens: chunk.usage.inputTokens,
            outputTokens: chunk.usage.outputTokens,
          }
        } else if (
          chunk.type === 'finish' &&
          chunk.reason.kind === 'error'
        ) {
          throw new Error(chunk.reason.failure.message)
        }
      }
      if (timedOut) {
        throw new Error(
          `llm completion exceeded its ${request.timeoutMs ?? 0}ms timeout`,
        )
      }
      if (request.signal?.aborted === true) {
        throw new Error('llm completion was cancelled')
      }

      const text = [...blocks.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, value]) => value)
        .join('')
      const parsed = parseStructured(text, request.outputSchema !== undefined)
      return {
        text,
        model: selection.model,
        ...(parsed.structured !== undefined
          ? { structured: parsed.structured }
          : {}),
        ...(parsed.error !== undefined
          ? { structuredError: parsed.error }
          : {}),
        ...(usage !== undefined ? { usage } : {}),
      }
    } catch (error) {
      if (timedOut) {
        throw new Error(
          `llm completion exceeded its ${request.timeoutMs ?? 0}ms timeout`,
          { cause: error },
        )
      }
      throw error
    } finally {
      if (timeout !== undefined) clearTimeout(timeout)
      request.signal?.removeEventListener('abort', onAbort)
    }
  }

  private async resolveSelection(
    provider: string | undefined,
    model: string | undefined,
  ): Promise<{ provider: string; model: string } | undefined> {
    if (provider !== undefined && model !== undefined) {
      return { provider, model }
    }
    const llm = this.ctx.llm as unknown as {
      listProviders?(): Array<{ id: string }>
      listModels?(
        provider: string,
      ): Promise<Array<{ id: string }>>
    }
    const providers =
      typeof llm.listProviders === 'function' ? llm.listProviders() : []
    const listModels = llm.listModels
    if (typeof listModels !== 'function') return undefined
    for (const item of providers) {
      if (provider !== undefined && item.id !== provider) continue
      let models: Array<{ id: string }> = []
      try {
        models = await listModels.call(llm, item.id)
      } catch {
        continue
      }
      if (model !== undefined) {
        if (models.some((entry) => entry.id === model)) {
          return { provider: item.id, model }
        }
        continue
      }
      const first = models[0]
      if (first !== undefined) return { provider: item.id, model: first.id }
    }
    return undefined
  }
}

function parseStructured(
  text: string,
  requested: boolean,
): { structured?: unknown; error?: string } {
  if (!requested) return {}
  const candidate = text.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/u.exec(candidate)
  try {
    return {
      structured: JSON.parse(fenced?.[1]?.trim() ?? candidate),
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
