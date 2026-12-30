import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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
import {
  startStandaloneServer,
  type StandaloneServerHandle,
} from '../src/index.ts'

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

const plan: WorkflowPlan = {
  goal: '运行脚本',
  summary: '运行一个脚本。',
  steps: [
    {
      id: 'script',
      title: '运行脚本',
      typeKey: 'script.run',
      reason: '生成结果。',
      input: { script: 'console.log("api")' },
    },
  ],
}

let server: StandaloneServerHandle
let service: WorkflowService

beforeEach(async () => {
  const capabilities = new CapabilityRegistry()
  registerBuiltinNodes(capabilities)
  service = new WorkflowService({
    store: new MemoryStore(),
    capabilities,
  })
  const runtime = (() => {
    let index = 0
    const replies: AgentRunResult[] = [
      { text: 'plan', structured: plan },
      { text: 'plan2', structured: plan },
    ]
    const blueprint = {
      taskType: 'other',
      summary: '运行脚本。',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '运行脚本。' },
      ],
      tables: [],
      stages: [],
      assumptions: [],
      openQuestions: [],
    }
    return {
      async run(request: { outputSchema?: unknown }) {
        const schema = request.outputSchema as
          | { required?: unknown }
          | undefined
        if (
          Array.isArray(schema?.required) &&
          schema.required.includes('taskType')
        ) {
          return { text: 'blueprint', structured: blueprint }
        }
        const reply = replies[index]
        index += 1
        if (reply === undefined) throw new Error('fake runtime exhausted')
        return reply
      },
    }
  })()
  const authoringService = new AuthoringService({
    service,
    catalog: new CapabilityCatalog(capabilities),
    nodeTypes: capabilities,
    runtime,
  })
  server = await startStandaloneServer({
    workflowService: service,
    authoringService,
  })
})

afterEach(async () => {
  await server.close()
})

async function api(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${server.token}`,
  }
  if (init.body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${server.url}${path}`, { ...init, headers })
  return { status: response.status, body: await response.json() }
}

describe('authoring HTTP API', () => {
  it('explains missing AgentRuntime when authoring is not injected', async () => {
    const plain = await startStandaloneServer({ workflowService: service })
    try {
      const created = await fetch(`${plain.url}/v1/tasks`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${plain.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'no-authoring' }),
      }).then((response) => response.json())
      const response = await fetch(
        `${plain.url}/v1/tasks/${created.task.id}/authoring/plan`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${plain.token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ goal: 'run a script' }),
        },
      )
      expect(response.status).toBe(503)
      const body = await response.json()
      expect(body.error.code).toBe('authoring-not-configured')
      expect(body.error.message).toContain('AgentRuntime')
    } finally {
      await plain.close()
    }
  })

  it('plans without writing, applies, and undoes', async () => {
    const created = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'authoring-api' }),
    })
    const taskId = created.body.task.id as string
    const workflowId = created.body.task.activeWorkflowId as string

    const planned = await api(`/v1/tasks/${taskId}/authoring/plan`, {
      method: 'POST',
      body: JSON.stringify({ goal: plan.goal, workflowId }),
    })
    expect(planned.status).toBe(200)
    expect(planned.body.plan.planId).toBeTypeOf('string')
    expect(planned.body.plan.expectedRevision).toBe(0)
    expect(planned.body.plan.previewDiffText).toContain('+ node')

    const before = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}`,
    )
    expect(before.body.workflow.nodes).toEqual([])

    const applied = await api(`/v1/tasks/${taskId}/authoring/apply`, {
      method: 'POST',
      body: JSON.stringify({
        planId: planned.body.plan.planId,
        expectedRevision: planned.body.plan.expectedRevision,
      }),
    })
    expect(applied.status).toBe(200)
    expect(applied.body.revision).toBe(1)
    expect(applied.body.diffText).toContain('+ node')

    const after = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}`,
    )
    expect(after.body.workflow.nodes).toHaveLength(1)

    const undone = await api(`/v1/tasks/${taskId}/authoring/undo`, {
      method: 'POST',
      body: JSON.stringify({ workflowId }),
    })
    expect(undone.status).toBe(200)
    expect(undone.body.revision).toBe(2)
    expect(undone.body.diffText).toContain('- node')
  })

  it('rejects a stale plan with a structured conflict', async () => {
    const created = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'authoring-conflict' }),
    })
    const taskId = created.body.task.id as string
    const workflowId = created.body.task.activeWorkflowId as string
    const planned = await api(`/v1/tasks/${taskId}/authoring/plan`, {
      method: 'POST',
      body: JSON.stringify({ goal: plan.goal, workflowId }),
    })

    const node = service.createNode('script.run', 'external-node')
    await service.applyWorkflow(taskId, workflowId, 0, [
      { op: 'add_node', node },
    ])

    const applied = await api(`/v1/tasks/${taskId}/authoring/apply`, {
      method: 'POST',
      body: JSON.stringify({
        planId: planned.body.plan.planId,
        expectedRevision: planned.body.plan.expectedRevision,
      }),
    })
    expect(applied.status).toBe(409)
    expect(applied.body.error.code).toBe('revision-conflict')
    expect(applied.body.error.currentRevision).toBe(1)
  })

  it('rejects reapplying an already applied plan with a conflict', async () => {
    const created = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'authoring-reapply' }),
    })
    const taskId = created.body.task.id as string
    const workflowId = created.body.task.activeWorkflowId as string
    const planned = await api(`/v1/tasks/${taskId}/authoring/plan`, {
      method: 'POST',
      body: JSON.stringify({ goal: plan.goal, workflowId }),
    })
    const body = JSON.stringify({
      planId: planned.body.plan.planId,
      expectedRevision: planned.body.plan.expectedRevision,
    })
    const first = await api(`/v1/tasks/${taskId}/authoring/apply`, {
      method: 'POST',
      body,
    })
    expect(first.status).toBe(200)

    const second = await api(`/v1/tasks/${taskId}/authoring/apply`, {
      method: 'POST',
      body,
    })
    expect(second.status).toBe(409)
    expect(second.body.error.code).toBe('authoring-plan-applied')
  })
})
