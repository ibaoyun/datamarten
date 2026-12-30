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

const scriptType: NodeType = {
  typeKey: 'script.run',
  title: '执行脚本',
  description: '执行脚本。',
  version: 1,
  input: {
    fields: [
      { name: 'script', valueType: 'string' },
      {
        name: 'args',
        valueType: 'object',
        editor: 'key-value-typed',
      },
    ],
  },
  output: { allowAdditional: true, fields: [] },
  properties: { fields: [] },
}

const apiMethodType: NodeType = {
  typeKey: 'api.method',
  title: 'WebAPI 方法调用',
  description: '调用 WebAPI 方法。',
  version: 1,
  input: { allowAdditional: true, fields: [{ name: 'method', valueType: 'string' }] },
  output: {
    allowAdditional: true,
    fields: [
      {
        name: 'response',
        valueType: 'object',
        children: [
          { name: 'status', valueType: 'integer' },
          { name: 'ok', valueType: 'boolean' },
          { name: 'body', valueType: 'string' },
          { name: 'headers', valueType: 'object' },
        ],
      },
    ],
  },
  properties: { fields: [] },
}

function setup() {
  const registry = new CapabilityRegistry()
  registry.register(scriptType)
  registry.register(apiMethodType)
  const store = new MemoryStore()
  const service = new WorkflowService({
    store,
    capabilities: registry,
  })
  return { registry, store, service }
}

describe('script args migration', () => {
  it('unwraps a ParamNode tree accidentally stored as script args', async () => {
    const { registry, store, service } = setup()
    const script = createNodeInstance(registry.require('script.run'), {
      id: 'node-page-limit',
    })
    const args = script.input.children.find((child) => child.name === 'args')!
    args.children = [
      {
        id: 'args-maxPage',
        name: 'maxPage',
        valueType: 'number',
        title: '最大页数',
        children: [],
      },
      {
        id: 'args-totalPages',
        name: 'totalPages',
        valueType: 'number',
        title: '公告总页数',
        children: [],
      },
      {
        id: 'args-name',
        name: 'name',
        valueType: 'object',
        value: 'args',
        children: [],
      },
      {
        id: 'args-type',
        name: 'type',
        valueType: 'object',
        value: 'object',
        children: [],
      },
      {
        id: 'args-children',
        name: 'children',
        valueType: 'array',
        children: [
          {
            id: 'args-children.0',
            name: '[0]',
            valueType: 'object',
            children: [
              {
                id: 'args-children.0.0',
                name: 'name',
                valueType: 'object',
                value: 'maxPage',
                children: [],
              },
              {
                id: 'args-children.0.1',
                name: 'ref',
                valueType: 'object',
                ref: '$__vars/maxPage',
                children: [],
              },
            ],
          },
          {
            id: 'args-children.1',
            name: '[1]',
            valueType: 'object',
            children: [
              {
                id: 'args-children.1.0',
                name: 'name',
                valueType: 'object',
                value: 'totalPages',
                children: [],
              },
              {
                id: 'args-children.1.1',
                name: 'ref',
                valueType: 'object',
                ref: '$node-query/data/total_pages',
                children: [],
              },
            ],
          },
        ],
      },
    ]
    script.output.children.push({
      id: 'node-page-limit-output-json',
      name: 'json',
      valueType: 'object',
      title: 'JSON 结果',
      children: [],
    })
    store.documents.set(
      'task-script-args',
      JSON.stringify({
        kind: 'datamarten.task',
        formatVersion: 1,
        payload: {
          id: 'task-script-args',
          name: 'script-args',
          schemaVersion: 4,
          workflows: [
            {
              id: 'wf-main',
              name: '主流程',
              schemaVersion: 1,
              nodes: { 'node-page-limit': script },
              connections: {},
            },
          ],
          activeWorkflowId: 'wf-main',
        },
        workflowRevisions: { 'wf-main': 0 },
      }),
    )

    const workflow = await service.getWorkflow('task-script-args', 'wf-main')
    const node = workflow.nodes.find((item) => item.id === 'node-page-limit')!
    const migrated = node.input.children.find(
      (child) => child.name === 'args',
    )!
    expect(migrated.children.map((child) => child.name)).toEqual([
      'maxPage',
      'totalPages',
    ])
    expect(migrated.children[0]).toMatchObject({
      type: 'number',
      title: '最大页数',
      ref: '$__vars/maxPage',
    })
    expect(migrated.children[1]).toMatchObject({
      type: 'number',
      title: '公告总页数',
      ref: '$node-query/data/total_pages',
    })
    expect(node.output.children.map((child) => child.name)).toContain('data')
    expect(node.output.children.some((child) => child.name === 'json')).toBe(
      false,
    )

    const saved = JSON.parse(store.documents.get('task-script-args')!) as {
      payload: {
        workflows: Array<{
          nodes: Record<
            string,
            {
              input: {
                children: Array<{
                  name: string
                  children: Array<{ name: string; ref?: string }>
                }>
              }
            }
          >
        }>
      }
    }
    const savedArgs = saved.payload.workflows[0]!.nodes['node-page-limit']!
      .input.children.find((child) => child.name === 'args')!
    expect(savedArgs.children.map((child) => child.name)).toEqual([
      'maxPage',
      'totalPages',
    ])
    expect(savedArgs.children[0]?.ref).toBe('$__vars/maxPage')
  })

  it('removes the obsolete response.data child from api.method outputs', async () => {
    const { registry, store, service } = setup()
    const node = createNodeInstance(registry.require('api.method'), {
      id: 'node-api',
    })
    const response = node.output.children.find(
      (child) => child.name === 'response',
    )!
    response.children.push({
      id: 'node-api/output/response/data',
      name: 'data',
      valueType: 'object',
      title: '解析后的响应数据',
      children: [],
    })
    store.documents.set(
      'task-api-output',
      JSON.stringify({
        kind: 'datamarten.task',
        formatVersion: 1,
        payload: {
          id: 'task-api-output',
          name: 'api-output',
          schemaVersion: 4,
          workflows: [
            {
              id: 'wf-main',
              name: '主流程',
              schemaVersion: 1,
              nodes: { 'node-api': node },
              connections: {},
            },
          ],
          activeWorkflowId: 'wf-main',
        },
        workflowRevisions: { 'wf-main': 0 },
      }),
    )
    const workflow = await service.getWorkflow('task-api-output', 'wf-main')
    const migrated = workflow.nodes.find((item) => item.id === 'node-api')!
    const migratedResponse = migrated.output.children.find(
      (child) => child.name === 'response',
    )!
    expect(migratedResponse.children.map((child) => child.name)).toEqual([
      'status',
      'ok',
      'body',
      'headers',
    ])
  })
})
