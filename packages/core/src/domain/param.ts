import { z } from 'zod'

/** Value types shared with the DataMarten parameter tree. */
export const paramValueTypeSchema = z.enum([
  'string',
  'integer',
  'number',
  'boolean',
  'datetime',
  'object',
  'array',
])
export type ParamValueType = z.infer<typeof paramValueTypeSchema>

/**
 * A reference to another node's output, written as `$nodeId/path`.
 * The path uses `/` separators; array entries are named `[0]`, `[1]`, ...
 * Legacy `#nodeId/path` references are accepted for loading old tasks and are
 * migrated to `$` by the task loader.
 */
export const paramRefSchema = z
  .string()
  .regex(
    /^[$#][^/\s]+(?:\/[^\s/]+)*$/,
    'Expected a reference shaped like $nodeId/path',
  )
export type ParamRef = z.infer<typeof paramRefSchema>

/**
 * One node in a parameter tree.
 *
 * Objects expose their keys as children; arrays expose `[0]`, `[1]`, ...
 * `value` is the literal value, while `ref` points at another node's output.
 */
export interface ParamNode {
  id: string
  name: string
  valueType: ParamValueType
  value?: unknown
  ref?: ParamRef | undefined
  defaultValue?: unknown
  defaultValueRef?: ParamRef | undefined
  required?: boolean | undefined
  sensitive?: boolean | undefined
  description?: string | undefined
  title?: string | undefined
  order?: number | undefined
  visible?: boolean | undefined
  /** Preferred editor widget, e.g. textarea/json/select/table/model. */
  editor?: string | undefined
  /** Allowed values for select editors. */
  options?: string[] | undefined
  children: ParamNode[]
}

/** Recursive parameter-tree schema. */
export const paramNodeSchema: z.ZodType<ParamNode> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    valueType: paramValueTypeSchema,
    value: z.unknown().optional(),
    ref: paramRefSchema.optional(),
    defaultValue: z.unknown().optional(),
    defaultValueRef: paramRefSchema.optional(),
    required: z.boolean().optional(),
    sensitive: z.boolean().optional(),
    description: z.string().optional(),
    title: z.string().optional(),
    order: z.number().optional(),
    visible: z.boolean().optional(),
    editor: z.string().optional(),
    options: z.array(z.string()).optional(),
    children: z.array(paramNodeSchema),
  }),
)

/**
 * Detect a reference embedded inside a literal object/array value.
 *
 * Path-shaped `$nodeId/path` (and legacy `#nodeId/path`) strings are always
 * treated as references. Bare `$nodeId` strings are accepted only when the
 * node id is known, so ordinary text like `#main` is not misread.
 */
