import { describe, expect, it } from 'vitest'
import type {
  LlmCompletionRequest,
  LlmRuntime,
} from '@datamarten/contracts'
import type { NodeExecutorContext } from '@datamarten/core'
import { LlmCompleteExecutor } from '../src/index.ts'

function context(input: unknown): NodeExecutorContext {
  return {
    node: { typeKey: 'llm.complete' } as never,
    input,
    properties: {},
    signal: new AbortController().signal,
    runContext: {} as never,
  }
}

describe('LlmCompleteExecutor', () => {
  it('forwards options and projects structured output', async () => {
    let received: LlmCompletionRequest | undefined
    const runtime: LlmRuntime = {
      async complete(request) {
        received = request
        return {
          text: '{"ok":true}',
          structured: { ok: true },
          model: 'mock',
          usage: { inputTokens: 3, outputTokens: 4 },
        }
      },
    }
    const output = await new LlmCompleteExecutor(runtime).execute(
      context({
        prompt: 'hello',
        system: 'be brief',
        provider: 'mock',
        model: 'mock',
        temperature: 0.2,
        maxTokens: 100,
        outputSchema: { type: 'object' },
        retries: 2,
      }),
    )
    expect(received).toMatchObject({
      prompt: 'hello',
      system: 'be brief',
      provider: 'mock',
      model: 'mock',
      temperature: 0.2,
      maxTokens: 100,
      outputSchema: { type: 'object' },
    })
    expect(output).toEqual({
      text: '{"ok":true}',
      structured: { ok: true },
      model: 'mock',
      inputTokens: 3,
      outputTokens: 4,
    })
  })

  it('throws when structured output parsing fails and retries it', async () => {
    let calls = 0
    const runtime: LlmRuntime = {
      async complete() {
        calls += 1
        if (calls === 1) {
          return {
            text: '',
            structuredError: 'Unexpected end of JSON input',
          }
        }
        return { text: '{"ok":true}', structured: { ok: true } }
      },
    }
    const output = await new LlmCompleteExecutor(runtime).execute(
      context({
        prompt: 'extract',
        outputSchema: { type: 'object' },
        retries: 1,
      }),
    )
    expect(calls).toBe(2)
    expect(output).toEqual({
      text: '{"ok":true}',
      structured: { ok: true },
    })

    const failing: LlmRuntime = {
      async complete() {
        return {
          text: '',
          structuredError: 'Unexpected end of JSON input',
        }
      },
    }
    await expect(
      new LlmCompleteExecutor(failing).execute(
        context({
          prompt: 'extract',
          outputSchema: { type: 'object' },
          retries: 0,
        }),
      ),
    ).rejects.toThrow(/structured output parse failed: Unexpected end of JSON input/)
  })

  it('renders prompt variables and nested values', async () => {
    let received: LlmCompletionRequest | undefined
    const runtime: LlmRuntime = {
      async complete(request) {
        received = request
        return { text: 'ok' }
      },
    }
    await new LlmCompleteExecutor(runtime).execute(
      context({
        prompt: '请总结 {{content}}，标题 {{meta.title}}',
        variables: {
          content: '正文',
          meta: { title: '标题' },
        },
      }),
    )
    expect(received?.prompt).toBe('请总结 正文，标题 标题')
  })

  it('retries failures and returns the final success', async () => {
    let calls = 0
    const runtime: LlmRuntime = {
      async complete() {
        calls += 1
        if (calls < 3) throw new Error('transient')
        return { text: 'ok' }
      },
    }
    const output = await new LlmCompleteExecutor(runtime).execute(
      context({ prompt: 'x', retries: 2 }),
    )
    expect(calls).toBe(3)
    expect(output).toEqual({ text: 'ok' })
  })

  it('fails after the retry budget and rejects an empty prompt', async () => {
    const runtime: LlmRuntime = {
      async complete() {
        throw new Error('down')
      },
    }
    await expect(
      new LlmCompleteExecutor(runtime).execute(
        context({ prompt: 'x', retries: 1 }),
      ),
    ).rejects.toThrow('down')
    await expect(
      new LlmCompleteExecutor(runtime).execute(context({ prompt: ' ' })),
    ).rejects.toThrow(/prompt/)
  })
})
