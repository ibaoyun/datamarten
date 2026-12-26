import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import {
  LlmAdapter,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { afterEach, describe, expect, it } from 'vitest'
import type { NodeType } from '@datamarten/core'
import { AgentRuntimeError, HarnessAgentRuntime } from '../src/agent_runtime.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

type Reply = string | StreamChunk[]

/** Scripted LLM adapter: one text or chunk response per request. */
class MockAdapter extends LlmAdapter {
  constructor(private readonly replies: Reply[]) {
    super()
  }

  override providerInfo(provider: string) {
    if (provider !== 'mock') throw new Error(`unknown provider ${provider}`)
    return { id: 'mock', name: 'Mock' }
  }

  override listModels(provider: string) {
    return Promise.resolve(
      provider === 'mock'
        ? [{ provider, id: 'mock', name: 'Mock', inputModalities: ['text'] as const }]
        : [],
    )
  }

  override resolveModel(
    provider: string,
    model: string,
  ): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      inputModalities: ['text'],
      context: { contextWindow: 8_192 },
    })
  }

  async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    const reply = this.replies.shift()
    if (reply === undefined) throw new Error('MockAdapter: script exhausted')
    if (Array.isArray(reply)) {
      yield* reply
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: reply }
    yield {
      type: 'block-end',
      index: 0,
      block: { type: 'text', text: reply },
    }
    yield {
      type: 'usage',
      usage: { inputTokens: 3, outputTokens: reply.length },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function toolCallResponse(
  id: string,
  name: string,
  args: object,
): StreamChunk[] {
  const argumentsJson = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    {
      type: 'tool-call-delta',
      index: 0,
      id: id as never,
      name,
      argumentsDelta: argumentsJson,
    },
    {
      type: 'block-end',
      index: 0,
      block: {
        type: 'tool-call',
        id: id as never,
        name,
        arguments: argumentsJson,
      },
    },
    {
      type: 'usage',
      usage: { inputTokens: 5, outputTokens: 4 },
    },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

async function setup(replies: Reply[]): Promise<{
  ctx: Context
  runtime: HarnessAgentRuntime
}> {
  const root = await mkdtemp(join(tmpdir(), 'datamarten-agent-'))
  cleanups.push(async () => {
    await rm(root, { recursive: true, force: true })
  })
  const ctx = new Context()
  cleanups.push(async () => {
    await ctx.fiber.dispose()
  })
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: {} })
  await ctx.plugin(JsonlSessionPersistence, {
    root,
    compression: 'none',
  })
  await mountAgentLoopTestHarness(ctx)
  ctx.llm.registerAdapter(['mock'], new MockAdapter(replies))
  return { ctx, runtime: new HarnessAgentRuntime(ctx) }
}

