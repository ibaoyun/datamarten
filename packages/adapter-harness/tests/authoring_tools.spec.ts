import { describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import type { AgentRunResult } from '@datamarten/contracts'
import {
  CapabilityRegistry,
  type TaskDocumentStore,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  AuthoringService,
  type WorkflowPlan,
} from '@datamarten/planner'
import { WorkflowService } from '@datamarten/service'
import { createAuthoringTools } from '../src/authoring_tools.ts'
import { createWorkflowTools } from '../src/workflow_tools.ts'

class MemoryStore implements TaskDocumentStore {
  private readonly documents = new Map<string, string>()

  async read(taskId: string): Promise<string | undefined> {
    return this.documents.get(taskId)
  }

  async write(taskId: string, content: string): Promise<void> {
    this.documents.set(taskId, content)
  }

  async delete(taskId: string): Promise<boolean> {
    return this.documents.delete(taskId)
  }

  async list(): Promise<string[]> {
    return [...this.documents.keys()].sort()
  }
}

function registry(): CapabilityRegistry {
  const types = new CapabilityRegistry()
  registerBuiltinNodes(types)
  return types
}

const plan: WorkflowPlan = {
  goal: '请求接口并写入结果表',
  summary: '请求、写入。',
  steps: [
    {
      id: 'request',
      title: '请求接口',
      typeKey: 'http.request',
      reason: '获取数据。',
      input: { url: 'https://example.com/api' },
    },
    {
      id: 'write',
      title: '写入结果',
      typeKey: 'data.table_write',
      reason: '保存结果。',
      input: { table: 'result', rows: '#request/body' },
      dependsOn: ['request'],
    },
  ],
}

const defaultBlueprint = {
  taskType: 'other',
  summary: '按用户目标执行工作流。',
  workflows: [
    { role: 'main', name: '主流程', responsibility: '执行用户目标。' },
  ],
  tables: [],
  stages: [],
  assumptions: [],
  openQuestions: [],
}

function isBlueprintRequest(request: unknown): boolean {
  if (request === null || typeof request !== 'object') return false
  const schema = (request as { outputSchema?: unknown }).outputSchema
  if (schema === null || typeof schema !== 'object') return false
  const required = (schema as { required?: unknown }).required
  return Array.isArray(required) && required.includes('taskType')
}

function fakeRuntime(replies: AgentRunResult[]) {
  let index = 0
  const requests: unknown[] = []
  return {
    requests,
    async run(request: unknown) {
      if (isBlueprintRequest(request)) {
        return { text: 'blueprint', structured: defaultBlueprint }
      }
      requests.push(request)
      const reply = replies[index]
      index += 1
      if (reply === undefined) throw new Error('fake runtime exhausted')
      return reply
    },
  }
}

async function setup(
  options: {
    reviewUrl?: (taskId: string, workflowId?: string) => string
  } = {},
) {
  const types = registry()
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities: types,
  })
  const task = await service.createTask({ name: 'authoring-tools' })
  const runtime = fakeRuntime([{ text: 'plan', structured: plan }])
  const authoring = new AuthoringService({
    service,
    catalog: new CapabilityCatalog(types),
    nodeTypes: types,
    runtime,
    idFactory: (() => {
      let id = 0
      return () => `id-${++id}`
    })(),
  })
  const tools = new Map(
    [
      ...createAuthoringTools(authoring, options),
      ...createWorkflowTools(service, authoring, options),
    ].map((tool) => [tool.name, tool]),
  )
  return {
    service,
    authoring,
    runtime,
    tools,
    taskId: task.id,
    workflowId: task.activeWorkflowId!,
  }
}

function execute(
  tools: Map<string, { execute: (args: unknown, exec: never) => Promise<unknown> }>,
  name: string,
  args: object,
): Promise<string> {
  return tools.get(name)!.execute(
    args,
    { signal: new AbortController().signal } as never,
  ) as Promise<string>
}

