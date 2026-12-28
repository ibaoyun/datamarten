import type {
  ParamNode,
  ParamRef,
  ParamValueType,
} from './param.ts'
import type { RunContext } from './run.ts'

/** Where a resolved value came from. */
export type ParamValueSource =
  | 'ref'
  | 'value'
  | 'defaultRef'
  | 'default'
  | 'missing'

/** Error codes produced by parameter resolution. */
export type ParamResolutionErrorCode =
  | 'invalid-ref'
  | 'unresolved-ref'
  | 'type-mismatch'
  | 'required'

/** Raised when a parameter cannot be resolved. */
export class ParamResolutionError extends Error {
  /** Full parameter path assigned while walking a parameter tree. */
  paramPath?: string

  constructor(
    readonly code: ParamResolutionErrorCode,
    readonly param: ParamNode,
    message: string,
  ) {
    super(message)
    this.name = 'ParamResolutionError'
  }
}

/** Node identity included in a parameter-resolution failure message. */
export interface ParamErrorNodeContext {
  id: string
  name?: string
  typeKey?: string
}

/** Format a parameter-resolution error with the owning node identity. */
export function formatNodeParamResolutionError(
  error: unknown,
  node: ParamErrorNodeContext,
): string {
  if (!(error instanceof ParamResolutionError)) {
    return error instanceof Error ? error.message : String(error)
  }
  const nodeLabel =
    node.name !== undefined && node.name.length > 0
      ? `${node.name} (${node.typeKey ?? 'unknown'}, id=${node.id})`
      : `${node.typeKey ?? 'unknown'} (id=${node.id})`
  return `node ${nodeLabel}: ${error.message}`
}

/** Reserved reference-node id for task-level variables. */
export const TASK_VARIABLES_NODE_ID = '__vars'

/** Supplies node outputs and task/workflow input variables to reference resolution. */
export interface ParamSource {
  nodeOutput(nodeId: string): unknown
  variables?(): Record<string, unknown>
}

/** Resolution options. */
export interface ParamResolutionOptions {
  /**
   * Treat `''` and whitespace-only strings as missing. Defaults to `true`,
   * matching the Flutter implementation's "empty value" semantics.
   */
  emptyStringAsMissing?: boolean
  /**
   * Treat references to missing nodes, paths, or variables as empty values
   * instead of raising `unresolved-ref`. Used by fallback-style nodes such as
   * `data.first_not_null`.
   */
  missingRefAsNull?: boolean
}

/** Node-type-specific parameter resolution behavior. */
export function paramResolutionOptionsForNode(node: {
  typeKey: string
}): ParamResolutionOptions {
  if (node.typeKey === 'data.first_not_null') {
    return { missingRefAsNull: true }
  }
  return {}
}

/** A resolved value plus its provenance. */
export interface ResolvedParamValue {
  value: unknown
  source: ParamValueSource
}

/** Build a reference source from a run context. */
export function runContextParamSource(run: RunContext): ParamSource {
  return {
    nodeOutput: (nodeId) => run.nodeStates[nodeId]?.output,
    variables: () => run.variables,
  }
}

/** Build a reference source from a plain node-output map. */
export function recordParamSource(
  outputs: Readonly<Record<string, unknown>>,
  variables?: Readonly<Record<string, unknown>>,
): ParamSource {
  return {
    nodeOutput: (nodeId) => outputs[nodeId],
    ...(variables !== undefined ? { variables: () => ({ ...variables }) } : {}),
  }
}

