/** Date/time formatting, boundaries and arithmetic. */

import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

function parseDate(value: unknown): Date {
  if (value === undefined || value === null || value === '') return new Date()
  if (value instanceof Date) return value
  if (typeof value === 'number') {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date
    throw new Error(`invalid date value: ${String(value)}`)
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return new Date()
    const dateOnly = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed)
    if (dateOnly !== null) {
      const date = new Date(
        Number(dateOnly[1]),
        Number(dateOnly[2]) - 1,
        Number(dateOnly[3]),
      )
      if (!Number.isNaN(date.getTime())) return date
    }
    const localDateTime =
      /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(
        trimmed,
      )
    if (localDateTime !== null) {
      const date = new Date(
        Number(localDateTime[1]),
        Number(localDateTime[2]) - 1,
        Number(localDateTime[3]),
        Number(localDateTime[4]),
        Number(localDateTime[5]),
        Number(localDateTime[6] ?? 0),
      )
      if (!Number.isNaN(date.getTime())) return date
    }
    const date = new Date(trimmed)
    if (!Number.isNaN(date.getTime())) return date
  }
  throw new Error(`invalid date value: ${String(value)}`)
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0')
}

export class DateTimeFormatExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { value?: unknown; format?: unknown }
    const date = parseDate(input.value)
    const format = typeof input.format === 'string' ? input.format : 'YYYY-MM-DD HH:mm:ss'
    const tokens: Record<string, string> = {
      YYYY: String(date.getFullYear()),
      MM: pad(date.getMonth() + 1),
      DD: pad(date.getDate()),
      HH: pad(date.getHours()),
      mm: pad(date.getMinutes()),
      ss: pad(date.getSeconds()),
      SSS: pad(date.getMilliseconds(), 3),
    }
    return {
      value: format.replace(/YYYY|MM|DD|HH|mm|ss|SSS/g, (token) => tokens[token] ?? token),
      timestamp: date.getTime(),
      iso: date.toISOString(),
    }
  }
}

export class DateTimeBoundaryExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { value?: unknown }
    const date = parseDate(input.value)
    const year = String(date.getFullYear()).padStart(4, '0')
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return {
      start: `${year}-${month}-${day} 00:00:00`,
      end: `${year}-${month}-${day} 23:59:59.999`,
    }
  }
}

export class DateTimeOperationExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      value?: unknown
      amount?: unknown
      unit?: unknown
      operation?: unknown
    }
    const date = parseDate(input.value)
    const amount = typeof input.amount === 'number' ? input.amount : 0
    const unit = typeof input.unit === 'string' ? input.unit : 'day'
    const sign = input.operation === 'subtract' ? -1 : 1
    if (unit === 'month') date.setMonth(date.getMonth() + sign * amount)
    else if (unit === 'year') date.setFullYear(date.getFullYear() + sign * amount)
    else {
      const factor: Record<string, number> = {
        second: 1000,
        minute: 60_000,
        hour: 3_600_000,
        day: 86_400_000,
      }
      date.setTime(date.getTime() + sign * amount * (factor[unit] ?? 86_400_000))
    }
    return { value: date.toISOString(), timestamp: date.getTime() }
  }
}

export class FirstNotNullExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { values?: unknown }
    if (!Array.isArray(input.values)) {
      throw new Error('data.first_not_null requires a values array')
    }
    const index = input.values.findIndex(
      (item) =>
        item !== null &&
        item !== undefined &&
        !(typeof item === 'string' && item.length === 0),
    )
    return {
      value: index === -1 ? null : input.values[index],
      index,
      found: index !== -1,
    }
  }
}
