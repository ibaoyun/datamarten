import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  DateTimeBoundaryExecutor,
  DateTimeFormatExecutor,
  DateTimeOperationExecutor,
  FirstNotNullExecutor,
} from '../src/index.ts'

function context(input: Record<string, unknown>): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'n', typeKey: 'test', version: 1 },
    runContext: {
      runId: 'r',
      taskId: 't',
      workflowId: 'w',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

describe('datetime executors', () => {
  it('formats and computes dates', async () => {
    const formatted = (await new DateTimeFormatExecutor().execute(
      context({ value: '2026-01-02T03:04:05Z', format: 'YYYY-MM-DD' }),
    )) as { value: string }
    expect(formatted.value).toMatch(/^2026-01-0[12]$/)
    const operated = (await new DateTimeOperationExecutor().execute(
      context({ value: '2026-01-01T00:00:00Z', amount: 1, unit: 'day' }),
    )) as { timestamp: number }
    expect(operated.timestamp).toBe(Date.parse('2026-01-02T00:00:00Z'))
    const boundary = await new DateTimeBoundaryExecutor().execute(
      context({ value: '2026-01-15' }),
    )
    expect(boundary).toEqual({
      start: '2026-01-15 00:00:00',
      end: '2026-01-15 23:59:59.999',
    })
    const timeBoundary = await new DateTimeBoundaryExecutor().execute(
      context({ value: '2026-01-15 18:30:00' }),
    )
    expect(timeBoundary).toEqual({
      start: '2026-01-15 00:00:00',
      end: '2026-01-15 23:59:59.999',
    })
  })

  it('returns the first non-null and non-empty value', async () => {
    expect(
      await new FirstNotNullExecutor().execute(
        context({ values: [null, undefined, '', 'x'] }),
      ),
    ).toEqual({ value: 'x', index: 3, found: true })
    expect(
      await new FirstNotNullExecutor().execute(
        context({ values: [null, ''] }),
      ),
    ).toEqual({ value: null, index: -1, found: false })
  })
})
