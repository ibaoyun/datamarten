import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  buildParamTree,
  createNodeInstance,
  nodeInputSlots,
  nodeInstanceSchema,
  nodeOutputSlots,
  nodeTypeSchema,
  validateNodeInstance,
  type NodeInstance,
  type NodeType,
  type ParamNode,
} from '../src/index.ts'

const openType: NodeType = {
  typeKey: 'browser.open',
  title: 'Open page',
  description: 'Open a URL in the browser.',
  version: 1,
  category: 'browser',
  tags: ['browser', 'navigation'],
  input: {
    fields: [
      { name: 'url', valueType: 'string', required: true },
    ],
  },
  output: {
    fields: [{ name: 'content', valueType: 'string' }],
  },
  properties: { fields: [] },
  whenToUse: 'Use when a workflow needs a page loaded before extracting data.',
  whenNotToUse: 'Do not use for API calls; use the HTTP capability instead.',
  examples: [
    {
      title: 'Open a product page',
      input: { url: 'https://example.com/product' },
    },
  ],
  sideEffects: ['network', 'browser'],
  idempotent: true,
  retryable: true,
  permissions: ['network'],
}

function instance(type: NodeType, overrides: Partial<NodeInstance> = {}): NodeInstance {
  return nodeInstanceSchema.parse({
    id: 'node-1',
    typeKey: type.typeKey,
    name: 'Node 1',
    version: type.version,
    input: buildParamTree(type.input, { rootId: 'input' }),
    output: buildParamTree(type.output, { rootId: 'output' }),
    properties: buildParamTree(
      type.properties ?? { fields: [] },
      { rootId: 'properties' },
    ),
    errorAction: 'pause',
    resumeAction: 'rerunCurrent',
    ...overrides,
  })
}

function codes(issues: ReturnType<typeof validateNodeInstance>): string[] {
  return issues.map((issue) => issue.code)
}

describe('node capabilities', () => {
  it('validates semantic type keys', () => {
    expect(nodeTypeSchema.safeParse(openType).success).toBe(true)
    expect(
      nodeTypeSchema.safeParse({ ...openType, typeKey: 'browser' }).success,
    ).toBe(false)
    expect(
      nodeTypeSchema.safeParse({ ...openType, typeKey: 'Browser.Open' })
        .success,
    ).toBe(false)
    expect(
      nodeTypeSchema.safeParse({ ...openType, title: '' }).success,
    ).toBe(false)
  })

  it('registers, queries and unregisters capabilities', () => {
    const registry = new CapabilityRegistry()
    registry.register(openType)

    expect(registry.has('browser.open')).toBe(true)
    expect(registry.get('browser.open')?.title).toBe('Open page')
    expect(registry.require('browser.open').version).toBe(1)
    expect(registry.list()).toHaveLength(1)
    expect(() => registry.register(openType)).toThrow(/already registered/)
    expect(() => registry.require('missing.type')).toThrow(/not registered/)

    expect(registry.unregister('browser.open')).toBe(true)
    expect(registry.has('browser.open')).toBe(false)
  })

  it('builds a parameter tree with declared defaults and ids', () => {
    const tree = buildParamTree(
      {
        fields: [
          {
            name: 'url',
            valueType: 'string',
            required: true,
            defaultValue: 'https://example.com',
          },
          {
            name: 'options',
            valueType: 'object',
            children: [
              { name: 'timeout', valueType: 'integer', defaultValue: 30 },
            ],
          },
        ],
      },
      { rootId: 'input' },
    )

    expect(tree.children[0]).toMatchObject({
      id: 'input/url',
      name: 'url',
      valueType: 'string',
      value: 'https://example.com',
      required: true,
    })
    expect(tree.children[1]!.children[0]).toMatchObject({
      id: 'input/options/timeout',
      name: 'timeout',
      valueType: 'integer',
      value: 30,
    })
  })

  it('resolves default and explicit slots', () => {
    expect(nodeInputSlots(openType)).toEqual([{ id: 'in', title: 'Input' }])
    expect(nodeOutputSlots(openType)).toEqual([{ id: 'out', title: 'Output' }])

    const conditional: NodeType = {
      ...openType,
      inputSlots: [],
      outputSlots: [
        { id: 'true', title: 'True' },
        { id: 'false', title: 'False' },
      ],
    }
    expect(nodeInputSlots(conditional)).toEqual([])
    expect(nodeOutputSlots(conditional).map((slot) => slot.id)).toEqual([
      'true',
      'false',
    ])
    expect(nodeOutputSlots({ ...openType, outputSlots: [] })).toEqual([])
  })

  it('creates a default instance from a capability', () => {
    const node = createNodeInstance(openType, {
      id: 'node-1',
      idFactory: (path) => `id:${path}`,
    })

    expect(node).toMatchObject({
      id: 'node-1',
      typeKey: 'browser.open',
      name: 'Open page',
      version: 1,
      errorAction: 'pause',
      resumeAction: 'rerunCurrent',
    })
    expect(node.input.id).toBe('id:node-1/input')
    expect(node.input.children[0]).toMatchObject({
      id: 'id:node-1/input/url',
      name: 'url',
      valueType: 'string',
      required: true,
    })
    expect(node.output.children[0]).toMatchObject({
      name: 'content',
      valueType: 'string',
    })
    expect(validateNodeInstance(node, openType)).toEqual([])
  })

  it('accepts a matching instance', () => {
    expect(validateNodeInstance(instance(openType), openType)).toEqual([])
  })

  it('reports a type key mismatch', () => {
    const node = instance(openType)
    const other = nodeTypeSchema.parse({ ...openType, typeKey: 'browser.goto' })
    expect(codes(validateNodeInstance(node, other))).toContain(
      'type-key-mismatch',
    )
  })

  it('reports an instance newer than the capability', () => {
    const node = instance(openType, { version: 2 })
    expect(codes(validateNodeInstance(node, openType))).toContain(
      'version-too-new',
    )
  })

  it('reports missing, mismatched, duplicate and unknown fields', () => {
    const missing = instance(openType)
    missing.input = { ...missing.input, children: [] }
    expect(codes(validateNodeInstance(missing, openType))).toContain(
      'missing-field',
    )

    const mismatched = instance(openType)
    mismatched.input = {
      ...mismatched.input,
      children: [{ ...mismatched.input.children[0]!, valueType: 'integer' }],
    }
    expect(codes(validateNodeInstance(mismatched, openType))).toContain(
      'type-mismatch',
    )

    const duplicate = instance(openType)
    const url = duplicate.input.children[0]!
    duplicate.input = {
      ...duplicate.input,
      children: [url, { ...url, id: 'input/url-2' }],
    }
    expect(codes(validateNodeInstance(duplicate, openType))).toContain(
      'duplicate-field',
    )

    const unknown = instance(openType)
    unknown.input = {
      ...unknown.input,
      children: [
        ...unknown.input.children,
        {
          id: 'input/extra',
          name: 'extra',
          valueType: 'string',
          children: [],
        },
      ],
    }
    expect(codes(validateNodeInstance(unknown, openType))).toContain(
      'unknown-field',
    )

    const permissive: NodeType = {
      ...openType,
      input: { fields: openType.input.fields, allowAdditional: true },
    }
    expect(validateNodeInstance(unknown, permissive)).toEqual([])
  })

  it('reports a non-object root', () => {
    const node = instance(openType)
    const input: ParamNode = {
      ...node.input,
      valueType: 'string',
    }
    expect(
      codes(validateNodeInstance({ ...node, input }, openType)),
    ).toContain('root-not-object')
  })
})
