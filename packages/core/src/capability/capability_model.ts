import type { ParamValueType } from '../domain/param.ts'
import {
  nodeTypeSchema,
  type NodeExample,
  type NodeSideEffect,
  type NodeSlotSpec,
  type NodeType,
  type ParamFieldSpec,
  type ParamTreeSpec,
} from '../domain/node_type.ts'
import type { CapabilityConstraint } from './capability_constraint.ts'

/** Canonical, structured documentation owned by one capability. */
export class CapabilityDocumentation {
  readonly summary: string
  readonly whenToUse: string | undefined
  readonly whenNotToUse: string | undefined
  readonly notes: readonly string[]

  constructor(input: {
    summary: string
    whenToUse?: string | undefined
    whenNotToUse?: string | undefined
    notes?: readonly string[] | undefined
  }) {
    this.summary = input.summary
    this.whenToUse = input.whenToUse
    this.whenNotToUse = input.whenNotToUse
    this.notes = Object.freeze([...(input.notes ?? [])])
  }
}

/** Value object for one capability input/output/property field. */
export class CapabilityField {
  readonly name: string
  readonly valueType: ParamValueType
  readonly required: boolean | undefined
  readonly description: string | undefined
  readonly defaultValue: unknown
  readonly title: string | undefined
  readonly order: number | undefined
  readonly visible: boolean | undefined
  readonly editor: string | undefined
  readonly options: readonly string[] | undefined
  readonly children: readonly CapabilityField[]

  constructor(spec: ParamFieldSpec) {
    this.name = spec.name
    this.valueType = spec.valueType
    this.required = spec.required
    this.description = spec.description
    this.defaultValue = spec.defaultValue
    this.title = spec.title
    this.order = spec.order
    this.visible = spec.visible
    this.editor = spec.editor
    this.options =
      spec.options !== undefined ? Object.freeze([...spec.options]) : undefined
    this.children = Object.freeze(
      (spec.children ?? []).map((child) => new CapabilityField(child)),
    )
  }

  toParamFieldSpec(): ParamFieldSpec {
    return {
      name: this.name,
      valueType: this.valueType,
      ...(this.required !== undefined ? { required: this.required } : {}),
      ...(this.description !== undefined
        ? { description: this.description }
        : {}),
      ...(this.defaultValue !== undefined
        ? { defaultValue: this.defaultValue }
        : {}),
      ...(this.title !== undefined ? { title: this.title } : {}),
      ...(this.order !== undefined ? { order: this.order } : {}),
      ...(this.visible !== undefined ? { visible: this.visible } : {}),
      ...(this.editor !== undefined ? { editor: this.editor } : {}),
      ...(this.options !== undefined ? { options: [...this.options] } : {}),
      ...(this.children.length > 0
        ? { children: this.children.map((child) => child.toParamFieldSpec()) }
        : {}),
    }
  }
}

/** Value object for a capability input/output/property parameter tree. */
export class CapabilitySchema {
  readonly fields: readonly CapabilityField[]
  readonly allowAdditional: boolean | undefined
  private readonly spec: ParamTreeSpec

  constructor(spec: ParamTreeSpec) {
    this.spec = spec
    this.fields = Object.freeze(
      spec.fields.map((field) => new CapabilityField(field)),
    )
    this.allowAdditional = spec.allowAdditional
  }

  toParamTreeSpec(): ParamTreeSpec {
    return this.spec
  }

  requiredFields(): readonly CapabilityField[] {
    const required: CapabilityField[] = []
    const visit = (fields: readonly CapabilityField[]): void => {
      for (const field of fields) {
        if (field.required === true) required.push(field)
        visit(field.children)
      }
    }
    visit(this.fields)
    return required
  }

  findField(path: string | readonly string[]): CapabilityField | undefined {
    const segments = typeof path === 'string' ? path.split('.') : path
    let fields = this.fields
    let current: CapabilityField | undefined
    for (const segment of segments) {
      const match = fields.find((field) => field.name === segment)
      if (match === undefined) return undefined
      current = match
      fields = match.children
    }
    return current
  }
}

/** Value object for lifecycle, permission and safety metadata. */
export class CapabilityBehavior {
  readonly sideEffects: readonly NodeSideEffect[]
  readonly idempotent: boolean | undefined
  readonly retryable: boolean | undefined
  readonly permissions: readonly string[]

