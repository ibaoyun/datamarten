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
import { FeatureLibraryService } from '@datamarten/feature-library'
import { HarnessFeatureChat } from '../src/feature_chat.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

class MockAdapter extends LlmAdapter {
  constructor(private readonly replies: (string | StreamChunk[])[]) {
    super()
  }

  override providerInfo(provider: string) {
    return { id: provider, name: provider }
  }

  override listModels(provider: string) {
    return Promise.resolve([
      { provider, id: 'mock', name: 'Mock', inputModalities: ['text'] as const },
    ])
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
      context: { contextWindow: 16_384 },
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
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function toolCall(id: string, name: string, args: object): StreamChunk[] {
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
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

async function waitIdle(
  chat: HarnessFeatureChat,
  sessionId: string,
): Promise<Array<{ type: string; [key: string]: unknown }>> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const events = chat.poll(sessionId, 0)
    if (
      events.some(
        (event) => event.type === 'status' && event['state'] === 'idle',
      )
    ) {
      return events
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('feature chat did not become idle')
}

describe('Harness feature library chat', () => {
  it('manages feature entries with dm_feature_* tools only', async () => {
    const root = await mkdtemp(join(tmpdir(), 'datamarten-feature-chat-'))
    cleanups.push(() =>
      rm(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 50,
      }).catch(() => undefined),
    )
    const dataDir = join(root, 'tasks')
    const ctx = new Context()
    cleanups.push(async () => {
      await ctx.fiber.dispose()
    })
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(JsonlSessionPersistence, {
      root: join(root, 'sessions'),
      compression: 'none',
    })
    await mountAgentLoopTestHarness(ctx)
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'mock', model: 'mock' }),
    } as never)
    ctx.llm.registerAdapter(
      ['mock'],
      new MockAdapter([
        toolCall('call-save', 'dm_feature_save_feature', {
          url: 'https://example.com/notices',
          pageRole: 'transition',
          content: { selectors: { list: '.notice-list' } },
        }),
        toolCall('call-delete', 'dm_feature_delete_feature', {
          featureKey: 'site:example.com|/notices|transition',
        }),
        '已保存。',
      ]),
    )
    const library = new FeatureLibraryService({
      dbPath: join(root, 'features', 'features.sqlite'),
    })
    const chat = new HarnessFeatureChat(ctx, { library, dataDir })
    cleanups.push(() => chat.dispose())
    const info = await chat.create()
    expect(await chat.fileAccess(info.sessionId)).toEqual({ mode: 'read' })
    expect(
      await chat.setFileAccess(info.sessionId, { mode: 'full' }),
    ).toEqual({ mode: 'full' })
    await chat.send(info.sessionId, '保存一个网站特征')
    const events = await waitIdle(chat, info.sessionId)
    const saveResult = events.find(
      (event) => event.type === 'tool_result' && event['callId'] === 'call-save',
    )
    expect(saveResult?.['isError']).toBe(false)
    expect(JSON.parse(String(saveResult?.['text']))).toMatchObject({
      ok: true,
      created: true,
    })
    const key = 'site:example.com|/notices|transition'
    expect(JSON.parse(library.get(key)!.content)).toEqual({
      selectors: { list: '.notice-list' },
    })
    const deleteResult = events.find(
      (event) =>
        event.type === 'tool_result' && event['callId'] === 'call-delete',
    )
    expect(JSON.parse(String(deleteResult?.['text']))).toMatchObject({
      ok: false,
      requiresConfirmation: true,
    })
    expect(library.get(key)).toBeDefined()
  })
})
