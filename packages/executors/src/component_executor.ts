/** Executor for script-backed custom components (`component.<id>`). */

import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'
import { ScriptRunExecutor } from './script_executor.ts'
import type { ComponentRecord } from './component_store.ts'

export type ComponentScriptResolver = (
  typeKey: string,
) => ComponentRecord | undefined

interface ScriptRunOutput {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number
  data?: unknown
}

/**
 * Run one component file through the sandboxed script runner.
 *
 * Input parameters become `DATAMARTEN_ARGS` and stdin; the script must print a
 * JSON object to stdout.
 */
export class ComponentExecutor implements NodeExecutor {
  private readonly scriptExecutor = new ScriptRunExecutor()

  constructor(
    private readonly typeKey: string,
    private readonly resolve: ComponentScriptResolver,
  ) {}

  async execute(context: NodeExecutorContext): Promise<unknown> {
    const component = this.resolve(this.typeKey)
    if (component === undefined) {
      throw new Error(`component "${this.typeKey}" is not available`)
    }
    const result = (await this.scriptExecutor.execute({
      ...context,
      input: {
        script: component.script,
        args: isPlainObject(context.input) ? context.input : {},
        timeoutMs: component.timeoutMs,
        memoryMb: component.memoryMb,
      },
    })) as ScriptRunOutput
    if (!result.ok) {
      const detail = result.stderr.trim()
      throw new Error(
        `component "${component.typeKey}" exited with code ${result.exitCode}${
          detail.length > 0 ? `: ${detail}` : ''
        }`,
      )
    }
    if (
      result.data === undefined ||
      result.data === null ||
      typeof result.data !== 'object' ||
      Array.isArray(result.data)
    ) {
      throw new Error(
        `component "${component.typeKey}" must print one JSON object to stdout`,
      )
    }
    return result.data
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}
