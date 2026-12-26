/**
 * NodeType -> Harness Tool adaptation.
 *
 * Each capability becomes a model-visible tool named `dm_<sanitized typeKey>`.
 * The tool's JSON Schema mirrors the capability input, and execution delegates
 * to the caller's node executor. Static properties and output-slot branching
 * belong to the workflow engine, not to a one-shot agent tool call.
 */

import { createHash } from 'node:crypto'
import type { NodeType, ParamFieldSpec, ParamTreeSpec } from '@datamarten/core'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

/** Execute one capability on behalf of an agent tool call. */
export type NodeToolExecutor = (
  typeKey: string,
  input: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<unknown>

/** Stable model-facing tool name for a capability. */
export function nodeTypeToolName(typeKey: string): string {
  const sanitized = typeKey.replace(/[^A-Za-z0-9_-]/gu, '_')
  if (sanitized.length <= 60) return `dm_${sanitized}`
  const digest = createHash('sha1').update(typeKey).digest('hex').slice(0, 8)
  return `dm_${sanitized.slice(0, 51)}_${digest}`
}

/** Build one Harness tool for a NodeType. */
export function createNodeTypeTool(
  type: NodeType,
  execute: NodeToolExecutor,
): ToolDefinition {
  return {
    name: nodeTypeToolName(type.typeKey),
    description: toolDescription(type),
    parameters: paramTreeToJsonSchema(type.input),
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [
        {
          type: 'text',
          text: JSON.stringify(value, null, 2),
        },
      ],
    },
    async execute(args, exec) {
      const value = await execute(
        type.typeKey,
        (args ?? {}) as Record<string, unknown>,
        exec.signal,
      )
      if (value != null && typeof value === 'object' && !Array.isArray(value)) {
        return value
      }
      return { value: value ?? null }
    },
  }
}

/** Build tools for every capability in the iterable. */
export function createNodeTypeTools(
  types: Iterable<NodeType>,
  execute: NodeToolExecutor,
): ToolDefinition[] {
  return [...types].map((type) => createNodeTypeTool(type, execute))
}

function toolDescription(type: NodeType): string {
  const parts = [`${type.title}: ${type.description}`]
  if (type.whenToUse != null && type.whenToUse.length > 0) {
    parts.push(`When to use: ${type.whenToUse}`)
  }
  if (type.whenNotToUse != null && type.whenNotToUse.length > 0) {
    parts.push(`When not to use: ${type.whenNotToUse}`)
  }
  parts.push(`Capability type key: ${type.typeKey}`)
  return parts.join('\n')
}

function paramTreeToJsonSchema(tree: ParamTreeSpec): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  const required: string[] = []
  for (const field of tree.fields) {
    properties[field.name] = fieldToJsonSchema(field)
    if (field.required === true) required.push(field.name)
  }
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: tree.allowAdditional === true,
  }
}

function fieldToJsonSchema(field: ParamFieldSpec): Record<string, unknown> {
  const description = field.description
  const base: Record<string, unknown> = {
    ...(description !== undefined ? { description } : {}),
    ...(field.defaultValue !== undefined
      ? { default: field.defaultValue }
      : {}),
  }

  if (field.children != null && field.children.length > 0) {
    if (field.valueType === 'array') {
      return { ...base, type: 'array', items: {} }
    }
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (const child of field.children) {
      properties[child.name] = fieldToJsonSchema(child)
      if (child.required === true) required.push(child.name)
    }
    return {
      ...base,
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {}),
    }
  }

  switch (field.valueType) {
    case 'integer':
      return { ...base, type: 'integer' }
    case 'number':
      return { ...base, type: 'number' }
    case 'boolean':
      return { ...base, type: 'boolean' }
    case 'object':
      return { ...base, type: 'object' }
    case 'array':
      return { ...base, type: 'array', items: {} }
    case 'datetime':
      return { ...base, type: 'string', format: 'date-time' }
    default:
      return { ...base, type: 'string' }
  }
}