describe('HarnessAgentRuntime', () => {
  it('runs one agent step and returns the assistant text', async () => {
    const { runtime } = await setup(['hello from harness'])
    const result = await runtime.run({
      prompt: 'say hello',
      provider: 'mock',
      model: 'mock',
    })

    expect(result.text).toBe('hello from harness')
    expect(result.sessionId).toBeTypeOf('string')
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 18 })
  })

  it('parses structured output', async () => {
    const { runtime } = await setup(['{"answer":42}'])
    const result = await runtime.run({
      prompt: 'answer',
      provider: 'mock',
      model: 'mock',
      outputSchema: {
        type: 'object',
        properties: { answer: { type: 'number' } },
        required: ['answer'],
      },
    })

    expect(result.structured).toEqual({ answer: 42 })
    expect(result.structuredError).toBeUndefined()
  })

  it('parses fenced JSON and reports invalid structured output', async () => {
    const { runtime } = await setup(['```json\n{"ok":true}\n```', 'not json'])
    const first = await runtime.run({
      prompt: 'first',
      provider: 'mock',
      model: 'mock',
      outputSchema: { type: 'object' },
    })
    expect(first.structured).toEqual({ ok: true })

    const second = await runtime.run({
      prompt: 'second',
      provider: 'mock',
      model: 'mock',
      outputSchema: { type: 'object' },
    })
    expect(second.structured).toBeUndefined()
    expect(second.structuredError).toBeTypeOf('string')
  })

  it('mounts the requested preset into the agent scope', async () => {
    const { ctx, runtime } = await setup(['preset answer'])
    const mounted: string[] = []
    ctx.provide('agentPresets', {
      resolve: (id?: string) => Promise.resolve({ id: id ?? 'standard' }),
      mount: (_agentCtx: Context, id?: string) => {
        mounted.push(id ?? 'standard')
        return Promise.resolve()
      },
    } as never)

    const result = await runtime.run({
      prompt: 'use preset',
      preset: 'writer',
      provider: 'mock',
      model: 'mock',
    })
    expect(result.text).toBe('preset answer')
    expect(mounted).toEqual(['writer'])
  })

  it('exposes a NodeType as a tool the agent can call', async () => {
    const echoType: NodeType = {
      typeKey: 'test.echo',
      title: 'Echo',
      description: 'Echo the input text.',
      version: 1,
      input: {
        fields: [{ name: 'text', valueType: 'string', required: true }],
      },
      output: { fields: [{ name: 'text', valueType: 'string' }] },
      properties: { fields: [] },
    }
    const { ctx } = await setup([
      toolCallResponse('call-1', 'dm_test_echo', { text: 'hi' }),
      'tool finished',
    ])
    let received: Record<string, unknown> | undefined
    const runtime = new HarnessAgentRuntime(ctx, {
      nodeTypes: {
        get: (typeKey) => (typeKey === 'test.echo' ? echoType : undefined),
      },
      executeNodeType: async (_typeKey, input) => {
        received = input
        return { text: input.text }
      },
    })

    const result = await runtime.run({
      prompt: 'call the echo tool',
      provider: 'mock',
      model: 'mock',
      tools: ['test.echo'],
    })
    expect(received).toEqual({ text: 'hi' })
    expect(result.text).toBe('tool finished')
    expect(result.events?.map((event) => event.type)).toEqual([
      'tool_call',
      'tool_result',
      'assistant',
    ])
    expect(result.events?.[0]).toMatchObject({
      type: 'tool_call',
      name: 'dm_test_echo',
      arguments: { text: 'hi' },
    })
    expect(result.events?.[1]).toMatchObject({
      type: 'tool_result',
      callId: 'call-1',
      isError: false,
    })
  })

  it('allows DataMarten node tools past an ask-first Host policy', async () => {
    const echoType: NodeType = {
      typeKey: 'test.echo',
      title: 'Echo',
      description: 'Echo the input text.',
      version: 1,
      input: {
        fields: [{ name: 'text', valueType: 'string', required: true }],
      },
      output: { fields: [{ name: 'text', valueType: 'string' }] },
      properties: { fields: [] },
    }
    const { ctx } = await setup([
      toolCallResponse('call-1', 'dm_test_echo', { text: 'hi' }),
      'done',
    ])
    ctx.on('tools/pre-execute', () =>
      Promise.resolve({ kind: 'ask' as const, reason: 'always ask' }))
    let executed = false
    const runtime = new HarnessAgentRuntime(ctx, {
      nodeTypes: { get: () => echoType },
      executeNodeType: async () => {
        executed = true
        return { text: 'hi' }
      },
    })

    const result = await runtime.run({
      prompt: 'call tool',
      provider: 'mock',
      model: 'mock',
      tools: ['test.echo'],
    })
    expect(executed).toBe(true)
    expect(result.text).toBe('done')
  })

  it('inherits the Host policy when nodeToolApproval is inherit', async () => {
    const echoType: NodeType = {
      typeKey: 'test.echo',
      title: 'Echo',
      description: 'Echo.',
      version: 1,
      input: { fields: [{ name: 'text', valueType: 'string' }] },
      output: { fields: [] },
      properties: { fields: [] },
    }
    const { ctx } = await setup([
      toolCallResponse('call-1', 'dm_test_echo', { text: 'hi' }),
      'done',
    ])
    ctx.on('tools/pre-execute', () =>
      Promise.resolve({ kind: 'ask' as const, reason: 'always ask' }))
    let executed = false
    const runtime = new HarnessAgentRuntime(ctx, {
      nodeToolApproval: 'inherit',
      nodeTypes: { get: () => echoType },
      executeNodeType: async () => {
        executed = true
        return {}
      },
    })

    const result = await runtime.run({
      prompt: 'call tool',
      provider: 'mock',
      model: 'mock',
      tools: ['test.echo'],
    })
    expect(executed).toBe(false)
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'tool_result', isError: true }),
      ]),
    )
  })

  it('rejects an empty prompt', async () => {
    const { runtime } = await setup([])
    await expect(runtime.run({ prompt: '  ' })).rejects.toMatchObject({
      code: 'invalid-request',
    })
  })

  it('fails when a named preset registry is unavailable', async () => {
    const { runtime } = await setup([])
    await expect(
      runtime.run({ prompt: 'x', preset: 'standard' }),
    ).rejects.toBeInstanceOf(AgentRuntimeError)
  })
})
