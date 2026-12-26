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
  constructor(private readonly replies: string[]) {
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

function plan(script: string): string {
  return JSON.stringify({
    goal: '运行脚本',
    summary: '运行一个脚本。',
    steps: [
      {
        id: 'script',
        title: '运行脚本',
        typeKey: 'script.run',
        reason: '验证运行与修复。',
        input: { script },
      },
    ],
  })
}

const blueprintJson = JSON.stringify({
  taskType: 'other',
  summary: '运行脚本。',
  workflows: [
    { role: 'main', name: '主流程', responsibility: '运行脚本。' },
  ],
  tables: [],
  stages: [],
  assumptions: [],
  openQuestions: [],
})

async function setup(replies: string[]): Promise<Context> {
  const root = await mkdtemp(join(tmpdir(), 'datamarten-authoring-repair-'))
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
    name: 'datamarten-a5',
    inject: ['agents', 'llm', 'tools'],
    apply: (inner: Context) => apply(inner, { dataDir }),
  })
  return ctx
}

function execute(
  ctx: Context,
  name: string,
  args: object,
): Promise<string> {
  const definition = ctx.tools.get(name)
  if (definition === undefined) throw new Error(`missing tool ${name}`)
  return definition.execute(
    args,
    { signal: new AbortController().signal } as never,
  ) as Promise<string>
}

async function runToSettled(
  ctx: Context,
  taskId: string,
  workflowId: string,
) {
  const started = JSON.parse(
    await execute(ctx, 'dm_run_workflow', { taskId, workflowId }),
  ) as { runId: string }
  let run = await ctx.datamarten.workflowService.getRun(started.runId)
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (run.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 10))
    run = await ctx.datamarten.workflowService.getRun(started.runId)
  }
  const inspected = JSON.parse(
    await execute(ctx, 'dm_get_run', { runId: started.runId }),
  ) as { ok: boolean; issues: Array<{ message: string }> }
  return { run, ok: inspected.ok, issues: inspected.issues }
}

describe('authoring run repair', () => {
  it('undoes a failed round, replans with issues, and reruns successfully', async () => {
    const ctx = await setup([
      blueprintJson,
      plan('throw new Error("a5 failure")'),
      blueprintJson,
      plan('console.log("a5 fixed")'),
    ])
    const created = JSON.parse(
      await execute(ctx, 'dm_create_task', {
        id: 'a5-task',
        name: 'A5 task',
      }),
    ) as { taskId: string; workflowId: string }

    const first = JSON.parse(
      await execute(ctx, 'dm_author_plan', {
        taskId: created.taskId,
        workflowId: created.workflowId,
        goal: '运行脚本',
        provider: 'mock',
        model: 'mock',
      }),
    ) as { planId: string; expectedRevision: number }
    await execute(ctx, 'dm_author_apply', {
      planId: first.planId,
      expectedRevision: first.expectedRevision,
    })
    const failed = await runToSettled(
      ctx,
      created.taskId,
      created.workflowId,
    )
    expect(failed.ok).toBe(false)
    const issues = failed.issues.map((issue) => issue.message)
    expect(issues.join(' ')).toContain('a5 failure')

    const undone = JSON.parse(
      await execute(ctx, 'dm_author_undo', {
        taskId: created.taskId,
        workflowId: created.workflowId,
      }),
    ) as { ok: boolean; revision: number }
    expect(undone.ok).toBe(true)
    expect(undone.revision).toBe(2)

    const repaired = JSON.parse(
      await execute(ctx, 'dm_author_plan', {
        taskId: created.taskId,
        workflowId: created.workflowId,
        goal: '运行脚本',
        provider: 'mock',
        model: 'mock',
        issues,
      }),
    ) as { planId: string; expectedRevision: number }
    await execute(ctx, 'dm_author_apply', {
      planId: repaired.planId,
      expectedRevision: repaired.expectedRevision,
    })
    const completed = await runToSettled(
      ctx,
      created.taskId,
      created.workflowId,
    )
    expect(completed.run.status).toBe('completed')
    expect(completed.ok).toBe(true)
  })
})
