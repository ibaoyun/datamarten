import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createDataMartenMcpServer,
  createMcpService,
} from '../src/index.ts'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function payload(result: unknown): any {
  const content = (result as { content: { type: string; text?: string }[] })
    .content
  const text = content.find((item) => item.type === 'text')?.text
  return JSON.parse(text ?? 'null')
}

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-mcp-task-'))
  const { service } = createMcpService({ dataDir })
  const task = await service.createTask({ name: 'MCP Task', title: '测试任务' })
  const workflowId = task.activeWorkflowId!
  const server = createDataMartenMcpServer({ service })
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'datamarten-task-test', version: '1.0.0' })
  await client.connect(clientTransport)
  cleanups.push(async () => {
    await client.close()
    await server.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  return { client, service, taskId: task.id, workflowId }
}

async function addWait(
  service: ReturnType<typeof createMcpService>['service'],
  taskId: string,
  workflowId: string,
  nodeId: string,
  delayMs: number,
  expectedRevision: number,
) {
  const wait = service.createNode('flow.wait', nodeId)
  wait.input.children.find((child) => child.name === 'delayMs')!.value = delayMs
  return service.applyWorkflow(taskId, workflowId, expectedRevision, [
    { op: 'add_node', node: wait },
  ])
}

describe('DataMarten MCP task tools', () => {
  it('lists, runs, reports status, and returns task output params', async () => {
    const { client, service, taskId, workflowId } = await setup()
    await service.updateTask(taskId, {
      inputParams: [
        { id: 'param-x', name: 'x', valueType: 'string', children: [], value: 'saved' },
      ],
      outputParams: [
        { id: 'param-result', name: 'result', valueType: 'string', children: [] },
      ],
    })
    const wait = service.createNode('flow.wait', 'node-a-wait')
    wait.input.children.find((child) => child.name === 'delayMs')!.value = 1
    const output = service.createNode('flow.output', 'node-b-output')
    output.input.children = [
      {
        id: 'out-result',
        name: 'result',
        valueType: 'string',
        children: [],
        value: 'hello',
      },
    ]
    await service.applyWorkflow(taskId, workflowId, 0, [
      { op: 'add_node', node: wait },
      { op: 'add_node', node: output },
    ])

    const listed = payload(
      await client.callTool({ name: 'task_list', arguments: { query: 'MCP' } }),
    )
    expect(listed.tasks).toHaveLength(1)
    expect(listed.tasks[0]).toMatchObject({
      id: taskId,
      name: 'MCP Task',
      title: '测试任务',
      outputParams: ['result'],
      canRun: true,
    })

    const started = payload(
      await client.callTool({
        name: 'task_run',
        arguments: {
          task: 'MCP Task',
          params: { x: 'runtime' },
          wait: true,
          waitMs: 5000,
        },
      }),
    )
    expect(started.run.status).toBe('completed')
    expect(started.taskId).toBe(taskId)
    const afterRun = await service.getTask(taskId)
    expect(
      afterRun.inputParams?.find((param) => param.name === 'x')?.value,
    ).toBe('saved')

    const status = payload(
      await client.callTool({
        name: 'task_status',
        arguments: { task: '测试任务' },
      }),
    )
    expect(status.task.status).toBe('completed')
    expect(status.task.canRun).toBe(true)
    expect(status.task.lastNode).toMatchObject({
      nodeId: 'node-b-output',
      status: 'completed',
    })
    expect(status.run.status).toBe('completed')

    const result = payload(
      await client.callTool({
        name: 'task_result',
        arguments: { task: taskId },
      }),
    )
    expect(result).toMatchObject({
      taskId,
      taskName: 'MCP Task',
      outputParams: ['result'],
      status: 'completed',
      found: true,
      output: { result: 'hello' },
    })

    const partitions = payload(
      await client.callTool({ name: 'partition_list', arguments: {} }),
    )
    expect(partitions.partitions[0]).toMatchObject({
      id: 'default',
      taskCount: 1,
    })
  })

  it('pauses a running task and continues it to completion', async () => {
    const { client, service, taskId, workflowId } = await setup()
    let revision = await addWait(
      service,
      taskId,
      workflowId,
      'node-1-wait',
      300,
      0,
    )
    revision = await addWait(
      service,
      taskId,
      workflowId,
      'node-2-wait',
      200,
      revision.revision,
    )
    expect(revision.revision).toBeGreaterThan(0)

    const started = payload(
      await client.callTool({
        name: 'task_run',
        arguments: { task: 'MCP Task' },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    const pauseResult = payload(
      await client.callTool({
        name: 'task_pause',
        arguments: { task: 'MCP Task' },
      }),
    )
    expect(pauseResult.pauseRequested).toBe(true)
    if (pauseResult.status !== 'paused') {
      const deadline = Date.now() + 2000
      let status = pauseResult.status
      while (Date.now() < deadline && status !== 'paused') {
        await new Promise((resolve) => setTimeout(resolve, 20))
        const current = payload(
          await client.callTool({
            name: 'task_pause',
            arguments: { task: 'MCP Task' },
          }),
        )
        status = current.status
      }
      expect(status).toBe('paused')
    }

    const continued = payload(
      await client.callTool({
        name: 'task_continue',
        arguments: { task: 'MCP Task' },
      }),
    )
    expect(continued.continued).toBe(true)
    expect(continued.status).toBe('completed')
    expect(continued.runId).toBe(started.runId)
  })

  it('stops a running task and reports idle stops idempotently', async () => {
    const { client, service, taskId, workflowId } = await setup()
    await addWait(
      service,
      taskId,
      workflowId,
      'node-long-wait',
      1000,
      0,
    )
    await client.callTool({
      name: 'task_run',
      arguments: { task: 'MCP Task' },
    })
    await new Promise((resolve) => setTimeout(resolve, 25))
    const stopped = payload(
      await client.callTool({
        name: 'task_stop',
        arguments: { task: 'MCP Task' },
      }),
    )
    expect(stopped.stopped).toBe(true)
    expect(stopped.status).toBe('stopped')

    const again = payload(
      await client.callTool({
        name: 'task_stop',
        arguments: { task: 'MCP Task' },
      }),
    )
    expect(again.stopped).toBe(false)
  })
})
