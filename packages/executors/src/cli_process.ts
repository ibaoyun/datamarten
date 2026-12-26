/** Shared child-process runner for CLI-backed nodes. */

import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

export interface CliProcessOptions {
  stdin?: string
  signal?: AbortSignal
  timeoutMs: number | null
  maxOutputBytes?: number
  /** Explicit child environment; defaults to the parent process environment. */
  env?: NodeJS.ProcessEnv
}

export interface CliProcessResult {
  stdout: string
  stderr: string
  exitCode: number
}

export type CliRunner = (
  binary: string,
  args: readonly string[],
  options: CliProcessOptions,
) => Promise<CliProcessResult>

const DEFAULT_MAX_OUTPUT = 1024 * 1024

export const runCliProcess: CliRunner = async (binary, args, options) => {
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT
  let stdout = ''
  let stderr = ''
  let outputBytes = 0
  let timedOut = false
  let aborted = false
  const stdoutDecoder = new StringDecoder('utf8')
  const stderrDecoder = new StringDecoder('utf8')

  const child = spawn(binary, [...args], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    ...(options.env !== undefined ? { env: options.env } : {}),
  })
  const terminate = (): void => {
    if (!child.killed) child.kill()
  }
  const onAbort = (): void => {
    aborted = true
    terminate()
  }
  options.signal?.addEventListener('abort', onAbort, { once: true })
  const timer =
    options.timeoutMs === null
      ? undefined
      : setTimeout(() => {
          timedOut = true
          terminate()
        }, Math.max(1, options.timeoutMs))

  child.stdout?.on('data', (chunk: Buffer) => {
    outputBytes += chunk.length
    if (outputBytes > maxOutput) {
      terminate()
      return
    }
    stdout += stdoutDecoder.write(chunk)
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    if (stderr.length < maxOutput) stderr += stderrDecoder.write(chunk)
  })

  try {
    child.stdin?.end(options.stdin ?? '')
    const exitCode = await new Promise<number>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => resolve(code ?? 1))
    })
    stdout += stdoutDecoder.end()
    stderr += stderrDecoder.end()
    if (timedOut) throw new Error(`${binary} timed out after ${options.timeoutMs}ms`)
    if (aborted) throw new Error(`${binary} was cancelled`)
    if (outputBytes > maxOutput) throw new Error(`${binary} output exceeded ${maxOutput} bytes`)
    return { stdout, stderr, exitCode }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}
