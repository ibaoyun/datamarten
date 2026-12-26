/** `data.table_query` executor: read, filter, and page task records. */

import { join } from 'node:path'
import {
  isValidTaskId,
  type NodeExecutor,
  type NodeExecutorContext,
} from '@datamarten/core'
import { TableStore } from '@datamarten/dataset'

export interface TableQueryInput {
  table?: unknown
  where?: unknown
  conditions?: unknown
  logic?: unknown
  limit?: unknown
  offset?: unknown
  fromCursor?: unknown
  moveCursor?: unknown
}

interface TableQueryCondition {
  field: string
  operator: string
  value: unknown
}

export interface TableQueryExecutorOptions {
  dataDir: string
  resolveTaskDir?: (taskId: string) => string | Promise<string>
  storeFactory?: (path: string) => TableStore
}

/** Read records from the task database with equality filters. */
export class TableQueryExecutor implements NodeExecutor {
  private readonly stores = new Set<TableStore>()

  constructor(private readonly options: TableQueryExecutorOptions) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as TableQueryInput
    if (typeof input.table !== 'string' || input.table.trim() === '') {
      throw new Error('data.table_query requires a non-empty table name')
    }
    const conditions = normalizeConditions(input.conditions, input.where)
    const logic = input.logic === 'or' ? 'or' : 'and'
    const limit = integer(input.limit, 100, 1, 10_000)
    const offset = integer(input.offset, 0, 0, Number.MAX_SAFE_INTEGER)

