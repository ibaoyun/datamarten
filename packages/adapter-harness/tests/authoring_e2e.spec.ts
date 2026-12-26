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
import { apply } from '../src/index.ts'

const cleanups: (() => Promise<void>)[] = []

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
      {
        provider,
        id: 'mock',
        name: 'Mock',
        inputModalities: ['text'] as const,
      },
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

function toolCall(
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
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

const planJson = JSON.stringify({
  goal: '运行脚本生成结果',
  summary: '运行一个确定性脚本。',
  steps: [
    {
      id: 'script',
      title: '运行脚本',
      typeKey: 'script.run',
      reason: '生成固定结果。',
      input: { script: 'console.log("a4")' },
    },
  ],
})

const blueprintJson = JSON.stringify({
  taskType: 'other',
  summary: '运行脚本生成结果。',
  workflows: [
    { role: 'main', name: '主流程', responsibility: '运行脚本生成结果。' },
  ],
  tables: [],
  stages: [],
  assumptions: [],
  openQuestions: [],
})

async function setup(replies: (string | StreamChunk[])[]) {
  const root = await mkdtemp(join(tmpdir(), 'datamarten-authoring-e2e-'))
  const dataDir = join(root, 'tasks')
  const ctx = new Context()
  cleanups.push(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(JsonlSessionPersistence, {
    root: join(root, 'sessions'),
    compression: 'none',
  })
  await mountAgentLoopTestHarness(ctx)
  ctx.llm.registerAdapter(['mock'], new MockAdapter(replies))
  await ctx.plugin({
    name: 'datamarten-a4',
    inject: ['agents', 'llm', 'tools'],
    apply: (inner: Context) => apply(inner, { dataDir }),
  })
  return ctx
}

function tool(
  ctx: Context,
  name: string,
): { execute: (args: unknown, exec: never) => Promise<unknown> } {
  const definition = ctx.tools.get(name)
  if (definition === undefined) throw new Error(`missing tool ${name}`)
  return definition as never
}

function execute(
  ctx: Context,
  name: string,
  args: object,
): Promise<string> {
  return tool(ctx, name).execute(
    args,
    { signal: new AbortController().signal } as never,
  ) as Promise<string>
}

describe('natural-language authoring end to end', () => {
  it('plans through a default agent, applies, runs, and undoes', async () => {
    const ctx = await setup([
      toolCall('call-plan', 'dm_author_plan', {
        taskId: 'a4-task',
        goal: '运行脚本生成结果',
        provider: 'mock',
        model: 'mock',
      }),
      blueprintJson,
      planJson,
      'plan ready',
    ])
    const created = JSON.parse(
      await execute(ctx, 'dm_create_task', {
        id: 'a4-task',
        name: 'A4 task',
        workflowName: 'A4 flow',
      }),
    ) as { taskId: string; workflowId: string }

    const result = await ctx.datamarten.agentRuntime.run({
      prompt: '运行脚本生成结果',
      provider: 'mock',
      model: 'mock',
    })
    expect(result.text).toBe('plan ready')

    const planResultEvent = result.events?.find(
      (event) =>
        event.type === 'tool_result' &&
        (event as { callId: string }).callId === 'call-plan',
    ) as { text: string } | undefined
    expect(planResultEvent).toBeDefined()
    const planned = JSON.parse(planResultEvent!.text) as {
      ok: boolean
      planId: string
      expectedRevision: number
      previewDiffText: string
    }
    expect(planned.ok).toBe(true)
    expect(planned.previewDiffText).toContain('+ node')
    expect(planned.expectedRevision).toBe(0)

    const before = await ctx.datamarten.workflowService.getWorkflow(
      created.taskId,
      created.workflowId,
    )
    expect(before.nodes).toEqual([])

    const applied = JSON.parse(
      await execute(ctx, 'dm_author_apply', {
        planId: planned.planId,
        expectedRevision: planned.expectedRevision,
      }),
    ) as { ok: boolean; revision: number; diffText: string }
    expect(applied.ok).toBe(true)
    expect(applied.revision).toBe(1)
    expect(applied.diffText).toContain('+ node')

    const run = JSON.parse(
      await execute(ctx, 'dm_run_workflow', {
        taskId: created.taskId,
        workflowId: created.workflowId,
      }),
    ) as { ok: boolean; runId: string }
    expect(run.ok).toBe(true)

    let record = await ctx.datamarten.workflowService.getRun(run.runId)
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (record.status !== 'running') break
      await new Promise((resolve) => setTimeout(resolve, 10))
      record = await ctx.datamarten.workflowService.getRun(run.runId)
    }
    expect(record.status).toBe('completed')

    const undone = JSON.parse(
      await execute(ctx, 'dm_author_undo', {
        taskId: created.taskId,
        workflowId: created.workflowId,
      }),
    ) as { ok: boolean; revision: number; diffText: string }
    expect(undone.ok).toBe(true)
    expect(undone.revision).toBe(2)
    expect(undone.diffText).toContain('- node')

    const after = await ctx.datamarten.workflowService.getWorkflow(
      created.taskId,
      created.workflowId,
    )
    expect(after.nodes).toEqual([])
  })
})
