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

async function setup(): Promise<Context> {
  const root = await mkdtemp(join(tmpdir(), 'datamarten-workflow-tools-'))
  const dataDir = join(root, 'tasks')
  const ctx = new Context()
  cleanups.push(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(JsonlSessionPersistence, {
    root: join(root, 'sessions'),
    compression: 'none',
  })
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin({
    name: 'datamarten-a1',
    inject: ['agents', 'llm', 'tools'],
    apply: (inner: Context) => apply(inner, { dataDir }),
  })
  return ctx
}

describe('Harness workflow tools', () => {
  it('lets a default agent read, validate, apply, and run a workflow', async () => {
    const ctx = await setup()

    for (const name of [
      'dm_list_tasks',
      'dm_create_task',
      'dm_read_workflow',
      'dm_validate_commands',
      'dm_apply_commands',
      'dm_run_workflow',
      'dm_get_run',
      'dm_author_plan',
      'dm_author_apply',
      'dm_author_undo',
    ]) {
      expect(ctx.tools.get(name)?.name).toBe(name)
    }

    const createTool = ctx.tools.get('dm_create_task')!
    const created = JSON.parse(
      String(
        await createTool.execute(
          { id: 'a1-task', name: 'A1 task', workflowName: 'A1 flow' },
          { signal: new AbortController().signal } as never,
        ),
      ),
    ) as { taskId: string; workflowId: string }

    const service = ctx.datamarten.workflowService
    const node = service.createNode('script.run', 'a1-node')
    node.input.children.find((child) => child.name === 'script')!.value =
      'console.log("a1")'
    const commands = [{ op: 'add_node', node }]

    ctx.llm.registerAdapter(
      ['mock'],
      new MockAdapter([
        toolCall('call-list', 'dm_list_tasks', {}),
        toolCall('call-read', 'dm_read_workflow', {
          taskId: created.taskId,
          workflowId: created.workflowId,
        }),
        toolCall('call-validate', 'dm_validate_commands', {
          taskId: created.taskId,
          workflowId: created.workflowId,
          commands,
        }),
        toolCall('call-apply', 'dm_apply_commands', {
          taskId: created.taskId,
          workflowId: created.workflowId,
          revision: 0,
          commands,
        }),
        toolCall('call-run', 'dm_run_workflow', {
          taskId: created.taskId,
          workflowId: created.workflowId,
        }),
        'workflow created and started',
      ]),
    )

    const result = await ctx.datamarten.agentRuntime.run({
      prompt: 'create and run a workflow',
      provider: 'mock',
      model: 'mock',
    })

    expect(result.text).toBe('workflow created and started')
    expect(
      result.events
        ?.filter((event) => event.type === 'tool_call')
        .map((event) => (event as { name: string }).name),
    ).toEqual([
      'dm_list_tasks',
      'dm_read_workflow',
      'dm_validate_commands',
      'dm_apply_commands',
      'dm_run_workflow',
    ])
    expect(
      result.events?.some(
        (event) =>
          event.type === 'tool_result' &&
          (event as { text: string }).text.includes('"runId"'),
      ),
    ).toBe(true)

    const workflow = await service.getWorkflow(
      created.taskId,
      created.workflowId,
    )
    expect(workflow.revision).toBe(1)
    expect(workflow.nodes.map((item) => item.id)).toContain('a1-node')

    let runs = await service.listRuns({ taskId: created.taskId })
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (runs[0] !== undefined && runs[0].status !== 'running') break
      await new Promise((resolve) => setTimeout(resolve, 10))
      runs = await service.listRuns({ taskId: created.taskId })
    }
    expect(runs).toHaveLength(1)
    expect(runs[0]!.status).toBe('completed')

    const getRunTool = ctx.tools.get('dm_get_run')!
    const runResult = JSON.parse(
      String(
        await getRunTool.execute(
          { runId: runs[0]!.runId },
          { signal: new AbortController().signal } as never,
        ),
      ),
    ) as { ok: boolean; run: { runId: string; status: string } }
    expect(runResult.ok).toBe(true)
    expect(runResult.run.runId).toBe(runs[0]!.runId)
  })
})
