/** Read-only task table provider used by the editor API. */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TableStore, type DatasetField } from './table_store.ts'

export interface TaskTableInfo {
  id: string
  name: string
  fields: DatasetField[]
  count: number
  cursorRowId?: number
  cursorPosition?: number
}

export interface TaskTableRecordPage {
  rows: Array<Record<string, unknown>>
  rowIds?: number[]
  count: number
  total: number
}

export type TaskTableFilterOperator =
  | 'contains'
  | 'equals'
  | 'notEquals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'empty'
  | 'notEmpty'

export interface TaskTableFilter {
  field: string
  value: string
  operator?: TaskTableFilterOperator
}

export interface TaskTableQuery {
  limit?: number
  offset?: number
  search?: string
  /** Comma-separated fields; `field:desc` for descending. */
  sort?: string
  direction?: 'asc' | 'desc'
  filters?: TaskTableFilter[]
}

export interface LegacyTableField {
  name: string
  dataType?: string
  isPrimaryKey?: boolean
}

export interface LegacyTableDescriptor {
  id: string
  name: string
  fields: LegacyTableField[]
}

export interface LegacyTableImportResult {
  tables: Array<{
    id: string
    rows: number
    fields: number
    expectedRows: number
    rowCountMatches: boolean
    schemaMatch: boolean
    fieldDiff: string[]
  }>
}

export interface TaskTableReader {
  listTables(): Promise<TaskTableInfo[]>
  createTable(
    tableId: string,
    fields: DatasetField[],
    name?: string,
  ): Promise<void>
  createNamedTable(
    name: string,
    fields: DatasetField[],
  ): Promise<{ id: string; name: string }>
  renameTableName(tableId: string, name: string): Promise<void>
  renameTable(oldId: string, newId: string): Promise<void>
  setCursor(tableId: string, rowId: number | undefined): Promise<void>
  deleteTable(tableId: string): Promise<void>
  updateFields(tableId: string, fields: DatasetField[]): Promise<void>
  clearRecords(tableId: string): Promise<void>
  deleteRecords(
    tableId: string,
    keys: Array<Record<string, unknown>>,
    keyFields: string[],
  ): Promise<number>
  updateRow(
    tableId: string,
    rowId: number,
    row: Record<string, unknown>,
  ): Promise<boolean>
  deleteRowIds(tableId: string, rowIds: number[]): Promise<number>
  readRecords(
    tableId: string,
    options?: TaskTableQuery,
  ): Promise<TaskTableRecordPage>
  writeRecords(
    tableId: string,
    rows: Array<Record<string, unknown>>,
    options?: {
      replace?: boolean
      keyFields?: string[]
      fields?: Array<{
        name: string
        valueType: string
        isPrimaryKey?: boolean
      }>
    },
  ): Promise<number>
  importLegacyTables(
    options: {
      tables: LegacyTableDescriptor[]
      databaseBase64?: string
      signal?: AbortSignal
      replace?: boolean
    },
    onProgress?: (table: {
      id: string
      rows: number
      fields: number
      index: number
      total: number
    }) => void,
  ): Promise<LegacyTableImportResult>
}

export interface TaskTableProviderOptions {
  /** Resolve the partition directory owning a task's database file. */
  resolveTaskDir?: (taskId: string) => string | Promise<string>
}

/** Opens and caches one TableStore per task. */
export class TaskTableProvider {
  private readonly stores = new Map<string, TableStore>()

  constructor(
    private readonly dataDir: string,
    private readonly options: TaskTableProviderOptions = {},
  ) {}

  /** Close and forget one cached store before moving or deleting its task. */
  closeTask(taskId: string): void {
    const store = this.stores.get(taskId)
    if (store === undefined) return
    store.close()
    this.stores.delete(taskId)
  }

