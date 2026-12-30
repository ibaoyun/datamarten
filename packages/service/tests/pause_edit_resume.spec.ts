import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type NodeType,
  type RunRecord,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService } from '../src/index.ts'

class MemoryStore implements TaskDocumentStore {
  readonly documents = new Map<string, string>()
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

const type: NodeType = {
  typeKey: 'test.echo',
  title: 'Echo',
  description: 'Echoes a value.',
  version: 1,
  input: { fields: [{ name: 'value', valueType: 'string', required: true }] },
  output: { fields: [{ name: 'result', valueType: 'string' }] },
  properties: { fields: [] },
}

async function waitForStatus(
  service: WorkflowService,
  runId: string,
  statuses: readonly string[],
): Promise<RunRecord> {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const run = await service.getRun(runId)
    if (statuses.includes(run.status)) return run
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`run ${runId} did not reach ${statuses.join('/')}`)
}

describe('editing paused runs', () => {
  it('uses edited node parameters when resuming a failed paused run', async () => {
    const registry = new CapabilityRegistry()
    registry.register(type)
    const calls: string[] = []
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
      idFactory: (() => {
        let sequence = 0
        return () => `id-${++sequence}`
      })(),
      executors: () => ({
        async execute({ input }) {
          const value = String((input as Record<string, unknown>).value ?? '')
          calls.push(value)
          if (value !== 'good') throw new Error('bad value')
          return { result: value }
        },
      }),
    })
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('test.echo')
    node.input.children[0]!.value = 'bad'
    await service.applyWorkflow('task-1', workflowId, 0, [
      { op: 'add_node', node },
    ])

    await service.startRun('task-1', workflowId, { runId: 'run-1' })
    const paused = await waitForStatus(service, 'run-1', [
      'paused',
      'failed',
      'completed',
    ])
    expect(paused.status).toBe('paused')
    expect(calls).toEqual(['bad'])

    const edited = await service.applyWorkflow('task-1', workflowId, 1, [
      {
        op: 'set_param_value',
        nodeId: node.id,
        path: 'input/value',
        value: 'good',
      },
    ])
    expect(edited.revision).toBe(2)
    expect(
      (await service.getWorkflow('task-1', workflowId)).nodes[0]!.input.children.find(
        (child) => child.name === 'value',
      )?.value,
    ).toBe('good')

    const completed = await service.resumeRun('run-1')
    expect(completed.status).toBe('completed')
    expect(calls).toEqual(['bad', 'good'])
    expect(completed.nodeStates[node.id]?.output).toEqual({ result: 'good' })
  })

  it('uses edited node parameters for later nodes while a run is running', async () => {
    const registry = new CapabilityRegistry()
    registry.register(type)
    const calls: Array<{ nodeId: string; value: string }> = []
    let releaseFirst: (() => void) | undefined
    let markStarted: (() => void) | undefined
    const firstStarted = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
      idFactory: (() => {
        let sequence = 0
        return () => `id-${++sequence}`
      })(),
      executors: () => ({
        async execute({ node, input }) {
          const value = String((input as Record<string, unknown>).value ?? '')
          calls.push({ nodeId: node.id, value })
          if (node.id === 'node-a') {
            markStarted?.()
            await gate
          }
          return { result: value }
        },
      }),
    })
    const task = await service.createTask({ id: 'task-running-edit', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const first = service.createNode('test.echo', 'node-a')
    first.input.children[0]!.value = 'first'
    const second = service.createNode('test.echo', 'node-b')
    second.input.children[0]!.value = 'old'
    await service.applyWorkflow('task-running-edit', workflowId, 0, [
      { op: 'add_node', node: first },
      { op: 'add_node', node: second },
    ])

    await service.startRun('task-running-edit', workflowId, {
      runId: 'run-running-edit',
    })
    await firstStarted
    await service.applyWorkflow('task-running-edit', workflowId, 1, [
      {
        op: 'set_param_value',
        nodeId: 'node-b',
        path: 'input/value',
        value: 'new',
      },
    ])
    releaseFirst?.()
    const completed = await waitForStatus(
      service,
      'run-running-edit',
      ['completed', 'failed', 'paused'],
    )
    expect(completed.status).toBe('completed')
    expect(calls).toEqual([
      { nodeId: 'node-a', value: 'first' },
      { nodeId: 'node-b', value: 'new' },
    ])
    expect(completed.nodeStates['node-b']?.output).toEqual({ result: 'new' })
  })
})
