import { z } from 'zod'
import type { ParamNode, ParamValueType } from './param.ts'
import { paramValueTypeSchema } from './param.ts'
import {
  nodeInstanceSchema,
  type NodeErrorAction,
  type NodeInstance,
  type NodeResumeAction,
} from './node.ts'

/**
 * Semantic capability key, for example `browser.open`, `browser.get_content`
 * or `ffmpeg.extract_audio`.
 */
export const nodeTypeKeySchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*)+$/,
    'Expected a semantic key such as browser.open',
  )

/** One field in a capability's input/output/properties contract. */
export interface ParamFieldSpec {
  name: string
  valueType: ParamValueType
  required?: boolean | undefined
  description?: string | undefined
  defaultValue?: unknown
  title?: string | undefined
  order?: number | undefined
  visible?: boolean | undefined
  editor?: string | undefined
  options?: string[] | undefined
  children?: ParamFieldSpec[] | undefined
}

/** Recursive field specification. */
export const paramFieldSpecSchema: z.ZodType<ParamFieldSpec> = z.lazy(() =>
  z.object({
    name: z.string().min(1),
    valueType: paramValueTypeSchema,
    required: z.boolean().optional(),
    description: z.string().optional(),
    defaultValue: z.unknown().optional(),
    title: z.string().optional(),
    order: z.number().optional(),
    visible: z.boolean().optional(),
    editor: z.string().optional(),
    options: z.array(z.string()).optional(),
    children: z.array(paramFieldSpecSchema).optional(),
  }),
)

/** Contract for one parameter tree root. */
export const paramTreeSpecSchema = z.object({
  fields: z.array(paramFieldSpecSchema),
  /** Whether fields outside the spec are allowed. Defaults to false. */
  allowAdditional: z.boolean().optional(),
})
export type ParamTreeSpec = z.infer<typeof paramTreeSpecSchema>

/** A documented usage example for the capability catalog. */
export const nodeExampleSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  output: z.record(z.string(), z.unknown()).optional(),
})
export type NodeExample = z.infer<typeof nodeExampleSchema>

/** One input or output slot a connection can address. */
export const nodeSlotSpecSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
})
export type NodeSlotSpec = z.infer<typeof nodeSlotSpecSchema>

/** Default virtual input slot when a capability does not declare one. */
export const DEFAULT_INPUT_SLOTS: readonly NodeSlotSpec[] = [
  { id: 'in', title: 'Input' },
]

/** Default output slot when a capability does not declare one. */
export const DEFAULT_OUTPUT_SLOTS: readonly NodeSlotSpec[] = [
  { id: 'out', title: 'Output' },
]

/** Resolve the input slots of a capability (defaults to a single `in`). */
export function nodeInputSlots(type: NodeType): readonly NodeSlotSpec[] {
  return type.inputSlots ?? DEFAULT_INPUT_SLOTS
}

/** Resolve the output slots of a capability (defaults to a single `out`). */
export function nodeOutputSlots(type: NodeType): readonly NodeSlotSpec[] {
  return type.outputSlots ?? DEFAULT_OUTPUT_SLOTS
}

/** Declared side effects used by planning and permissions. */
export const nodeSideEffectSchema = z.enum([
  'none',
  'filesystem',
  'network',
  'process',
  'database',
  'browser',
])
export type NodeSideEffect = z.infer<typeof nodeSideEffectSchema>

/**
 * Static capability definition. `NodeInstance` holds the values; `NodeType`
 * describes what the capability is, what it accepts and what it returns.
 */
export const nodeTypeSchema = z.object({
  typeKey: nodeTypeKeySchema,
  title: z.string().min(1),
  description: z.string().min(1),
  version: z.number().int().positive(),
  category: z.string().optional(),
  /** Fine-grained group within `category` for AI/UI on-demand loading. */
  subcategory: z.string().optional(),
  tags: z.array(z.string()).optional(),
  input: paramTreeSpecSchema,
  output: paramTreeSpecSchema,
  properties: paramTreeSpecSchema.optional(),
  inputSlots: z.array(nodeSlotSpecSchema).optional(),
  outputSlots: z.array(nodeSlotSpecSchema).optional(),
  whenToUse: z.string().optional(),
  whenNotToUse: z.string().optional(),
  examples: z.array(nodeExampleSchema).optional(),
  sideEffects: z.array(nodeSideEffectSchema).optional(),
  idempotent: z.boolean().optional(),
  retryable: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
  deprecated: z.boolean().optional(),
})
export type NodeType = z.infer<typeof nodeTypeSchema>

