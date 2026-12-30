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

const tableWriteType: NodeType = {
  typeKey: 'data.table_write',
  title: '写入数据表',
  description: '写入数据表。',
  version: 1,
  input: {
    fields: [
      { name: 'table', valueType: 'string', required: true },
      { name: 'rows', valueType: 'array', required: true },
      { name: 'keyFields', valueType: 'array' },
    ],
  },
  output: { fields: [{ name: 'written', valueType: 'integer' }] },
  properties: { fields: [] },
}

function setup() {
  const registry = new CapabilityRegistry()
  registry.register(sourceType)
  registry.register(tableWriteType)
  const store = new MemoryStore()
  const service = new WorkflowService({
    store,
    capabilities: registry,
  })
  return { registry, store, service }
}

describe('table_write row migration', () => {
  it('converts stored rows value arrays into row child params on load', async () => {
    const { registry, store, service } = setup()
    const source = createNodeInstance(registry.require('test.source'), {
      id: 'node-llm',
    })
    const write = createNodeInstance(registry.require('data.table_write'), {
      id: 'node-write',
    })
    const table = write.input.children.find(
      (child) => child.name === 'table',
    )!
    table.value = 'tbl_notices'
    const rows = write.input.children.find((child) => child.name === 'rows')!
    rows.value = [
      {
        公告标题: '$node-llm/structured/公告标题',
        数量: 3,
        嵌套: { 链接: '$node-llm/structured/url' },
      },
    ]
    store.documents.set(
      'task-table-rows',
      JSON.stringify({
        kind: 'datamarten.task',
        formatVersion: 1,
        payload: {
          id: 'task-table-rows',
          name: 'rows',
          schemaVersion: 4,
          workflows: [
            {
              id: 'wf-main',
              name: '主流程',
              schemaVersion: 1,
              nodes: {
                'node-llm': source,
                'node-write': write,
              },
              connections: {},
            },
          ],
          activeWorkflowId: 'wf-main',
        },
        workflowRevisions: { 'wf-main': 0 },
      }),
    )

    const workflow = await service.getWorkflow('task-table-rows', 'wf-main')
    const node = workflow.nodes.find((item) => item.id === 'node-write')!
    const migrated = node.input.children.find(
      (child) => child.name === 'rows',
    )!
    expect(migrated.value).toBeUndefined()
    expect(migrated.editor).toBe('table-rows')
    expect(migrated.children).toHaveLength(1)
    expect(migrated.children[0]).toMatchObject({
      name: '[0]',
      type: 'object',
    })
    expect(migrated.children[0]!.children[0]).toMatchObject({
      name: '公告标题',
      ref: '$node-llm/structured/公告标题',
      editor: 'value-input',
    })
    expect(migrated.children[0]!.children[1]).toMatchObject({
      name: '数量',
      value: 3,
      type: 'integer',
    })
    expect(
      migrated.children[0]!.children[2]!.children[0],
    ).toMatchObject({
      name: '链接',
      ref: '$node-llm/structured/url',
    })

    const saved = JSON.parse(store.documents.get('task-table-rows')!) as {
      payload: {
        workflows: Array<{
          nodes: Record<
            string,
            {
              input: {
                children: Array<{
                  name: string
                  value?: unknown
                  children: unknown[]
                }>
              }
            }
          >
        }>
      }
    }
    const savedRows = saved.payload.workflows[0]!.nodes['node-write']!.input
      .children.find((child) => child.name === 'rows')!
    expect(savedRows.value).toBeUndefined()
    expect(savedRows.children).toHaveLength(1)
  })

  it('normalizes rows arrays when applying edits', async () => {
    const { registry, service } = setup()
    const task = await service.createTask({ id: 'task-rows-apply', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const source = createNodeInstance(registry.require('test.source'), {
      id: 'node-llm',
    })
    const write = createNodeInstance(registry.require('data.table_write'), {
      id: 'node-write',
    })
    const result = await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: source },
      { op: 'add_node', node: write },
      {
        op: 'set_param_value',
        nodeId: 'node-write',
        path: 'input/table',
        value: 'tbl_notices',
      },
      {
        op: 'set_param_value',
        nodeId: 'node-write',
        path: 'input/rows',
        value: [{ 公告标题: '$node-llm/structured/公告标题' }],
      },
    ])
    const node = result.workflow.nodes.find((item) => item.id === 'node-write')!
    const rows = node.input.children.find((child) => child.name === 'rows')!
    expect(rows.value).toBeUndefined()
    expect(rows.children[0]!.children[0]).toMatchObject({
      name: '公告标题',
      ref: '$node-llm/structured/公告标题',
    })
  })
})
