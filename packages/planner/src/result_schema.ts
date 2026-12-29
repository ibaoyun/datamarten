/**
 * Confirmed result-table schema contract for collection workflows.
 *
 * A new collection flow must confirm the result table fields, value types and
 * unique key before planning. The confirmed contract is carried into the
 * planning brief and blueprint so the blueprint cannot invent or silently
 * change result fields.
 */

import { z } from 'zod'
import { PlanValidationError } from './schema.ts'

export const RESULT_TABLE_FIELD_TYPES = [
  'string',
  'integer',
  'number',
  'boolean',
  'datetime',
  'object',
  'array',
] as const
export type ResultTableFieldType = (typeof RESULT_TABLE_FIELD_TYPES)[number]

export interface ResultTableField {
  name: string
  valueType: ResultTableFieldType
  title?: string
  description?: string
  required?: boolean
}

/** Confirmed result-table structure for a task/collection flow. */
export interface ResultTableSchema {
  /** Set when the user already has a result table in the task. */
  tableId?: string
  tableName: string
  /** Unique/dedup key fields; prefer a data id, otherwise the landing URL. */
  uniqueKey: string[]
  fields: ResultTableField[]
}

const resultTableFieldSchema = z.object({
  name: z.string().trim().min(1),
  valueType: z.enum(RESULT_TABLE_FIELD_TYPES),
  title: z.string().trim().min(1).optional(),
  description: z.string().trim().min(1).optional(),
  required: z.boolean().optional(),
})

const resultTableSchemaZod = z.object({
  tableId: z.string().trim().min(1).optional(),
  tableName: z.string().trim().min(1),
  uniqueKey: z.array(z.string().trim().min(1)).min(1),
  fields: z.array(resultTableFieldSchema).min(1),
})

/**
 * Validate and normalize a result table schema. Throws PlanValidationError
 * with actionable issues so planning can fail fast instead of inventing fields.
 */
export function normalizeResultTableSchema(input: unknown): ResultTableSchema {
  const parsed = resultTableSchemaZod.safeParse(input)
  if (!parsed.success) {
    throw new PlanValidationError(
      parsed.error.issues.map((issue) => {
        const path = issue.path.join('.') || 'resultSchema'
        return `${path}: ${issue.message}`
      }),
    )
  }
  const data = parsed.data
  const issues: string[] = []
  const seenFields = new Set<string>()
  for (const field of data.fields) {
    if (seenFields.has(field.name)) {
      issues.push(`resultSchema.fields: duplicate field "${field.name}"`)
    }
    seenFields.add(field.name)
  }
  const seenKeys = new Set<string>()
  for (const key of data.uniqueKey) {
    if (seenKeys.has(key)) {
      issues.push(`resultSchema.uniqueKey: duplicate key "${key}"`)
    }
    seenKeys.add(key)
    if (!seenFields.has(key)) {
      issues.push(
        `resultSchema.uniqueKey: "${key}" is not present in fields`,
      )
    }
  }
  if (issues.length > 0) throw new PlanValidationError(issues)
  const uniqueKeys = new Set(data.uniqueKey)
  return {
    ...(data.tableId !== undefined ? { tableId: data.tableId } : {}),
    tableName: data.tableName,
    uniqueKey: [...data.uniqueKey],
    fields: data.fields.map((field) => ({
      name: field.name,
      valueType: field.valueType,
      ...(field.title !== undefined ? { title: field.title } : {}),
      ...(field.description !== undefined
        ? { description: field.description }
        : {}),
      ...(field.required !== undefined
        ? { required: field.required }
        : uniqueKeys.has(field.name)
          ? { required: true }
          : {}),
    })),
  }
}

/** Build a schema from an existing task table, preserving its field types. */
export function resultTableSchemaFromTable(
  table: {
    id: string
    name: string
    fields: ReadonlyArray<{
      name: string
      valueType: string
      isPrimaryKey?: boolean
      description?: string
    }>
  },
  uniqueKey?: readonly string[],
): ResultTableSchema {
  const fields = table.fields.map((field) => {
    const valueType = (RESULT_TABLE_FIELD_TYPES as readonly string[]).includes(
      field.valueType,
    )
      ? (field.valueType as ResultTableFieldType)
      : 'string'
    return {
      name: field.name,
      valueType,
      ...(field.description !== undefined
        ? { description: field.description }
        : {}),
      ...(field.isPrimaryKey === true ? { required: true } : {}),
    }
  })
  const primaryKeys = table.fields
    .filter((field) => field.isPrimaryKey === true)
    .map((field) => field.name)
  const resolvedKeys =
    uniqueKey !== undefined && uniqueKey.length > 0
      ? [...uniqueKey]
      : primaryKeys
  if (resolvedKeys.length === 0) {
    throw new PlanValidationError([
      `resultSchema.uniqueKey: table "${table.name}" has no primary key; specify uniqueKey explicitly (prefer data ID, otherwise landing URL)`,
    ])
  }
  return normalizeResultTableSchema({
    tableId: table.id,
    tableName: table.name,
    uniqueKey: resolvedKeys,
    fields,
  })
}

/** Convert a confirmed schema into blueprint table fields. */
export function resultSchemaToBlueprintFields(
  schema: ResultTableSchema,
): Array<{
  name: string
  valueType: ResultTableFieldType
  description?: string
  required?: boolean
}> {
  return schema.fields.map((field) => ({
    name: field.name,
    valueType: field.valueType,
    ...(field.description !== undefined
      ? { description: field.description }
      : {}),
    ...(field.required !== undefined ? { required: field.required } : {}),
  }))
}
