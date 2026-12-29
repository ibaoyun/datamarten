/**
 * Harness direct-LLM adapter.
 *
 * Uses `ctx.llm.stream()` with hand-built messages, assembles text blocks, and
 * optionally parses structured JSON. No agent loop, tools, or session is
 * created; callers that need those use AgentRuntime.
 *
 * Direct calls still honor the provider's transient retry policy (including
 * the default Harness policy for 5xx/RATE_LIMIT/TIMEOUT/TRANSPORT failures).
 * The Harness llm-retry plugin only intercepts agent-loop requests, so planner
 * and direct LLM completions need their own bounded retry loop.
 */

import type {
  LlmCompletionRequest,
  LlmCompletionResult,
  LlmRuntime,
} from '@datamarten/contracts'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'

interface RetryPolicyLike {
  mode: 'normal' | 'always'
  maxRetries?: number
  retryableCodes?: readonly string[]
  initialDelayMs?: number
  maxDelayMs?: number
  jitterRatio?: number
}

const DIRECT_RETRYABLE_CODES = [
  'EMPTY_RESPONSE',
  'INVALID_TOOL_ARGUMENTS',
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
] as const

const FALLBACK_RETRY_POLICY: RetryPolicyLike = {
  mode: 'normal',
  maxRetries: 2,
  retryableCodes: DIRECT_RETRYABLE_CODES,
  initialDelayMs: 500,
  maxDelayMs: 5000,
  jitterRatio: 0.1,
}

const MAX_DIRECT_RETRIES = 2
const MAX_ALWAYS_RETRIES = 10

interface FailureInfo {
  code?: string
  message: string
  retryAfterMs?: number
}

function failureInfo(error: unknown): FailureInfo {
  const failure =
    error !== null && typeof error === 'object'
      ? (error as { failure?: unknown }).failure
      : undefined
  const failureRecord =
    failure !== null && typeof failure === 'object'
      ? (failure as Record<string, unknown>)
      : undefined
  const errorRecord =
    error !== null && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : undefined
  const codeValue = failureRecord?.code ?? errorRecord?.code
  const messageValue =
    error instanceof Error
      ? error.message
      : failureRecord?.message ?? errorRecord?.message
  const retryAfterValue =
    failureRecord?.providerRetryAfterMs ?? errorRecord?.providerRetryAfterMs
  return {
    ...(typeof codeValue === 'string' && codeValue.length > 0
      ? { code: codeValue }
      : {}),
    message:
      typeof messageValue === 'string' ? messageValue : String(error),
    ...(typeof retryAfterValue === 'number' &&
    Number.isFinite(retryAfterValue) &&
    retryAfterValue > 0
      ? { retryAfterMs: retryAfterValue }
      : {}),
  }
}

function inferRetryCode(message: string): string | undefined {
  if (
    /internal server error|bad gateway|service unavailable|gateway timeout|upstream|server error/iu.test(
      message,
    )
  ) {
    return 'SERVER'
  }
  if (/rate limit|too many requests/iu.test(message)) return 'RATE_LIMIT'
  if (/empty response/iu.test(message)) return 'EMPTY_RESPONSE'
  if (/timed?\s*out|timeout/iu.test(message)) return 'TIMEOUT'
  if (
    /econnreset|econnrefused|socket hang up|fetch failed|network|transport/iu.test(
      message,
    )
  ) {
    return 'TRANSPORT'
  }
  return undefined
}

function streamFailure(
  message: string,
  code: string | undefined,
  retryAfterMs: number | undefined,
): Error {
  const error = new Error(message) as Error & {
    code?: string
    failure?: Record<string, unknown>
  }
  const failure: Record<string, unknown> = { message }
  if (code !== undefined) {
    error.code = code
    failure.code = code
  }
  if (retryAfterMs !== undefined) {
    failure.providerRetryAfterMs = retryAfterMs
  }
  error.failure = failure
  return error
}

