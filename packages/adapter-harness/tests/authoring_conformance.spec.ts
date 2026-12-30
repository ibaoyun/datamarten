import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import type { AgentRunResult } from '@datamarten/contracts'
import { CapabilityRegistry, type TaskDocumentStore } from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  AuthoringService,
  type WorkflowPlan,
} from '@datamarten/planner'
import { WorkflowService } from '@datamarten/service'
import {
  createDataMartenMcpServer,
} from '../../mcp-server/src/index.ts'
import {
  startStandaloneServer,
  type StandaloneServerHandle,
} from '../../adapter-standalone/src/index.ts'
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

const plan: WorkflowPlan = {
  goal: '运行脚本',
  summary: '运行一个脚本。',
  steps: [
    {
      id: 'script',
      title: '运行脚本',
      typeKey: 'script.run',
      reason: '生成结果。',
      input: { script: 'console.log("conformance")' },
    },
  ],
}

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture(): Promise<{
  service: WorkflowService
  authoring: AuthoringService
  taskId: string
  workflowId: string
}> {
  const capabilities = new CapabilityRegistry()
  registerBuiltinNodes(capabilities)
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities,
  })
  const task = await service.createTask({ name: 'conformance' })
  const runtime = {
    async run(request: { outputSchema?: unknown }): Promise<AgentRunResult> {
      const schema = request.outputSchema as { required?: unknown } | undefined
      if (
        Array.isArray(schema?.required) &&
        schema.required.includes('taskType')
      ) {
        return {
          text: 'blueprint',
          structured: {
            taskType: 'other',
            summary: '运行脚本。',
            workflows: [
              { role: 'main', name: '主流程', responsibility: '运行脚本。' },
            ],
            tables: [],
            stages: [],
            assumptions: [],
            openQuestions: [],
          },
        }
      }
      return { text: 'plan', structured: plan }
    },
  }
  const authoring = new AuthoringService({
    service,
    catalog: new CapabilityCatalog(capabilities),
    nodeTypes: capabilities,
    runtime: runtime as never,
  })
  return {
    service,
    authoring,
    taskId: task.id,
    workflowId: task.activeWorkflowId!,
  }
}

async function viaHttp(): Promise<number[]> {
  const { service, authoring, taskId, workflowId } = await fixture()
  const server: StandaloneServerHandle = await startStandaloneServer({
    workflowService: service,
    authoringService: authoring,
  })
  cleanups.push(() => server.close())
  const headers = {
    authorization: `Bearer ${server.token}`,
    'content-type': 'application/json',
  }
  const planned = await fetch(
    `${server.url}/v1/tasks/${taskId}/authoring/plan`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ taskId, workflowId, goal: plan.goal }),
    },
  ).then((response) => response.json())
  const applied = await fetch(
    `${server.url}/v1/tasks/${taskId}/authoring/apply`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        planId: planned.plan.planId,
        expectedRevision: planned.plan.expectedRevision,
      }),
    },
  ).then((response) => response.json())
  const undone = await fetch(
    `${server.url}/v1/tasks/${taskId}/authoring/undo`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ workflowId }),
    },
  ).then((response) => response.json())
  return [planned.plan.expectedRevision, applied.revision, undone.revision]
}

async function viaMcp(): Promise<number[]> {
  const { service, authoring, taskId, workflowId } = await fixture()
  const server = createDataMartenMcpServer({
    service,
    authoringService: authoring,
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'authoring-conformance', version: '1.0.0' })
  await client.connect(clientTransport)
  cleanups.push(async () => {
    await client.close()
    await server.close()
  })
  const payload = (result: unknown) =>
    JSON.parse(
      (
        result as { content: Array<{ type: string; text?: string }> }
      ).content.find((item) => item.type === 'text')?.text ?? 'null',
    )
  const planned = payload(
    await client.callTool({
      name: 'datamarten_plan_workflow',
      arguments: { taskId, workflowId, goal: plan.goal },
    }),
  )
  const applied = payload(
    await client.callTool({
      name: 'datamarten_apply_plan',
      arguments: {
        taskId,
        planId: planned.plan.planId,
        expectedRevision: planned.plan.expectedRevision,
      },
    }),
  )
  const undone = payload(
    await client.callTool({
      name: 'datamarten_undo_authoring',
      arguments: { taskId, workflowId },
    }),
  )
  return [planned.plan.expectedRevision, applied.revision, undone.revision]
}

async function viaHarness(): Promise<number[]> {
  const { service, authoring, taskId, workflowId } = await fixture()
  const tools = new Map(
    [
      ...createAuthoringTools(authoring),
      ...createWorkflowTools(service, authoring),
    ].map((tool) => [tool.name, tool]),
  )
  const execute = async (name: string, args: object) =>
    JSON.parse(
      String(
        await tools.get(name)!.execute(
          args,
          { signal: new AbortController().signal } as never,
        ),
      ),
    )
  const planned = await execute('dm_author_plan', {
    taskId,
    workflowId,
    goal: plan.goal,
  })
  const applied = await execute('dm_author_apply', {
    planId: planned.planId,
    expectedRevision: planned.expectedRevision,
  })
  const undone = await execute('dm_author_undo', { taskId, workflowId })
  return [planned.expectedRevision, applied.revision, undone.revision]
}

describe('authoring adapter conformance', () => {
  it('has the same plan/apply/undo revisions across HTTP, MCP, and Harness', async () => {
    const [http, mcp, harness] = await Promise.all([
      viaHttp(),
      viaMcp(),
      viaHarness(),
    ])
    expect(http).toEqual([0, 1, 2])
    expect(mcp).toEqual(http)
    expect(harness).toEqual(http)
  })
})
