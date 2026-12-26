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
  TableAdminExecutor,
  TableQueryExecutor,
  TableReadExecutor,
  TableWriteExecutor,
  createBuiltinExecutorRegistry,
} from '../src/index.ts'

const queryType: NodeType = {
  typeKey: 'data.table_query',
  title: 'Query',
  description: 'Query',
  version: 1,
  input: {
    fields: [
      { name: 'table', valueType: 'string', required: true },
      { name: 'where', valueType: 'object' },
      { name: 'limit', valueType: 'integer' },
      { name: 'offset', valueType: 'integer' },
    ],
  },
  output: {
    fields: [
      { name: 'rows', valueType: 'array' },
      { name: 'count', valueType: 'integer' },
    ],
  },
  properties: { fields: [] },
}

function runContext(): RunContext {
  return {
    runId: 'run-1',
    taskId: 'task-1',
    workflowId: 'wf-1',
    status: 'running',
    startedAt: new Date().toISOString(),
    nodeStates: {},
    variables: {},
  }
}

function context(input: unknown, type: NodeType = queryType): NodeExecutorContext {
  return {
    node: createNodeInstance(type, { id: 'node' }),
    input,
    properties: {},
    signal: new AbortController().signal,
    runContext: runContext(),
  }
}

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-query-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('dataset nodes', () => {
  it('queries records with equality filters and pagination', async () => {
    const dir = await tempDir()
    const write = new TableWriteExecutor({ dataDir: dir })
    try {
      await write.execute(
        context(
          {
            table: '公告',
            rows: [
              { category: 'notice', title: 'A' },
              { category: 'notice', title: 'B' },
              { category: 'post', title: 'C' },
            ],
            keyFields: ['title'],
          },
          {
            ...queryType,
            typeKey: 'data.table_write',
            input: { fields: [] },
            output: { fields: [] },
          },
        ),
      )
    } finally {
      write.close()
    }

    const query = new TableQueryExecutor({ dataDir: dir })
    try {
      const all = (await query.execute(
        context({ table: '公告' }),
      )) as { rows: unknown[]; count: number }
      expect(all.count).toBe(3)
      expect(all.rows).toHaveLength(3)

      const filtered = (await query.execute(
        context({
          table: '公告',
          where: { category: 'notice' },
          limit: 1,
          offset: 1,
        }),
      )) as { rows: Array<{ title: string }>; count: number }
      expect(filtered.count).toBe(2)
      expect(filtered.rows).toEqual([{ category: 'notice', title: 'B' }])
    } finally {
      query.close()
    }

    const store = new TableStore(join(dir, 'task-1.db'))
    try {
      const tableId = store.resolveTableId('公告')
      expect(tableId).toBeTypeOf('string')
      expect(store.schema(tableId!)).toHaveLength(2)
    } finally {
      store.close()
    }
  })

  it('queries records with comparison, contains and IN conditions', async () => {
    const dir = await tempDir()
    const write = new TableWriteExecutor({ dataDir: dir })
    try {
      await write.execute(
        context(
          {
            table: 'items',
            rows: [
              { title: 'Alpha', price: 5, category: 'a' },
              { title: 'Beta', price: 15, category: 'b' },
              { title: 'Gamma', price: 25, category: 'c' },
            ],
            keyFields: ['title'],
          },
          {
            ...queryType,
            typeKey: 'data.table_write',
            input: { fields: [] },
            output: { fields: [] },
          },
        ),
      )
    } finally {
      write.close()
    }
    const query = new TableQueryExecutor({ dataDir: dir })
    try {
      const orResult = (await query.execute(
        context({
          table: 'items',
          conditions: [
            { field: 'price', operator: 'greaterThan', value: 10 },
            { field: 'title', operator: 'contains', value: 'Al' },
          ],
          logic: 'or',
        }),
      )) as { count: number }
      expect(orResult.count).toBe(3)
      const inResult = (await query.execute(
        context({
          table: 'items',
          conditions: [
            { field: 'category', operator: 'in', value: ['a', 'c'] },
          ],
          logic: 'and',
        }),
      )) as { rows: Array<{ title: string }>; count: number }
      expect(inResult.count).toBe(2)
      expect(inResult.rows.map((row) => row.title)).toEqual(['Alpha', 'Gamma'])
    } finally {
      query.close()
    }
  })

  it('reads one row by cursor, stops at the end, and resets', async () => {
    const dir = await tempDir()
    const write = new TableWriteExecutor({ dataDir: dir })
    const read = new TableReadExecutor({ dataDir: dir })
    const reset = new TableAdminExecutor({
      dataDir: dir,
      operation: 'reset-cursor',
    })
    try {
      await write.execute(
        context({
          table: 't',
          rows: [{ id: 'a' }, { id: 'b' }],
          keyFields: ['id'],
        }),
      )
      expect(
        await read.execute(
          context({ table: 't', moveCursor: true }),
        ),
      ).toMatchObject({ found: true, row: { id: 'a' } })
      expect(
        await read.execute(
          context({ table: 't', moveCursor: true }),
        ),
      ).toMatchObject({ found: true, row: { id: 'b' } })
      expect(
        await read.execute(
          context({ table: 't', moveCursor: true }),
        ),
      ).toMatchObject({ found: false, row: null })

      await reset.execute(context({ table: 't' }))
      expect(
        await read.execute(
          context({ table: 't', moveCursor: true }),
        ),
      ).toMatchObject({ found: true, row: { id: 'a' } })
    } finally {
      write.close()
      read.close()
      reset.close()
    }
  })

  it('registers dataset executors as appropriate', () => {
    const registry = createBuiltinExecutorRegistry({ dataDir: 'C:/tmp' })
    expect(registry.get('data.table_define')).toBeDefined()
    expect(registry.get('data.table_query')).toBeInstanceOf(
      TableQueryExecutor,
    )
    expect(createBuiltinExecutorRegistry().get('data.table_query')).toBeUndefined()
  })
})