  async open(taskId: string): Promise<TaskTableReader> {
    const store = await this.storeFor(taskId)
    return {
      listTables: async () =>
        store.listTables().map((table) => ({
          id: table.id,
          name: table.name,
          fields: table.fields,
          count: store.readRecords(table.id).length,
          ...(table.cursorRowId != null
            ? { cursorRowId: table.cursorRowId }
            : {}),
          cursorPosition: table.cursorPosition,
        })),
      createTable: async (tableId, fields, name) => {
        store.ensureTable(tableId, fields, name)
      },
      createNamedTable: async (name, fields) =>
        store.ensureNamedTable(name, fields),
      renameTableName: async (tableId, name) => {
        store.renameTableName(tableId, name)
      },
      renameTable: async (oldId, newId) => {
        store.renameTable(oldId, newId)
      },
      setCursor: async (tableId, rowId) => {
        store.setCursorRowId(tableId, rowId)
      },
      deleteTable: async (tableId) => {
        store.dropTable(tableId)
      },
      updateFields: async (tableId, fields) => {
        store.updateFields(tableId, fields)
      },
      clearRecords: async (tableId) => {
        store.clearRecords(tableId)
      },
      deleteRecords: async (tableId, keys, keyFields) =>
        store.deleteRecords(tableId, keys, keyFields),
      updateRow: async (tableId, rowId, row) =>
        store.updateRow(tableId, rowId, row),
      deleteRowIds: async (tableId, rowIds) =>
        store.deleteRowIds(tableId, rowIds),
      readRecords: async (tableId, options = {}) => {
        const entries = store.readRecordsWithIds(tableId)
        const rowIdByRow = new Map(
          entries.map((entry) => [entry.data, entry.rowId]),
        )
        let all = entries.map((entry) => entry.data)
        const search = options.search?.trim().toLowerCase()
        if (search !== undefined && search.length > 0) {
          all = all.filter((row) =>
            Object.values(row).some((value) =>
              String(value ?? '')
                .toLowerCase()
                .includes(search),
            ),
          )
        }
        for (const filter of options.filters ?? []) {
          const operator = filter.operator ?? 'contains'
          const expected = filter.value.trim()
          if (
            operator !== 'empty' &&
            operator !== 'notEmpty' &&
            expected.length === 0
          ) {
            continue
          }
          const expectedLower = expected.toLowerCase()
          all = all.filter((row) => {
            const raw = row[filter.field]
            const text = String(raw ?? '')
            const lower = text.toLowerCase()
            switch (operator) {
              case 'equals':
                return lower === expectedLower
              case 'notEquals':
                return lower !== expectedLower
              case 'empty':
                return raw == null || text.length === 0
              case 'notEmpty':
                return raw != null && text.length > 0
              case 'gt':
              case 'gte':
              case 'lt':
              case 'lte': {
                const left = Number(raw)
                const right = Number(expected)
                const compared =
                  Number.isFinite(left) && Number.isFinite(right)
                    ? left - right
                    : text.localeCompare(expected)
                if (operator === 'gt') return compared > 0
                if (operator === 'gte') return compared >= 0
                if (operator === 'lt') return compared < 0
                return compared <= 0
              }
              default:
                return lower.includes(expectedLower)
            }
          })
        }
        const sortTokens = (options.sort ?? '')
          .split(',')
          .map((token) => token.trim())
          .filter((token) => token.length > 0)
        if (sortTokens.length > 0) {
          const defaultDirection = options.direction === 'desc' ? -1 : 1
          const specs = sortTokens.map((token) => {
            const [field, direction] = token.split(':')
            return {
              field: field ?? token,
              direction:
                direction === 'desc'
                  ? -1
                  : direction === 'asc'
                    ? 1
                    : defaultDirection,
            }
          })
          all = [...all].sort((left, right) => {
            for (const spec of specs) {
              const a = left[spec.field]
              const b = right[spec.field]
              if (a == null && b == null) continue
              if (a == null) return 1
              if (b == null) return -1
              let compared: number
              if (typeof a === 'number' && typeof b === 'number') {
                compared = a - b
              } else {
                compared = String(a).localeCompare(String(b))
              }
              if (compared !== 0) return compared * spec.direction
            }
            return 0
          })
        }
        const offset = Math.max(0, Math.trunc(options.offset ?? 0))
        const limit = Math.min(
          Math.max(1, Math.trunc(options.limit ?? 100)),
          1000,
        )
        const rows = all.slice(offset, offset + limit)
        return {
          rows,
          rowIds: rows.map((row) => rowIdByRow.get(row) ?? 0),
          count: rows.length,
          total: all.length,
        }
      },
      writeRecords: async (tableId, rows, options = {}) => {
        if (options.replace === true && store.hasTable(tableId)) {
          store.clearRecords(tableId)
        }
        return store.writeRecords(tableId, rows, {
          ...(options.keyFields !== undefined
            ? { keyFields: options.keyFields }
            : {}),
          ...(options.fields !== undefined
            ? { fields: options.fields as DatasetField[] }
            : {}),
        })
      },
      importLegacyTables: async (options, onProgress) => {
        let database: DatabaseSync | undefined
        let tempDir: string | undefined
        try {
          if (options.databaseBase64 !== undefined) {
            tempDir = await mkdtemp(join(tmpdir(), 'datamarten-legacy-'))
            const dbPath = join(tempDir, 'legacy.db')
            await writeFile(
              dbPath,
              Buffer.from(options.databaseBase64, 'base64'),
            )
            database = new DatabaseSync(dbPath)
          }
          const imported: LegacyTableImportResult['tables'] = []
          for (let index = 0; index < options.tables.length; index += 1) {
            if (options.signal?.aborted) {
              throw new Error('table import aborted')
            }
            const table = options.tables[index]!
            const fields: DatasetField[] = table.fields
              .filter((field) => typeof field.name === 'string')
              .map((field) => ({
                name: field.name,
                valueType: field.dataType ?? 'string',
                ...(field.isPrimaryKey === true
                  ? { isPrimaryKey: true }
                  : {}),
              }))
            store.ensureTable(table.id, fields)
            if (options.replace === true) store.clearRecords(table.id)
            const rows =
              database === undefined
                ? []
                : readLegacyRows(database, table.id)
            if (rows.length > 0) store.writeRecords(table.id, rows)
            const actualRows = store.readRecords(table.id).length
            const fieldDiff = diffFields(fields, store.schema(table.id))
            imported.push({
              id: table.id,
              rows: actualRows,
              fields: fields.length,
              expectedRows: rows.length,
              rowCountMatches: actualRows === rows.length,
              schemaMatch: fieldDiff.length === 0,
              fieldDiff,
            })
            onProgress?.({
              id: table.id,
              rows: actualRows,
              fields: fields.length,
              index,
              total: options.tables.length,
            })
          }
          return { tables: imported }
        } finally {
          database?.close()
          if (tempDir !== undefined) {
            await rm(tempDir, { recursive: true, force: true })
          }
        }
      },
    }
  }

