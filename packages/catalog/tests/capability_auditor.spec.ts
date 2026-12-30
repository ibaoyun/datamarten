import { describe, expect, it } from 'vitest'
import {
  CapabilityDefinition,
  type NodeType,
} from '@datamarten/core'
import {
  CapabilityAuditor,
  CapabilitySnapshot,
} from '../src/index.ts'

function definition(
  overrides: Partial<NodeType> = {},
  constraints: Array<{
    id: string
    kind: string
    description: string
  }> = [],
): CapabilityDefinition {
  const type: NodeType = {
    typeKey: 'demo.bad',
    title: 'Bad capability',
    description: 'A deliberately incomplete capability.',
    version: 1,
    category: 'demo',
    input: {
      fields: [
        { name: 'requiredField', valueType: 'string', required: true },
        { name: 'count', valueType: 'integer' },
      ],
    },
    output: { fields: [] },
    ...overrides,
  }
  return CapabilityDefinition.fromNodeType(type, { constraints })
}

describe('capability auditor', () => {
  it('reports missing documentation, invalid examples, and unknown constraints', () => {
    const snapshot = new CapabilitySnapshot([
      definition(
        {
          examples: [
            {
              title: 'broken example',
              input: { count: 'not-an-integer', extra: true },
            },
          ],
        },
        [{ id: 'unknown', kind: 'unknown_kind', description: 'unknown' }],
      ),
    ])
    const report = new CapabilityAuditor().audit(snapshot)
    const rules = report.issues.map((item) => `${item.rule}:${item.severity}`)
    expect(rules).toEqual(
      expect.arrayContaining([
        'documentation:error',
        'required-input-field-description:warning',
        'example-validity:error',
        'example-validity:warning',
        'constraint-integrity:error',
      ]),
    )
    expect(report.counts.errors).toBeGreaterThan(0)
    expect(report.counts.warnings).toBeGreaterThan(0)
  })

  it('accepts dynamic value editors and complete documentation', () => {
    const snapshot = new CapabilitySnapshot([
      definition({
        whenToUse: 'Only used by tests.',
        input: {
          fields: [
            {
              name: 'requiredField',
              valueType: 'string',
              required: true,
              description: 'Required field documentation.',
            },
            {
              name: 'value',
              valueType: 'object',
              editor: 'value-input',
            },
          ],
        },
        examples: [
          {
            title: 'valid',
            input: { requiredField: 'hello', value: ['dynamic'] },
          },
        ],
      }),
    ])
    const report = new CapabilityAuditor().audit(snapshot)
    expect(report.issues).toEqual([])
  })
})
