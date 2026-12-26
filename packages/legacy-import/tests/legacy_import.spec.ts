import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { TableStore } from '@datamarten/dataset'
import {
  compareLegacyTask,
  importLegacyTask,
  readLegacyTask,
} from '../src/index.ts'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-legacy-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function fixture(): Promise<{
  dir: string
  tskPath: string
  dataDir: string
}> {
  const dir = await tempDir()
  const dataDir = join(dir, 'data')
  const tskPath = join(dir, 'legacy-task-1.tsk')
  await writeFile(
    tskPath,
    JSON.stringify({
      id: 'legacy-task-1',
      name: '旧任务',
      tables: [
        {
          id: 'table-1',
          name: '公告',
          fields: [
            { name: 'title', dataType: 'string', isPrimaryKey: true },
            { name: 'url', dataType: 'string' },
            { name: 'views', dataType: 'integer' },
          ],
        },
      ],
      workflows: [
        { id: 'wf-1', name: '抓取公告', jsonContent: '{"components":[]}' },
        { id: 'wf-2', name: '价格检测', jsonContent: '{"components":[]}' },
      ],
    }),
  )
  const db = new DatabaseSync(tskPath.replace(/\.tsk$/u, '.db'))
  db.exec(
    'CREATE TABLE "t_table-1" (rowid INTEGER PRIMARY KEY AUTOINCREMENT, local_json TEXT NOT NULL, cloud_json TEXT NOT NULL)',
  )
  const insert = db.prepare(
    'INSERT INTO "t_table-1"(local_json, cloud_json) VALUES (?, ?)',
  )
  insert.run(JSON.stringify({ title: 'A', url: 'https://a', views: 1 }), '{}')
  insert.run(JSON.stringify({ title: 'B', url: 'https://b', views: 2 }), '{}')
  insert.run('{}', JSON.stringify({ title: 'C', url: 'https://c', views: 3 }))
  db.close()
  return { dir, tskPath, dataDir }
}

describe('legacy dataC import', () => {
  it('reads and imports task metadata, workflows, and tables', async () => {
    const { tskPath, dataDir } = await fixture()
    const legacy = await readLegacyTask(tskPath)
    expect(legacy.workflows.map((workflow) => workflow.name)).toEqual([
      '抓取公告',
      '价格检测',
    ])

    const report = await importLegacyTask({ tskPath, dataDir })
    expect(report).toMatchObject({
      taskId: 'legacy-task-1',
      taskName: '旧任务',
      workflowNames: ['抓取公告', '价格检测'],
    })
    expect(report.tables[0]).toMatchObject({
      id: 'table-1',
      name: '公告',
      rows: 3,
      fields: 3,
      dbFound: true,
    })

    const store = new TableStore(join(dataDir, 'legacy-task-1.db'))
    try {
      expect(store.schema('table-1')).toEqual([
        { name: 'title', valueType: 'string', isPrimaryKey: true },
        { name: 'url', valueType: 'string' },
        { name: 'views', valueType: 'integer' },
      ])
      expect(store.readRecords('table-1')).toEqual([
        { title: 'A', url: 'https://a', views: 1 },
        { title: 'B', url: 'https://b', views: 2 },
        { title: 'C', url: 'https://c', views: 3 },
      ])
    } finally {
      store.close()
    }
  })

  it('compares imported tables with the legacy database', async () => {
    const { tskPath, dataDir } = await fixture()
    await importLegacyTask({ tskPath, dataDir })
    const ok = await compareLegacyTask(tskPath, dataDir)
    expect(ok.ok).toBe(true)
    expect(ok.tables[0]).toMatchObject({
      legacyRows: 3,
      newRows: 3,
      rowCountMatches: true,
      fieldsMatch: true,
    })

    const store = new TableStore(join(dataDir, 'legacy-task-1.db'))
    try {
      store.writeRecords('table-1', [
        { title: 'A', url: 'https://changed', views: 9 },
      ])
    } finally {
      store.close()
    }
    const diff = await compareLegacyTask(tskPath, dataDir)
    expect(diff.ok).toBe(false)
    expect(diff.tables[0]?.firstRowDiff).toMatch(/row 1 differs/)
  })

  it('rejects duplicate imports unless overwrite is set', async () => {
    const { tskPath, dataDir } = await fixture()
    await importLegacyTask({ tskPath, dataDir })
    await expect(importLegacyTask({ tskPath, dataDir })).rejects.toThrow(
      /already exists/,
    )
    await expect(
      importLegacyTask({ tskPath, dataDir, overwrite: true }),
    ).resolves.toMatchObject({ taskId: 'legacy-task-1' })
  })
})
