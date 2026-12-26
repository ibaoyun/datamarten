import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  NodeExecutor,
  NodeExecutorContext,
} from '@datamarten/core'

/** Input accepted by the `script.run` capability. */
export interface ScriptRunInput {
  script: string
  args?: Record<string, unknown>
  timeoutMs?: number
  /** V8 old-space limit; defaults to 128MB, clamped to 16..1024. */
  memoryMb?: number
}

export interface ScriptRunExecutorOptions {
  /** Enable Node's permission model; defaults to true. */
  sandbox?: boolean
}

const MAX_OUTPUT_BYTES = 1024 * 1024

/**
 * Executes `script.run` in a temporary directory with Node.
 *
 * Arguments are available as `DATAMARTEN_ARGS` (JSON) and on stdin. Output is
 * capped, the child is killed on timeout/cancellation, and non-zero exit codes
 * are returned rather than thrown.
 */
export class ScriptRunExecutor implements NodeExecutor {
  private readonly sandbox: boolean

  constructor(options: ScriptRunExecutorOptions = {}) {
    this.sandbox = options.sandbox ?? true
  }

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as ScriptRunInput
    if (typeof input?.script !== 'string' || input.script.trim() === '') {
      throw new Error('script.run requires a non-empty script')
    }

    const timeoutMs = clampTimeout(input.timeoutMs)
    const memoryMb = clampMemory(input.memoryMb)
    const directory = await mkdtemp(join(tmpdir(), 'datamarten-script-'))
    const file = join(directory, 'script.mjs')
    await writeFile(file, input.script, 'utf8')
    const startedAt = Date.now()

    const nodeArgs = [
      `--max-old-space-size=${memoryMb}`,
      ...(this.sandbox
        ? [
            '--permission',
            `--allow-fs-read=${directory}`,
            `--allow-fs-write=${directory}`,
          ]
        : []),
      file,
    ]

    const args = input.args ?? {}
    let stdout = ''
    let stderr = ''
    let outputBytes = 0
    let timedOut = false
    let overflow = false
    let aborted = false

    const child = spawn(process.execPath, nodeArgs, {
      cwd: directory,
      env: {
        ...process.env,
        DATAMARTEN_ARGS: JSON.stringify(args),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    const terminate = (): void => {
      if (!child.killed) child.kill()
    }
    const onAbort = (): void => {
      aborted = true
      terminate()
    }
    context.signal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      terminate()
    }, timeoutMs)

    try {
      child.stdin.end(JSON.stringify(args))
      child.stdout?.on('data', (chunk: Buffer) => {
        if (overflow) return
        outputBytes += chunk.length
        if (outputBytes > MAX_OUTPUT_BYTES) {
          overflow = true
          terminate()
          return
        }
        stdout += chunk.toString('utf8')
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        if (overflow) return
        outputBytes += chunk.length
        if (outputBytes > MAX_OUTPUT_BYTES) {
          overflow = true
          terminate()
          return
        }
        stderr += chunk.toString('utf8')
      })

      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject)
        child.once('close', (code) => resolve(code))
      })

      if (aborted || context.signal.aborted) {
        throw new Error('script cancelled')
      }
      if (timedOut) {
        throw new Error(`script timed out after ${timeoutMs}ms`)
      }
      if (overflow) {
        throw new Error(
          `script output exceeded ${MAX_OUTPUT_BYTES} bytes`,
        )
      }

      const code = exitCode ?? 0
      let data: unknown
      if (stdout.trim().length === 0) {
        data = ''
      } else {
        try {
          const parsed: unknown = JSON.parse(stdout)
          if (parsed !== null && typeof parsed === 'object') {
            data = parsed
          } else if (typeof parsed === 'string') {
            data = parsed
          } else {
            data = stdout
          }
        } catch {
          data = stdout
        }
      }
      const parsedObject =
        data !== null && typeof data === 'object' && !Array.isArray(data)
          ? (data as Record<string, unknown>)
          : undefined
      return {
        // Expose parsed JSON object fields at the node output root so declared
        // script outputs like $node/limit match the actual runtime data.
        ...(parsedObject ?? {}),
        ok: code === 0,
        stdout,
        stderr,
        exitCode: code,
        durationMs: Date.now() - startedAt,
        data,
      }
    } finally {
      clearTimeout(timer)
      context.signal.removeEventListener('abort', onAbort)
      if (!child.killed) child.kill()
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

function clampTimeout(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 30000
  return Math.min(Math.max(Math.trunc(value), 10), 300000)
}

function clampMemory(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 128
  return Math.min(Math.max(Math.trunc(value), 16), 1024)
}
