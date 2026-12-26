import { describe, expect, it } from 'vitest'
import { HarnessLlmRuntime } from '../src/index.ts'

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
})
