import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TableStore } from '../src/index.ts'

const stores: TableStore[] = []
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-dataset-'))
  dirs.push(dir)
  return dir
}

function open(path: string): TableStore {
  const store = new TableStore(path)
  stores.push(store)
  return store
}

afterEach(async () => {
  for (const store of stores.splice(0)) store.close()
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('TableStore', () => {
  it('creates a table with schema and writes records', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.ensureTable('公告', [
      { name: 'url', valueType: 'string', isPrimaryKey: true },
      { name: 'title', valueType: 'string' },
    ])

    expect(store.hasTable('公告')).toBe(true)
    expect(store.schema('公告')).toEqual([
      { name: 'url', valueType: 'string', isPrimaryKey: true },
      { name: 'title', valueType: 'string' },
    ])
    expect(store.listTables().map((table) => table.id)).toEqual(['公告'])

    expect(
      store.writeRecords('公告', [
        { url: 'https://a', title: 'A' },
        { url: 'https://b', title: 'B' },
      ]),
    ).toBe(2)
    expect(store.readRecords('公告')).toEqual([
      { url: 'https://a', title: 'A' },
      { url: 'https://b', title: 'B' },
    ])
  })

  it('dedupes by schema primary keys', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.ensureTable('公告', [
      { name: 'url', valueType: 'string', isPrimaryKey: true },
      { name: 'title', valueType: 'string' },
    ])
    store.writeRecords('公告', [{ url: 'https://a', title: 'A' }])

    expect(
      store.writeRecords('公告', [
        { url: 'https://a', title: 'A2' },
        { url: 'https://b', title: 'B' },
      ]),
    ).toBe(2)

    const records = store.readRecords('公告')
    expect(records).toHaveLength(2)
    expect(records).toContainEqual({ url: 'https://a', title: 'A2' })
  })

  it('dedupes by explicit keyFields and appends without keys', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.writeRecords('items', [{ id: 1, value: 'a' }], {
      keyFields: ['id'],
    })
    store.writeRecords('items', [{ id: 1, value: 'b' }, { id: 2, value: 'c' }], {
      keyFields: ['id'],
    })
    expect(store.readRecords('items')).toContainEqual({ id: 1, value: 'b' })
    expect(store.readRecords('items')).toHaveLength(2)

    store.writeRecords('logs', [{ text: 'x' }])
    store.writeRecords('logs', [{ text: 'x' }])
    expect(store.readRecords('logs')).toHaveLength(2)
  })

  it('persists records across reopen', async () => {
    const dir = await tempDir()
    const path = join(dir, 'task-1.db')
    const first = open(path)
    first.writeRecords('data', [{ n: 1 }])
    first.close()
    stores.splice(stores.indexOf(first), 1)

    const second = open(path)
    expect(second.readRecords('data')).toEqual([{ n: 1 }])
  })

  it('drops a table and its schema', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.writeRecords('data', [{ n: 1 }])
    store.dropTable('data')
    expect(store.hasTable('data')).toBe(false)
    expect(store.readRecords('data')).toEqual([])
    expect(store.listTables()).toEqual([])
  })

  it('renames tables and updates fields', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.ensureTable('old', [{ name: 'id', valueType: 'string' }])
    store.writeRecords('old', [{ id: 'a' }])
    store.renameTable('old', 'new')
    expect(store.hasTable('old')).toBe(false)
    expect(store.readRecords('new')).toEqual([{ id: 'a' }])
    store.updateFields('new', [
      { name: 'id', valueType: 'string', isPrimaryKey: true },
      { name: 'value', valueType: 'integer' },
    ])
    expect(store.schema('new')).toHaveLength(2)
  })

  it('keeps a hidden stable id separate from the display name', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    const created = store.ensureNamedTable('公告', [
      { name: 'title', valueType: 'string' },
    ])
    expect(created.id).toMatch(/^tbl_[0-9a-f]+$/)
    expect(created.name).toBe('公告')
    expect(store.resolveTableId('公告')).toBe(created.id)
    expect(store.resolveTableId(created.id)).toBe(created.id)
    store.renameTableName(created.id, '公告板')
    expect(store.resolveTableId('公告')).toBeUndefined()
    expect(store.resolveTableId('公告板')).toBe(created.id)
    expect(store.listTables()[0]?.name).toBe('公告板')
  })

  it('deletes records by key', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.ensureTable('data', [
      { name: 'id', valueType: 'string', isPrimaryKey: true },
    ])
    store.writeRecords('data', [{ id: 'a' }, { id: 'b' }])
    expect(store.deleteRecords('data', [{ id: 'a' }], ['id'])).toBe(1)
    expect(store.readRecords('data')).toEqual([{ id: 'b' }])
  })

  it('updates and deletes rows by rowid', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.writeRecords('data', [{ id: 'a', value: 1 }])
    store.writeRecords('data', [{ id: 'b', value: 2 }])
    const rows = store.readRecordsWithIds('data')
    expect(rows.map((row) => row.rowId)).toHaveLength(2)
    expect(store.updateRow('data', rows[0]!.rowId, { id: 'a', value: 9 })).toBe(
      true,
    )
    expect(store.readRecords('data')[0]).toEqual({ id: 'a', value: 9 })
    expect(store.deleteRowIds('data', [rows[1]!.rowId])).toBe(1)
    expect(store.readRecords('data')).toEqual([{ id: 'a', value: 9 }])
  })

  it('tracks a cursor row and position', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.writeRecords('data', [{ id: 'a' }, { id: 'b' }, { id: 'c' }])
    const rows = store.readRecordsWithIds('data')
    store.setCursorRowId('data', rows[1]!.rowId)
    expect(store.cursorRowId('data')).toBe(rows[1]!.rowId)
    expect(store.cursorPosition('data')).toBe(2)
    store.deleteRowIds('data', [rows[1]!.rowId])
    expect(store.cursorRowId('data')).toBeUndefined()
  })

  it('supports limit/offset and rejects invalid rows', async () => {
    const dir = await tempDir()
    const store = open(join(dir, 'task-1.db'))
    store.writeRecords('data', [{ n: 1 }, { n: 2 }, { n: 3 }])
    expect(store.readRecords('data', { limit: 1, offset: 1 })).toEqual([
      { n: 2 },
    ])
    expect(() =>
      store.writeRecords('data', [1 as unknown as Record<string, unknown>]),
    ).toThrow(/JSON objects/)
  })
})
