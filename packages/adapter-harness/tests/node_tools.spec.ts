import { describe, expect, it } from 'vitest'
import type { NodeType } from '@datamarten/core'
import {
  createNodeTypeTool,
  createNodeTypeTools,
  nodeTypeToolName,
} from '../src/node_tools.ts'

const type: NodeType = {
  typeKey: 'data.write',
  title: 'Write rows',
  description: 'Write rows into a table.',
  version: 1,
  whenToUse: 'When rows must persist.',
  input: {
    fields: [
      { name: 'table', valueType: 'string', required: true },
      { name: 'limit', valueType: 'integer', defaultValue: 10 },
      {
        name: 'options',
        valueType: 'object',
        children: [{ name: 'dedupe', valueType: 'boolean' }],
      },
    ],
  },
  output: { fields: [{ name: 'written', valueType: 'integer' }] },
  properties: { fields: [] },
}

describe('NodeType tools', () => {
  it('maps the capability input to a JSON Schema tool', () => {
    const tool = createNodeTypeTool(type, async () => ({}))
    expect(tool.name).toBe('dm_data_write')
    expect(tool.description).toContain('When rows must persist.')
    expect(tool.parameters).toMatchObject({
      type: 'object',
      required: ['table'],
      additionalProperties: false,
      properties: {
        table: { type: 'string' },
        limit: { type: 'integer', default: 10 },
        options: {
          type: 'object',
          properties: { dedupe: { type: 'boolean' } },
        },
      },
    })
  })

  it('delegates execution and returns an object canonical value', async () => {
    const tool = createNodeTypeTool(type, async (typeKey, input, signal) => {
      expect(typeKey).toBe('data.write')
      expect(input).toEqual({ table: 't' })
      expect(signal.aborted).toBe(false)
      return { written: 1 }
    })
    const result = await tool.execute(
      { table: 't' },
      { signal: new AbortController().signal } as never,
    )
    expect(result).toEqual({ written: 1 })
  })

  it('wraps a primitive node result', async () => {
    const tool = createNodeTypeTool(type, async () => 'ok')
    await expect(
      tool.execute(
        { table: 't' },
        { signal: new AbortController().signal } as never,
      ),
    ).resolves.toEqual({ value: 'ok' })
  })

  it('makes tool names stable and bounded', () => {
    expect(nodeTypeToolName('browser.open')).toBe('dm_browser_open')
    const long = nodeTypeToolName(`x.${'y'.repeat(100)}`)
    expect(long.length).toBeLessThanOrEqual(64)
    expect(long).toBe(nodeTypeToolName(`x.${'y'.repeat(100)}`))
    expect(createNodeTypeTools([type], async () => ({}))).toHaveLength(1)
  })
})
