import { join } from 'node:path'
import { isValidTaskId, type NodeExecutor, type NodeExecutorContext } from '@datamarten/core'
import { TableStore, inferFields } from '@datamarten/dataset'

/** Input accepted by the `data.table_write` capability. */
export interface TableWriteInput {
  table?: unknown
  rows?: unknown
  keyFields?: unknown
  autoAddFields?: unknown
}

/** Options for the table write executor. */
export interface TableWriteExecutorOptions {
  /** Root directory holding `<taskId>.db` when no resolver is provided. */
  dataDir: string
  /** Resolve the task partition directory owning `<taskId>.db`. */
  resolveTaskDir?: (taskId: string) => string | Promise<string>
  /** Test seam for a custom store. */
  storeFactory?: (path: string) => TableStore
}

/**
 * Writes rows to the task's SQLite dataset.
 *
 * The database lives at `<dataDir>/<taskId>.db`; one store is cached per task.
 * `keyFields` dedupe/update existing rows; when omitted, the schema's primary
 * keys are used. Rows must be JSON objects.
 */
export class TableWriteExecutor implements NodeExecutor {
  private readonly stores = new Set<TableStore>()

  constructor(private readonly options: TableWriteExecutorOptions) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as TableWriteInput
    if (typeof input.table !== 'string' || input.table.trim() === '') {
      throw new Error('data.table_write requires a non-empty table name')
    }
    let rawRows = input.rows
    if (typeof rawRows === 'string') {
      try {
        rawRows = JSON.parse(rawRows)
      } catch {
        throw new Error('data.table_write rows string is not valid JSON')
      }
    }
    if (
      rawRows !== null &&
      typeof rawRows === 'object' &&
      !Array.isArray(rawRows)
    ) {
      rawRows = [rawRows]
    }
    if (!Array.isArray(rawRows)) {
      throw new Error('data.table_write requires a rows array or object')
    }
    const rows = rawRows.map((row, index) => {
      if (row == null || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error(`row ${index} must be a JSON object`)
      }
      return row as Record<string, unknown>
    })
    const keyFields = Array.isArray(input.keyFields)
      ? input.keyFields.filter(
          (field): field is string => typeof field === 'string',
        )
      : []

    const taskId = context.runContext.taskId
    if (!isValidTaskId(taskId)) {
      throw new Error(`invalid task id "${taskId}"`)
    }

    const store = await this.storeFor(taskId)
    try {
    const inferredFields = inferFields(rows, keyFields)
    const name = input.table.trim()
    const autoAddFields =
      input.autoAddFields !== false && input.autoAddFields !== 'false'
    const existingId = store.resolveTableId(name)
    let tableId: string
    if (existingId === undefined) {
      tableId = store.ensureNamedTable(name, inferredFields).id
    } else {
      tableId = existingId
      const existingFields = store.schema(tableId)
      if (autoAddFields) {
        const known = new Set(existingFields.map((field) => field.name))
        const additions = inferredFields.filter(
          (field) => !known.has(field.name),
        )
        if (additions.length > 0) {
          store.updateFields(tableId, [...existingFields, ...additions])
        }
      } else {
        const known = new Set(existingFields.map((field) => field.name))
        const missing = new Set<string>()
        for (const row of rows) {
          for (const key of Object.keys(row)) {
            if (!known.has(key)) missing.add(key)
          }
        }
        for (const key of keyFields) {
          if (!known.has(key)) missing.add(key)
        }
        if (missing.size > 0) {
          throw new Error(
            `data.table_write table "${name}" is missing fields: ` +
              `${[...missing].join(', ')}; enable autoAddFields to add them automatically`,
          )
        }
      }
    }
    const written = store.writeRecords(tableId, rows, {
      keyFields,
    })
    return { written, table: tableId, name }
    } finally {
      store.close()
      this.stores.delete(store)
    }
  }

  /** Close every active task store (tests and shutdown). */
  close(): void {
    for (const store of this.stores) store.close()
    this.stores.clear()
  }

  private async storeFor(taskId: string): Promise<TableStore> {
    const dir =
      (await this.options.resolveTaskDir?.(taskId)) ?? this.options.dataDir
    const path = join(dir, `${taskId}.db`)
    const store =
      this.options.storeFactory?.(path) ?? new TableStore(path)
    this.stores.add(store)
    return store
  }
}
