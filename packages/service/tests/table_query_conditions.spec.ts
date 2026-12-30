import { describe, expect, it } from 'vitest'
import {
  createNodeInstance,
  CapabilityRegistry,
  recordParamSource,
  resolveParamTree,
  type NodeType,
  type ParamNode,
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

const queryType: NodeType = {
  typeKey: 'data.table_query',
  title: '查询数据表',
  description: '查询数据表。',
  version: 1,
  input: {
    fields: [
      { name: 'table', valueType: 'string', required: true },
      { name: 'conditions', valueType: 'array', editor: 'table-conditions' },
      { name: 'logic', valueType: 'string' },
      { name: 'limit', valueType: 'integer' },
      { name: 'offset', valueType: 'integer' },
    ],
  },
  output: { fields: [{ name: 'count', valueType: 'integer' }] },
  properties: { fields: [] },
}

describe('table_query conditions migration', () => {
  it('converts stored condition objects into children with resolved references', async () => {
    const registry = new CapabilityRegistry()
    registry.register(sourceType)
    registry.register(queryType)
    const store = new MemoryStore()
    const service = new WorkflowService({ store, capabilities: registry })
    const source = createNodeInstance(registry.require('test.source'), {
      id: 'node-llm',
    })
    const query = createNodeInstance(registry.require('data.table_query'), {
      id: 'node-query',
    })
    query.input.children.find((child) => child.name === 'table')!.value =
      'tbl_collected'
    const conditions = query.input.children.find(
      (child) => child.name === 'conditions',
    )!
    conditions.value = [
      {
        field: '公告ID',
        operator: 'equals',
        value: '$node-llm/structured/公告ID',
      },
    ]
    store.documents.set(
      'task-query-conditions',
      JSON.stringify({
        kind: 'datamarten.task',
        formatVersion: 1,
        payload: {
          id: 'task-query-conditions',
          name: 'query-conditions',
          schemaVersion: 4,
          workflows: [
            {
              id: 'wf-main',
              name: '主流程',
              schemaVersion: 1,
              nodes: { 'node-llm': source, 'node-query': query },
              connections: {},
            },
          ],
          activeWorkflowId: 'wf-main',
        },
        workflowRevisions: { 'wf-main': 0 },
      }),
    )

    await service.getWorkflow('task-query-conditions', 'wf-main')
    const saved = JSON.parse(store.documents.get('task-query-conditions')!) as {
      payload: {
        workflows: Array<{
          nodes: Record<string, { input: ParamNode }>
        }>
      }
    }
    const migrated = saved.payload.workflows[0]!.nodes['node-query']!.input
    const conditionsParam = migrated.children.find(
      (child) => child.name === 'conditions',
    )!
    expect(conditionsParam.value).toBeUndefined()
    expect(conditionsParam.children).toHaveLength(1)
    expect(conditionsParam.children[0]!.children).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'field', value: '公告ID' }),
        expect.objectContaining({ name: 'operator', value: 'equals' }),
        expect.objectContaining({
          name: 'value',
          ref: '$node-llm/structured/公告ID',
        }),
      ]),
    )
    expect(
      resolveParamTree(
        migrated,
        recordParamSource({
          'node-llm': { structured: { 公告ID: 'notice-123' } },
        }),
      ),
    ).toMatchObject({
      conditions: [
        { field: '公告ID', operator: 'equals', value: 'notice-123' },
      ],
    })
  })
})
