import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CapabilityRegistry } from '@datamarten/core'
import { TaskTableProvider } from '@datamarten/dataset'
import {
  FilePartitionStore,
  FileTaskDocumentStore,
  resolveTaskDirectory,
} from '@datamarten/storage'
import { WorkflowService } from '../src/index.ts'

const roots: Array<{ dir: string; provider: TaskTableProvider }> = []

afterEach(async () => {
  for (const { dir, provider } of roots.splice(0)) {
    provider.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => undefined,
    )
  }
})

interface ExportedTable {
  id: string
  name: string
  fields: Array<{ name: string; valueType: string; isPrimaryKey?: boolean }>
  rows: Array<Record<string, unknown>>
}

async function createService(): Promise<{
  dataDir: string
  provider: TaskTableProvider
  service: WorkflowService
}> {
  const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-bundle-partition-'))
  const provider = new TaskTableProvider(dataDir, {
    resolveTaskDir: (taskId) => resolveTaskDirectory(dataDir, taskId),
  })
  roots.push({ dir: dataDir, provider })
  const service = new WorkflowService({
    store: new FileTaskDocumentStore(dataDir),
    capabilities: new CapabilityRegistry(),
    tables: provider,
    partitions: new FilePartitionStore(join(dataDir, 'partitions.json')),
    dataDir,
  })
  return { dataDir, provider, service }
}

async function exportBundle(
  service: WorkflowService,
  taskId: string,
): Promise<{ document: unknown; tables: ExportedTable[] }> {
  const document = await service.exportTask(taskId)
  const tables: ExportedTable[] = []
  for (const info of await service.listTaskTables(taskId)) {
    const rows: Array<Record<string, unknown>> = []
    let offset = 0
    while (offset < info.count) {
      const page = await service.readTaskTableRecords(taskId, info.id, {
        limit: 500,
        offset,
      })
      if (page.rows.length === 0) break
      rows.push(...page.rows)
      offset += page.rows.length
    }
    tables.push({
      id: info.id,
      name: info.name,
      fields: info.fields,
      rows,
    })
  }
  return { document, tables }
}

async function seedTaskInPartition(
  service: WorkflowService,
  provider: TaskTableProvider,
  taskId: string,
  partitionId: string | undefined,
): Promise<void> {
  await service.createTask({
    id: taskId,
    name: '采集任务',
    ...(partitionId !== undefined ? { partitionId } : {}),
  })
  const reader = await provider.open(taskId)
  const fields = [
    { name: '标题', valueType: 'string', isPrimaryKey: true },
    { name: '状态', valueType: 'string' },
  ]
  await reader.createTable('公告', fields)
  await reader.writeRecords(
    '公告',
    [{ 标题: '第一条', 状态: '新' }],
    { fields },
  )
  await reader.writeRecords(
    '公告',
    [{ 标题: '第二条', 状态: '待处理' }],
    { fields },
  )
  return
}