/** A structural problem found while validating a node instance. */
export interface NodeValidationIssue {
  path: string
  code:
    | 'type-key-mismatch'
    | 'version-too-new'
    | 'root-not-object'
    | 'duplicate-field'
    | 'missing-field'
    | 'type-mismatch'
    | 'unknown-field'
  message: string
}

/**
 * Validate a node instance against a capability definition.
 *
 * This checks structure only: key/version, root shape, field presence, field
 * types and extra fields. Runtime values and references are resolved later.
 */
export function validateNodeInstance(
  instance: NodeInstance,
  type: NodeType,
): NodeValidationIssue[] {
  const issues: NodeValidationIssue[] = []

  if (instance.typeKey !== type.typeKey) {
    issues.push({
      path: 'typeKey',
      code: 'type-key-mismatch',
      message: `instance uses "${instance.typeKey}", expected "${type.typeKey}"`,
    })
  }

  if (instance.version > type.version) {
    issues.push({
      path: 'version',
      code: 'version-too-new',
      message: `instance version ${instance.version} is newer than capability version ${type.version}`,
    })
  }

  issues.push(...validateParamTree(instance.input, type.input, 'input'))
  // Outputs may be extended by runtime-derived schemas (e.g. script stdout).
  issues.push(
    ...validateParamTree(
      instance.output,
      { ...type.output, allowAdditional: true },
      'output',
    ),
  )
  if (type.properties != null) {
    issues.push(
      ...validateParamTree(
        instance.properties,
        { ...type.properties, allowAdditional: true },
        'properties',
      ),
    )
  }

  return issues
}

function validateParamTree(
  root: ParamNode,
  spec: ParamTreeSpec,
  label: string,
): NodeValidationIssue[] {
  const issues: NodeValidationIssue[] = []

  if (root.valueType !== 'object') {
    issues.push({
      path: label,
      code: 'root-not-object',
      message: `${label} must be an object parameter tree`,
    })
    return issues
  }

  const children = new Map<string, ParamNode>()
  for (const child of root.children) {
    if (children.has(child.name)) {
      issues.push({
        path: `${label}.${child.name}`,
        code: 'duplicate-field',
        message: `duplicate field "${child.name}"`,
      })
    }
    children.set(child.name, child)
  }

  const declared = new Set<string>()
  for (const field of spec.fields) {
    declared.add(field.name)
    const child = children.get(field.name)
    if (child == null) {
      if (field.required === true) {
        issues.push({
          path: `${label}.${field.name}`,
          code: 'missing-field',
          message: `required field "${field.name}" is missing`,
        })
      }
      continue
    }

    if (child.valueType !== field.valueType) {
      issues.push({
        path: `${label}.${field.name}`,
        code: 'type-mismatch',
        message: `field "${field.name}" expects ${field.valueType}, got ${child.valueType}`,
      })
      continue
    }

    if (field.children != null) {
      issues.push(
        ...validateParamTree(
          child,
          { fields: field.children },
          `${label}.${field.name}`,
        ),
      )
    }
  }

  if (spec.allowAdditional !== true) {
    for (const child of root.children) {
      if (!declared.has(child.name)) {
        issues.push({
          path: `${label}.${child.name}`,
          code: 'unknown-field',
          message: `field "${child.name}" is not declared by the capability`,
        })
      }
    }
  }

  return issues
}

/** Options for building a parameter tree from a capability contract. */
export interface BuildParamTreeOptions {
  rootId: string
  rootName?: string
  /** Defaults to the tree path, which is unique within one root. */
  idFactory?: (path: string) => string
}

