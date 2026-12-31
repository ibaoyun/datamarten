import { describe, expect, it } from 'vitest'
import {
  HarnessLlmRuntime,
  llmTurnFailureMessage,
} from '../src/index.ts'

function context(chunks: unknown[]) {
  return {
    llm: {
      stream() {
        return (async function* () {
          for (const chunk of chunks) yield chunk
        })()
      },
    },
  } as never
}

describe('HarnessLlmRuntime', () => {
  it('assembles text and usage from stream chunks', async () => {
    const runtime = new HarnessLlmRuntime(
      context([
        { type: 'block-start', index: 0, blockType: 'text' },
        { type: 'text-delta', index: 0, text: 'hel' },
        { type: 'text-delta', index: 0, text: 'lo' },
        {
          type: 'block-end',
          index: 0,
          block: { type: 'text', text: 'hello' },
        },
        {
          type: 'usage',
          usage: { inputTokens: 2, outputTokens: 3 },
        },
        { type: 'finish', reason: { kind: 'stop' } },
      ]),
    )
    const result = await runtime.complete({
      prompt: 'say hi',
      provider: 'mock',
      model: 'mock',
    })
    expect(result).toEqual({
      text: 'hello',
      model: 'mock',
      usage: { inputTokens: 2, outputTokens: 3 },
    })
  })

  it('parses fenced structured output', async () => {
    const runtime = new HarnessLlmRuntime(
      context([
        {
          type: 'block-end',
          index: 0,
          block: { type: 'text', text: '```json\n{"ok":true}\n```' },
        },
        { type: 'finish', reason: { kind: 'stop' } },
      ]),
    )
    const result = await runtime.complete({
      prompt: 'json',
      provider: 'mock',
      model: 'mock',
      outputSchema: { type: 'object' },
    })
    expect(result.structured).toEqual({ ok: true })
  })

  it('disables reasoning for structured output when the model supports off', async () => {
    let received: Record<string, unknown> | undefined
    const runtime = new HarnessLlmRuntime({
      llm: {
        resolveModel: async () => ({
          reasoning: {
            efforts: [{ id: 'off' }, { id: 'high' }],
            defaultEffort: 'high',
          },
        }),
        stream(input: Record<string, unknown>) {
          received = input
          return (async function* () {
            yield {
              type: 'block-end',
              index: 0,
              block: { type: 'text', text: '{"ok":true}' },
            }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      },
    } as never)
    const result = await runtime.complete({
      prompt: 'return json',
      provider: 'mock',
      model: 'mock',
      outputSchema: { type: 'object' },
    })
    expect(received?.['reasoningEffort']).toBe('off')
    expect(result.structured).toEqual({ ok: true })
  })

  it('throws on max-tokens truncation without retrying', async () => {
    let attempts = 0
    const runtime = new HarnessLlmRuntime({
      llm: {
        providerRetryPolicy: () => ({
          mode: 'always',
          initialDelayMs: 1,
          maxDelayMs: 2,
          jitterRatio: 0,
        }),
        stream() {
          attempts += 1
          return (async function* () {
            yield {
              type: 'usage',
              usage: { inputTokens: 10, outputTokens: 4000 },
            }
            yield {
              type: 'finish',
              reason: { kind: 'max-tokens' },
            }
          })()
        },
      },
    } as never)
    await expect(
      runtime.complete({
        prompt: 'extract',
        provider: 'mock',
        model: 'mock',
        maxTokens: 4000,
        outputSchema: { type: 'object' },
      }),
    ).rejects.toThrow(/maxTokens|truncated/i)
    expect(attempts).toBe(1)
  })

  it('uses the first available model when none is selected', async () => {
    const runtime = new HarnessLlmRuntime({
      llm: {
        listProviders: () => [{ id: 'mock-provider' }],
        listModels: async () => [{ id: 'mock-model' }],
        stream(input: { provider: string; model: string }) {
          return (async function* () {
            yield {
              type: 'block-end',
              index: 0,
              block: { type: 'text', text: `${input.provider}/${input.model}` },
            }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      },
    } as never)
    const result = await runtime.complete({ prompt: 'x' })
    expect(result).toEqual({
      text: 'mock-provider/mock-model',
      model: 'mock-model',
    })
  })

  it('rejects missing provider/model and stream errors', async () => {
    const runtime = new HarnessLlmRuntime(context([]))
    await expect(runtime.complete({ prompt: 'x' })).rejects.toThrow(
      /no model available/,
    )

    const failing = new HarnessLlmRuntime(
      context([
        {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: { message: 'provider down' },
          },
        },
      ]),
    )
    await expect(
      failing.complete({
        prompt: 'x',
        provider: 'mock',
        model: 'mock',
      }),
    ).rejects.toThrow('provider down')
  })

  it('retries transient provider SERVER failures using the provider policy', async () => {
    let attempts = 0
    const runtime = new HarnessLlmRuntime({
      llm: {
        providerRetryPolicy: () => ({
          mode: 'normal',
          maxRetries: 2,
          retryableCodes: ['SERVER'],
          initialDelayMs: 1,
          maxDelayMs: 2,
          jitterRatio: 0,
        }),
        stream() {
          attempts += 1
          return (async function* () {
            if (attempts < 3) {
              yield {
                type: 'finish',
                reason: {
                  kind: 'error',
                  failure: {
                    message: `Internal Server Error (request_id: req-${attempts})`,
                    code: 'SERVER',
                  },
                },
              }
              return
            }
            yield {
              type: 'block-end',
              index: 0,
              block: { type: 'text', text: 'recovered' },
            }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      },
    } as never)
    const result = await runtime.complete({
      prompt: 'plan',
      provider: 'mock',
      model: 'mock',
    })
    expect(attempts).toBe(3)
    expect(result.text).toBe('recovered')
  })

  it('does not retry non-retryable provider failures', async () => {
    let attempts = 0
    const runtime = new HarnessLlmRuntime({
      llm: {
        providerRetryPolicy: () => ({
          mode: 'normal',
          maxRetries: 2,
          retryableCodes: ['SERVER'],
          initialDelayMs: 1,
          maxDelayMs: 2,
          jitterRatio: 0,
        }),
        stream() {
          attempts += 1
          return (async function* () {
            yield {
              type: 'finish',
              reason: {
                kind: 'error',
                failure: {
                  message: 'invalid request',
                  code: 'INVALID_REQUEST',
                },
              },
            }
          })()
        },
      },
    } as never)
    await expect(
      runtime.complete({ prompt: 'plan', provider: 'mock', model: 'mock' }),
    ).rejects.toThrow('invalid request')
    expect(attempts).toBe(1)
  })

  it('never retries quota/balance failures and provides a clear user message', async () => {
    let attempts = 0
    const runtime = new HarnessLlmRuntime({
      llm: {
        providerRetryPolicy: () => ({
          mode: 'always',
          initialDelayMs: 1,
          maxDelayMs: 2,
          jitterRatio: 0,
        }),
        stream() {
          attempts += 1
          return (async function* () {
            yield {
              type: 'finish',
              reason: {
                kind: 'error',
                failure: {
                  message: 'Insufficient balance',
                  code: 'ACCOUNT_QUOTA',
                },
              },
            }
          })()
        },
      },
    } as never)
    await expect(
      runtime.complete({ prompt: 'plan', provider: 'mock', model: 'mock' }),
    ).rejects.toThrow('Insufficient balance')
    expect(attempts).toBe(1)
    const message = llmTurnFailureMessage(
      Object.assign(new Error('Insufficient balance'), {
        code: 'ACCOUNT_QUOTA',
      }),
    )
    expect(message).toContain('余额不足')
    expect(message).toContain('已停止本次对话')
  })

  it('maps persistent upstream server failures to a stop-and-check message', () => {
    const message = llmTurnFailureMessage(
      Object.assign(
        new Error('Internal Server Error (request_id: req-1)'),
        { code: 'SERVER' },
      ),
    )
    expect(message).toContain('已停止自动重试')
    expect(message).toContain('账户余额')
    expect(message).toContain('request_id: req-1')
  })
})