export function isEmbeddedParamReference(
  value: unknown,
  knownNodeIds: ReadonlySet<string> = new Set(),
): value is string {
  if (typeof value !== 'string') return false
  if (/^[$#][^/\s]+\/[^\s/]+(?:\/[^\s/]+)*$/u.test(value)) return true
  const match = /^[$#]([^/\s]+)$/u.exec(value)
  return match !== null && knownNodeIds.has(match[1]!)
}

/**
 * Extract a node output reference from a plain string or from the
 * `{ ref: "$nodeId/path" }` wrapper object that AI plans sometimes emit for
 * array items and nested values.
 */
export function extractEmbeddedParamReference(
  value: unknown,
  knownNodeIds: ReadonlySet<string> = new Set(),
): string | undefined {
  if (isEmbeddedParamReference(value, knownNodeIds)) return value
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== 1 || keys[0] !== 'ref') return undefined
  const ref = record['ref']
  if (typeof ref !== 'string') return undefined
  const trimmed = ref.trim()
  return isEmbeddedParamReference(trimmed, knownNodeIds)
    ? trimmed
    : undefined
}

/** True when a literal value contains an embedded reference at any depth. */
export function containsEmbeddedParamReference(
  value: unknown,
  knownNodeIds: ReadonlySet<string> = new Set(),
): boolean {
  if (typeof value === 'string') {
    return isEmbeddedParamReference(value, knownNodeIds)
  }
  if (Array.isArray(value)) {
    return value.some((item) =>
      containsEmbeddedParamReference(item, knownNodeIds),
    )
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((item) =>
      containsEmbeddedParamReference(item, knownNodeIds),
    )
  }
  return false
}

/**
 * Convert an object literal into property rows for a key-value parameter.
 *
 * Used by AI plan projection and legacy task migration so references inside
 * `data.object_make.values` (and similar key-value objects) become real
 * `ref` children instead of literal strings.
 */
export function buildParamChildrenFromObjectValues(
  values: Readonly<Record<string, unknown>>,
  options: { idPrefix: string; knownNodeIds?: ReadonlySet<string> },
): ParamNode[] {
  const knownNodeIds = options.knownNodeIds ?? new Set<string>()
  return Object.entries(values)
    .map(([name, value], index) =>
      buildParamChild(
        name.trim(),
        value,
        `${options.idPrefix}.${index}`,
        knownNodeIds,
      ),
    )
    .filter((child) => child.name.length > 0)
}

function buildParamChild(
  name: string,
  value: unknown,
  id: string,
  knownNodeIds: ReadonlySet<string>,
): ParamNode {
  const reference = extractEmbeddedParamReference(value, knownNodeIds)
  if (reference !== undefined) {
    const normalized =
      reference.startsWith('#') ? `$${reference.slice(1)}` : reference
    return {
      id,
      name,
      valueType: 'object',
      editor: 'value-input',
      ref: normalized as ParamRef,
      children: [],
    }
  }
  if (
    Array.isArray(value) &&
    containsEmbeddedParamReference(value, knownNodeIds)
  ) {
    return {
      id,
      name,
      valueType: 'array',
      children: value.map((item, index) =>
        buildParamChild(
          `[${index}]`,
          item,
          `${id}.${index}`,
          knownNodeIds,
        ),
      ),
    }
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    containsEmbeddedParamReference(value, knownNodeIds)
  ) {
    return {
      id,
      name,
      valueType: 'object',
      editor: 'value-input',
      children: Object.entries(value as Record<string, unknown>)
        .map(([key, item], index) =>
          buildParamChild(
            key.trim(),
            item,
            `${id}.${index}`,
            knownNodeIds,
          ),
        )
        .filter((child) => child.name.length > 0),
    }
  }
  return {
    id,
    name,
    valueType: 'object',
    editor: 'value-input',
    ...(value !== undefined ? { value } : {}),
    children: [],
  }
}

/**
 * Convert an array literal into child parameters.
 *
 * Reference items become `ref` leaves. With `decomposeObjects`, object items
 * (such as table rows) are always expanded into row children so editors that
 * render rows as child params can display them.
 */
export function buildParamChildrenFromArrayValues(
  values: readonly unknown[],
  options: {
    idPrefix: string
    knownNodeIds?: ReadonlySet<string>
    decomposeObjects?: boolean
  },
): ParamNode[] {
  const knownNodeIds = options.knownNodeIds ?? new Set<string>()
  const decomposeObjects = options.decomposeObjects === true
  return values.map((item, index) =>
    buildParamArrayItem(
      `[${index}]`,
      item,
      `${options.idPrefix}.${index}`,
      knownNodeIds,
      decomposeObjects,
    ),
  )
}

function buildParamArrayItem(
  name: string,
  value: unknown,
  id: string,
  knownNodeIds: ReadonlySet<string>,
  decomposeObjects: boolean,
): ParamNode {
  const reference = extractEmbeddedParamReference(value, knownNodeIds)
  if (reference !== undefined) {
    return buildParamRefLeaf(name, reference, id)
  }
  if (Array.isArray(value)) {
    const nestedRefs = value.some(
      (item) => extractEmbeddedParamReference(item, knownNodeIds) !== undefined,
    )
    if (decomposeObjects || nestedRefs) {
      return {
        id,
        name,
        valueType: 'array',
        children: value.map((item, index) =>
          buildParamArrayItem(
            `[${index}]`,
            item,
            `${id}.${index}`,
            knownNodeIds,
            decomposeObjects,
          ),
        ),
      }
    }
    return {
      id,
      name,
      valueType: 'array',
      ...(value !== undefined ? { value } : {}),
      children: [],
    }
  }
  if (value !== null && typeof value === 'object') {
    if (decomposeObjects) {
      return {
        id,
        name,
        valueType: 'object',
        children: Object.entries(value as Record<string, unknown>)
          .map(([key, item], index) =>
            buildParamRowField(
              key.trim(),
              item,
              `${id}.${index}`,
              knownNodeIds,
              decomposeObjects,
            ),
          )
          .filter((child) => child.name.length > 0),
      }
    }
    return {
      id,
      name,
      valueType: 'object',
      ...(value !== undefined ? { value } : {}),
      children: [],
    }
  }
  return {
    id,
    name,
    valueType: inferParamValueType(value),
    ...(value !== undefined ? { value } : {}),
    children: [],
  }
}

function buildParamRowField(
  name: string,
  value: unknown,
  id: string,
  knownNodeIds: ReadonlySet<string>,
  decomposeObjects: boolean,
): ParamNode {
  const reference = extractEmbeddedParamReference(value, knownNodeIds)
  if (reference !== undefined) {
    return buildParamRefLeaf(name, reference, id)
  }
  if (Array.isArray(value)) {
    if (
      value.some(
        (item) =>
          extractEmbeddedParamReference(item, knownNodeIds) !== undefined,
      ) ||
      (decomposeObjects && value.some((item) => item !== null && typeof item === 'object'))
    ) {
      return {
        id,
        name,
        valueType: 'array',
        children: value.map((item, index) =>
          buildParamArrayItem(
            `[${index}]`,
            item,
            `${id}.${index}`,
            knownNodeIds,
            decomposeObjects,
          ),
        ),
      }
    }
    return {
      id,
      name,
      valueType: 'array',
      ...(value !== undefined ? { value } : {}),
      children: [],
    }
  }
  if (value !== null && typeof value === 'object') {
    if (containsEmbeddedParamReference(value, knownNodeIds)) {
      return {
        id,
        name,
        valueType: 'object',
        children: Object.entries(value as Record<string, unknown>)
          .map(([key, item], index) =>
            buildParamRowField(
              key.trim(),
              item,
              `${id}.${index}`,
              knownNodeIds,
              decomposeObjects,
            ),
          )
          .filter((child) => child.name.length > 0),
      }
    }
    return {
      id,
      name,
      valueType: 'object',
      editor: 'value-input',
      ...(value !== undefined ? { value } : {}),
      children: [],
    }
  }
  return {
    id,
    name,
    valueType: inferParamValueType(value),
    ...(value !== undefined ? { value } : {}),
    children: [],
  }
}

function buildParamRefLeaf(
  name: string,
  value: string,
  id: string,
): ParamNode {
  const normalized = value.startsWith('#') ? `$${value.slice(1)}` : value
  return {
    id,
    name,
    valueType: 'string',
    editor: 'value-input',
    ref: normalized as ParamRef,
    children: [],
  }
}

function inferParamValueType(value: unknown): ParamValueType {
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number'
  }
  if (Array.isArray(value)) return 'array'
  if (value !== null && typeof value === 'object') return 'object'
  return 'string'
}
