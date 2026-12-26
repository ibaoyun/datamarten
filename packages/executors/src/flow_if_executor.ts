/** `flow.if` executor: evaluate one dataC-style comparison. */

import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export type IfOperator =
  | 'equals'
  | 'notEquals'
  | 'greaterThan'
  | 'greaterThanOrEqual'
  | 'lessThan'
  | 'lessThanOrEqual'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'in'
  | 'notIn'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'isNull'
  | 'isNotNull'
  | 'isTrue'
  | 'isFalse'

export class FlowIfExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      left?: unknown
      operator?: unknown
      right?: unknown
    }
    const operator =
      typeof input.operator === 'string' ? input.operator : 'equals'
    const left = input.left
    const right = input.right
    const result = evaluate(operator, left, right)
    return { result, operator, left, right }
  }
}

export function evaluate(
  operator: string,
  left: unknown,
  right?: unknown,
): boolean {
  const ignoreCase = true
  switch (operator) {
    case 'equals':
      return equal(left, right, ignoreCase)
    case 'notEquals':
      return !equal(left, right, ignoreCase)
    case 'greaterThan':
      return compare(left, right, ignoreCase) > 0
    case 'greaterThanOrEqual':
      return compare(left, right, ignoreCase) >= 0
    case 'lessThan':
      return compare(left, right, ignoreCase) < 0
    case 'lessThanOrEqual':
      return compare(left, right, ignoreCase) <= 0
    case 'contains':
      return contains(left, right, ignoreCase)
    case 'notContains':
      return !contains(left, right, ignoreCase)
    case 'startsWith':
      return text(left, ignoreCase).startsWith(text(right, ignoreCase))
    case 'endsWith':
      return text(left, ignoreCase).endsWith(text(right, ignoreCase))
    case 'in':
      return asList(right).some((item) => equal(left, item, ignoreCase))
    case 'notIn':
      return !asList(right).some((item) => equal(left, item, ignoreCase))
    case 'lengthEquals':
      return lengthCompare(left, right, (a, b) => a === b)
    case 'lengthNotEquals':
      return lengthCompare(left, right, (a, b) => a !== b)
    case 'lengthGreaterThan':
      return lengthCompare(left, right, (a, b) => a > b)
    case 'lengthGreaterThanOrEqual':
      return lengthCompare(left, right, (a, b) => a >= b)
    case 'lengthLessThan':
      return lengthCompare(left, right, (a, b) => a < b)
    case 'lengthLessThanOrEqual':
      return lengthCompare(left, right, (a, b) => a <= b)
    case 'isEmpty':
      return empty(left)
    case 'isNotEmpty':
      return !empty(left)
    case 'isNull':
      return left == null
    case 'isNotNull':
      return left != null
    case 'isTrue':
      return left === true || text(left, true) === 'true'
    case 'isFalse':
      return left === false || text(left, true) === 'false'
    default:
      throw new Error(`unsupported flow.if operator "${operator}"`)
  }
}

function equal(left: unknown, right: unknown, ignoreCase: boolean): boolean {
  if (left == null || right == null) return left === right
  if (typeof left === 'number' || typeof right === 'number') {
    const a = numeric(left)
    const b = numeric(right)
    if (a != null && b != null) return a === b
  }
  if (typeof left === 'boolean' || typeof right === 'boolean') {
    const a = boolean(left)
    const b = boolean(right)
    if (a != null && b != null) return a === b
  }
  if (typeof left === 'object' && typeof right === 'object') {
    return JSON.stringify(left) === JSON.stringify(right)
  }
  return text(left, ignoreCase) === text(right, ignoreCase)
}

function compare(left: unknown, right: unknown, ignoreCase: boolean): number {
  const a = numeric(left) ?? dateNumber(left)
  const b = numeric(right) ?? dateNumber(right)
  if (a != null && b != null) return a === b ? 0 : a < b ? -1 : 1
  return text(left, ignoreCase).localeCompare(text(right, ignoreCase))
}

function dateNumber(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function lengthCompare(
  value: unknown,
  expected: unknown,
  compare: (actual: number, expected: number) => boolean,
): boolean {
  if (!Array.isArray(value) && typeof value !== 'string') return false
  const target = numeric(expected)
  if (target == null) return false
  return compare(value.length, target)
}

function contains(left: unknown, right: unknown, ignoreCase: boolean): boolean {
  if (Array.isArray(left)) {
    return left.some((item) => equal(item, right, ignoreCase))
  }
  if (left != null && typeof left === 'object') {
    return Object.values(left as Record<string, unknown>).some((item) =>
      equal(item, right, ignoreCase),
    )
  }
  return text(left, ignoreCase).includes(text(right, ignoreCase))
}

function empty(value: unknown): boolean {
  if (value == null) return true
  if (typeof value === 'string') return value.length === 0
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value).length === 0
  return false
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) return parsed
      } catch {
        // Fall through to a single scalar.
      }
    }
    return trimmed === '' ? [] : [value]
  }
  return value == null ? [] : [value]
}

function numeric(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function boolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true') return true
    if (normalized === 'false') return false
  }
  return undefined
}

function text(value: unknown, ignoreCase: boolean): string {
  const result =
    value == null
      ? ''
      : typeof value === 'string'
      ? value
      : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value)
  return ignoreCase ? result.toLowerCase() : result
}
