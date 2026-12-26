/** `curl.run` executor. */

import { ensureDirectory } from './fs_utils.ts'
import { dirname } from 'node:path'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'
import {
  runCliProcess,
  type CliProcessResult,
  type CliRunner,
} from './cli_process.ts'

export interface CurlRunInput {
  url: string
  method?: string
  headers?: Record<string, unknown>
  body?: string
  cookie?: string
  username?: string
  password?: string
  outputFile?: string
  followRedirects?: boolean
  insecure?: boolean
  timeoutMs?: number
}

export interface CurlRunExecutorOptions {
  binary?: string
  runner?: CliRunner
}

export class CurlRunExecutor implements NodeExecutor {
  private readonly binary: string
  private readonly runner: CliRunner

  constructor(options: CurlRunExecutorOptions = {}) {
    this.binary = options.binary ?? 'curl'
    this.runner = options.runner ?? runCliProcess
  }

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as CurlRunInput
    if (typeof input?.url !== 'string' || input.url.trim() === '') {
      throw new Error('curl.run requires a non-empty url')
    }
    const method = (input.method ?? 'GET').toUpperCase()
    const timeoutMs = normalizeTimeout(input.timeoutMs)
    const args = ['-sS']
    if (timeoutMs !== null) {
      args.push('--max-time', String(Math.ceil(timeoutMs / 1000)))
    }
    if (input.followRedirects !== false) args.push('-L')
    if (input.insecure === true) args.push('-k')
    args.push('-X', method)
    for (const [key, value] of Object.entries(input.headers ?? {})) {
      if (key.trim() !== '') args.push('-H', `${key}: ${String(value)}`)
    }
    const cookie =
      typeof input.cookie === 'string' ? input.cookie.trim() : ''
    if (cookie !== '') args.push('-b', cookie)
    const username =
      typeof input.username === 'string' ? input.username.trim() : ''
    if (username !== '') {
      const password = typeof input.password === 'string' ? input.password : ''
      args.push('-u', `${username}:${password}`)
    }
    if (input.body !== undefined && input.body !== '') {
      args.push('--data-binary', '@-')
    }
    const outputFile =
      typeof input.outputFile === 'string' ? input.outputFile.trim() : ''
    if (outputFile !== '') {
      const parent = dirname(outputFile)
      if (parent !== '' && parent !== '.') {
        await ensureDirectory(parent)
      }
      args.push('-o', outputFile)
    }
    args.push(input.url)

    const startedAt = Date.now()
    const result = await this.runner(this.binary, args, {
      ...(input.body !== undefined ? { stdin: input.body } : {}),
      ...(context.signal !== undefined ? { signal: context.signal } : {}),
      timeoutMs,
    })
    return toCurlOutput(result, input, startedAt)
  }
}

function toCurlOutput(
  result: CliProcessResult,
  input: CurlRunInput,
  startedAt: number,
): Record<string, unknown> {
  const outputFile =
    typeof input.outputFile === 'string' ? input.outputFile.trim() : ''
  return {
    ok: result.exitCode === 0,
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    ...(outputFile !== '' ? { outputFile } : {}),
    durationMs: Date.now() - startedAt,
  }
}

function normalizeTimeout(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 120000
  const milliseconds = Math.trunc(value)
  if (milliseconds <= 0) return null
  return Math.max(milliseconds, 1000)
}
