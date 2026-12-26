import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import type { AgentRunResult } from '@datamarten/contracts'
import {
  AuthoringService,
  type WorkflowPlan,
} from '@datamarten/planner'
import {
  createDataMartenMcpServer,
  createMcpService,
} from '../src/index.ts'

const authoringPlan: WorkflowPlan = {
  goal: '运行脚本',
  summary: '运行一个脚本。',
  steps: [
    {
      id: 'script',
      title: '运行脚本',
      typeKey: 'script.run',
      reason: '生成结果。',
      input: { script: 'console.log("mcp")' },
    },
  ],
}

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function connectedServer() {
  const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-mcp-'))
  const { service, capabilities } = createMcpService({ dataDir })
  const authoringRuntime = {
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
      return { text: 'plan', structured: authoringPlan }
    },
  }
  const authoringService = new AuthoringService({
    service,
    catalog: new CapabilityCatalog(capabilities),
    nodeTypes: capabilities,
    runtime: authoringRuntime as never,
  })
  const task = await service.createTask({ name: 'MCP task' })
  const workflowId = task.activeWorkflowId!
  const node = service.createNode('script.run')
  node.input.children.find((child) => child.name === 'script')!.value =
    'console.log(JSON.stringify({ok:true,from:"mcp"}))'
  await service.applyWorkflow(task.id, workflowId, 0, [
    { op: 'add_node', node },
  ])

  const server = createDataMartenMcpServer({
    service,
    authoringService,
  })
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'datamarten-test', version: '1.0.0' })
  await client.connect(clientTransport)
  cleanups.push(async () => {
    await client.close()
    await server.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  return { client, taskId: task.id, workflowId, nodeId: node.id }
}

function payload(result: unknown): any {
  const content = (result as { content: { type: string; text?: string }[] })
    .content
  const text = content.find((item) => item.type === 'text')?.text
  return JSON.parse(text ?? 'null')
}

describe('DataMarten MCP server', () => {
  it('lists resources and tools', async () => {
    const { client, taskId, workflowId } = await connectedServer()

    const resources = await client.listResources()
    expect(resources.resources.map((item) => item.uri)).toEqual(
      expect.arrayContaining(['datamarten://tasks', 'datamarten://catalog']),
    )

    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        'datamarten_read_workflow',
        'datamarten_validate_commands',
        'datamarten_apply_commands',
        'datamarten_run_workflow',
        'datamarten_list_runs',
        'datamarten_plan_workflow',
        'datamarten_apply_plan',
        'datamarten_undo_authoring',
      ]),
    )

    const workflow = await client.readResource({
      uri: `datamarten://tasks/${taskId}/workflows/${workflowId}`,
    })
    expect(payloadText(workflow)).toContain(workflowId)
  })

  it('plans without writing, applies the plan, and undoes it', async () => {
    const { client, taskId, workflowId } = await connectedServer()
    const planned = payload(
      await client.callTool({
        name: 'datamarten_plan_workflow',
        arguments: { taskId, workflowId, goal: authoringPlan.goal },
      }),
    )
    expect(planned.plan.planId).toBeTypeOf('string')
    expect(planned.plan.previewDiffText).toContain('+ node')

    const before = payload(
      await client.callTool({
        name: 'datamarten_read_workflow',
        arguments: { taskId, workflowId },
      }),
    )
    expect(before.nodes).toHaveLength(1)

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
    expect(applied.revision).toBe(2)
    expect(applied.diffText).toContain('+ node')

    const after = payload(
      await client.callTool({
        name: 'datamarten_read_workflow',
        arguments: { taskId, workflowId },
      }),
    )
    expect(after.nodes).toHaveLength(2)

    const undone = payload(
      await client.callTool({
        name: 'datamarten_undo_authoring',
        arguments: { taskId, workflowId },
      }),
    )
    expect(undone.revision).toBe(3)
    const restored = payload(
      await client.callTool({
        name: 'datamarten_read_workflow',
        arguments: { taskId, workflowId },
      }),
    )
    expect(restored.nodes).toHaveLength(1)
  })

  it('reads and runs a workflow through tools', async () => {
    const { client, taskId, workflowId, nodeId } = await connectedServer()

    const read = payload(
      await client.callTool({
        name: 'datamarten_read_workflow',
        arguments: { taskId, workflowId },
      }),
    )
    expect(read.workflowId).toBe(workflowId)

    const applied = payload(
      await client.callTool({
        name: 'datamarten_apply_commands',
        arguments: {
          taskId,
          workflowId,
          expectedRevision: 1,
          commands: [
            {
              op: 'set_param_value',
              nodeId,
              path: 'input/script',
              value: 'console.log("updated")',
            },
          ],
        },
      }),
    )
    expect(applied.revision).toBe(2)

    const run = payload(
      await client.callTool({
        name: 'datamarten_run_workflow',
        arguments: { taskId, workflowId, wait: true },
      }),
    )
    expect(run.run.status).toBe('completed')
    expect(
      Object.values(run.run.nodeStates)[0],
    ).toMatchObject({ status: 'completed' })

    const runs = payload(
      await client.callTool({
        name: 'datamarten_list_runs',
        arguments: { taskId, workflowId },
      }),
    )
    expect(runs.runs).toHaveLength(1)
  })
})

function payloadText(result: { contents: readonly object[] }): string {
  const text = (result.contents[0] as { text?: unknown } | undefined)?.text
  return typeof text === 'string' ? text : ''
}
