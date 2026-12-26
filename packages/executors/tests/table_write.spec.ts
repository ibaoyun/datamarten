import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createNodeInstance,
  type NodeExecutorContext,
  type NodeType,
  type RunContext,
} from '@datamarten/core'
import { TableStore } from '@datamarten/dataset'
import {
  TableWriteExecutor,
  createBuiltinExecutorRegistry,
} from '../src/index.ts'

const tableType: NodeType = {
  typeKey: 'data.table_write',
  title: 'Write',
  description: 'Write',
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

function context(input: unknown): NodeExecutorContext {
  const runContext: RunContext = {
    runId: 'run-1',
    taskId: 'task-1',
    workflowId: 'wf-1',
    status: 'running',
    startedAt: new Date().toISOString(),
    nodeStates: {},
    variables: {},
  }
  return {
    node: createNodeInstance(tableType, { id: 'write' }),
    input,
    properties: {},
    signal: new AbortController().signal,
    runContext,
  }
}

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-table-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('TableWriteExecutor', () => {
  it('writes and upserts rows into the task database', async () => {
    const dir = await tempDir()
    const executor = new TableWriteExecutor({ dataDir: dir })
    try {
      const first = (await executor.execute(
        context({
          table: '公告',
          rows: [{ url: 'https://a', title: 'A' }],
          keyFields: ['url'],
        }),
      )) as Record<string, unknown>
      expect(first.written).toBe(1)

      const second = (await executor.execute(
        context({
          table: '公告',
          rows: [
            { url: 'https://a', title: 'A2' },
            { url: 'https://b', title: 'B' },
          ],
          keyFields: ['url'],
        }),
      )) as Record<string, unknown>
      expect(second.written).toBe(2)
    } finally {
      executor.close()
    }

    const store = new TableStore(join(dir, 'task-1.db'))
    try {
      const tableId = store.resolveTableId('公告')
      expect(tableId).toBeTypeOf('string')
      expect(store.readRecords(tableId!)).toHaveLength(2)
      expect(store.readRecords(tableId!)).toContainEqual({
        url: 'https://a',
        title: 'A2',
      })
      expect(store.schema(tableId!)).toContainEqual({
        name: 'url',
        valueType: 'string',
        isPrimaryKey: true,
      })
    } finally {
      store.close()
    }
  })


  it('auto-adds missing fields while preserving the existing schema', async () => {
    const dir = await tempDir()
    const executor = new TableWriteExecutor({ dataDir: dir })
    try {
      await executor.execute(
        context({
          table: '公告',
          rows: [{ id: '1', title: 'A' }],
          keyFields: ['id'],
        }),
      )
      await executor.execute(
        context({
          table: '公告',
          rows: [{ id: '2', views: 10 }],
          keyFields: ['id'],
          autoAddFields: true,
        }),
      )
    } finally {
      executor.close()
    }
    const store = new TableStore(join(dir, 'task-1.db'))
    try {
      const tableId = store.resolveTableId('公告')!
      const fieldNames = store.schema(tableId).map((field) => field.name)
      expect(fieldNames).toEqual(['id', 'title', 'views'])
      expect(store.readRecords(tableId)).toContainEqual({ id: '2', views: 10 })
    } finally {
      store.close()
    }
  })

  it('rejects missing fields when autoAddFields is disabled', async () => {
    const dir = await tempDir()
    const executor = new TableWriteExecutor({ dataDir: dir })
    try {
      await executor.execute(
        context({
          table: '公告',
          rows: [{ id: '1', title: 'A' }],
          keyFields: ['id'],
        }),
      )
      await expect(
        executor.execute(
          context({
            table: '公告',
            rows: [{ id: '2', title: 'B', views: 10 }],
            keyFields: ['id'],
            autoAddFields: false,
          }),
        ),
      ).rejects.toThrow(/missing fields: views/)
      await executor.execute(
        context({
          table: '公告',
          rows: [{ id: '2', title: 'B' }],
          keyFields: ['id'],
          autoAddFields: false,
        }),
      )
    } finally {
      executor.close()
    }
    const store = new TableStore(join(dir, 'task-1.db'))
    try {
      const tableId = store.resolveTableId('公告')!
      expect(store.schema(tableId).map((field) => field.name)).toEqual([
        'id',
        'title',
      ])
      expect(store.readRecords(tableId)).toHaveLength(2)
    } finally {
      store.close()
    }
  })


  it('accepts a single row object and preserves object/array field types', async () => {
    const dir = await tempDir()
    const executor = new TableWriteExecutor({ dataDir: dir })
    try {
      const result = (await executor.execute(
        context({
          table: '对象表',
          rows: {
            公告ID: 'a-1',
            详情: { 标题: 'A', 标签: ['x', 'y'] },
            标签: ['x', 'y'],
            数量: 3,
          },
        }),
      )) as Record<string, unknown>
      expect(result.written).toBe(1)
    } finally {
      executor.close()
    }
    const store = new TableStore(join(dir, 'task-1.db'))
    try {
      const tableId = store.resolveTableId('对象表')!
      expect(store.schema(tableId)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: '详情', valueType: 'object' }),
          expect.objectContaining({ name: '标签', valueType: 'array' }),
        ]),
      )
      expect(store.readRecords(tableId)).toEqual([
        {
          公告ID: 'a-1',
          详情: { 标题: 'A', 标签: ['x', 'y'] },
          标签: ['x', 'y'],
          数量: 3,
        },
      ])
    } finally {
      store.close()
    }
  })

  it('rejects invalid rows', async () => {
    const dir = await tempDir()
    const executor = new TableWriteExecutor({ dataDir: dir })
    try {
      await expect(
        executor.execute(
          context({ table: '公告', rows: [1], keyFields: [] }),
        ),
      ).rejects.toThrow(/JSON object/)
    } finally {
      executor.close()
    }
  })

  it('is registered only when a data directory is provided', () => {
    expect(
      createBuiltinExecutorRegistry().get('data.table_write'),
    ).toBeUndefined()
    expect(
      createBuiltinExecutorRegistry({ dataDir: 'C:/tmp' }).get(
        'data.table_write',
      ),
    ).toBeInstanceOf(TableWriteExecutor)
  })
})
