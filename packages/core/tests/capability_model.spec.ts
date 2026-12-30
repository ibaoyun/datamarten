import { describe, expect, it } from 'vitest'
import {
  CapabilityDefinition,
  CapabilityRegistry,
  RequiresPrecedingCapability,
  type CapabilityProvider,
  type NodeType,
} from '../src/index.ts'

const baseType: NodeType = {
  typeKey: 'demo.echo',
  title: 'Echo',
  description: 'Echo one input value.',
  version: 1,
  category: 'demo',
  subcategory: 'basic',
  tags: ['demo'],
  input: {
    fields: [
      {
        name: 'message',
        valueType: 'string',
        required: true,
        title: 'Message',
        description: 'Text to echo.',
      },
      {
        name: 'options',
        valueType: 'object',
        children: [
          { name: 'uppercase', valueType: 'boolean', defaultValue: false },
        ],
      },
    ],
  },
  output: { fields: [{ name: 'value', valueType: 'string' }] },
  whenToUse: 'When a test needs an echo capability.',
  whenNotToUse: 'Do not use for real processing.',
  examples: [{ title: 'Echo hello', input: { message: 'hello' } }],
  sideEffects: ['none'],
  idempotent: true,
  retryable: true,
}

describe('capability domain model', () => {
  it('exposes structured documentation, schemas and constraints', () => {
    const definition = CapabilityDefinition.fromNodeType(baseType, {
      notes: ['Returns the input unchanged.'],
      constraints: [
        new RequiresPrecedingCapability(
          'demo-after-open',
          'browser.playwright.open',
          'Requires an open page first.',
        ),
      ],
    })
    expect(definition.guidance.summary).toBe('Echo one input value.')
    expect(definition.guidance.whenToUse).toBe(
      'When a test needs an echo capability.',
    )
    expect(definition.guidance.notes).toEqual(['Returns the input unchanged.'])
    expect(definition.inputSchema.requiredFields().map((field) => field.name))
      .toEqual(['message'])
    expect(definition.inputSchema.findField('options.uppercase')?.defaultValue)
      .toBe(false)
    expect(definition.constraints[0]?.kind).toBe(
      'requires_preceding_capability',
    )
    expect(definition.toNodeType()).toEqual(definition.toNodeType())
    expect(definition.toNodeType().typeKey).toBe('demo.echo')
  })

  it('keeps legacy registry access while tracking revisions and subscriptions', () => {
    const registry = new CapabilityRegistry()
    const revisions: number[] = []
    const unsubscribe = registry.subscribe((revision) => {
      revisions.push(revision)
    })
    registry.register(baseType)
    expect(registry.revision).toBe(1)
    expect(registry.get('demo.echo')?.title).toBe('Echo')
    expect(registry.definition('demo.echo')?.title).toBe('Echo')
    expect(registry.list()).toHaveLength(1)
    expect(() => registry.register(baseType)).toThrow(/already registered/)
    expect(() => registry.require('missing.type')).toThrow(/not registered/)

    const updated: NodeType = {
      ...baseType,
      version: 2,
      description: 'Updated echo description.',
    }
    registry.replace(updated)
    expect(registry.revision).toBe(2)
    expect(registry.require('demo.echo').description).toBe(
      'Updated echo description.',
    )
    expect(registry.unregister('demo.echo')).toBe(true)
    expect(registry.revision).toBe(3)
    expect(revisions).toEqual([1, 2, 3])
    unsubscribe()
    registry.register(baseType)
    expect(revisions).toEqual([1, 2, 3])
  })

  it('loads and refreshes capability providers', async () => {
    let loaded: NodeType[] = [baseType]
    const provider: CapabilityProvider = {
      id: 'test-provider',
      load: () => loaded,
    }
    const registry = new CapabilityRegistry()
    registry.registerProvider(provider)
    await registry.refreshProviders()
    expect(registry.definition('demo.echo')?.guidance.summary).toBe(
      'Echo one input value.',
    )
    expect(registry.revision).toBe(1)

    loaded = [
      {
        ...baseType,
        title: 'Echo v2',
        description: 'Provider refreshed echo.',
      },
    ]
    await registry.refreshProvider('test-provider')
    expect(registry.require('demo.echo').title).toBe('Echo v2')
    expect(registry.revision).toBe(2)

    loaded = []
    await registry.refreshProvider('test-provider')
    expect(registry.has('demo.echo')).toBe(false)
    expect(registry.revision).toBe(3)
  })
})
