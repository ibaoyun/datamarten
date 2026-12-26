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
  TableDefineExecutor,
  createBuiltinExecutorRegistry,
} from '../src/index.ts'

const defineType: NodeType = {
  typeKey: 'data.table_define',
  title: 'Define',
  description: 'Define',
  version: 1,
  input: {
    fields: [
      { name: 'table', valueType: 'string', required: true },
      { name: 'fields', valueType: 'array', required: true },
      { name: 'keyFields', valueType: 'array' },
    ],
  },
  output: {
    fields: [
      { name: 'defined', valueType: 'boolean' },
      { name: 'fields', valueType: 'array' },
    ],
  },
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
    node: createNodeInstance(defineType, { id: 'define' }),
    input,
    properties: {},
    signal: new AbortController().signal,
    runContext,
  }
}

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-define-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('TableDefineExecutor', () => {
  it('creates and updates table schema with primary keys', async () => {
    const dir = await tempDir()
    const executor = new TableDefineExecutor({ dataDir: dir })
    try {
      const first = (await executor.execute(
        context({
          table: '公告',
          fields: [
            { name: 'title', valueType: 'string' },
            { name: 'url', valueType: 'string' },
          ],
          keyFields: ['title'],
        }),
      )) as { defined: boolean; fields: unknown[] }
      expect(first.defined).toBe(true)
      expect(first.fields).toContainEqual({
        name: 'title',
        valueType: 'string',
        isPrimaryKey: true,
      })

      await executor.execute(
        context({
          table: '公告',
          fields: [
            { name: 'title', valueType: 'string' },
            { name: 'publishedAt', valueType: 'string' },
          ],
          keyFields: ['title'],
        }),
      )
    } finally {
      executor.close()
    }

    const store = new TableStore(join(dir, 'task-1.db'))
    try {
      const tableId = store.resolveTableId('公告')
      expect(tableId).toBeTypeOf('string')
      expect(store.schema(tableId!)).toEqual([
        { name: 'title', valueType: 'string', isPrimaryKey: true },
        { name: 'publishedAt', valueType: 'string' },
      ])
    } finally {
      store.close()
    }
  })

  it('rejects a key field outside the field list', async () => {
    const dir = await tempDir()
    const executor = new TableDefineExecutor({ dataDir: dir })
    try {
      await expect(
        executor.execute(
          context({
            table: '公告',
            fields: [{ name: 'title', valueType: 'string' }],
            keyFields: ['url'],
          }),
        ),
      ).rejects.toThrow(/not in the field list/)
    } finally {
      executor.close()
    }
  })

  it('is registered only when a data directory is provided', () => {
    expect(
      createBuiltinExecutorRegistry().get('data.table_define'),
    ).toBeUndefined()
    expect(
      createBuiltinExecutorRegistry({ dataDir: 'C:/tmp' }).get(
        'data.table_define',
      ),
    ).toBeInstanceOf(TableDefineExecutor)
  })
})
