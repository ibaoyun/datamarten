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

const sourceType: NodeType = {
  typeKey: 'test.source',
  title: 'Source',
  description: 'Source node.',
  version: 1,
  input: { fields: [] },
  output: {
    fields: [{ name: 'structured', valueType: 'object' }],
  },
  properties: { fields: [] },
}

const objectMakeType: NodeType = {
  typeKey: 'data.object_make',
  title: '构造对象',
  description: '构造对象。',
  version: 1,
  input: {
    fields: [{ name: 'values', valueType: 'object', title: '对象属性' }],
  },
  output: {
    allowAdditional: true,
    fields: [{ name: 'object', valueType: 'object', title: '构造结果' }],
  },
  properties: { fields: [] },
}

function setup() {
  const registry = new CapabilityRegistry()
  registry.register(sourceType)
  registry.register(objectMakeType)
  const store = new MemoryStore()
  const service = new WorkflowService({
    store,
    capabilities: registry,
  })
  return { registry, store, service }
}

describe('object_make reference migration', () => {
  it('converts stored literal references into child params on load', async () => {
    const { registry, store, service } = setup()
    const source = createNodeInstance(registry.require('test.source'), {
      id: 'node-llm',
    })
    const make = createNodeInstance(registry.require('data.object_make'), {
      id: 'node-make',
    })
    const values = make.input.children.find(
      (child) => child.name === 'values',
    )!
    values.value = {
      公告标题: '$node-llm/structured/公告标题',
      来源: '采购网',
      详情: { 地址: '$node-llm/structured/url' },
      价格: '$100',
    }
    store.documents.set(
      'task-object-refs',
      JSON.stringify({
        kind: 'datamarten.task',
        formatVersion: 1,
        payload: {
          id: 'task-object-refs',
          name: 'refs',
          schemaVersion: 4,
          workflows: [
            {
              id: 'wf-main',
              name: '主流程',
              schemaVersion: 1,
              nodes: {
                'node-llm': source,
                'node-make': make,
              },
              connections: {},
            },
          ],
          activeWorkflowId: 'wf-main',
        },
        workflowRevisions: { 'wf-main': 0 },
      }),
    )

    const workflow = await service.getWorkflow('task-object-refs', 'wf-main')
    const node = workflow.nodes.find((item) => item.id === 'node-make')!
    const migrated = node.input.children.find(
      (child) => child.name === 'values',
    )!
    expect(migrated.value).toBeUndefined()
    expect(migrated.children.map((child) => child.name)).toEqual([
      '公告标题',
      '来源',
      '详情',
      '价格',
    ])
    expect(migrated.children[0]).toMatchObject({
      ref: '$node-llm/structured/公告标题',
      editor: 'value-input',
    })
    expect(migrated.children[1]?.value).toBe('采购网')
    expect(migrated.children[2]?.children[0]?.ref).toBe(
      '$node-llm/structured/url',
    )
    expect(migrated.children[3]?.ref).toBeUndefined()
    expect(migrated.children[3]?.value).toBe('$100')

    const saved = JSON.parse(store.documents.get('task-object-refs')!) as {
      payload: {
        workflows: Array<{
          nodes: Record<
            string,
            {
              input: {
                children: Array<{
                  name: string
                  value?: unknown
                  children: Array<{ ref?: string }>
                }>
              }
            }
          >
        }>
      }
    }
    const savedValues = saved.payload.workflows[0]!.nodes['node-make']!.input
      .children.find((child) => child.name === 'values')!
    expect(savedValues.value).toBeUndefined()
    expect(savedValues.children[0]?.ref).toBe(
      '$node-llm/structured/公告标题',
    )
  })

  it('repairs ParamNode metadata pasted into object_make values on load', async () => {
    const { registry, store, service } = setup()
    const make = createNodeInstance(registry.require('data.object_make'), {
      id: 'node-make',
    })
    const values = make.input.children.find(
      (child) => child.name === 'values',
    )!
    values.children = [
      {
        id: 'values-type',
        name: 'type',
        valueType: 'object',
        value: 'object',
        editor: 'value-input',
        children: [],
      },
      {
        id: 'values-title',
        name: 'title',
        valueType: 'object',
        value: '对象属性',
        editor: 'value-input',
        children: [],
      },
      {
        id: 'values-description',
        name: 'description',
        valueType: 'object',
        value: '逐行填写属性名和属性值',
        editor: 'value-input',
        children: [],
      },
      {
        id: 'values-editor',
        name: 'editor',
        valueType: 'object',
        value: 'key-value-typed',
        editor: 'value-input',
        children: [],
      },
      {
        id: 'values-children',
        name: 'children',
        valueType: 'array',
        editor: 'value-input',
        children: [
          {
            id: 'values-children-0',
            name: '[0]',
            valueType: 'object',
            editor: 'value-input',
            children: [
              {
                id: 'values-children-0-name',
                name: 'name',
                valueType: 'object',
                value: '公告ID',
                editor: 'value-input',
                children: [],
              },
              {
                id: 'values-children-0-ref',
                name: 'ref',
                valueType: 'object',
                ref: '$node-source/structured/id',
                editor: 'value-input',
                children: [],
              },
            ],
          },
          {
            id: 'values-children-1',
            name: '[1]',
            valueType: 'object',
            editor: 'value-input',
            children: [
              {
                id: 'values-children-1-name',
                name: 'name',
                valueType: 'object',
                value: '公告标题',
                editor: 'value-input',
                children: [],
              },
              {
                id: 'values-children-1-value',
                name: 'value',
                valueType: 'object',
                value: '固定标题',
                editor: 'value-input',
                children: [],
              },
            ],
          },
        ],
      },
    ]
    store.documents.set(
      'task-corrupt-values',
      JSON.stringify({
        kind: 'datamarten.task',
        formatVersion: 1,
        payload: {
          id: 'task-corrupt-values',
          name: 'corrupt',
          schemaVersion: 4,
          workflows: [
            {
              id: 'wf-main',
              name: '主流程',
              schemaVersion: 1,
              nodes: { 'node-make': make },
              connections: {},
            },
          ],
          activeWorkflowId: 'wf-main',
        },
        workflowRevisions: { 'wf-main': 0 },
      }),
    )

    const workflow = await service.getWorkflow(
      'task-corrupt-values',
      'wf-main',
    )
    const migrated = workflow.nodes
      .find((node) => node.id === 'node-make')!
      .input.children.find((child) => child.name === 'values')!
    expect(migrated.children.map((child) => child.name)).toEqual([
      '公告ID',
      '公告标题',
    ])
    expect(migrated.children[0]).toMatchObject({
      ref: '$node-source/structured/id',
      type: 'object',
      editor: 'value-input',
    })
    expect(migrated.children[1]).toMatchObject({
      value: '固定标题',
      type: 'object',
      editor: 'value-input',
    })
    expect(
      migrated.children.some((child) =>
        ['type', 'title', 'description', 'editor', 'children'].includes(
          child.name,
        ),
      ),
    ).toBe(false)
    const saved = JSON.parse(
      store.documents.get('task-corrupt-values')!,
    ) as {
      payload: {
        workflows: Array<{
          nodes: Record<
            string,
            {
              input: {
                children: Array<{
                  name: string
                  children: Array<{ name: string; ref?: string; value?: unknown }>
                }>
              }
            }
          >
        }>
      }
    }
    const savedValues = saved.payload.workflows[0]!.nodes['node-make']!.input
      .children.find((child) => child.name === 'values')!
    expect(savedValues.children.map((child) => child.name)).toEqual([
      '公告ID',
      '公告标题',
    ])
  })

  it('normalizes key-value references when applying edits', async () => {
    const { registry, service } = setup()
    const task = await service.createTask({ id: 'task-apply', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const source = createNodeInstance(registry.require('test.source'), {
      id: 'node-llm',
    })
    const make = createNodeInstance(registry.require('data.object_make'), {
      id: 'node-make',
    })
    const result = await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: source },
      { op: 'add_node', node: make },
      {
        op: 'set_param_value',
        nodeId: 'node-make',
        path: 'input/values',
        value: {
          公告标题: '$node-llm/structured/公告标题',
          来源: '采购网',
        },
      },
    ])
    const node = result.workflow.nodes.find((item) => item.id === 'node-make')!
    const values = node.input.children.find(
      (child) => child.name === 'values',
    )!
    expect(values.value).toBeUndefined()
    expect(values.children[0]).toMatchObject({
      name: '公告标题',
      ref: '$node-llm/structured/公告标题',
    })
    expect(values.children[1]).toMatchObject({
      name: '来源',
      value: '采购网',
    })
  })
})
