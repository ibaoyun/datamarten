/**
 * ffmpeg executors split by verb.
 *
 * One capability per operation avoids a single ffmpeg node with a dozen
 * mutually exclusive fields. Arguments are passed as an array (never a shell
 * string), and every call has a timeout, cancellation, and stderr cap.
 */

import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { resolveFfmpegOutputFile } from './ffmpeg_output.ts'
import { ensureDirectory } from './fs_utils.ts'
import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

export type FfmpegOperation =
  | 'transcode'
  | 'trim'
  | 'extract_audio'
  | 'gif'
  | 'download'
  | 'run_raw'

export interface FfmpegCommand {
  args: string[]
  signal?: AbortSignal
  timeoutMs: number
}

export interface FfmpegCommandResult {
  stdout: string
  stderr: string
  exitCode: number
}

export type FfmpegRunner = (
  command: FfmpegCommand,
) => Promise<FfmpegCommandResult>

export interface FfmpegExecutorOptions {
  binary?: string
  runner?: FfmpegRunner
}

interface CommonInput {
  overwrite?: unknown
  timeoutMs?: unknown
}

const MAX_STDERR_BYTES = 1024 * 1024

/** Execute one ffmpeg verb. */
export class FfmpegExecutor implements NodeExecutor {
  private readonly binary: string
  private readonly runner: FfmpegRunner

  constructor(
    private readonly operation: FfmpegOperation,
    options: FfmpegExecutorOptions = {},
  ) {
    this.binary = options.binary ?? 'ffmpeg'
    this.runner = options.runner ?? defaultRunner(this.binary)
  }

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as Record<string, unknown> & CommonInput
    const outputFile =
      this.operation === 'run_raw'
        ? undefined
        : await resolveFfmpegOutputFile(this.operation, input)
    const { args } = buildArgs(this.operation, input, outputFile)
    if (outputFile !== undefined) {
      const parent = dirname(outputFile)
      if (parent !== '' && parent !== '.') {
        await ensureDirectory(parent)
      }
    }
    const timeoutMs = clampTimeout(input.timeoutMs)
    const startedAt = Date.now()
    const result = await this.runner({
      args,
      ...(context.signal !== undefined ? { signal: context.signal } : {}),
      timeoutMs,
    })
    return {
      ok: result.exitCode === 0,
      exitCode: result.exitCode,
      ...(outputFile !== undefined ? { outputFile } : {}),
      stderr: result.stderr,
      durationMs: Date.now() - startedAt,
    }
  }
}

function buildArgs(
  operation: FfmpegOperation,
  input: Record<string, unknown>,
  outputFile: string | undefined,
): { args: string[] } {
  if (operation === 'run_raw') {
    if (!Array.isArray(input.args) || input.args.length === 0) {
      throw new Error('ffmpeg.run_raw requires a non-empty args array')
    }
    const args = input.args.map((item, index) => {
      if (typeof item !== 'string') {
        throw new Error(`ffmpeg.run_raw args[${index}] must be a string`)
      }
      return item
    })
    return { args }
  }

  if (outputFile === undefined) {
    throw new Error(`ffmpeg.${operation} requires an output file`)
  }
  const common = [
    '-hide_banner',
    '-loglevel',
    'error',
    ...(input.overwrite === false ? [] : ['-y']),
  ]

  switch (operation) {
    case 'transcode': {
      const inputFile = requireString(input.inputFile, 'inputFile').trim()
      const args = [...common, '-i', inputFile]
      optional(args, '-c:v', input.videoCodec)
      optional(args, '-c:a', input.audioCodec)
      optional(args, '-b:v', input.bitrate)
      args.push(outputFile)
      return { args }
    }
    case 'trim': {
      const inputFile = requireString(input.inputFile, 'inputFile').trim()
      const start = optionalString(input.start) ?? '0'
      const duration = optionalString(input.duration)
      const args = [...common, '-ss', start, '-i', inputFile]
      if (duration !== undefined) args.push('-t', duration)
      args.push('-c', 'copy', outputFile)
      return { args }
    }
    case 'extract_audio': {
      const inputFile = requireString(input.inputFile, 'inputFile').trim()
      const format = (optionalString(input.format) ?? 'mp3').toLowerCase()
      const codec =
        format === 'mp3'
          ? 'libmp3lame'
          : format === 'wav'
            ? 'pcm_s16le'
            : format === 'aac' || format === 'm4a'
              ? 'aac'
              : 'copy'
      const args = [...common, '-i', inputFile, '-vn', '-c:a', codec]
      optional(args, '-b:a', input.bitrate)
      args.push(outputFile)
      return { args }
    }
    case 'gif': {
      const inputFile = requireString(input.inputFile, 'inputFile').trim()
      const start = optionalString(input.start) ?? '0'
      const duration = optionalString(input.duration)
      const fps = clampNumber(input.fps, 10, 1, 60)
      const width = clampNumber(input.width, 480, 16, 4096)
      const args = [...common, '-ss', start, '-i', inputFile]
      if (duration !== undefined) args.push('-t', duration)
      args.push(
        '-vf',
        `fps=${fps},scale=${width}:-1:flags=lanczos`,
        outputFile,
      )
      return { args }
    }
    case 'download': {
      const url = requireString(input.url, 'url')
      const args = [...common, '-i', url, '-c', 'copy', outputFile]
      return { args }
    }
    default:
      throw new Error(`unsupported ffmpeg operation "${operation}"`)
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`ffmpeg requires a non-empty ${field}`)
  }
  return value
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function optional(
  args: string[],
  flag: string,
  value: unknown,
): void {
  const text = optionalString(value)
  if (text !== undefined && text.toLowerCase() !== 'auto') {
    args.push(flag, text)
  }
}

function clampTimeout(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 300_000
  return Math.min(Math.max(Math.trunc(value), 1000), 1_800_000)
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}

function defaultRunner(binary: string): FfmpegRunner {
  return (command) =>
    new Promise((resolve, reject) => {
      const child = spawn(binary, command.args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (result: FfmpegCommandResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        command.signal?.removeEventListener('abort', abort)
        resolve(result)
      }
      const fail = (error: Error): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        command.signal?.removeEventListener('abort', abort)
        reject(error)
      }
      const abort = (): void => {
        child.kill()
        fail(new Error('ffmpeg command was cancelled'))
      }
      const timer = setTimeout(() => {
        child.kill()
        fail(
          new Error(
            `ffmpeg command timed out after ${command.timeoutMs}ms`,
          ),
        )
      }, command.timeoutMs)
      command.signal?.addEventListener('abort', abort, { once: true })
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
        if (stdout.length > MAX_STDERR_BYTES) child.kill()
      })
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
        if (stderr.length > MAX_STDERR_BYTES) child.kill()
      })
      child.on('error', (error) => fail(error))
      child.on('close', (code) =>
        finish({ stdout, stderr, exitCode: code ?? 1 }),
      )
    })
}
