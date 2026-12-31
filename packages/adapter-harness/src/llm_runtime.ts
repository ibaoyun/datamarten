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

const QUOTA_MESSAGE_PATTERN =
  /\binsufficient[\s_-]+(?:quota|balance|credits?)\b|\b(?:balance|credits?)[\s_-]+(?:exhausted|depleted)\b|余额不足|额度(?:已)?(?:用尽|不足|耗尽)|欠费|账户余额/iu

const FATAL_FAILURE_CODES = new Set([
  'ABORTED',
  'ACCOUNT_QUOTA',
  'ACCOUNT_SIGN_IN_REQUIRED',
  'ACCOUNT_TOKEN_INVALID',
  'AUTH',
  'CONTENT_REFUSED',
  'CONTEXT_WINDOW_EXCEEDED',
  'INVALID_CREDENTIAL',
  'INVALID_REQUEST',
  'MAX_TOKENS',
  'MISSING_CREDENTIAL',
  'MODEL_UNSUPPORTED',
  'QUOTA',
  'UNKNOWN_MODEL',
])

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

function appendProviderDetail(message: string, detail: string): string {
  const cleaned = detail.trim()
  if (cleaned.length === 0 || cleaned.length > 200) return message
  return `${message}（上游返回：${cleaned}）`
}

/**
 * Convert fatal/quota/provider-turn failures into a clear user-facing message.
 * Returns undefined for non-provider errors (for example plan validation
 * failures) and for user cancellations, which should keep their normal flow.
 */
export function llmTurnFailureMessage(error: unknown): string | undefined {
  const info = failureInfo(error)
  const code = info.code ?? inferRetryCode(info.message)
  if (code === 'ABORTED' || /cancelled|aborted/iu.test(info.message)) {
    return undefined
  }
  if (
    code === 'QUOTA' ||
    code === 'ACCOUNT_QUOTA' ||
    QUOTA_MESSAGE_PATTERN.test(info.message)
  ) {
    return appendProviderDetail(
      '模型服务余额不足或额度已用尽，已停止本次对话。请充值或检查模型账户余额后，重新发送“继续”。',
      info.message,
    )
  }
  if (
    code === 'AUTH' ||
    code === 'ACCOUNT_SIGN_IN_REQUIRED' ||
    code === 'ACCOUNT_TOKEN_INVALID' ||
    code === 'INVALID_CREDENTIAL' ||
    code === 'MISSING_CREDENTIAL'
  ) {
    return appendProviderDetail(
      '模型账户登录已失效或未授权，已停止本次对话。请在 Harness 中重新登录模型账户后重试。',
      info.message,
    )
  }
  if (code === 'CONTEXT_WINDOW_EXCEEDED') {
    return '本轮内容超过模型上下文长度限制，已停止本次对话。请缩小任务范围或更换模型后重试。'
  }
  if (
    code === 'SERVER' ||
    code === 'RATE_LIMIT' ||
    code === 'TIMEOUT' ||
    code === 'TRANSPORT' ||
    code === 'EMPTY_RESPONSE' ||
    (info.code === undefined &&
      /internal server error|request_id/iu.test(info.message))
  ) {
    return appendProviderDetail(
      '上游模型服务调用失败，已停止自动重试。请检查模型账户余额或服务状态后，重新发送“继续”。',
      info.message,
    )
  }
  return undefined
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
    const reasoningEffort = await this.resolveReasoningEffort(
      selection.provider,
      selection.model,
      request,
    )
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
      let maxTokensReached: number | undefined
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
          ...(reasoningEffort !== undefined
            ? { reasoningEffort: reasoningEffort as never }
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
          } else if (chunk.type === 'finish') {
            if (chunk.reason.kind === 'error') {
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
            if (chunk.reason.kind === 'max-tokens') {
              maxTokensReached =
                chunk.reason.maxTokens ?? request.maxTokens ?? 0
            }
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
        if (maxTokensReached !== undefined) {
          const limit =
            maxTokensReached > 0 ? ` (${maxTokensReached} tokens)` : ''
          throw streamFailure(
            `llm output reached maxTokens${limit} and was truncated; increase maxTokens, reduce the input size, or disable reasoning (reasoningEffort=off)`,
            'MAX_TOKENS',
            undefined,
          )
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

  private async resolveReasoningEffort(
    provider: string,
    model: string,
    request: LlmCompletionRequest,
  ): Promise<string | undefined> {
    const explicit = request.reasoningEffort?.trim()
    if (explicit !== undefined && explicit.length > 0) return explicit
    // Structured extraction should not let default thinking consume the whole
    // maxTokens budget; disable reasoning only when the model advertises it.
    if (request.outputSchema === undefined) return undefined
    try {
      const llm = this.ctx.llm as unknown as {
        resolveModel?: (
          provider: string,
          model: string,
        ) => Promise<{
          reasoning?: { efforts?: ReadonlyArray<{ id?: string }> }
        }>
      }
      const info = await llm.resolveModel?.(provider, model)
      if (info?.reasoning?.efforts?.some((effort) => effort.id === 'off')) {
        return 'off'
      }
    } catch {
      // Model metadata is optional; fall back to the provider default.
    }
    return undefined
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
    if (
      (code !== undefined && FATAL_FAILURE_CODES.has(code)) ||
      QUOTA_MESSAGE_PATTERN.test(failure.message)
    ) {
      return false
    }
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
