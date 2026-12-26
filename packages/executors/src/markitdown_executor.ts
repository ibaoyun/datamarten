/** `markitdown.convert` executor. */

import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ensureDirectory } from './fs_utils.ts'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'
import { runCliProcess, type CliRunner } from './cli_process.ts'

export interface MarkitdownConvertInput {
  inputFile: string
  outputFile?: string
  timeoutMs?: number
}

export interface MarkitdownExecutorOptions {
  binary?: string
  runner?: CliRunner
}

export class MarkitdownConvertExecutor implements NodeExecutor {
  private readonly binary: string
  private readonly runner: CliRunner

  constructor(options: MarkitdownExecutorOptions = {}) {
    this.binary = options.binary ?? 'markitdown'
    this.runner = options.runner ?? runCliProcess
  }

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as MarkitdownConvertInput
    if (typeof input?.inputFile !== 'string' || input.inputFile.trim() === '') {
      throw new Error('markitdown.convert requires a non-empty inputFile')
    }
    const timeoutMs = clampTimeout(input.timeoutMs)
    const configuredOutput = input.outputFile?.trim() ?? ''
    const autoOutput =
      configuredOutput === ''
        ? join(tmpdir(), 'datamarten-markdown', `${randomUUID()}.md`)
        : undefined
    const outputFile = configuredOutput === '' ? autoOutput! : configuredOutput
    if (configuredOutput !== '') {
      const parent = dirname(outputFile)
      if (parent !== '' && parent !== '.') {
        await ensureDirectory(parent)
      }
    }
    const args = [input.inputFile.trim()]
    if (configuredOutput !== '') {
      args.push('-o', outputFile)
    }
    const startedAtMs = Date.now()
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
    }
    delete env.PYTHONLEGACYWINDOWSSTDIO
    const result = await this.runner(this.binary, args, {
      ...(context.signal !== undefined ? { signal: context.signal } : {}),
      timeoutMs,
      env,
    })
    const markdown = result.stdout.replace(/^\uFEFF/u, '')
    if (autoOutput !== undefined && result.exitCode === 0) {
      const parent = dirname(autoOutput)
      if (parent !== '' && parent !== '.') {
        await ensureDirectory(parent)
      }
      await writeFile(autoOutput, markdown, 'utf8')
    }
    return {
      ok: result.exitCode === 0,
      exitCode: result.exitCode,
      ...(autoOutput !== undefined
        ? {
            markdown,
            ...(result.exitCode === 0 ? { outputFile: autoOutput } : {}),
          }
        : { outputFile }),
      stderr: result.stderr,
      durationMs: Date.now() - startedAtMs,
    }
  }
}

function clampTimeout(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 120_000
  return Math.min(1_800_000, Math.max(1_000, Math.floor(value)))
}