/** Parse `$nodeId/path` (or legacy `#nodeId/path`) into node id and path. */
export function parseParamRef(ref: ParamRef): {
  nodeId: string
  path: string
} {
  const match = /^[$#]([^/\s]+)(?:\/([^\s/]+(?:\/[^\s/]+)*))?$/.exec(ref)
  if (match == null) {
    throw new Error(`Invalid parameter reference: ${ref}`)
  }
  return { nodeId: match[1]!, path: match[2] ?? '' }
}

/**
 * Resolve one parameter to a value.
 *
 * Precedence: `ref` → literal `value` → `defaultValueRef` → `defaultValue`.
 * The resolved value is converted to the parameter's `valueType`. A required
 * parameter with no value raises `required`.
 */
export function resolveParamValue(
  param: ParamNode,
  source: ParamSource,
  options: ParamResolutionOptions = {},
): ResolvedParamValue {
  const emptyStringAsMissing = options.emptyStringAsMissing ?? true

  if (param.ref != null) {
    return {
      value: convertParamValue(
        resolveRef(param.ref, source, param, options),
        param,
      ),
      source: 'ref',
    }
  }

  if (!isEmptyValue(param.value, emptyStringAsMissing)) {
    return {
      value: convertParamValue(param.value, param),
      source: 'value',
    }
  }

  if (param.defaultValueRef != null) {
    try {
      return {
        value: convertParamValue(
          resolveRef(param.defaultValueRef, source, param),
          param,
        ),
        source: 'defaultRef',
      }
    } catch (error) {
      if (!(error instanceof ParamResolutionError)) throw error
      // A missing default reference falls back to the literal default.
    }
  }

  if (!isEmptyValue(param.defaultValue, emptyStringAsMissing)) {
    return {
      value: convertParamValue(param.defaultValue, param),
      source: 'default',
    }
  }

  if (param.required === true) {
    throw new ParamResolutionError(
      'required',
      param,
      `required parameter "${param.name}" has no value`,
    )
  }

  return { value: undefined, source: 'missing' }
}

/**
 * Resolve a parameter tree into plain data.
 *
 * Object nodes become `{ childName: value }`; array nodes become
 * `[value, ...]` in child order; leaves use `resolveParamValue`.
 */
export function resolveParamTree(
  param: ParamNode,
  source: ParamSource,
  options: ParamResolutionOptions = {},
): unknown {
  return resolveParamTreeAt(param, source, options, param.name)
}

function resolveParamTreeAt(
  param: ParamNode,
  source: ParamSource,
  options: ParamResolutionOptions,
  path: string,
): unknown {
  try {
    if (param.valueType === 'object' && param.children.length > 0) {
      const result: Record<string, unknown> = {}
      for (const child of param.children) {
        const childPath = path.length > 0 ? `${path}.${child.name}` : child.name
        result[child.name] = resolveParamTreeAt(
          child,
          source,
          options,
          childPath,
        )
      }
      return result
    }

    if (param.valueType === 'array' && param.children.length > 0) {
      return param.children.map((child, index) => {
        const childPath = path.length > 0 ? `${path}[${index}]` : `[${index}]`
        return resolveParamTreeAt(child, source, options, childPath)
      })
    }

    return resolveParamValue(param, source, options).value
  } catch (error) {
    if (error instanceof ParamResolutionError) {
      if (error.paramPath === undefined) {
        error.paramPath = path
        error.message = `${error.message}; parameter path: ${path}`
      }
    }
    throw error
  }
}

function resolveRef(
  ref: ParamRef,
  source: ParamSource,
  param: ParamNode,
  options: ParamResolutionOptions = {},
): unknown {
  let parsed: { nodeId: string; path: string }
  try {
    parsed = parseParamRef(ref)
  } catch {
    throw new ParamResolutionError(
      'invalid-ref',
      param,
      `invalid parameter reference "${ref}"`,
    )
  }

  if (parsed.nodeId === TASK_VARIABLES_NODE_ID) {
    const variables = source.variables?.()
    if (variables === undefined) {
      return missingRef(
        param,
        options,
        `reference "${ref}" points at variables, but none are available`,
      )
    }
    if (parsed.path === '') return variables
    const value = readPath(variables, parsed.path)
    if (value === undefined) {
      return missingRef(
        param,
        options,
        `variable "${parsed.path}" does not exist`,
      )
    }
    return value
  }

  const output = source.nodeOutput(parsed.nodeId)
  if (output === undefined) {
    return missingRef(
      param,
      options,
      `reference "${ref}" points at missing node "${parsed.nodeId}"`,
    )
  }

  if (parsed.path === '') return output

  // Node output roots are already the output object. Accept the legacy/UI
  // form `#node/output/field` as well as the canonical `#node/field`.
  const paths = [parsed.path]
  if (parsed.path.startsWith('output/')) {
    paths.push(parsed.path.slice('output/'.length))
  }
  // Legacy script output field `json` was renamed to `data`.
  if (parsed.path === 'json') paths.push('data')
  else if (parsed.path.startsWith('json/')) {
    paths.push(`data/${parsed.path.slice('json/'.length)}`)
  }
  for (const path of paths) {
    const value = readPath(output, path)
    if (value !== undefined) return value
  }
  return missingRef(
    param,
    options,
    `reference "${ref}" path "${parsed.path}" does not exist`,
  )
}

function missingRef(
  param: ParamNode,
  options: ParamResolutionOptions,
  message: string,
): unknown {
  if (options.missingRefAsNull === true) return null
  throw new ParamResolutionError('unresolved-ref', param, message)
}

function readPath(root: unknown, path: string): unknown {
  let current = root
  for (const segment of path.split('/')) {
    if (current == null) return undefined

    if (Array.isArray(current)) {
      const index = arrayIndex(segment)
      if (index == null || index >= current.length) return undefined
      current = current[index]
      continue
    }

    if (current instanceof Map) {
      if (!current.has(segment)) return undefined
      current = current.get(segment)
      continue
    }

    if (typeof current === 'object') {
      const record = current as Record<string, unknown>
      if (!(segment in record)) return undefined
      current = record[segment]
      continue
    }

    return undefined
  }
  return current
}

function arrayIndex(segment: string): number | undefined {
  const match = /^\[(\d+)\]$/.exec(segment) ?? /^(\d+)$/.exec(segment)
  if (match == null) return undefined
  const index = Number(match[1])
  return Number.isSafeInteger(index) ? index : undefined
}

function isEmptyValue(
  value: unknown,
  emptyStringAsMissing: boolean,
): boolean {
  if (value === undefined || value === null) return true
  return (
    emptyStringAsMissing &&
    typeof value === 'string' &&
    value.trim() === ''
  )
}

function convertParamValue(value: unknown, param: ParamNode): unknown {
  // IF/table-condition operands are polymorphic: their type follows the value.
  if (
    param.editor === 'if-left' ||
    param.editor === 'if-right' ||
    param.editor === 'table-condition-value' ||
    param.editor === 'table-rows' ||
    param.editor === 'task-var-value' ||
    param.editor === 'value-input' ||
    param.editor === 'json-any' ||
    (param.ref != null && /^\[\d+\]$/u.test(param.name))
  ) {
    return value
  }
  return convertValue(value, param)
}

function convertValue(value: unknown, param: ParamNode): unknown {
  if (value === undefined || value === null) return undefined

  switch (param.valueType) {
    case 'string':
      if (typeof value === 'string') return value
      throw typeMismatch(param, 'string', value)
    case 'integer':
      return toInteger(param, value)
    case 'number':
      return toNumber(param, value)
    case 'boolean':
      return toBoolean(param, value)
    case 'datetime':
      return toDateTime(param, value)
    case 'object':
      if (
        typeof value === 'object' &&
        !Array.isArray(value) &&
        value !== null
      ) {
        return value
      }
      throw typeMismatch(param, 'object', value)
    case 'array':
      if (Array.isArray(value)) return value
      throw typeMismatch(param, 'array', value)
    default:
      return assertNever(param.valueType)
  }
}

function toInteger(param: ParamNode, value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed)) return parsed
  }
  throw typeMismatch(param, 'integer', value)
}