/** Build an empty parameter tree (with declared defaults) for a capability. */
export function buildParamTree(
  spec: ParamTreeSpec,
  options: BuildParamTreeOptions,
): ParamNode {
  const idFactory = options.idFactory ?? ((path: string) => path)
  const build = (fields: ParamFieldSpec[], parentPath: string): ParamNode[] =>
    fields.map((field) => {
      const path = `${parentPath}/${field.name}`
      const node: ParamNode = {
        id: idFactory(path),
        name: field.name,
        valueType: field.valueType,
        children:
          field.children != null
            ? build(field.children, path)
            : [],
      }
      if (field.defaultValue !== undefined) node.value = field.defaultValue
      if (field.required === true) node.required = true
      if (field.description !== undefined) node.description = field.description
      if (field.title !== undefined) node.title = field.title
      if (field.order !== undefined) node.order = field.order
      if (field.visible !== undefined) node.visible = field.visible
      if (field.editor !== undefined) node.editor = field.editor
      if (field.options !== undefined) node.options = field.options
      return node
    })

  return {
    id: idFactory(options.rootId),
    name: options.rootName ?? 'root',
    valueType: 'object',
    children: build(spec.fields, options.rootId),
  }
}

/** Options for creating a default node instance from a capability. */
export interface CreateNodeInstanceOptions {
  id: string
  name?: string
  version?: number
  errorAction?: NodeErrorAction
  resumeAction?: NodeResumeAction
  /** Defaults to the parameter path, which is unique within one node. */
  idFactory?: (path: string) => string
}

/**
 * Create a node instance with default parameter trees for a capability.
 * The caller supplies the node id; parameter ids default to their paths.
 */
export function createNodeInstance(
  type: NodeType,
  options: CreateNodeInstanceOptions,
): NodeInstance {
  const idFactory = options.idFactory ?? ((path: string) => path)
  const instance = nodeInstanceSchema.parse({
    id: options.id,
    typeKey: type.typeKey,
    name: options.name ?? type.title,
    version: options.version ?? type.version,
    input: buildParamTree(type.input, {
      rootId: `${options.id}/input`,
      rootName: 'input',
      idFactory,
    }),
    output: buildParamTree(type.output, {
      rootId: `${options.id}/output`,
      rootName: 'output',
      idFactory,
    }),
    properties: buildParamTree(
      type.properties ?? { fields: [] },
      {
        rootId: `${options.id}/properties`,
        rootName: 'properties',
        idFactory,
      },
    ),
    errorAction: options.errorAction ?? 'pause',
    resumeAction: options.resumeAction ?? 'rerunCurrent',
  })

  const issues = validateNodeInstance(instance, type)
  if (issues.length > 0) {
    throw new Error(
      `created node "${instance.id}" does not match capability "${type.typeKey}": ${issues[0]!.message}`,
    )
  }
  return instance
}

/** Registry of capability definitions keyed by semantic type key. */
export class NodeTypeRegistry {
  private readonly types = new Map<string, NodeType>()

  /** Register a capability; duplicate keys are rejected. */
  register(type: NodeType): void {
    const parsed = nodeTypeSchema.parse(type)
    if (this.types.has(parsed.typeKey)) {
      throw new Error(`node type "${parsed.typeKey}" is already registered`)
    }
    this.types.set(parsed.typeKey, parsed)
  }

  /** Register or replace a capability (used by hot reload and tests). */
  replace(type: NodeType): void {
    this.types.set(type.typeKey, nodeTypeSchema.parse(type))
  }

  get(typeKey: string): NodeType | undefined {
    return this.types.get(typeKey)
  }

  require(typeKey: string): NodeType {
    const type = this.types.get(typeKey)
    if (type == null) {
      throw new Error(`node type "${typeKey}" is not registered`)
    }
    return type
  }

  has(typeKey: string): boolean {
    return this.types.has(typeKey)
  }

  unregister(typeKey: string): boolean {
    return this.types.delete(typeKey)
  }

  list(): NodeType[] {
    return [...this.types.values()]
  }

  clear(): void {
    this.types.clear()
  }
}
