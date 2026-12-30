import { FeatureLibraryError } from './natural_key.ts'

export type FeatureContent = Record<string, unknown>

export interface FeatureRecord {
  featureKey: string
  content: string
  updatedAt: string
}

export interface ImportFeaturesSummary {
  added: number
  updated: number
  invalid: number
  total: number
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
  )
}

/** Parse feature content; the canonical format is a JSON object. */
export function parseFeatureContent(input: unknown): FeatureContent {
  let value = input
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (trimmed.length === 0) {
      throw new FeatureLibraryError('feature content must be a JSON object')
    }
    try {
      value = JSON.parse(trimmed)
    } catch {
      throw new FeatureLibraryError(
        'feature content must be valid JSON object text',
      )
    }
  }
  if (!isPlainObject(value)) {
    throw new FeatureLibraryError(
      'feature content must be a JSON object',
    )
  }
  return value
}

/** Serialize feature content in a stable, AI-readable JSON format. */
export function serializeFeatureContent(value: unknown): string {
  return `${JSON.stringify(parseFeatureContent(value), null, 2)}\n`
}

/** Merge incoming content into existing content without replacing unknown keys. */
export function mergeFeatureContent(
  existing: FeatureContent,
  incoming: FeatureContent,
): FeatureContent {
  return mergeValue(existing, incoming) as FeatureContent
}

function mergeValue(existing: unknown, incoming: unknown): unknown {
  if (isPlainObject(existing) && isPlainObject(incoming)) {
    const merged: Record<string, unknown> = { ...existing }
    for (const [key, value] of Object.entries(incoming)) {
      merged[key] =
        key in existing
          ? mergeValue(existing[key], value)
          : cloneValue(value)
    }
    return merged
  }
  if (Array.isArray(existing) && Array.isArray(incoming)) {
    const seen = new Set<string>()
    const merged: unknown[] = []
    for (const item of [...existing, ...incoming]) {
      const identity = stableValueKey(item)
      if (seen.has(identity)) continue
      seen.add(identity)
      merged.push(cloneValue(item))
    }
    return merged
  }
  return cloneValue(incoming)
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item))
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, cloneValue(child)]),
    )
  }
  return value
}

function stableValueKey(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return `${typeof value}:${String(value)}`
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableValueKey(item)).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([key, child]) =>
        `${JSON.stringify(key)}:${stableValueKey(child)}`,
    )
  return `{${entries.join(',')}}`
}

const SENSITIVE_KEY =
  /(authorization|cookie|password|passwd|secret|token|api[-_]?key|credential)/iu

/** Redact obvious secrets before exporting a shareable feature database. */
export function sanitizeFeatureContent(value: unknown, depth = 0): unknown {
  if (depth > 30) return '[depth-limit]'
  if (typeof value === 'string') {
    return value
      .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/gu, '[REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gu, 'Bearer [REDACTED]')
      .replace(
        /(x-api-key|authorization|cookie|api[-_]?key|password|token)\s*[:=]\s*(?!Bearer\b)[^\s,;"']+/giu,
        '$1=[REDACTED]',
      )
      .replace(
        /[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\s"']+/gu,
        '[LOCAL_PATH]',
      )
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeFeatureContent(item, depth + 1))
  }
  if (isPlainObject(value)) {
    const output: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) {
        output[key] = '[REDACTED]'
      } else if (key.toLowerCase() === 'sampleitems') {
        continue
      } else {
        output[key] = sanitizeFeatureContent(child, depth + 1)
      }
    }
    return output
  }
  return value
}
