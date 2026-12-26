/** Data/string nodes: arithmetic, concat, replace, regex, JSON, type conversion. */

import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export class DataOperationExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      a?: unknown
      b?: unknown
      operator?: unknown
    }
    const a = requireNumber(input.a, 'a')
    const b = requireNumber(input.b, 'b')
    const operator = typeof input.operator === 'string' ? input.operator : '+'
    switch (operator) {
      case '+':
        return { value: a + b }
      case '-':
        return { value: a - b }
      case '*':
        return { value: a * b }
      case '/':
        if (b === 0) throw new Error('division by zero')
        return { value: a / b }
      case '%':
        return { value: a % b }
      case '**':
        return { value: a ** b }
      default:
        throw new Error(`unsupported operator "${operator}"`)
    }
  }
}

export class TextConstructExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      template?: unknown
      pattern?: unknown
      params?: unknown
    }
    const template =
      typeof input.template === 'string'
        ? input.template
        : typeof input.pattern === 'string'
          ? input.pattern
          : ''
    if (template.length === 0) {
      throw new Error('text.construct requires a non-empty template')
    }
    const params =
      input.params != null &&
      typeof input.params === 'object' &&
      !Array.isArray(input.params)
        ? (input.params as Record<string, unknown>)
        : {}
    let result = template
    for (const [name, value] of Object.entries(params)) {
      let text = ''
      if (value != null) {
        text =
          typeof value === 'string'
            ? value
            : typeof value === 'object'
              ? JSON.stringify(value)
              : String(value)
      }
      result = result.split(`{{${name}}}`).join(text)
    }
    return { value: result }
  }
}

export class StringReplaceExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      input?: unknown
      pattern?: unknown
      replacement?: unknown
      regex?: unknown
      flags?: unknown
    }
    const text = String(input.input ?? '')
    const pattern = String(input.pattern ?? '')
    const replacement = String(input.replacement ?? '')
    if (input.regex === true) {
      const flags = typeof input.flags === 'string' ? input.flags : 'g'
      let regex: RegExp
      try {
        regex = new RegExp(pattern, flags)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`invalid regex pattern: ${message}`)
      }
      return { value: text.replace(regex, replacement) }
    }
    return { value: text.split(pattern).join(replacement) }
  }
}

export class TextRegexExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      input?: unknown
      pattern?: unknown
      flags?: unknown
      format?: unknown
      asArray?: unknown
      isArray?: unknown
      resultType?: unknown
    }
    const pattern = String(input.pattern ?? '')
    if (pattern.length === 0) {
      throw new Error('data.regex requires a non-empty pattern')
    }
    const rawFlags = typeof input.flags === 'string' ? input.flags : 'g'
    const flags = rawFlags.includes('g') ? rawFlags : `${rawFlags}g`
    let regex: RegExp
    try {
      regex = new RegExp(pattern, flags)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`invalid regex pattern: ${message}`)
    }
    const text = String(input.input ?? '')
    const template =
      typeof input.format === 'string' ? input.format : ''
    const asArray = input.asArray === true || input.isArray === true
    const resultType =
      typeof input.resultType === 'string' ? input.resultType : 'string'
    const results: unknown[] = []
    let match = regex.exec(text)
    while (match !== null) {
      const raw =
        template.length === 0
          ? match[0]
          : template.replace(/\$(\d+)/g, (_placeholder, digits: string) => {
              const index = Number(digits)
              if (index === 0) return match![0]
              if (!Number.isInteger(index) || index >= match!.length) {
                throw new Error(`capture group $${digits} does not exist`)
              }
              const group = match![index]
              if (group === undefined || group === null) {
                throw new Error(`capture group $${digits} did not match`)
              }
              return group
            })
      results.push(convertRegexResult(raw, resultType))
      if (match[0].length === 0) regex.lastIndex += 1
      match = regex.exec(text)
    }
    return {
      value: asArray ? results : (results[0] ?? null),
      count: results.length,
    }
  }
}

function convertRegexResult(value: string, resultType: string): unknown {
  switch (resultType) {
    case 'integer': {
      const number = Number(value.trim())
      if (!Number.isFinite(number)) {
        throw new Error(`cannot convert ${JSON.stringify(value)} to integer`)
      }
      return Math.trunc(number)
    }
    case 'number': {
      const number = Number(value.trim())
      if (!Number.isFinite(number)) {
        throw new Error(`cannot convert ${JSON.stringify(value)} to number`)
      }
      return number
    }
    case 'boolean': {
      const normalized = value.trim().toLowerCase()
      return normalized === 'true' || normalized === '1'
    }
    default:
      return value
  }
}

export class JsonParseExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { text?: unknown }
    if (typeof input.text !== 'string') {
      throw new Error('data.json_parse requires a string "text"')
    }
    try {
      return { value: JSON.parse(input.text) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`invalid JSON text: ${message}`)
    }
  }
}

export class JsonStringifyExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { value?: unknown }
    if (input.value === undefined) {
      throw new Error('data.json_stringify requires a "value"')
    }
    return { text: JSON.stringify(input.value) }
  }
}

export class TypeConvertExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { value?: unknown; targetType?: unknown }
    const target =
      typeof input.targetType === 'string' ? input.targetType : 'string'
    const value = input.value
    switch (target) {
      case 'integer': {
        const number = Number(value)
        if (!Number.isFinite(number)) {
          throw new Error(`cannot convert ${JSON.stringify(value)} to integer`)
        }
        return { value: Math.trunc(number) }
      }
      case 'number': {
        const number = Number(value)
        if (!Number.isFinite(number)) {
          throw new Error(`cannot convert ${JSON.stringify(value)} to number`)
        }
        return { value: number }
      }
      case 'boolean':
        return {
          value:
            value === true ||
            (typeof value === 'string' &&
              (value.trim().toLowerCase() === 'true' ||
                value.trim() === '1')) ||
            value === 1,
        }
      case 'array': {
        if (Array.isArray(value)) return { value }
        if (typeof value === 'string') {
          try {
            const parsed = JSON.parse(value) as unknown
            if (Array.isArray(parsed)) return { value: parsed }
          } catch {
            // Fall through to wrapping the scalar value.
          }
        }
        return { value: [value] }
      }
      case 'object': {
        if (
          value !== null &&
          typeof value === 'object' &&
          !Array.isArray(value)
        ) {
          return { value }
        }
        if (typeof value === 'string') {
          try {
            const parsed = JSON.parse(value) as unknown
            if (
              parsed !== null &&
              typeof parsed === 'object' &&
              !Array.isArray(parsed)
            ) {
              return { value: parsed }
            }
          } catch {
            // Fall through to wrapping the scalar value.
          }
        }
        return { value: { data: value } }
      }
      default:
        if (value !== null && typeof value === 'object') {
          return { value: JSON.stringify(value) }
        }
        return { value: String(value ?? '') }
    }
  }
}

function requireNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number`)
  }
  return value
}
