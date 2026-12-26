import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  FlowCounterExecutor,
  FlowCounterResetExecutor,
  FlowExceptionExecutor,
  FlowOutputExecutor,
  FlowWaitExecutor,
} from '../src/index.ts'

function context(
  input: Record<string, unknown>,
  nodeId = 'n',
): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: nodeId, name: nodeId, typeKey: 'test', version: 1 },
    runContext: {
      runId: 'run-flow',
      taskId: 'task-flow',
      workflowId: 'w',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

describe('flow control executors', () => {
  it('waits and outputs values', async () => {
    const wait = (await new FlowWaitExecutor().execute(
      context({ delayMs: 1 }),
    )) as { waitedMs: number }
    expect(wait.waitedMs).toBeGreaterThanOrEqual(0)
    const output = await new FlowOutputExecutor().execute(context({ value: 1 }))
    expect(output).toEqual({ value: 1 })
  })

  it('increments and resets counters per run', async () => {
    const counter = new FlowCounterExecutor()
    const first = (await counter.execute(context({}, 'c'))) as {
      value: number
    }
    const second = (await counter.execute(context({ step: 2 }, 'c'))) as {
      value: number
    }
    expect(first.value).toBe(1)
    expect(second.value).toBe(3)
    await new FlowCounterResetExecutor().execute(
      context({ targetCounter: 'c' }, 'reset-c'),
    )
    const reset = (await counter.execute(context({}, 'c'))) as {
      value: number
    }
    expect(reset.value).toBe(1)

    const initialized = (await counter.execute(
      context({ initialValue: 10 }, 'd'),
    )) as { value: number; previous: number }
    expect(initialized).toMatchObject({ previous: 10, value: 11 })
    await new FlowCounterResetExecutor().execute(
      context({ targetCounter: 'd' }, 'reset-d'),
    )
    const afterReset = (await counter.execute(
      context({ initialValue: 10 }, 'd'),
    )) as { value: number; previous: number }
    expect(afterReset).toMatchObject({ previous: 10, value: 11 })
    const decreased = (await counter.execute(
      context({ initialValue: 10, step: -2 }, 'd'),
    )) as { value: number; previous: number }
    expect(decreased).toMatchObject({ previous: 11, value: 9 })
  })

  it('throws the configured exception message', async () => {
    await expect(
      new FlowExceptionExecutor().execute(context({ message: 'boom' })),
    ).rejects.toThrow('boom')
  })
})
