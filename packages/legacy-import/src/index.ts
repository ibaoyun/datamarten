/**
 * dataC legacy import.
 *
 * A dataC task is `<id>.tsk` (JSON) plus `<id>.db` (SQLite). This importer
 * preserves task metadata, workflow names, table schemas, and table records.
 * Legacy workflow graphs are reported but not converted automatically yet.
 */

import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { CapabilityRegistry } from '@datamarten/core'
import { TableStore, type DatasetField } from '@datamarten/dataset'
import { WorkflowService } from '@datamarten/service'
import { FileTaskDocumentStore } from '@datamarten/storage'

export interface LegacyField {
  name: string
  dataType?: string
  isPrimaryKey?: boolean
  description?: string | null
  defaultValue?: unknown
}

export interface LegacyTable {
  id: string
  name: string
  fields: LegacyField[]
}

export interface LegacyWorkflow {
  id: string
  name: string
  jsonContent?: string
}

export interface LegacyTaskFile {
  id: string
  name: string
  tables: LegacyTable[]
  workflows: LegacyWorkflow[]
}

export interface LegacyImportOptions {
  tskPath: string
  dataDir: string
  /** Replace an existing DataMarten task with the same id. */
  overwrite?: boolean
}

export interface ImportedTableReport {
  id: string
  name: string
  rows: number
  fields: number
  dbFound: boolean
}

export interface LegacyImportReport {
  taskId: string
  taskName: string
  workflowNames: string[]
  tables: ImportedTableReport[]
  skippedWorkflows: number
}

export interface LegacyComparisonTable {
  id: string
  name: string
  legacyRows: number
  newRows: number
  rowCountMatches: boolean
  fieldsMatch: boolean
  fieldDiff: string[]
  firstRowDiff?: string
}

export interface LegacyComparisonReport {
  ok: boolean
  taskId: string
  tables: LegacyComparisonTable[]
  issues: string[]
}

/** Parse and minimally validate a `.tsk` file. */
export async function readLegacyTask(
  tskPath: string,
): Promise<LegacyTaskFile> {
  const parsed = JSON.parse(await readFile(tskPath, 'utf8')) as unknown
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('legacy task must be a JSON object')
  }
  const record = parsed as Record<string, unknown>
  if (typeof record.id !== 'string' || typeof record.name !== 'string') {
    throw new Error('legacy task requires id and name')
  }
  const tables = Array.isArray(record.tables)
    ? record.tables.map(parseTable)
    : []
  const workflows = Array.isArray(record.workflows)
    ? record.workflows.map(parseWorkflow)
    : []
  return { id: record.id, name: record.name, tables, workflows }
}

/** Import task metadata, workflow names, and dataset tables. */
export async function importLegacyTask(
  options: LegacyImportOptions,
): Promise<LegacyImportReport> {
  const legacy = await readLegacyTask(options.tskPath)
  const capabilities = new CapabilityRegistry()
  registerBuiltinNodes(capabilities)
  const service = new WorkflowService({
    store: new FileTaskDocumentStore(options.dataDir),
    dataDir: options.dataDir,
    capabilities,
  })

  const existing = await service.listTasks()
  if (existing.some((task) => task.id === legacy.id)) {
    if (options.overwrite !== true) {
      throw new Error(
        `task "${legacy.id}" already exists; pass overwrite: true`,
      )
    }
    await service.deleteTask(legacy.id)
    await rm(join(options.dataDir, `${legacy.id}.db`), { force: true })
  }

  const workflowNames = legacy.workflows.map(
    (workflow) => workflow.name || '未命名流程',
  )
  const task = await service.createTask({
    id: legacy.id,
    name: legacy.name,
    workflowName: workflowNames[0] ?? '主流程',
  })
  for (const name of workflowNames.slice(1)) {
    await service.createWorkflow(task.id, { name })
  }

  const dbPath = legacyDbPath(options.tskPath)
  const dbFound = existsSync(dbPath)
  const legacyDb = dbFound ? new DatabaseSync(dbPath) : undefined
  const store = new TableStore(join(options.dataDir, `${legacy.id}.db`))
  const tables: ImportedTableReport[] = []
  try {
    for (const table of legacy.tables) {
      const fields = table.fields.map(toDatasetField)
      store.ensureTable(table.id, fields)
      const rows = legacyDb === undefined
        ? []
        : readLegacyRecords(legacyDb, table.id)
      if (rows.length > 0) {
        store.writeRecords(table.id, rows)
      }
      tables.push({
        id: table.id,
        name: table.name,
        rows: rows.length,
        fields: fields.length,
        dbFound,
      })
    }
  } finally {
    legacyDb?.close()
    store.close()
  }

  return {
    taskId: task.id,
    taskName: task.name,
    workflowNames,
    tables,
    skippedWorkflows: legacy.workflows.length,
  }
}

