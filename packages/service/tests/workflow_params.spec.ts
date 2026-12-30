import { describe, expect, it } from 'vitest'
import {
  createNodeInstance,
  CapabilityRegistry,
  type NodeType,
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

const returnType: NodeType = {
  typeKey: 'flow.return',
  title: '返回',
  description: '返回流程输出。',
  version: 1,
  input: { allowAdditional: true, fields: [] },
  output: { fields: [] },
  properties: { fields: [] },
}

const okType: NodeType = {
  typeKey: 'test.ok',
  title: 'OK',
  description: 'Returns a value.',
  version: 1,
  input: { fields: [{ name: 'value', valueType: 'string' }] },
  output: { fields: [{ name: 'result', valueType: 'string' }] },
  properties: { fields: [] },
}

const workflowRunType: NodeType = {
  typeKey: 'workflow.run',
  title: '运行流程',
  description: 'Runs another workflow.',
  version: 1,
  input: { fields: [{ name: 'workflow', valueType: 'string' }] },
  output: { allowAdditional: true, fields: [] },
  properties: { fields: [] },
}

describe('workflow parameter updates', () => {
  it('stores workflow params and syncs flow.return input fields', async () => {
    const registry = new CapabilityRegistry()
    registry.register(returnType)
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
    })
    const task = await service.createTask({ id: 'task-wf-params', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const flowReturn = createNodeInstance(registry.require('flow.return'), {
      id: 'node-return',
    })
    const result = await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: flowReturn },
      {
        op: 'set_workflow_params',
        inputParams: [
          {
            id: 'wf-input-colCode',
            name: 'colCode',
            valueType: 'string',
            required: true,
            title: '业务分类代码',
            children: [],
          },
        ],
        outputParams: [
          {
            id: 'wf-output-result',
            name: 'result',
            valueType: 'string',
            children: [],
          },
        ],
      },
    ])
    expect(result.workflow.inputParams).toEqual([
      expect.objectContaining({
        name: 'colCode',
        type: 'string',
        required: true,
      }),
    ])
    expect(result.workflow.outputParams).toEqual([
      expect.objectContaining({ name: 'result', type: 'string' }),
    ])
    const returned = result.workflow.nodes.find(
      (node) => node.id === 'node-return',
    )
    expect(returned?.input.children.map((child) => child.name)).toEqual([
      'result',
    ])
  })

  it('returns declared workflow output params from a nested flow.return', async () => {
    const registry = new CapabilityRegistry()
    registry.register(returnType)
    registry.register(okType)
    registry.register(workflowRunType)
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
      executors: (node) => {
        if (node.typeKey === 'test.ok') {
          return {
            async execute({ input }) {
              return {
                result: (input as Record<string, unknown>).value ?? '',
              }
            },
          }
        }
        if (node.typeKey === 'flow.return') {
          return {
            async execute({ input }) {
              return {
                ...((input ?? {}) as Record<string, unknown>),
              }
            },
          }
        }
        return undefined
      },
    })
    const task = await service.createTask({ id: 'task-flow-out', name: 'task' })
    const parentWorkflowId = task.activeWorkflowId!
    const child = await service.createWorkflow(task.id, {
      id: 'wf-child-out',
      name: '子流程输出',
    })
    const source = createNodeInstance(registry.require('test.ok'), {
      id: 'node-a-source',
    })
    source.input.children[0]!.value = 'hello-output'
    const flowReturn = createNodeInstance(registry.require('flow.return'), {
      id: 'node-return-output',
    })
    flowReturn.input.children = [
      {
        id: 'node-return-output/result',
        name: 'result',
        valueType: 'string',
        ref: `$${source.id}/result`,
        children: [],
      },
    ]
    await service.applyWorkflow(task.id, child.workflowId, 0, [
      { op: 'add_node', node: source },
      { op: 'add_node', node: flowReturn },
      {
        op: 'set_workflow_params',
        outputParams: [
          {
            id: 'wf-child-out/outputParams/result',
            name: 'result',
            valueType: 'string',
            children: [],
          },
        ],
      },
    ])

    const parent = await service.getWorkflow(task.id, parentWorkflowId)
    const runNode = createNodeInstance(registry.require('workflow.run'), {
      id: 'node-call-child',
    })
    runNode.input.children[0]!.value = child.workflowId
    await service.applyWorkflow(task.id, parentWorkflowId, parent.revision, [
      { op: 'add_node', node: runNode },
    ])
    await service.startRun(task.id, parentWorkflowId, {
      runId: 'run-parent-out',
    })
    const deadline = Date.now() + 3000
    let run = await service.getRun('run-parent-out')
    while (run.status === 'running' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      run = await service.getRun('run-parent-out')
    }
    expect(run.nodeStates[runNode.id]?.error).toBeUndefined()
    expect(run.status).toBe('completed')
    expect(run.nodeStates[runNode.id]?.output).toMatchObject({
      result: 'hello-output',
    })
  })
  it('injects workflow input parameters into root and standalone node runs', async () => {
    const registry = new CapabilityRegistry()
    registry.register(returnType)
    registry.register(okType)
    registry.register(workflowRunType)
    const seen: unknown[] = []
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
      executors: (node) => {
        if (node.typeKey === 'test.ok') {
          return {
            async execute({ input }) {
              const value = (input as Record<string, unknown>).value
              seen.push(value)
              return { result: value }
            },
          }
        }
        if (node.typeKey === 'flow.return') {
          return { async execute({ input }) { return input ?? {} } }
        }
        return undefined
      },
    })
    const baseUrlParam = {
      id: 'wf-input-baseUrl',
      name: 'baseUrl',
      valueType: 'string',
      defaultValue: 'https://example.com',
      title: '基础地址',
      children: [],
    }
    const task = await service.createTask({ id: 'task-wf-param-run', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const textNode = createNodeInstance(registry.require('test.ok'), {
      id: 'node-text-baseurl',
    })
    textNode.input.children[0]!.ref = '$__vars/baseUrl'
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: textNode },
      {
        op: 'set_workflow_params',
        inputParams: [baseUrlParam],
      },
    ])

    const started = await service.startRun(task.id, workflowId, {
      runId: 'run-workflow-param-root',
    })
    const deadline = Date.now() + 3000
    let run = await service.getRun(started.runId)
    while (run.status === 'running' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      run = await service.getRun(started.runId)
    }
    expect(run.status).toBe('completed')
    expect(seen).toEqual(['https://example.com'])
    expect(run.nodeStates[textNode.id]?.output).toEqual({
      result: 'https://example.com',
    })

    // Fresh standalone node context also receives workflow input defaults.
    const task2 = await service.createTask({
      id: 'task-wf-param-node',
      name: 'task2',
    })
    const workflow2 = task2.activeWorkflowId!
    const node2 = createNodeInstance(registry.require('test.ok'), {
      id: 'node-text-baseurl-2',
    })
    node2.input.children[0]!.ref = '$__vars/baseUrl'
    await service.applyWorkflow(task2.id, workflow2, 0, [
      { op: 'add_node', node: node2 },
      { op: 'set_workflow_params', inputParams: [baseUrlParam] },
    ])
    seen.length = 0
    const standalone = await service.runNode(task2.id, workflow2, node2.id)
    expect(seen).toEqual(['https://example.com'])
    expect(standalone.nodeStates[node2.id]?.output).toEqual({
      result: 'https://example.com',
    })

    // Existing standalone context created before the parameter was added is
    // backfilled with the workflow parameter default.
    const task3 = await service.createTask({
      id: 'task-wf-param-existing',
      name: 'task3',
    })
    const workflow3 = task3.activeWorkflowId!
    const node3 = createNodeInstance(registry.require('test.ok'), {
      id: 'node-text-baseurl-3',
    })
    node3.input.children[0]!.value = 'before'
    await service.applyWorkflow(task3.id, workflow3, 0, [
      { op: 'add_node', node: node3 },
    ])
    seen.length = 0
    await service.runNode(task3.id, workflow3, node3.id)
    const current = await service.getWorkflow(task3.id, workflow3)
    await service.applyWorkflow(task3.id, workflow3, current.revision, [
      { op: 'set_workflow_params', inputParams: [baseUrlParam] },
      {
        op: 'set_param_ref',
        nodeId: node3.id,
        path: 'input/value',
        ref: '$__vars/baseUrl',
      },
    ])
    seen.length = 0
    const after = await service.runNode(task3.id, workflow3, node3.id)
    expect(seen).toEqual(['https://example.com'])
    expect(after.nodeStates[node3.id]?.output).toEqual({
      result: 'https://example.com',
    })
  })

})