describe('authoring tools', () => {
  it('inherits the caller agent provider/model when omitted', async () => {
    const { runtime, tools, taskId, workflowId } = await setup()
    const planTool = tools.get('dm_author_plan')!
    await planTool.execute(
      { taskId, workflowId, goal: plan.goal },
      {
        signal: new AbortController().signal,
        agent: {
          model: {
            current: () => ({ provider: 'mock', model: 'mock' }),
          },
        },
      } as never,
    )
    expect(runtime.requests[0]).toMatchObject({
      provider: 'mock',
      model: 'mock',
    })
  })

  it('returns a review deep link after apply', async () => {
    const { tools, taskId, workflowId } = await setup({
      reviewUrl: (task, workflow) =>
        `https://review.example/?task=${task}&workflow=${workflow}`,
    })
    const planned = JSON.parse(
      await execute(tools, 'dm_author_plan', {
        taskId,
        workflowId,
        goal: plan.goal,
      }),
    ) as { planId: string; expectedRevision: number }
    const applied = JSON.parse(
      await execute(tools, 'dm_author_apply', {
        planId: planned.planId,
        expectedRevision: planned.expectedRevision,
      }),
    ) as { reviewUrl: string; reviewMarkdown: string }
    expect(applied.reviewUrl).toBe(
      `https://review.example/?task=${taskId}&workflow=${workflowId}`,
    )
    expect(applied.reviewMarkdown).toContain('[打开 DataMarten 审阅]')
  })

  it('plans without writing, applies with revision, and undoes', async () => {
    const { service, tools, taskId, workflowId } = await setup()
    const planned = JSON.parse(
      await execute(tools, 'dm_author_plan', {
        taskId,
        workflowId,
        goal: plan.goal,
      }),
    ) as {
      ok: boolean
      planId: string
      expectedRevision: number
      previewDiffText: string
    }
    expect(planned.ok).toBe(true)
    expect(planned.expectedRevision).toBe(0)
    expect(planned.previewDiffText).toContain('+ node')

    const before = await service.getWorkflow(taskId, workflowId)
    expect(before.nodes).toEqual([])

    const applied = JSON.parse(
      await execute(tools, 'dm_author_apply', {
        planId: planned.planId,
        expectedRevision: planned.expectedRevision,
      }),
    ) as { ok: boolean; revision: number; diffText: string }
    expect(applied.ok).toBe(true)
    expect(applied.revision).toBe(1)
    expect(applied.diffText).toContain('+ node')

    const after = await service.getWorkflow(taskId, workflowId)
    expect(after.nodes).toHaveLength(2)

    const undone = JSON.parse(
      await execute(tools, 'dm_author_undo', { taskId, workflowId }),
    ) as { ok: boolean; revision: number; diffText: string }
    expect(undone.ok).toBe(true)
    expect(undone.revision).toBe(2)
    expect(undone.diffText).toContain('- node')

    const restored = await service.getWorkflow(taskId, workflowId)
    expect(restored.nodes).toEqual([])
  })

  it('records direct dm_apply_commands edits for authoring undo', async () => {
    const { service, tools, taskId, workflowId } = await setup()
    const node = service.createNode('script.run', 'manual-node')
    const applied = JSON.parse(
      await execute(tools, 'dm_apply_commands', {
        taskId,
        workflowId,
        revision: 0,
        commands: [{ op: 'add_node', node }],
      }),
    ) as { ok: boolean; revision: number }
    expect(applied.ok).toBe(true)
    expect(applied.revision).toBe(1)

    const undone = JSON.parse(
      await execute(tools, 'dm_author_undo', { taskId, workflowId }),
    ) as { ok: boolean; revision: number; diffText: string }
    expect(undone.ok).toBe(true)
    expect(undone.revision).toBe(2)
    expect(undone.diffText).toContain('- node')
    const restored = await service.getWorkflow(taskId, workflowId)
    expect(restored.nodes).toEqual([])
  })

  it('returns a structured conflict after an external edit', async () => {
    const { service, tools, taskId, workflowId } = await setup()
    const planned = JSON.parse(
      await execute(tools, 'dm_author_plan', {
        taskId,
        workflowId,
        goal: plan.goal,
      }),
    ) as { planId: string; expectedRevision: number }

    const node = service.createNode('script.run', 'external-node')
    await service.applyWorkflow(taskId, workflowId, 0, [
      { op: 'add_node', node },
    ])

    const applied = JSON.parse(
      await execute(tools, 'dm_author_apply', {
        planId: planned.planId,
        expectedRevision: planned.expectedRevision,
      }),
    ) as { ok: boolean; error: string; currentRevision: number }
    expect(applied.ok).toBe(false)
    expect(applied.error).toBe('revision-conflict')
    expect(applied.currentRevision).toBe(1)
  })
})