/** Compare imported tables with the legacy SQLite source. */
export async function compareLegacyTask(
  tskPath: string,
  dataDir: string,
): Promise<LegacyComparisonReport> {
  const legacy = await readLegacyTask(tskPath)
  const dbPath = legacyDbPath(tskPath)
  if (!existsSync(dbPath)) {
    return {
      ok: false,
      taskId: legacy.id,
      tables: [],
      issues: [`legacy database not found: ${dbPath}`],
    }
  }
  const legacyDb = new DatabaseSync(dbPath)
  const store = new TableStore(join(dataDir, `${legacy.id}.db`))
  const tables: LegacyComparisonTable[] = []
  const issues: string[] = []
  try {
    for (const table of legacy.tables) {
      const legacyRows = readLegacyRecords(legacyDb, table.id)
      const newRows = store.readRecords(table.id)
      const legacyFields = table.fields
        .map((field) => ({
          name: field.name,
          valueType: field.dataType ?? 'string',
          isPrimaryKey: field.isPrimaryKey === true,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      const newFields = store
        .schema(table.id)
        .map((field) => ({
          name: field.name,
          valueType: field.valueType,
          isPrimaryKey: field.isPrimaryKey === true,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      const fieldDiff = diffFields(legacyFields, newFields)
      const rowCountMatches = legacyRows.length === newRows.length
      const firstRowDiff = firstDifference(legacyRows, newRows)
      const fieldsMatch = fieldDiff.length === 0
      if (!rowCountMatches) {
        issues.push(
          `table "${table.name}": legacy ${legacyRows.length} rows, imported ${newRows.length}`,
        )
      }
      if (!fieldsMatch) {
        issues.push(`table "${table.name}": schema differs`)
      }
      if (firstRowDiff !== undefined) {
        issues.push(`table "${table.name}": ${firstRowDiff}`)
      }
      tables.push({
        id: table.id,
        name: table.name,
        legacyRows: legacyRows.length,
        newRows: newRows.length,
        rowCountMatches,
        fieldsMatch,
        fieldDiff,
        ...(firstRowDiff !== undefined ? { firstRowDiff } : {}),
      })
    }
  } finally {
    legacyDb.close()
    store.close()
  }
  return { ok: issues.length === 0, taskId: legacy.id, tables, issues }
}

function legacyDbPath(tskPath: string): string {
  return tskPath.replace(/\.tsk$/u, '.db')
}

function parseTable(value: unknown): LegacyTable {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('legacy table must be an object')
  }
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || typeof record.name !== 'string') {
    throw new Error('legacy table requires id and name')
  }
  return {
    id: record.id,
    name: record.name,
    fields: Array.isArray(record.fields)
      ? record.fields.map(parseField)
      : [],
  }
}

function parseField(value: unknown): LegacyField {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('legacy field must be an object')
  }
  const record = value as Record<string, unknown>
  if (typeof record.name !== 'string') {
    throw new Error('legacy field requires a name')
  }
  return {
    name: record.name,
    ...(typeof record.dataType === 'string'
      ? { dataType: record.dataType }
      : {}),
    ...(record.isPrimaryKey === true ? { isPrimaryKey: true } : {}),
    ...(typeof record.description === 'string'
      ? { description: record.description }
      : {}),
    ...(record.defaultValue !== undefined
      ? { defaultValue: record.defaultValue }
      : {}),
  }
}

function parseWorkflow(value: unknown): LegacyWorkflow {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('legacy workflow must be an object')
  }
  const record = value as Record<string, unknown>
  return {
    id: typeof record.id === 'string' ? record.id : '',
    name: typeof record.name === 'string' ? record.name : '未命名流程',
    ...(typeof record.jsonContent === 'string'
      ? { jsonContent: record.jsonContent }
      : {}),
  }
}

function toDatasetField(field: LegacyField): DatasetField {
  return {
    name: field.name,
    valueType: field.dataType ?? 'string',
    ...(field.isPrimaryKey === true ? { isPrimaryKey: true } : {}),
  }
}

function readLegacyRecords(
  db: DatabaseSync,
  tableId: string,
): Array<Record<string, unknown>> {
  const name = `t_${tableId}`
  const exists = db
    .prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name = ?",
    )
    .get(name)
  if (exists == null) return []
  const rows = db
    .prepare(`SELECT local_json, cloud_json FROM "${name}" ORDER BY rowid`)
    .all() as Array<{ local_json: string; cloud_json: string }>
  return rows
    .map((row) => parseRecord(row.local_json) ?? parseRecord(row.cloud_json))
    .filter((row): row is Record<string, unknown> => row !== undefined)
}

function parseRecord(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown
    if (
      value == null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value as object).length === 0
    ) {
      return undefined
    }
    return value as Record<string, unknown>
  } catch {
    return undefined
  }
}

function diffFields(
  legacy: Array<{ name: string; valueType: string; isPrimaryKey: boolean }>,
  next: Array<{ name: string; valueType: string; isPrimaryKey: boolean }>,
): string[] {
  const diff: string[] = []
  const nextByName = new Map(next.map((field) => [field.name, field]))
  for (const field of legacy) {
    const imported = nextByName.get(field.name)
    if (imported === undefined) {
      diff.push(`missing field "${field.name}"`)
      continue
    }
    if (imported.valueType !== field.valueType) {
      diff.push(
        `field "${field.name}" type ${field.valueType} -> ${imported.valueType}`,
      )
    }
    if (imported.isPrimaryKey !== field.isPrimaryKey) {
      diff.push(`field "${field.name}" primary-key differs`)
    }
  }
  const legacyNames = new Set(legacy.map((field) => field.name))
  for (const field of next) {
    if (!legacyNames.has(field.name)) diff.push(`extra field "${field.name}"`)
  }
  return diff
}

function firstDifference(
  legacy: Array<Record<string, unknown>>,
  next: Array<Record<string, unknown>>,
): string | undefined {
  const length = Math.min(legacy.length, next.length)
  for (let index = 0; index < length; index += 1) {
    if (canonical(legacy[index]) !== canonical(next[index])) {
      return `row ${index + 1} differs`
    }
  }
  return undefined
}

function canonical(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
    .join(',')}}`
}