    const taskId = context.runContext.taskId
    if (!isValidTaskId(taskId)) {
      throw new Error(`invalid task id "${taskId}"`)
    }
    const store = await this.storeFor(taskId)
    try {
    const tableId = store.resolveTableId(input.table.trim())
    if (tableId == null) {
      return { rows: [], count: 0, cursorPosition: 0 }
    }
    let entries = store.readRecordsWithIds(tableId)
    if (input.fromCursor === true) {
      const cursor = store.cursorRowId(tableId)
      if (cursor != null) {
        const index = entries.findIndex((entry) => entry.rowId === cursor)
        // A cursor that is no longer on a row means the cursor has reached the
        // end (or its row was deleted); it must read empty instead of wrapping
        // back to the first row.
        entries = index >= 0 ? entries.slice(index) : []
      }
    }
    const filtered = entries
      .map((entry) => entry.data)
      .filter((row) => matchesConditions(row, conditions, logic))
    const rows = filtered.slice(offset, offset + limit)
    if (input.moveCursor === true && rows.length > 0) {
      const last = rows[rows.length - 1]
      const index = last == null
        ? -1
        : entries.findIndex((entry) => entry.data === last)
      const next =
        index >= 0 && index + 1 < entries.length
          ? entries[index + 1]!.rowId
          : Number.MAX_SAFE_INTEGER
      store.setCursorRowId(tableId, next)
    }
    return {
      rows,
      count: filtered.length,
      cursorPosition: store.cursorPosition(tableId),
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

/** Read exactly one record, optionally from/advancing the table cursor. */
export class TableReadExecutor implements NodeExecutor {
  private readonly query: TableQueryExecutor

  constructor(options: TableQueryExecutorOptions) {
    this.query = new TableQueryExecutor(options)
  }

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input =
      context.input != null && typeof context.input === 'object'
        ? (context.input as Record<string, unknown>)
        : {}
    const result = (await this.query.execute({
      ...context,
      input: {
        ...input,
        fromCursor: true,
        limit: 1,
        offset: 0,
      },
    })) as {
      rows?: unknown[]
      cursorPosition?: number
    }
    const rows = Array.isArray(result.rows) ? result.rows : []
    return {
      row: rows[0] ?? null,
      found: rows.length > 0,
      cursorPosition: result.cursorPosition ?? 0,
    }
  }

  close(): void {
    this.query.close()
  }
}

function normalizeConditions(
  rawConditions: unknown,
  rawWhere: unknown,
): TableQueryCondition[] {
  const result: TableQueryCondition[] = []
  if (Array.isArray(rawConditions)) {
    for (const item of rawConditions) {
      if (item == null || typeof item !== 'object' || Array.isArray(item)) {
        continue
      }
      const record = item as Record<string, unknown>
      const field = typeof record['field'] === 'string'
        ? record['field'].trim()
        : ''
      if (field.length === 0) continue
      result.push({
        field,
        operator:
          typeof record['operator'] === 'string'
            ? record['operator']
            : 'equals',
        value: record['value'],
      })
    }
  }
  if (
    rawConditions == null &&
    rawWhere != null &&
    typeof rawWhere === 'object' &&
    !Array.isArray(rawWhere)
  ) {
    for (const [field, value] of Object.entries(
      rawWhere as Record<string, unknown>,
    )) {
      if (field.trim().length > 0) {
        result.push({ field, operator: 'equals', value })
      }
    }
  }
  return result
}

function matchesConditions(
  row: Record<string, unknown>,
  conditions: readonly TableQueryCondition[],
  logic: 'and' | 'or',
): boolean {
  if (conditions.length === 0) return true
  const checks = conditions.map((condition) => {
    const actual = readField(row, condition.field)
    return evaluateCondition(actual, condition.operator, condition.value)
  })
  return logic === 'and' ? checks.every(Boolean) : checks.some(Boolean)
}

function readField(
  row: Record<string, unknown>,
  field: string,
): unknown {
  if (Object.prototype.hasOwnProperty.call(row, field)) return row[field]
  const lower = field.toLowerCase()
  for (const [key, value] of Object.entries(row)) {
    if (key.toLowerCase() === lower) return value
  }
  return undefined
}

function evaluateCondition(
  actual: unknown,
  operator: string,
  expected: unknown,
): boolean {
  if (operator === 'in' || operator === 'notIn') {
    const list = normalizeList(expected)
    const matched =
      actual != null &&
      list.some((candidate) => equal(actual, candidate))
    return operator === 'in' ? matched : actual != null && !matched
  }
  if (actual == null) return false
  switch (operator) {
    case 'notEquals':
      return !equal(actual, expected)
    case 'greaterThan':
      return compare(actual, expected) > 0
    case 'greaterThanOrEqual':
      return compare(actual, expected) >= 0
    case 'lessThan':
      return compare(actual, expected) < 0
    case 'lessThanOrEqual':
      return compare(actual, expected) <= 0
    case 'contains':
      return contains(actual, expected)
    case 'startsWith':
      return String(actual).startsWith(String(expected ?? ''))
    case 'endsWith':
      return String(actual).endsWith(String(expected ?? ''))
    case 'equals':
    default:
      return equal(actual, expected)
  }
}

function equal(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true
  if (actual == null || expected == null) return false
  if (typeof actual === 'object' || typeof expected === 'object') {
    if (typeof actual === 'object' && typeof expected === 'object') {
      return JSON.stringify(actual) === JSON.stringify(expected)
    }
    return false
  }
  if (typeof actual === 'number' || typeof expected === 'number') {
    const left = Number(actual)
    const right = Number(expected)
    if (Number.isFinite(left) && Number.isFinite(right)) return left === right
  }
  if (typeof actual === 'boolean' || typeof expected === 'boolean') {
    return String(actual).toLowerCase() === String(expected).toLowerCase()
  }
  return String(actual) === String(expected)
}

function compare(actual: unknown, expected: unknown): number {
  const leftNumber = Number(actual)
  const rightNumber = Number(expected)
  if (
    typeof actual !== 'boolean' &&
    typeof expected !== 'boolean' &&
    actual !== '' &&
    expected !== '' &&
    Number.isFinite(leftNumber) &&
    Number.isFinite(rightNumber)
  ) {
    return leftNumber - rightNumber
  }
  const left = String(actual)
  const right = String(expected ?? '')
  if (left === right) return 0
  return left < right ? -1 : 1
}

function contains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual)) {
    return actual.some((item) => equal(item, expected))
  }
  if (typeof actual === 'string') {
    return actual.includes(String(expected ?? ''))
  }
  if (actual != null && typeof actual === 'object') {
    return JSON.stringify(actual).includes(String(expected ?? ''))
  }
  return false
}

function normalizeList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length === 0) return []
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown
        if (Array.isArray(parsed)) return parsed
      } catch {
        // Fall through to a single scalar value.
      }
    }
    return [value]
  }
  return value == null ? [] : [value]
}

function integer(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}
