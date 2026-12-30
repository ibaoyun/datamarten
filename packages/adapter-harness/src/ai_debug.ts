/**
 * Optional local capture of exact AI inputs for capability/prompt debugging.
 *
 * Disabled by default. Set DATAMARTEN_AI_DEBUG=1 to append JSONL records to
 * `<dataDir>/debug/ai-inputs.jsonl` without truncating prompts. Sensitive keys
 * and common token formats are redacted before writing.
 */

import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const SENSITIVE_KEY =
  /(authorization|cookie|password|secret|token|api[-_]?key|credential)/i

export function aiDebugEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = env['DATAMARTEN_AI_DEBUG']
  if (value === undefined) return false
  return value === '1' || value.toLowerCase() === 'true'
}

export function redactDebugValue(value: unknown, depth = 0): unknown {
  if (depth > 20) return '[depth-limit]'
  if (typeof value === 'string') {
    return value
      .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/gu, '[REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gu, 'Bearer [REDACTED]')
      .replace(
        /(x-api-key|authorization|cookie|api[-_]?key)\s*[:=]\s*[^\s,;"']+/giu,
        '$1=[REDACTED]',
      )
  }
  if (value == null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((item) => redactDebugValue(item, depth + 1))
  }
  const output: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    output[key] = SENSITIVE_KEY.test(key)
      ? '[redacted]'
      : redactDebugValue(child, depth + 1)
  }
  return output
}

export class AiDebugRecorder {
  private readonly filePath: string | undefined
  private queue: Promise<void> = Promise.resolve()

  constructor(
    dataDir?: string,
    env: Record<string, string | undefined> = process.env,
  ) {
    this.filePath =
      dataDir !== undefined && aiDebugEnabled(env)
        ? join(dataDir, 'debug', 'ai-inputs.jsonl')
        : undefined
  }

  get enabled(): boolean {
    return this.filePath !== undefined
  }

  record(record: Record<string, unknown>): void {
    const path = this.filePath
    if (path === undefined) return
    const line = JSON.stringify({
      at: new Date().toISOString(),
      ...(redactDebugValue(record) as Record<string, unknown>),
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
