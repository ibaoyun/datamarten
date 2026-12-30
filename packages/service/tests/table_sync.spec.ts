import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { CapabilityRegistry, type TaskDocumentStore } from '@datamarten/core'
import { TaskTableProvider } from '@datamarten/dataset'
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

describe('task table sync', () => {
  it('preserves rows by default and replaces them on request', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'datamarten-table-sync-'))
    try {
      const tables = new TaskTableProvider(dir)
      const service = new WorkflowService({
        store: new MemoryStore(),
        capabilities: new CapabilityRegistry(),
        tables,
        idFactory: (() => {
          let sequence = 0
          return () => `id-${++sequence}`
        })(),
      })
      const task = await service.createTask({ id: 'task-1', name: '同步任务' })
      const reader = await tables.open(task.id)
      await reader.createTable(
        'table-1',
        [{ name: 'title', valueType: 'string' }],
        '公告',
      )
      await reader.writeRecords(
        'table-1',
        [{ title: '旧数据' }],
        { fields: [{ name: 'title', valueType: 'string' }] },
      )
      await reader.createTable(
        'extra-1',
        [{ name: 'value', valueType: 'string' }],
        '仅运行机存在',
      )

      await service.syncTaskTables(
        task.id,
        [
          {
            id: 'table-1',
            name: '公告',
            fields: [
              { name: 'title', valueType: 'string' },
              { name: 'status', valueType: 'integer' },
            ],
            rows: [{ title: '新数据', status: 1 }],
            cursorRowId: 1,
          },
        ],
        { overwriteRecords: false },
      )
      expect((await reader.readRecords('table-1')).rows).toEqual([
        { title: '旧数据' },
      ])
      expect((await reader.listTables()).map((table) => table.id).sort()).toEqual([
        'extra-1',
        'table-1',
      ])

      await service.syncTaskTables(
        task.id,
        [
          {
            id: 'table-1',
            name: '公告',
            fields: [
              { name: 'title', valueType: 'string' },
              { name: 'status', valueType: 'integer' },
            ],
            rows: [{ title: '新数据', status: 1 }],
            cursorRowId: 1,
          },
        ],
        { overwriteRecords: true },
      )
      expect((await reader.readRecords('table-1')).rows).toEqual([
        { title: '新数据', status: 1 },
      ])
      expect((await reader.listTables()).map((table) => table.id)).toEqual([
        'table-1',
      ])
      expect((await reader.listTables())[0]?.cursorRowId).toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
