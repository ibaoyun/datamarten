import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  ArrayInfoExecutor,
  DataConstructExecutor,
  ObjectDestructExecutor,
  ObjectMakeExecutor,
  ObjectMergeExecutor,
  SystemValueExecutor,
  TaskVarExecutor,
} from '../src/index.ts'

function context(input: Record<string, unknown>): NodeExecutorContext {
  return {
    input,
    properties: {},
    signal: new AbortController().signal,
    node: { id: 'n', typeKey: 'test', version: 1 },
    runContext: {
      runId: 'run-data',
      taskId: 'task-data',
      workflowId: 'w',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {},
      variables: {},
    },
  } as unknown as NodeExecutorContext
}

describe('data transform executors', () => {
  it('makes, merges and destructs objects', async () => {
    const made = await new ObjectMakeExecutor().execute(
      context({ values: { a: 1 } }),
    )
    expect(made).toEqual({ object: { a: 1 } })
    const constructed = await new DataConstructExecutor().execute(
      context({ value: [1, 2] }),
    )
    expect(constructed).toEqual({ value: [1, 2] })
    const merged = await new ObjectMergeExecutor().execute(
      context({ objects: [{ a: 1 }, { b: 2 }] }),
    )
    expect(merged).toEqual({ object: { a: 1, b: 2 } })
    const destructed = await new ObjectDestructExecutor().execute(
      context({
        source: { a: 1, b: 2 },
        properties: [{ name: 'a' }, { name: 'b' }],
      }),
    )
    expect(destructed).toEqual({ a: 1, b: 2 })
    const parsedDestruct = await new ObjectDestructExecutor().execute(
      context({
        source: '{"a":"42","b":"true"}',
        properties: [
          { name: 'a', valueType: 'integer' },
          { name: 'b', valueType: 'boolean' },
        ],
      }),
    )
    expect(parsedDestruct).toEqual({ a: 42, b: true })
    const flattened = await new ObjectMergeExecutor().execute(
      context({ objects: [null, [{ a: 1 }, { b: 2 }], { c: 3 }] }),
    )
    expect(flattened).toEqual({ object: { a: 1, b: 2, c: 3 } })
  })

  it('preserves complete query-string URLs in object nodes', async () => {
    const url =
      'https://www.e-czt.com//resource/cztcms/css/pdfjs/web/viewer.html?file=https://www.e-czt.com/yddzzb/cgUploadController.do?openFileById%26id%3D2c908162a1b034c601a2a1b242cf31a4&page=1'
    const made = await new ObjectMakeExecutor().execute(
      context({ values: { pdfUrl: url } }),
    )
    expect(made).toEqual({ object: { pdfUrl: url } })
    const destructed = await new ObjectDestructExecutor().execute(
      context({
        source: (made as { object: Record<string, unknown> }).object,
        properties: [{ name: 'pdfUrl', valueType: 'string' }],
      }),
    )
    expect(destructed).toEqual({ pdfUrl: url })
  })

  it('reports array info and system values', async () => {
    expect(
      await new ArrayInfoExecutor().execute(context({ value: [1, 1, 2] })),
    ).toMatchObject({ length: 3, first: 1, last: 2, uniqueCount: 2 })
    expect(
      await new SystemValueExecutor('context.task_id').execute(context({})),
    ).toEqual({ value: 'task-data' })
  })

  it('reads and writes task variables', async () => {
    const vars = new TaskVarExecutor()
    const setContext = context({ operation: 'set', name: 'x', value: 3 })
    await vars.execute(setContext)
    const getContext = {
      ...setContext,
      input: { operation: 'get', name: 'x' },
    }
    expect(await vars.execute(getContext)).toEqual({ name: 'x', value: 3 })
  })
})