  close(): void {
    for (const store of this.stores.values()) store.close()
    this.stores.clear()
  }

  private async storeFor(taskId: string): Promise<TableStore> {
    const dir =
      (await this.options.resolveTaskDir?.(taskId)) ?? this.dataDir
    const path = join(dir, `${taskId}.db`)
    const existing = this.stores.get(taskId)
    if (existing != null) {
      if (existing.path === path) return existing
      existing.close()
      this.stores.delete(taskId)
    }
    const store = new TableStore(path)
    this.stores.set(taskId, store)
    return store
  }
}

function diffFields(
  expected: DatasetField[],
  actual: DatasetField[],
): string[] {
  const diff: string[] = []
  const actualByName = new Map(actual.map((field) => [field.name, field]))
  for (const field of expected) {
    const found = actualByName.get(field.name)
    if (found === undefined) {
      diff.push(`missing field "${field.name}"`)
      continue
    }
    if (found.valueType !== field.valueType) {
      diff.push(
        `field "${field.name}" type ${field.valueType} → ${found.valueType}`,
      )
    }
    if (
      (found.isPrimaryKey === true) !==
      (field.isPrimaryKey === true)
    ) {
      diff.push(`field "${field.name}" primary-key differs`)
    }
  }
  const expectedNames = new Set(expected.map((field) => field.name))
  for (const field of actual) {
    if (!expectedNames.has(field.name)) diff.push(`extra field "${field.name}"`)
  }
  return diff
}

function readLegacyRows(
  database: DatabaseSync,
  tableId: string,
): Array<Record<string, unknown>> {
  if (!/^[A-Za-z0-9_-]+$/.test(tableId)) return []
  const name = `t_${tableId}`
  const exists = database
    .prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name = ?",
    )
    .get(name)
  if (exists == null) return []
  const rows = database
    .prepare(`SELECT local_json, cloud_json FROM "${name}" ORDER BY rowid`)
    .all() as Array<{ local_json: string; cloud_json: string }>
  return rows
    .map((row) => parseLegacyRecord(row.local_json) ?? parseLegacyRecord(row.cloud_json))
    .filter((row): row is Record<string, unknown> => row !== undefined)
}

function parseLegacyRecord(
  text: string,
): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown
    if (
      value == null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).length === 0
    ) {
      return undefined
    }
    return value as Record<string, unknown>
  } catch {
    return undefined
  }
}
