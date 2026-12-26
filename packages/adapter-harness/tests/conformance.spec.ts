/**
 * Cross-adapter contract: standalone kernel, Harness host, and MCP server must
 * expose the same read / apply / run semantics for one workflow.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { afterEach, describe, expect, it } from 'vitest'
import type { RunRecord } from '@datamarten/core'
import type { WorkflowService, TaskView } from '@datamarten/service'
import {
  createDataMartenMcpServer,
  createMcpService,
} from '../../mcp-server/src/index.ts'
import { apply } from '../src/index.ts'

interface WorkflowAdapter {
  listTasks(): Promise<TaskView[]>
  readWorkflow(taskId: string, workflowId: string): Promise<unknown>
  apply(
    taskId: string,
    workflowId: string,
    revision: number,
    commands: unknown[],
  ): Promise<{ revision: number }>
  run(taskId: string, workflowId: string): Promise<RunRecord>
}

interface Fixture {
  adapter: WorkflowAdapter
  taskId: string
  workflowId: string
  nodeId: string
}

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function seed(service: WorkflowService): Promise<Fixture> {
  const task = await service.createTask({ name: 'contract-task' })
  const workflowId = task.activeWorkflowId!
  const node = service.createNode('script.run')
  node.input.children.find((child) => child.name === 'script')!.value =
    'console.log("v1")'
  await service.applyWorkflow(task.id, workflowId, 0, [
    { op: 'add_node', node },
  ])
  return {
    adapter: undefined as never,
    taskId: task.id,
    workflowId,
    nodeId: node.id,
  }
}

async function kernelFixture(): Promise<Fixture> {
  const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-contract-'))
  cleanups.push(async () => rm(dataDir, { recursive: true, force: true }))
  const { service } = createMcpService({ dataDir })
  const fixture = await seed(service)
  fixture.adapter = {
    listTasks: () => service.listTasks(),
    readWorkflow: (taskId, workflowId) =>
      service.getWorkflow(taskId, workflowId),
    apply: async (taskId, workflowId, revision, commands) => {
      const result = await service.applyWorkflow(
        taskId,
        workflowId,
        revision,
        commands,
      )
      return { revision: result.revision }
    },
    run: async (taskId, workflowId) => {
      const started = await service.startRun(taskId, workflowId)
      let run = started
      while (run.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 10))
        run = await service.getRun(run.runId)
      }
      return run
    },
  }
  return fixture
}

async function harnessFixture(): Promise<Fixture> {
  const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-contract-'))
  const ctx = new Context()
  cleanups.push(async () => {
    await ctx.fiber.dispose()
    await rm(dataDir, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin({
    name: 'datamarten-conformance',
    inject: ['agents'],
    apply: (inner: Context) => apply(inner, { dataDir }),
  })
  const service = ctx.datamarten.workflowService
  const fixture = await seed(service)
  fixture.adapter = {
    listTasks: () => service.listTasks(),
    readWorkflow: (taskId, workflowId) =>
      service.getWorkflow(taskId, workflowId),
    apply: async (taskId, workflowId, revision, commands) => {
      const result = await service.applyWorkflow(
        taskId,
        workflowId,
        revision,
        commands,
      )
      return { revision: result.revision }
    },
    run: async (taskId, workflowId) => {
      const started = await service.startRun(taskId, workflowId)
      let run = started
      while (run.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 10))
        run = await service.getRun(run.runId)
      }
      return run
    },
  }
  return fixture
}

async function mcpFixture(): Promise<Fixture> {
  const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-contract-'))
  const { service } = createMcpService({ dataDir })
  const fixture = await seed(service)
  const server = createDataMartenMcpServer({ service })
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'contract-client', version: '1.0.0' })
  await client.connect(clientTransport)
  cleanups.push(async () => {
    await client.close()
    await server.close()
    await rm(dataDir, { recursive: true, force: true })
  })

  async function call(name: string, args: Record<string, unknown>): Promise<any> {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as { type: string; text?: string }[]).find(
      (item) => item.type === 'text',
    )?.text
    if (result.isError === true) throw new Error(text ?? 'MCP tool failed')
    return JSON.parse(text ?? 'null')
  }

  fixture.adapter = {
    listTasks: async () => (await call('datamarten_list_tasks', {})).tasks,
    readWorkflow: async (taskId, workflowId) =>
      call('datamarten_read_workflow', { taskId, workflowId }),
    apply: async (taskId, workflowId, revision, commands) =>
      call('datamarten_apply_commands', {
        taskId,
        workflowId,
        expectedRevision: revision,
        commands,
      }),
    run: async (taskId, workflowId) =>
      (
        await call('datamarten_run_workflow', {
          taskId,
          workflowId,
          wait: true,
        })
      ).run,
  }
  return fixture
}

async function assertContract(fixture: Fixture): Promise<void> {
  const { adapter, taskId, workflowId, nodeId } = fixture

  const tasks = await adapter.listTasks()
  expect(tasks.map((task) => task.id)).toContain(taskId)

  const workflow = (await adapter.readWorkflow(taskId, workflowId)) as {
    revision: number
    nodes: { id: string; typeKey: string }[]
  }
  expect(workflow.revision).toBe(1)
  expect(workflow.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: nodeId, typeKey: 'script.run' }),
    ]),
  )

  const applied = await adapter.apply(taskId, workflowId, 1, [
    {
      op: 'set_param_value',
      nodeId,
      path: 'input/script',
      value: 'console.log("v2")',
    },
  ])
  expect(applied.revision).toBe(2)

  const run = await adapter.run(taskId, workflowId)
  expect(run.status).toBe('completed')
  const state = run.nodeStates[nodeId]
  expect(state?.status).toBe('completed')
  expect((state?.output as { stdout: string }).stdout).toContain('v2')

  await expect(
    adapter.apply(taskId, workflowId, 1, [
      {
        op: 'set_param_value',
        nodeId,
        path: 'input/script',
        value: 'stale',
      },
    ]),
  ).rejects.toThrow()
}

describe('adapter conformance', () => {
  it('standalone kernel contract', async () => {
    await assertContract(await kernelFixture())
  })

  it('Harness host contract', async () => {
    await assertContract(await harnessFixture())
  })

  it('MCP server contract', async () => {
    await assertContract(await mcpFixture())
  })
})
