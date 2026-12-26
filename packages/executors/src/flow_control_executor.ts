/** Flow control: wait, output, return, exception and counters. */

import type { NodeExecutor, NodeExecutorContext } from '@datamarten/core'

interface CounterState {
  current: number
  working: boolean
}

const counters = new Map<string, CounterState>()

function counterKey(context: NodeExecutorContext): string {
  return `${context.runContext.taskId}/${context.runContext.runId}:${context.node.id}`
}

/** Reset a counter node's current value for one run (editor debug reset). */
export function resetFlowCounter(
  taskId: string,
  runId: string,
  nodeId: string,
): boolean {
  counters.set(`${taskId}/${runId}:${nodeId}`, { current: 0, working: false })
  return true
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('flow.wait was cancelled'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('flow.wait was cancelled'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export class FlowStartExecutor implements NodeExecutor {
  async execute(_context: NodeExecutorContext): Promise<unknown> {
    return {}
  }
}

export class FlowWaitExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as { delayMs?: unknown }
    const raw = typeof input.delayMs === 'number' ? input.delayMs : 1000
    const delayMs = Math.min(600_000, Math.max(0, Math.floor(raw)))
    const startedAt = Date.now()
    await sleep(delayMs, context.signal)
    return { waitedMs: Date.now() - startedAt }
  }
}

export class FlowOutputExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    if (
      context.input != null &&
      typeof context.input === 'object' &&
      !Array.isArray(context.input)
    ) {
      return { ...(context.input as Record<string, unknown>) }
    }
    return {}
  }
}

export class FlowReturnExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    if (
      context.input != null &&
      typeof context.input === 'object' &&
      !Array.isArray(context.input)
    ) {
      return { ...(context.input as Record<string, unknown>) }
    }
    return {}
  }
}

export class FlowExceptionExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const message = (context.input as { message?: unknown }).message
    throw new Error(
      typeof message === 'string' && message.trim() !== ''
        ? message
        : 'flow.exception was raised',
    )
  }
}

export class FlowCounterExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const input = context.input as {
      step?: unknown
      initialValue?: unknown
    }
    const key = counterKey(context)
    const step = typeof input.step === 'number' ? input.step : 1
    const initialValue =
      typeof input.initialValue === 'number' ? input.initialValue : 0
    const state = counters.get(key)
    const previous = state?.working === true ? state.current : initialValue
    const next = previous + step
    counters.set(key, { current: next, working: true })
    return {
      name: context.node.name ?? context.node.id,
      value: next,
      previous,
    }
  }
}

export class FlowCounterResetExecutor implements NodeExecutor {
  async execute(context: NodeExecutorContext): Promise<unknown> {
    const targetCounter = (
      context.input as { targetCounter?: unknown }
    ).targetCounter
    if (typeof targetCounter !== 'string' || targetCounter.trim() === '') {
      throw new Error('flow.counter_reset requires a target counter node')
    }
    const targetId = targetCounter.trim()
    const key = `${context.runContext.taskId}/${context.runContext.runId}:${targetId}`
    counters.set(key, { current: 0, working: false })
    const targetState = context.runContext.nodeStates[targetId]
    if (targetState !== undefined) {
      const output =
        targetState.output != null &&
        typeof targetState.output === 'object' &&
        !Array.isArray(targetState.output)
          ? { ...(targetState.output as Record<string, unknown>) }
          : {}
      output['name'] =
        typeof output['name'] === 'string' ? output['name'] : targetId
      output['value'] = 0
      context.runContext.nodeStates[targetId] = {
        ...targetState,
        output,
      }
    }
    return { name: targetId, value: 0 }
  }
}
