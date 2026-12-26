/** Data transformation nodes: objects, arrays, system values, task variables. */

import { randomUUID } from 'node:crypto'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

function asObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('value must be an object')
  }
  return value as Record<string, unknown>
}

export class ObjectMakeExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { values?: unknown }
    return { object: { ...asObject(input.values ?? {}) } }
  }
}

export class ObjectMergeExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { objects?: unknown }
    if (!Array.isArray(input.objects)) {
      throw new Error('data.object_merge requires an objects array')
    }
    const result: Record<string, unknown> = {}
    for (const item of input.objects) {
      if (item == null) continue
      if (Array.isArray(item)) {
        for (const entry of item) {
          if (entry != null) Object.assign(result, asObject(entry))
        }
        continue
      }
      Object.assign(result, asObject(item))
    }
    return { object: result }
  }
}

export class ObjectDestructExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      source?: unknown
      properties?: unknown
    }
    let sourceValue = input.source
    if (typeof sourceValue === 'string') {
      try {
        sourceValue = JSON.parse(sourceValue) as unknown
      } catch {
        throw new Error('data.object_destruct source is not valid JSON')
      }
    }
    const source = asObject(sourceValue)
    const result: Record<string, unknown> = {}
    if (!Array.isArray(input.properties)) return result
    for (const item of input.properties) {
      const name =
        typeof item === 'string'
          ? item
          : item != null && typeof item === 'object'
            ? String((item as Record<string, unknown>)['name'] ?? '')
            : ''
      if (name.length === 0) continue
      if (!Object.prototype.hasOwnProperty.call(source, name)) continue
      const valueType =
        item != null && typeof item === 'object'
          ? (item as Record<string, unknown>)['valueType']
          : undefined
      result[name] = coerceDestructValue(
        source[name],
        typeof valueType === 'string' ? valueType : undefined,
      )
    }
    return result
  }
}

function coerceDestructValue(
  value: unknown,
  valueType: string | undefined,
): unknown {
  if (value == null || valueType === undefined) return value
  switch (valueType) {
    case 'boolean':
      if (typeof value === 'boolean') return value
      if (typeof value === 'string') {
        const lower = value.trim().toLowerCase()
        return lower === 'true' || lower === '1'
      }
      if (typeof value === 'number') return value !== 0
      return value
    case 'integer':
      if (typeof value === 'number' && Number.isFinite(value)) {
        return Math.trunc(value)
      }
      if (typeof value === 'string') {
        const parsed = Number(value.trim())
        if (Number.isFinite(parsed)) return Math.trunc(parsed)
      }
      return value
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value)) return value
      if (typeof value === 'string') {
        const parsed = Number(value.trim())
        if (Number.isFinite(parsed)) return parsed
      }
      return value
    case 'string':
      if (value !== null && typeof value === 'object') {
        return JSON.stringify(value)
      }
      return String(value)
    default:
      return value
  }
}

export class DataConstructExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { value?: unknown }
    return { value: input.value }
  }
}

export class ArrayInfoExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { value?: unknown }
    if (!Array.isArray(input.value)) {
      throw new Error('data.array_info requires an array')
    }
    return {
      length: input.value.length,
      first: input.value[0] ?? null,
      last: input.value.at(-1) ?? null,
      isEmpty: input.value.length === 0,
      uniqueCount: new Set(input.value.map((item) => JSON.stringify(item))).size,
    }
  }
}

export type SystemValueKind =
  | 'time.now'
  | 'time.timestamp'
  | 'id.uuid'
  | 'context.task_id'
  | 'context.run_id'
  | 'context.workflow_id'

/** One atomic system value per node type. */
export class SystemValueExecutor implements NodeExecutor {
  constructor(private readonly kind: SystemValueKind) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    switch (this.kind) {
      case 'time.timestamp':
        return { value: Date.now() }
      case 'id.uuid':
        return { value: randomUUID() }
      case 'context.task_id':
        return { value: context.runContext.taskId }
      case 'context.run_id':
        return { value: context.runContext.runId }
      case 'context.workflow_id':
        return { value: context.runContext.workflowId }
      case 'time.now':
      default:
        return { value: new Date().toISOString() }
    }
  }
}

export class TaskVarExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      operation?: unknown
      variableName?: unknown
      variableId?: unknown
      name?: unknown
      value?: unknown
    }
    const variables = context.runContext.variables as Record<string, unknown>
    const name =
      typeof input.variableName === 'string'
        ? input.variableName.trim()
        : typeof input.variableId === 'string'
          ? input.variableId.trim()
          : typeof input.name === 'string'
            ? input.name.trim()
            : ''
    if (name === '') {
      throw new Error('data.var requires a non-empty variableName')
    }
    const operation =
      typeof input.operation === 'string' ? input.operation : 'read'
    if (operation === 'write' || operation === 'set') {
      variables[name] = input.value
      return { name, value: input.value ?? null }
    }
    if (operation === 'remove') {
      delete variables[name]
      return { name, value: null }
    }
    return { name, value: variables[name] ?? null }
  }
}
