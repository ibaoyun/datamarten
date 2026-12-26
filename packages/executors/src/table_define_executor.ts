/** `data.table_define` executor: create or update a task table schema. */

import { join } from 'node:path'
import {
  isValidTaskId,
  type NodeExecutor,
  type NodeExecutorContext,
} from '@datamarten/core'
import { TableStore, type DatasetField } from '@datamarten/dataset'

export interface TableDefineInput {
  table?: unknown
  fields?: unknown
  keyFields?: unknown
}

export interface TableDefineExecutorOptions {
  dataDir: string
  resolveTaskDir?: (taskId: string) => string | Promise<string>
  storeFactory?: (path: string) => TableStore
}

/** Define a table's fields and primary keys without writing rows. */
export class TableDefineExecutor implements NodeExecutor {
  private readonly stores = new Set<TableStore>()

  constructor(private readonly options: TableDefineExecutorOptions) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as TableDefineInput
    if (typeof input.table !== 'string' || input.table.trim() === '') {
      throw new Error('data.table_define requires a non-empty table name')
    }
    if (!Array.isArray(input.fields) || input.fields.length === 0) {
      throw new Error('data.table_define requires a non-empty fields array')
    }
    const keyFields = Array.isArray(input.keyFields)
      ? input.keyFields.filter(
          (field): field is string => typeof field === 'string',
        )
      : []
    const fields: DatasetField[] = input.fields.map((field, index) => {
      if (field == null || typeof field !== 'object' || Array.isArray(field)) {
        throw new Error(`field ${index} must be a JSON object`)
      }
      const record = field as Record<string, unknown>
      if (typeof record.name !== 'string' || record.name.trim() === '') {
        throw new Error(`field ${index} requires a non-empty name`)
      }
      return {
        name: record.name.trim(),
        valueType:
          typeof record.valueType === 'string'
            ? record.valueType
            : 'string',
        ...(keyFields.includes(record.name.trim())
          ? { isPrimaryKey: true }
          : {}),
      }
    })
    for (const key of keyFields) {
      if (!fields.some((field) => field.name === key)) {
        throw new Error(`key field "${key}" is not in the field list`)
      }
    }

    const taskId = context.runContext.taskId
    if (!isValidTaskId(taskId)) {
      throw new Error(`invalid task id "${taskId}"`)
    }
    const store = await this.storeFor(taskId)
    try {
      const table = store.ensureNamedTable(input.table.trim(), fields)
      return {
        defined: true,
        table: table.id,
        name: table.name,
        fields: store.schema(table.id),
      }
    } finally {
      store.close()
      this.stores.delete(store)
    }
  }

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
