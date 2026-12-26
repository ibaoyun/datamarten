import { describe, expect, it } from 'vitest'
import type { NodeExecutorContext } from '@datamarten/core'
import {
  DataOperationExecutor,
  JsonParseExecutor,
  JsonStringifyExecutor,
  TextConstructExecutor,
  StringReplaceExecutor,
  TextRegexExecutor,
  TypeConvertExecutor,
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

describe('data text executors', () => {
  it('computes arithmetic', async () => {
    expect(
      await new DataOperationExecutor().execute(
        context({ a: 6, b: 3, operator: '/' }),
      ),
    ).toEqual({ value: 2 })
  })

  it('constructs templates and replaces strings', async () => {
    expect(
      await new TextConstructExecutor().execute(
        context({
          params: { name: '小明', age: 18, extra: null },
          template: '姓名：{{name}}，年龄：{{age}}，备注：{{extra}}，{{missing}}',
        }),
      ),
    ).toEqual({
      value: '姓名：小明，年龄：18，备注：，{{missing}}',
    })
    expect(
      await new StringReplaceExecutor().execute(
        context({ input: 'a-b', pattern: '-', replacement: '_' }),
      ),
    ).toEqual({ value: 'a_b' })
  })

  it('extracts and recombines regex matches and converts JSON/type', async () => {
    expect(
      await new TextRegexExecutor().execute(
        context({
          input: '订单A-12，订单B-34',
          pattern: '订单(\\w+)-(\\d+)',
          flags: 'g',
          format: '$1:$2',
          asArray: true,
        }),
      ),
    ).toEqual({ value: ['A:12', 'B:34'], count: 2 })
    expect(
      await new TextRegexExecutor().execute(
        context({
          input: '订单A-12，订单B-34',
          pattern: '订单(\\w+)-(\\d+)',
          flags: 'g',
          format: '$1:$2',
          asArray: false,
        }),
      ),
    ).toEqual({ value: 'A:12', count: 2 })
    expect(
      await new TextRegexExecutor().execute(
        context({
          input: 'a1b2',
          pattern: '(\\d+)',
          flags: 'g',
          format: '$1',
          asArray: true,
          resultType: 'integer',
        }),
      ),
    ).toEqual({ value: [1, 2], count: 2 })
    expect(
      await new JsonParseExecutor().execute(
        context({ text: '{"a":1}' }),
      ),
    ).toEqual({ value: { a: 1 } })
    expect(
      await new JsonStringifyExecutor().execute(
        context({ value: { a: 1 } }),
      ),
    ).toEqual({ text: '{"a":1}' })
    expect(
      await new TypeConvertExecutor().execute(
        context({ value: '42', targetType: 'integer' }),
      ),
    ).toEqual({ value: 42 })
    expect(
      await new TypeConvertExecutor().execute(
        context({ value: { a: 1 }, targetType: 'string' }),
      ),
    ).toEqual({ value: '{"a":1}' })
    expect(
      await new TypeConvertExecutor().execute(
        context({ value: '{"a":1}', targetType: 'object' }),
      ),
    ).toEqual({ value: { a: 1 } })
    expect(
      await new TypeConvertExecutor().execute(
        context({ value: '[1,2]', targetType: 'array' }),
      ),
    ).toEqual({ value: [1, 2] })
  })
})
