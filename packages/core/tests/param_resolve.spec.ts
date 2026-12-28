import { describe, expect, it } from 'vitest'
import {
  ParamResolutionError,
  buildParamChildrenFromArrayValues,
  buildParamChildrenFromObjectValues,
  containsEmbeddedParamReference,
  paramResolutionOptionsForNode,
  parseParamRef,
  recordParamSource,
  resolveParamTree,
  resolveParamValue,
  runContextParamSource,
  type ParamNode,
  type ParamValueType,
  type RunContext,
} from '../src/index.ts'

const param = (
  id: string,
  name: string,
  valueType: ParamValueType = 'string',
  extra: Partial<ParamNode> = {},
): ParamNode => ({ id, name, valueType, children: [], ...extra })

const source = recordParamSource({
  open: { content: 'hello' },
  extract: { rows: [{ title: 'A' }, { title: 'B' }] },
})

function errorCode(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(ParamResolutionError)
    return (error as ParamResolutionError).code
  }
  throw new Error('expected a ParamResolutionError')
}

describe('parameter resolution', () => {
  it('returns a literal value', () => {
    const resolved = resolveParamValue(
      param('url', 'url', 'string', { value: 'https://example.com' }),
      source,
    )
    expect(resolved).toEqual({
      value: 'https://example.com',
      source: 'value',
    })
  })

  it('prefers a reference over a literal value', () => {
    const resolved = resolveParamValue(
      param('content', 'content', 'string', {
        value: 'literal',
        ref: '#open/content',
      }),
      source,
    )
    expect(resolved).toEqual({ value: 'hello', source: 'ref' })
  })

  it('resolves task variable references', () => {
    const vars = recordParamSource(
      {},
      { region: 'cn', limit: 20, nested: { key: 'v' } },
    )
    expect(
      resolveParamValue(
        param('region', 'region', 'string', { ref: '#__vars/region' }),
        vars,
      ).value,
    ).toBe('cn')
    expect(
      resolveParamValue(
        param('limit', 'limit', 'integer', { ref: '#__vars/limit' }),
        vars,
      ).value,
    ).toBe(20)
    expect(
      resolveParamValue(
        param('key', 'key', 'string', { ref: '#__vars/nested/key' }),
        vars,
      ).value,
    ).toBe('v')
    expect(
      errorCode(() =>
        resolveParamValue(
          param('missing', 'missing', 'string', { ref: '#__vars/missing' }),
          vars,
        ),
      ),
    ).toBe('unresolved-ref')
    expect(() =>
      resolveParamValue(
        param('missing', 'missing', 'string', { ref: '#__vars/missing' }),
        vars,
      ),
    ).toThrow(/variable "missing" does not exist/)
  })

  it('resolves object and array paths', () => {
    const objectValue = resolveParamValue(
      param('content', 'content', 'string', { ref: '#open/content' }),
      source,
    )
    expect(objectValue.value).toBe('hello')

    const arrayValue = resolveParamValue(
      param('title', 'title', 'string', { ref: '#extract/rows/[0]/title' }),
      source,
    )
    expect(arrayValue.value).toBe('A')

    const wholeNode = resolveParamValue(
      param('all', 'all', 'object', { ref: '#extract' }),
      source,
    )
    expect(wholeNode.value).toEqual({ rows: [{ title: 'A' }, { title: 'B' }] })
  })

  it('accepts output-prefixed references', () => {
    expect(
      resolveParamValue(
        param('content', 'content', 'string', { ref: '#open/output/content' }),
        source,
      ).value,
    ).toBe('hello')
    expect(
      resolveParamValue(
        param('title', 'title', 'string', {
          ref: '#extract/output/rows/[0]/title',
        }),
        source,
      ).value,
    ).toBe('A')
  })

  it('falls back to a literal default', () => {
    const resolved = resolveParamValue(
      param('count', 'count', 'integer', { defaultValue: 3 }),
      source,
    )
    expect(resolved).toEqual({ value: 3, source: 'default' })
  })

  it('resolves a default reference', () => {
    const resolved = resolveParamValue(
      param('content', 'content', 'string', {
        defaultValueRef: '#open/content',
      }),
      source,
    )
    expect(resolved).toEqual({ value: 'hello', source: 'defaultRef' })
  })

  it('falls back to the literal default when the default reference fails', () => {
    const resolved = resolveParamValue(
      param('content', 'content', 'string', {
        defaultValueRef: '#missing/content',
        defaultValue: 'fallback',
      }),
      source,
    )
    expect(resolved).toEqual({ value: 'fallback', source: 'default' })
  })

  it('converts numeric, boolean and datetime values', () => {
    expect(
      resolveParamValue(
        param('count', 'count', 'integer', { value: '42' }),
        source,
      ).value,
    ).toBe(42)
    expect(
      resolveParamValue(
        param('ratio', 'ratio', 'number', { value: '3.14' }),
        source,
      ).value,
    ).toBe(3.14)
    expect(
      resolveParamValue(
        param('flag', 'flag', 'boolean', { value: 'TRUE' }),
        source,
      ).value,
    ).toBe(true)
    const iso = new Date('2026-12-04T00:00:00Z').toISOString()
    expect(
      resolveParamValue(
        param('at', 'at', 'datetime', {
          value: new Date('2026-12-04T00:00:00Z'),
        }),
        source,
      ).value,
    ).toBe(iso)
  })

  it('rejects type mismatches', () => {
    expect(
      errorCode(() =>
        resolveParamValue(
          param('count', 'count', 'integer', { value: 'abc' }),
          source,
        ),
      ),
    ).toBe('type-mismatch')
    expect(
      errorCode(() =>
        resolveParamValue(
          param('url', 'url', 'string', { value: 42 }),
          source,
        ),
      ),
    ).toBe('type-mismatch')
  })

  it('reports detailed type mismatch context and parameter path', () => {
    const inputTree: ParamNode = {
      id: 'input',
      name: 'input',
      valueType: 'object',
      children: [
        {
          id: 'outputSchema',
          name: 'outputSchema',
          valueType: 'object',
          value: '{"type":"object"}',
          children: [],
        },
      ],
    }
    let caught: unknown
    try {
      resolveParamTree(inputTree, source)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ParamResolutionError)
    const message = (caught as Error).message
    expect(message).toContain('parameter "outputSchema" expects object')
    expect(message).toContain('got string')
    expect(message).toContain('{\\"type\\":\\"object\\"}')
    expect(message).toContain('source: literal value')
    expect(message).toContain('parameter path: input.outputSchema')
    expect(message).toContain('JSON text stored as a string')

    let referenceError: unknown
    try {
      resolveParamValue(
        param('schema', 'schema', 'object', { ref: '#open/content' }),
        source,
      )
    } catch (error) {
      referenceError = error
    }
    expect((referenceError as Error).message).toContain(
      'source: reference "#open/content"',
    )
  })

  it('rejects missing references and paths', () => {
    expect(
      errorCode(() =>
        resolveParamValue(
          param('x', 'x', 'string', { ref: '#missing/value' }),
          source,
        ),
      ),
    ).toBe('unresolved-ref')
    expect(
      errorCode(() =>
        resolveParamValue(
          param('x', 'x', 'string', { ref: '#open/nope' }),
          source,
        ),
      ),
    ).toBe('unresolved-ref')
  })

  it('rejects a missing required value', () => {
    expect(
      errorCode(() =>
        resolveParamValue(
          param('required', 'required', 'string', { required: true }),
          source,
        ),
      ),
    ).toBe('required')
  })

  it('treats empty strings as missing by default', () => {
    const withDefault = resolveParamValue(
      param('x', 'x', 'string', { value: '   ', defaultValue: 'fallback' }),
      source,
    )
    expect(withDefault).toEqual({ value: 'fallback', source: 'default' })

    const keepEmpty = resolveParamValue(
      param('x', 'x', 'string', { value: '' }),
      source,
      { emptyStringAsMissing: false },
    )
    expect(keepEmpty).toEqual({ value: '', source: 'value' })
  })

  it('resolves an object and an array tree', () => {
    const objectRoot = param('input', 'input', 'object', {
      children: [
        param('url', 'url', 'string', { value: 'https://example.com' }),
        param('count', 'count', 'integer', { value: '2' }),
      ],
    })
    expect(resolveParamTree(objectRoot, source)).toEqual({
      url: 'https://example.com',
      count: 2,
    })

    const arrayRoot = param('rows', 'rows', 'array', {
      children: [
        param('row-0', '[0]', 'string', { value: 'A' }),
        param('row-1', '[1]', 'string', { ref: '#open/content' }),
      ],
    })
    expect(resolveParamTree(arrayRoot, source)).toEqual(['A', 'hello'])
  })

  it('resolves from a run context', () => {
    const run: RunContext = {
      runId: 'run-1',
      taskId: 'task-1',
      workflowId: 'wf-1',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {
        open: { nodeId: 'open', status: 'completed', output: { content: 'hi' } },
      },
      variables: {},
    }
    const resolved = resolveParamValue(
      param('content', 'content', 'string', { ref: '#open/content' }),
      runContextParamSource(run),
    )
    expect(resolved.value).toBe('hi')
  })

  it('parses references', () => {
    expect(parseParamRef('#open/content')).toEqual({
      nodeId: 'open',
      path: 'content',
    })
    expect(parseParamRef('#open')).toEqual({ nodeId: 'open', path: '' })
  })

  it('builds and resolves object values with embedded references', () => {
    const known = new Set(['node-llm', 'node-http'])
    const values = {
      公告标题: '$node-llm/structured/公告标题',
      来源: '采购网',
      数量: 2,
      详情: { 地址: '$node-http/json/url' },
      价格: '$100',
    }
    expect(containsEmbeddedParamReference(values, known)).toBe(true)
    expect(containsEmbeddedParamReference({ 价格: '$100' }, known)).toBe(false)

    const children = buildParamChildrenFromObjectValues(values, {
      idPrefix: 'node-make/input/values',
      knownNodeIds: known,
    })
    expect(children.map((child) => child.name)).toEqual([
      '公告标题',
      '来源',
      '数量',
      '详情',
      '价格',
    ])
    expect(children[0]?.ref).toBe('$node-llm/structured/公告标题')
    expect(children[0]?.editor).toBe('value-input')
    expect(children[1]?.value).toBe('采购网')
    expect(children[3]?.children[0]?.ref).toBe('$node-http/json/url')
    expect(children[4]?.ref).toBeUndefined()
    expect(children[4]?.value).toBe('$100')

    const root = param('root', 'values', 'object', { children })
    expect(
      resolveParamTree(
        root,
        recordParamSource({
          'node-llm': { structured: { 公告标题: '招标公告' } },
          'node-http': { json: { url: 'https://example.com' } },
        }),
      ),
    ).toEqual({
      公告标题: '招标公告',
      来源: '采购网',
      数量: 2,
      详情: { 地址: 'https://example.com' },
      价格: '$100',
    })
  })

  it('unwraps {ref} wrapper objects in array items', () => {
    const known = new Set(['node-a', 'node-b'])
    const children = buildParamChildrenFromArrayValues(
      [{ ref: '$node-a/object' }, { ref: '#node-b/object' }],
      { idPrefix: 'merge/input/objects', knownNodeIds: known },
    )
    expect(children[0]).toMatchObject({
      name: '[0]',
      ref: '$node-a/object',
      editor: 'value-input',
    })
    expect(children[1]).toMatchObject({
      name: '[1]',
      ref: '$node-b/object',
      editor: 'value-input',
    })
    const root = param('objects', 'objects', 'array', { children })
    expect(
      resolveParamTree(
        root,
        recordParamSource({
          'node-a': { object: { a: 1 } },
          'node-b': { object: { b: 2 } },
        }),
      ),
    ).toEqual([{ a: 1 }, { b: 2 }])

    // A property literally named "ref" in a key-value object stays a property.
    const keyValueChildren = buildParamChildrenFromObjectValues(
      { ref: '$node-a/object' },
      { idPrefix: 'make/input/values', knownNodeIds: known },
    )
    expect(keyValueChildren[0]).toMatchObject({
      name: 'ref',
      ref: '$node-a/object',
    })
  })

  it('resolves array reference leaves even when editor metadata is missing', () => {
    const objects = param('objects', 'objects', 'array', {
      children: [
        {
          id: 'objects.0',
          name: '[0]',
          valueType: 'string',
          ref: '$node-a/object',
          children: [],
        },
      ],
    })
    expect(
      resolveParamTree(
        objects,
        recordParamSource({ 'node-a': { object: { a: 1 } } }),
      ),
    ).toEqual([{ a: 1 }])
  })

  it('builds and resolves array rows with nested references', () => {
    const known = new Set(['node-llm', 'node-http'])
    const children = buildParamChildrenFromArrayValues(
      [
        {
          公告标题: '$node-llm/structured/公告标题',
          数量: 3,
          嵌套: { 链接: '$node-http/json/url' },
        },
      ],
      {
        idPrefix: 'node-write/input/rows',
        knownNodeIds: known,
        decomposeObjects: true,
      },
    )
    expect(children).toHaveLength(1)
    expect(children[0]).toMatchObject({
      name: '[0]',
      valueType: 'object',
    })
    const fields = children[0]!.children
    expect(fields.find((field) => field.name === '公告标题')).toMatchObject({
      ref: '$node-llm/structured/公告标题',
      editor: 'value-input',
    })
    expect(fields.find((field) => field.name === '数量')).toMatchObject({
      value: 3,
      valueType: 'integer',
    })
    expect(
      fields.find((field) => field.name === '嵌套')?.children[0],
    ).toMatchObject({
      name: '链接',
      ref: '$node-http/json/url',
    })

    const root = param('rows', 'rows', 'array', { children })
    expect(
      resolveParamTree(
        root,
        recordParamSource({
          'node-llm': { structured: { 公告标题: '招标公告' } },
          'node-http': { json: { url: 'https://example.com' } },
        }),
      ),
    ).toEqual([
      {
        公告标题: '招标公告',
        数量: 3,
        嵌套: { 链接: 'https://example.com' },
      },
    ])
  })
  it('can treat missing references as empty values', () => {
    const values: ParamNode = param('values', 'values', 'array', {
      children: [
        param('missing', '0', 'string', { ref: '#missing/field' }),
        param('present', '1', 'string', { ref: '#open/content' }),
      ],
    })
    expect(
      resolveParamTree(values, source, { missingRefAsNull: true }),
    ).toEqual([undefined, 'hello'])
    expect(errorCode(() => resolveParamTree(values, source))).toBe(
      'unresolved-ref',
    )
  })

  it('enables missing-reference fallback only for first_not_null nodes', () => {
    expect(
      paramResolutionOptionsForNode({ typeKey: 'data.first_not_null' })
        .missingRefAsNull,
    ).toBe(true)
    expect(
      paramResolutionOptionsForNode({ typeKey: 'data.object_make' })
        .missingRefAsNull,
    ).toBeUndefined()
  })

  it('accepts object or array values for table-rows parameters', () => {
    const sourceValues = recordParamSource({
      objectNode: { output: { 公告ID: 'a-1' } },
      arrayNode: { output: { rows: [{ 公告ID: 'a-2' }] } },
    })
    const objectRows = param('rows', 'rows', 'array', {
      editor: 'table-rows',
      ref: '#objectNode/output/公告ID',
    })
    expect(resolveParamValue(objectRows, sourceValues).value).toBe('a-1')
    const objectParam = param('rows', 'rows', 'array', {
      editor: 'table-rows',
      ref: '#objectNode/output',
    })
    expect(resolveParamValue(objectParam, sourceValues).value).toEqual({
      公告ID: 'a-1',
    })
    const arrayParam = param('rows', 'rows', 'array', {
      editor: 'table-rows',
      ref: '#arrayNode/output/rows',
    })
    expect(resolveParamValue(arrayParam, sourceValues).value).toEqual([
      { 公告ID: 'a-2' },
    ])
  })

})