function sleepWithAbort(
  ms: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new Error('llm completion was cancelled'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('llm completion was cancelled'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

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
    const policy = this.retryPolicy(selection.provider)
    const deadline =
      request.timeoutMs === undefined
        ? undefined
        : Date.now() + Math.max(1, request.timeoutMs)

    let attempt = 0
    while (true) {
      attempt += 1
      const blocks = new Map<number, string>()
      let usage: { inputTokens?: number; outputTokens?: number } | undefined
      const controller = new AbortController()
      let timedOut = false
      const onAbort = (): void => controller.abort()
      if (request.signal !== undefined) {
        if (request.signal.aborted) controller.abort()
        else request.signal.addEventListener('abort', onAbort, { once: true })
      }
      let timeout: ReturnType<typeof setTimeout> | undefined
      if (deadline !== undefined) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) {
          timedOut = true
          controller.abort()
        } else {
          timeout = setTimeout(() => {
            timedOut = true
            controller.abort()
          }, remaining)
        }
      }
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
            const failure = chunk.reason.failure as
              | {
                  message?: unknown
                  code?: unknown
                  providerRetryAfterMs?: unknown
                }
              | undefined
            const message =
              typeof failure?.message === 'string' &&
              failure.message.length > 0
                ? failure.message
                : 'llm stream failed'
            throw streamFailure(
              message,
              typeof failure?.code === 'string' ? failure.code : undefined,
              typeof failure?.providerRetryAfterMs === 'number'
                ? failure.providerRetryAfterMs
                : undefined,
            )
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
        if (request.signal?.aborted === true) {
          throw new Error('llm completion was cancelled', { cause: error })
        }
        const failure = failureInfo(error)
        if (!this.shouldRetry(policy, failure, attempt)) {
          throw error
        }
        const delayMs = this.retryDelay(policy, attempt, failure.retryAfterMs)
        if (deadline !== undefined && Date.now() + delayMs > deadline) {
          throw error
        }
        await sleepWithAbort(delayMs, request.signal)
      } finally {
        if (timeout !== undefined) clearTimeout(timeout)
        request.signal?.removeEventListener('abort', onAbort)
      }
    }
  }

  private retryPolicy(provider: string): RetryPolicyLike {
    const llm = this.ctx.llm as unknown as {
      providerRetryPolicy?: (provider: string) =>
        | RetryPolicyLike
        | undefined
    }
    try {
      const policy = llm.providerRetryPolicy?.(provider)
      if (
        policy !== undefined &&
        (policy.mode === 'normal' || policy.mode === 'always')
      ) {
        return policy
      }
    } catch {
      // Fall back to the default direct-LLM retry policy.
    }
    return FALLBACK_RETRY_POLICY
  }

  private shouldRetry(
    policy: RetryPolicyLike,
    failure: FailureInfo,
    attempt: number,
  ): boolean {
    const code = failure.code ?? inferRetryCode(failure.message)
    if (policy.mode === 'always') {
      return attempt <= MAX_ALWAYS_RETRIES
    }
    const maxRetries = Math.max(
      0,
      Math.min(policy.maxRetries ?? MAX_DIRECT_RETRIES, MAX_DIRECT_RETRIES),
    )
    if (attempt > maxRetries) return false
    const retryable = policy.retryableCodes ?? DIRECT_RETRYABLE_CODES
    return code !== undefined && retryable.includes(code)
  }

  private retryDelay(
    policy: RetryPolicyLike,
    attempt: number,
    retryAfterMs: number | undefined,
  ): number {
    const initial = Math.max(1, policy.initialDelayMs ?? 500)
    const maximum = Math.max(initial, policy.maxDelayMs ?? 5000)
    const jitterRatio = Math.max(0, Math.min(1, policy.jitterRatio ?? 0.1))
    if (retryAfterMs !== undefined && retryAfterMs > 0) {
      return Math.max(1, Math.min(Math.trunc(retryAfterMs), maximum))
    }
    const exponent = Math.max(0, Math.min(attempt - 1, 30))
    const exponential = Math.min(initial * 2 ** exponent, maximum)
    const jitter = 1 - jitterRatio + 2 * jitterRatio * Math.random()
    return Math.max(1, Math.trunc(Math.min(exponential * jitter, maximum)))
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
