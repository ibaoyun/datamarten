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

const okType: NodeType = {
  typeKey: 'test.ok',
  title: 'OK',
  description: 'Returns ok.',
  version: 1,
  input: { fields: [] },
  output: { fields: [{ name: 'value', valueType: 'string' }] },
  properties: { fields: [] },
}

const workflowRunType: NodeType = {
  typeKey: 'workflow.run',
  title: '运行流程',
  description: 'Runs another workflow.',
  version: 1,
  input: { fields: [{ name: 'workflow', valueType: 'string' }] },
  output: { fields: [] },
  properties: { fields: [] },
}

async function waitFor<T>(
  check: () => Promise<T | undefined>,
  label: string,
): Promise<T> {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const value = await check()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`timed out waiting for ${label}`)
}

describe('nested run task list path', () => {
  it('reports the complete nested node path in events and task summaries', async () => {
    let entered!: () => void
    let release!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const registry = new CapabilityRegistry()
    registry.register(okType)
    registry.register(workflowRunType)
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
      executors: (node) => {
        if (node.typeKey === 'workflow.run') {
          return {
            async execute(context) {
              const input = context.input as { workflow?: string; variables?: Record<string, unknown> }
              const workflow = input.workflow ?? ''
              return {
                __nested: workflow,
              }
            },
          }
        }
        if (node.typeKey !== 'test.ok') return undefined
        return {
          async execute() {
            entered()
            await gate
            return { value: 'ok' }
          },
        }
      },
    })
    // Use a real workflow.run executor through the service's nested resolver by
    // registering workflow.run normally; the custom executor above is not used
    // for workflow.run because the service intercepts that typeKey.
    const task = await service.createTask({
      id: 'task-1',
      name: '任务',
      workflowName: '主流程',
    })
    const parentWorkflowId = task.activeWorkflowId!
    const target = await service.createWorkflow(task.id, {
      id: 'wf-target',
      name: '目标流程',
    })
    const nestedNode = service.createNode('test.ok')
    nestedNode.name = '子节点'
    await service.applyWorkflow(task.id, target.workflowId, 0, [
      { op: 'add_node', node: nestedNode },
    ])
    const parent = await service.getWorkflow(task.id, parentWorkflowId)
    const runNode = service.createNode('workflow.run')
    runNode.name = '调用子流程'
    runNode.input.children.find((child) => child.name === 'workflow')!.value =
      target.workflowId
    await service.applyWorkflow(task.id, parentWorkflowId, parent.revision, [
      { op: 'add_node', node: runNode },
    ])

    const events: Array<Record<string, unknown>> = []
    service.events.subscribe(0, (event) => {
      if (event.type === 'run.node.changed') {
        events.push(event.payload as Record<string, unknown>)
      }
    })
    await service.startRun(task.id, parentWorkflowId, { runId: 'run-parent' })
    await enteredPromise
    const nestedEvent = await waitFor(async () => {
      const payload = events.find(
        (item) => item['nodeId'] === nestedNode.id && item['status'] === 'running',
      )
      return payload
    }, 'nested running event')
    expect(nestedEvent['rootRunId']).toBe('run-parent')
    expect(nestedEvent['path']).toEqual([
      '主流程',
      '调用子流程',
      '目标流程',
      '子节点',
    ])

    const taskView = await service.getTask(task.id)
    expect(taskView.lastRunPath).toBe('主流程 / 调用子流程 / 目标流程 / 子节点')
    expect(taskView.lastRunWorkflowName).toBe('目标流程')
    expect(taskView.lastRunNodeId).toBe(nestedNode.id)
    expect(taskView.lastRunNodeName).toBe('子节点')

    release()
    const completed: RunRecord = await waitFor(async () => {
      const run = await service.getRun('run-parent')
      return run.status === 'running' ? undefined : run
    }, 'parent completion')
    expect(completed.status).toBe('completed')
  })
})