  constructor(input: {
    sideEffects?: readonly NodeSideEffect[] | undefined
    idempotent?: boolean | undefined
    retryable?: boolean | undefined
    permissions?: readonly string[] | undefined
  }) {
    this.sideEffects = Object.freeze([...(input.sideEffects ?? [])])
    this.idempotent = input.idempotent
    this.retryable = input.retryable
    this.permissions = Object.freeze([...(input.permissions ?? [])])
  }
}

export interface CapabilityDefinitionOptions {
  readonly notes?: readonly string[]
  readonly constraints?: readonly CapabilityConstraint[]
}

/**
 * Immutable capability aggregate.
 *
 * Owns the canonical documentation, schemas, behavior and constraints for one
 * `typeKey`. Legacy `NodeType` data remains available through `toNodeType()`
 * so existing workflow, service and UI code can migrate incrementally.
 */
export class CapabilityDefinition {
  readonly typeKey: string
  readonly title: string
  readonly version: number
  readonly category: string | undefined
  readonly subcategory: string | undefined
  readonly tags: readonly string[]
  readonly guidance: CapabilityDocumentation
  readonly inputSchema: CapabilitySchema
  readonly outputSchema: CapabilitySchema
  readonly propertySchema: CapabilitySchema | undefined
  readonly inputSlots: readonly NodeSlotSpec[] | undefined
  readonly outputSlots: readonly NodeSlotSpec[] | undefined
  readonly behavior: CapabilityBehavior
  readonly examples: readonly NodeExample[]
  readonly deprecated: boolean
  readonly constraints: readonly CapabilityConstraint[]
  private readonly nodeType: NodeType

  constructor(
    type: NodeType,
    options: CapabilityDefinitionOptions = {},
  ) {
    const parsed = nodeTypeSchema.parse(type)
    this.nodeType = parsed
    this.typeKey = parsed.typeKey
    this.title = parsed.title
    this.version = parsed.version
    this.category = parsed.category
    this.subcategory = parsed.subcategory
    this.tags = Object.freeze([...(parsed.tags ?? [])])
    this.guidance = new CapabilityDocumentation({
      summary: parsed.description,
      whenToUse: parsed.whenToUse,
      whenNotToUse: parsed.whenNotToUse,
      notes: options.notes,
    })
    this.inputSchema = new CapabilitySchema(parsed.input)
    this.outputSchema = new CapabilitySchema(parsed.output)
    this.propertySchema =
      parsed.properties !== undefined
        ? new CapabilitySchema(parsed.properties)
        : undefined
    this.inputSlots =
      parsed.inputSlots !== undefined
        ? Object.freeze([...parsed.inputSlots])
        : undefined
    this.outputSlots =
      parsed.outputSlots !== undefined
        ? Object.freeze([...parsed.outputSlots])
        : undefined
    this.behavior = new CapabilityBehavior({
      sideEffects: parsed.sideEffects,
      idempotent: parsed.idempotent,
      retryable: parsed.retryable,
      permissions: parsed.permissions,
    })
    this.examples = Object.freeze([...(parsed.examples ?? [])])
    this.deprecated = parsed.deprecated ?? false
    this.constraints = Object.freeze([...(options.constraints ?? [])])
  }

  static fromNodeType(
    type: NodeType,
    options: CapabilityDefinitionOptions = {},
  ): CapabilityDefinition {
    return new CapabilityDefinition(type, options)
  }

  /** Legacy compatibility getters. */
  get description(): string {
    return this.guidance.summary
  }

  get whenToUse(): string | undefined {
    return this.guidance.whenToUse
  }

  get whenNotToUse(): string | undefined {
    return this.guidance.whenNotToUse
  }

  get input(): ParamTreeSpec {
    return this.inputSchema.toParamTreeSpec()
  }

  get output(): ParamTreeSpec {
    return this.outputSchema.toParamTreeSpec()
  }

  get properties(): ParamTreeSpec | undefined {
    return this.propertySchema?.toParamTreeSpec()
  }

  toNodeType(): NodeType {
    return this.nodeType
  }
}

export function isCapabilityDefinition(
  value: unknown,
): value is CapabilityDefinition {
  return value instanceof CapabilityDefinition
}