function toNumber(param: ParamNode, value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  throw typeMismatch(param, 'number', value)
}

function toBoolean(param: ParamNode, value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true') return true
    if (normalized === 'false') return false
  }
  throw typeMismatch(param, 'boolean', value)
}

function toDateTime(param: ParamNode, value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString()
  }
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return value
  }
  throw typeMismatch(param, 'datetime', value)
}

function typeMismatch(
  param: ParamNode,
  expected: ParamValueType,
  actual: unknown,
): ParamResolutionError {
  const details = [
    `parameter "${param.name}" expects ${expected}, got ${describeActual(actual)}`,
    describeParamSource(param),
  ]
  if (
    (expected === 'object' || expected === 'array') &&
    typeof actual === 'string'
  ) {
    details.push(
      actual.trim().startsWith('{') || actual.trim().startsWith('[')
        ? 'hint: the value is JSON text stored as a string; use an object/array value instead of a quoted JSON string, or check the referenced output type'
        : 'hint: this parameter requires a structured object/array value, not a text string',
    )
  }
  return new ParamResolutionError(
    'type-mismatch',
    param,
    details.join('; '),
  )
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function describeActual(value: unknown): string {
  const kind = describe(value)
  if (typeof value === 'string') {
    const preview = value.length > 160 ? `${value.slice(0, 160)}…` : value
    return `${kind} ${JSON.stringify(preview)}`
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return `${kind} (${String(value)})`
  }
  if (Array.isArray(value)) {
    return `${kind} (length ${value.length})`
  }
  if (value !== null && typeof value === 'object') {
    try {
      const json = JSON.stringify(value)
      const preview = json.length > 160 ? `${json.slice(0, 160)}…` : json
      return `${kind} ${preview}`
    } catch {
      return kind
    }
  }
  return kind
}

function describeParamSource(param: ParamNode): string {
  if (param.ref != null) return `source: reference "${param.ref}"`
  if (
    param.value !== undefined &&
    param.value !== null &&
    !(typeof param.value === 'string' && param.value.trim() === '')
  ) {
    return 'source: literal value'
  }
  if (param.defaultValueRef != null) {
    return `source: default reference "${param.defaultValueRef}"`
  }
  if (param.defaultValue !== undefined && param.defaultValue !== null) {
    return 'source: default value'
  }
  return 'source: unknown'
}

function assertNever(value: never): never {
  throw new Error(`unhandled parameter type: ${String(value)}`)
}
