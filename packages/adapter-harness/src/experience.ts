/**
 * Append-only local experience log for prompt/planner tuning.
 *
 * Records are best-effort and must never affect the agent loop. Sensitive
 * values are redacted before they reach disk.
 */

import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const AUTHORING_PROMPT_VERSION = '2026-12-30.3'

const SENSITIVE_KEY =
  /(authorization|cookie|password|secret|token|api[-_]?key|credential)/i
const MAX_STRING = 4_000
const MAX_ARRAY = 50

export class ExperienceRecorder {
  private queue: Promise<void> = Promise.resolve()
  private readonly path: string | undefined

  constructor(dataDir?: string) {
    this.path =
      dataDir === undefined
        ? undefined
        : join(dataDir, 'experience', 'episodes.jsonl')
  }

  record(record: Record<string, unknown>): void {
    const path = this.path
    if (path === undefined) return
    const line = JSON.stringify({
      at: new Date().toISOString(),
      ...(redact(record) as Record<string, unknown>),
    })
    this.queue = this.queue
      .then(async () => {
        await mkdir(dirname(path), { recursive: true })
        await appendFile(path, `${line}\n`, 'utf8')
      })
      .catch(() => undefined)
  }

  async flush(): Promise<void> {
    await this.queue
  }
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[depth-limit]'
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value
  }
  if (value == null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY).map((item) => redact(item, depth + 1))
  }
  const output: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    output[key] = SENSITIVE_KEY.test(key)
      ? '[redacted]'
      : redact(child, depth + 1)
  }
  return output
}
