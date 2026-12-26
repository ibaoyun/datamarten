import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { TableStore, TaskTableProvider } from '../src/index.ts'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-task-tables-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('TaskTableProvider', () => {
  it('restores records and schema', async () => {
    const dir = await tempDir()
    const provider = new TaskTableProvider(dir)
    try {
      const reader = await provider.open('task-restore')
      const written = await reader.writeRecords(
        '公告',
        [
          { title: 'A', views: 1 },
          { title: 'B', views: 2 },
        ],
        {
          replace: true,
          fields: [
            { name: 'title', valueType: 'string', isPrimaryKey: true },
            { name: 'views', valueType: 'integer' },
          ],
        },
      )
      expect(written).toBe(2)
      const page = await reader.readRecords('公告')
      expect(page.total).toBe(2)
      expect(page.rows[0]).toMatchObject({ title: 'A', views: 1 })

      await reader.writeRecords('公告', [{ title: 'C', views: 3 }], {
        replace: true,
        fields: [
          { name: 'title', valueType: 'string', isPrimaryKey: true },
          { name: 'views', valueType: 'integer' },
        ],
      })
      const replaced = await reader.readRecords('公告')
      expect(replaced.total).toBe(1)
      expect(replaced.rows[0]).toMatchObject({ title: 'C' })
    } finally {
      provider.close()
    }
  })

  it('lists task tables and pages records', async () => {
    const dir = await tempDir()
    const store = new TableStore(join(dir, 'task-1.db'))
    store.ensureTable('公告', [
      { name: 'title', valueType: 'string', isPrimaryKey: true },
      { name: 'views', valueType: 'integer' },
    ])
    store.writeRecords('公告', [
      { title: 'A', views: 1 },
      { title: 'B', views: 2 },
      { title: 'C', views: 3 },
    ])
    store.close()

    const provider = new TaskTableProvider(dir)
    try {
      const reader = await provider.open('task-1')
      expect(await reader.listTables()).toEqual([
        {
          id: '公告',
          name: '公告',
          count: 3,
          cursorPosition: 0,
          fields: [
            { name: 'title', valueType: 'string', isPrimaryKey: true },
            { name: 'views', valueType: 'integer' },
          ],
        },
      ])

      const page = await reader.readRecords('公告', {
        limit: 1,
        offset: 1,
      })
      expect(page.total).toBe(3)
      expect(page.count).toBe(1)
      expect(page.rows).toEqual([{ title: 'B', views: 2 }])

      const searched = await reader.readRecords('公告', { search: 'b' })
      expect(searched.total).toBe(1)
      expect(searched.rows).toEqual([{ title: 'B', views: 2 }])

      const sorted = await reader.readRecords('公告', {
        sort: 'views',
        direction: 'desc',
        limit: 2,
      })
      expect(sorted.total).toBe(3)
      expect(sorted.rows).toEqual([
        { title: 'C', views: 3 },
        { title: 'B', views: 2 },
      ])

      const filtered = await reader.readRecords('公告', {
        filters: [{ field: 'title', value: 'b' }],
      })
      expect(filtered.total).toBe(1)
      expect(filtered.rows).toEqual([{ title: 'B', views: 2 }])

      const equals = await reader.readRecords('公告', {
        filters: [{ field: 'title', value: 'b', operator: 'equals' }],
      })
      expect(equals.rows).toEqual([{ title: 'B', views: 2 }])

      const atLeastTwo = await reader.readRecords('公告', {
        filters: [{ field: 'views', value: '2', operator: 'gte' }],
      })
      expect(atLeastTwo.rows.map((row) => row.title)).toEqual(['B', 'C'])

      const notEmpty = await reader.readRecords('公告', {
        filters: [{ field: 'title', value: '', operator: 'notEmpty' }],
      })
      expect(notEmpty.total).toBe(3)

      const multiSort = await reader.readRecords('公告', {
        sort: 'views:desc,title:asc',
      })
      expect(multiSort.rows.map((row) => row.title)).toEqual([
        'C',
        'B',
        'A',
      ])
    } finally {
      provider.close()
    }
  })

  it('imports legacy sqlite table rows', async () => {
    const dataDir = await tempDir()
    const legacyDir = await tempDir()
    const legacyPath = join(legacyDir, 'legacy.db')
    const legacy = new DatabaseSync(legacyPath)
    legacy.exec(
      'CREATE TABLE t_legacy1 (rowid INTEGER PRIMARY KEY, local_json TEXT, cloud_json TEXT)',
    )
    legacy
      .prepare('INSERT INTO t_legacy1 (local_json, cloud_json) VALUES (?, ?)')
      .run(JSON.stringify({ title: 'A', views: 1 }), '{}')
    legacy
      .prepare('INSERT INTO t_legacy1 (local_json, cloud_json) VALUES (?, ?)')
      .run(JSON.stringify({ title: 'B', views: 2 }), '{}')
    legacy.close()
    const databaseBase64 = (
      await readFile(legacyPath)
    ).toString('base64')

    const provider = new TaskTableProvider(dataDir)
    try {
      const reader = await provider.open('task-legacy')
      const result = await reader.importLegacyTables({
        tables: [
          {
            id: 'legacy1',
            name: '旧表',
            fields: [
              { name: 'title', dataType: 'string', isPrimaryKey: true },
              { name: 'views', dataType: 'integer' },
            ],
          },
        ],
        databaseBase64,
      })
      expect(result.tables).toMatchObject([
        {
          id: 'legacy1',
          rows: 2,
          fields: 2,
          expectedRows: 2,
          rowCountMatches: true,
          schemaMatch: true,
          fieldDiff: [],
        },
      ])
      const page = await reader.readRecords('legacy1')
      expect(page.rows).toEqual([
        { title: 'A', views: 1 },
        { title: 'B', views: 2 },
      ])

      await reader.importLegacyTables({
        tables: [
          {
            id: 'legacy1',
            name: '旧表',
            fields: [
              { name: 'title', dataType: 'string', isPrimaryKey: true },
              { name: 'views', dataType: 'integer' },
            ],
          },
        ],
        databaseBase64,
        replace: true,
      })
      const replaced = await reader.readRecords('legacy1')
      expect(replaced.rows).toHaveLength(2)
    } finally {
      provider.close()
    }
  })

  it('stops legacy import when aborted', async () => {
    const dir = await tempDir()
    const provider = new TaskTableProvider(dir)
    try {
      const reader = await provider.open('task-abort')
      const controller = new AbortController()
      controller.abort()
      await expect(
        reader.importLegacyTables({
          tables: [
            {
              id: 'abort1',
              name: 'abort',
              fields: [{ name: 'title', dataType: 'string' }],
            },
          ],
          signal: controller.signal,
        }),
      ).rejects.toThrow('aborted')
    } finally {
      provider.close()
    }
  })
  it('resolves task databases from partition directories and closes for moves', async () => {
    const dir = await tempDir()
    const partitionDir = join(dir, '招标公告')
    const provider = new TaskTableProvider(dir, {
      resolveTaskDir: (taskId) =>
        taskId === 'task-p' ? partitionDir : dir,
    })
    try {
      const reader = await provider.open('task-p')
      await reader.writeRecords('公告', [{ title: 'A' }], {
        replace: true,
        fields: [{ name: 'title', valueType: 'string', isPrimaryKey: true }],
      })
      const moved = await readFile(join(partitionDir, 'task-p.db'))
      expect(moved.length).toBeGreaterThan(0)
      provider.closeTask('task-p')
      const reopened = await provider.open('task-p')
      expect((await reopened.readRecords('公告')).total).toBe(1)
    } finally {
      provider.close()
    }
  })

})
