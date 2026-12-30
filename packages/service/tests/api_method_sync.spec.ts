import { describe, expect, it } from 'vitest'
import { CapabilityRegistry, type TaskDocumentStore, type WebApiMethod } from '@datamarten/core'
import { WorkflowService } from '../src/index.ts'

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
  types.register({
    typeKey: 'api.method',
    title: 'WebAPI 方法调用',
    description: 'test capability',
    version: 1,
    category: 'network',
    tags: ['webapi'],
    input: {
      allowAdditional: true,
      fields: [
        {
          name: 'method',
          valueType: 'string',
          required: true,
          title: '接口方法',
        },
        {
          name: 'timeoutSeconds',
          valueType: 'integer',
          title: '超时（秒）',
          defaultValue: 30,
        },
      ],
    },
    output: {
      allowAdditional: true,
      fields: [
        {
          name: 'response',
          valueType: 'object',
          title: 'HTTP 响应',
          children: [
            { name: 'status', valueType: 'integer', title: '状态码' },
            { name: 'ok', valueType: 'boolean', title: '是否成功' },
            { name: 'body', valueType: 'string', title: '响应原文' },
            { name: 'headers', valueType: 'object', title: '响应头' },
          ],
        },
      ],
    },
    properties: { fields: [] },
  })
  return types
}

function method(inputDefault: string): WebApiMethod {
  return {
    id: 'method-1',
    providerId: 'provider-1',
    name: 'search',
    httpMethod: 'GET',
    path: '/items',
    contentType: 'application/json',
    inputParams: [
      {
        id: 'header-param',
        name: 'X-Api-Key',
        title: 'API Key',
        valueType: 'string',
        location: 'header',
        defaultValue: inputDefault,
        children: [],
      },
    ],
    outputParams: [
      { id: 'output-data', name: 'data', valueType: 'object', children: [] },
    ],
  }
}

async function setup() {
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities: registry(),
  })
  const task = await service.createTask({
    id: 'task-1',
    name: 'api method sync',
  })
  const workflowId = task.activeWorkflowId!
  const node = service.createNode('api.method')
  node.input.children = [
    {
      id: `${node.id}/input/method`,
      name: 'method',
      valueType: 'string',
      value: 'method-1',
      required: true,
      children: [],
    },
    {
      id: `${node.id}/input/timeoutSeconds`,
      name: 'timeoutSeconds',
      valueType: 'integer',
      value: 30,
      children: [],
    },
    {
      id: `${node.id}/input/headers/X-Api-Key`,
      name: 'X-Api-Key',
      valueType: 'string',
      value: 'old-key',
      children: [],
    },
  ]
  await service.applyWorkflow(task.id, workflowId, 0, [
    { op: 'add_node', node },
  ])
  return { service, taskId: task.id, workflowId, nodeId: node.id }
}

function child(
  param: { children: Array<{ name: string }> },
  name: string,
) {
  return param.children.find((item) => item.name === name) as
    | {
        name: string
        value?: unknown
        defaultValue?: unknown
        title?: string
      }
    | undefined
}

describe('api.method node synchronization', () => {
  it('updates inherited default header values and output parameters', async () => {
    const { service, taskId, workflowId, nodeId } = await setup()
    const changed = await service.syncApiMethodNodes(
      'method-1',
      method('old-key'),
      method('new-key'),
    )
    expect(changed).toBe(1)
    const workflow = await service.getWorkflow(taskId, workflowId)
    expect(workflow.revision).toBe(2)
    const node = workflow.nodes.find((item) => item.id === nodeId)!
    expect(child(node.input, 'X-Api-Key')?.value).toBe('new-key')
    expect(child(node.input, 'X-Api-Key')?.defaultValue).toBe('new-key')
    expect(child(node.input, 'X-Api-Key')?.title).toBe('API Key')
    expect(child(node.output, 'data')).toBeDefined()
    expect(child(node.output, 'response')).toBeDefined()
  })

  it('preserves customized node values and references', async () => {
    const { service, taskId, workflowId, nodeId } = await setup()
    await service.applyWorkflow(taskId, workflowId, 1, [
      {
        op: 'set_param_value',
        nodeId,
        path: 'input/X-Api-Key',
        value: 'custom-key',
      },
    ])
    await service.syncApiMethodNodes(
      'method-1',
      method('old-key'),
      method('new-key'),
    )
    const workflow = await service.getWorkflow(taskId, workflowId)
    const node = workflow.nodes.find((item) => item.id === nodeId)!
    expect(child(node.input, 'X-Api-Key')?.value).toBe('custom-key')
    expect(child(node.input, 'X-Api-Key')?.defaultValue).toBe('new-key')
  })

  it('does not touch tasks that do not reference the method', async () => {
    const { service, taskId, workflowId } = await setup()
    const before = await service.getWorkflow(taskId, workflowId)
    const changed = await service.syncApiMethodNodes(
      'other-method',
      method('old-key'),
      method('new-key'),
    )
    expect(changed).toBe(0)
    const after = await service.getWorkflow(taskId, workflowId)
    expect(after.revision).toBe(before.revision)
  })
})