describe('task bundle export/import with partition storage', () => {
  it('exports from a named partition and imports into another partition directory', async () => {
    const { dataDir, provider, service } = await createService()
    const source = await service.createPartition({ name: '招标公告' })
    const target = await service.createPartition({ name: '政府采购' })
    await seedTaskInPartition(service, provider, 'task-source', source.id)
    const bundle = await exportBundle(service, 'task-source')
    expect(bundle.tables).toHaveLength(1)
    expect(bundle.tables[0]?.rows).toEqual([
      { 标题: '第一条', 状态: '新' },
      { 标题: '第二条', 状态: '待处理' },
    ])

    const imported = await service.importTask({
      document: bundle.document,
      id: 'task-imported',
      name: '导入任务',
      partitionId: target.id,
      resourceMode: 'sync',
    })
    expect(imported.partitionId).toBe(target.id)
    await service.syncTaskTables(imported.id, bundle.tables, {
      overwriteRecords: true,
    })

    expect(await resolveTaskDirectory(dataDir, imported.id)).toBe(
      join(dataDir, '政府采购'),
    )
    expect(
      (await stat(join(dataDir, '政府采购', 'task-imported.db'))).isFile(),
    ).toBe(true)
    expect(
      await stat(join(dataDir, 'task-imported.db')).catch(() => undefined),
    ).toBeUndefined()
    const importedReader = await provider.open(imported.id)
    expect((await importedReader.readRecords('公告')).rows).toEqual(
      bundle.tables[0]?.rows,
    )
    expect((await importedReader.listTables())[0]?.name).toBe('公告')
  })

  it('imports the same task id into a different store with its tables in the chosen partition', async () => {
    const sourceProfile = await createService()
    const sourcePartition = await sourceProfile.service.createPartition({
      name: '源分区',
    })
    await seedTaskInPartition(
      sourceProfile.service,
      sourceProfile.provider,
      'task-origin',
      sourcePartition.id,
    )
    const bundle = await exportBundle(sourceProfile.service, 'task-origin')

    const targetProfile = await createService()
    const targetPartition = await targetProfile.service.createPartition({
      name: '目标分区',
    })
    const imported = await targetProfile.service.importTask({
      document: bundle.document,
      id: 'task-origin',
      name: '导入任务',
      partitionId: targetPartition.id,
      resourceMode: 'sync',
    })
    await targetProfile.service.syncTaskTables(
      imported.id,
      bundle.tables,
      { overwriteRecords: true },
    )

    expect(imported.partitionId).toBe(targetPartition.id)
    expect(
      await resolveTaskDirectory(targetProfile.dataDir, imported.id),
    ).toBe(join(targetProfile.dataDir, '目标分区'))
    expect(
      await stat(
        join(targetProfile.dataDir, '目标分区', 'task-origin.db'),
      ).then((info) => info.isFile()),
    ).toBe(true)
    expect(
      await stat(join(targetProfile.dataDir, 'task-origin.db')).catch(
        () => undefined,
      ),
    ).toBeUndefined()
    const reader = await targetProfile.provider.open(imported.id)
    expect((await reader.readRecords('公告')).rows).toEqual(
      bundle.tables[0]?.rows,
    )
  })

  it('replaces an existing task without moving it out of its partition', async () => {
    const { dataDir, provider, service } = await createService()
    const partition = await service.createPartition({ name: '定时采集任务' })
    await seedTaskInPartition(service, provider, 'task-replace', partition.id)
    const bundle = await exportBundle(service, 'task-replace')
    const reader = await provider.open('task-replace')
    await reader.clearRecords('公告')
    await reader.writeRecords(
      '公告',
      [{ 标题: '本机新增', 状态: '已改' }],
      { fields: [{ name: '标题', valueType: 'string', isPrimaryKey: true }, { name: '状态', valueType: 'string' }] },
    )

    const replaced = await service.replaceImportedTask('task-replace', {
      document: bundle.document,
      name: '替换后的任务',
      resourceMode: 'sync',
    })
    await service.syncTaskTables('task-replace', bundle.tables, {
      overwriteRecords: true,
    })
    expect(replaced.partitionId).toBe(partition.id)
    expect(await resolveTaskDirectory(dataDir, 'task-replace')).toBe(
      join(dataDir, '定时采集任务'),
    )
    const reopened = await provider.open('task-replace')
    expect((await reopened.readRecords('公告')).rows).toEqual(
      bundle.tables[0]?.rows,
    )
    expect(
      await stat(join(dataDir, 'task-replace.db')).catch(() => undefined),
    ).toBeUndefined()
  })

  it('deletes and re-imports the same task id cleanly in a named partition', async () => {
    const { dataDir, provider, service } = await createService()
    const partition = await service.createPartition({ name: '重导分区' })
    await seedTaskInPartition(service, provider, 'task-reimport', partition.id)
    const bundle = await exportBundle(service, 'task-reimport')
    const reader = await provider.open('task-reimport')
    await reader.writeRecords(
      '公告',
      [{ 标题: '删除前的脏数据', 状态: '脏' }],
      { fields: [{ name: '标题', valueType: 'string', isPrimaryKey: true }, { name: '状态', valueType: 'string' }] },
    )

    expect(await service.deleteTask('task-reimport')).toBe(true)
    expect(
      await stat(join(dataDir, '重导分区', 'task-reimport.db')).catch(
        () => undefined,
      ),
    ).toBeUndefined()
    const imported = await service.importTask({
      document: bundle.document,
      id: 'task-reimport',
      name: '重新导入',
      partitionId: partition.id,
      resourceMode: 'sync',
    })
    await service.syncTaskTables(imported.id, bundle.tables, {
      overwriteRecords: true,
    })
    const reopened = await provider.open(imported.id)
    const rows = (await reopened.readRecords('公告')).rows
    expect(rows).toEqual(bundle.tables[0]?.rows)
  })
})
