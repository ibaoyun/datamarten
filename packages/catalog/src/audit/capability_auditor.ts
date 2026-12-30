import type {
  CapabilityDefinition,
  CapabilityField,
} from '@datamarten/core'
import type { CapabilitySnapshot } from '../catalog.ts'
import {
  DEFAULT_PLANNER_BUDGET,
  PlannerCapabilityCardPresenter,
  PlannerPromptRenderer,
  type PromptBudget,
} from '../presentation/planner_card.ts'

export type CapabilityAuditSeverity = 'error' | 'warning'

export interface CapabilityAuditIssue {
  readonly typeKey: string
  readonly rule: string
  readonly severity: CapabilityAuditSeverity
  readonly message: string
  readonly path?: string
}

export interface CapabilityAuditContext {
  readonly snapshot: CapabilitySnapshot
  readonly budget: PromptBudget
}

export interface CapabilityAuditRule {
  readonly id: string
  audit(
    definition: CapabilityDefinition,
    context: CapabilityAuditContext,
  ): CapabilityAuditIssue[]
}

export interface CapabilityAuditReport {
  readonly snapshotRevision: string
  readonly capabilityCount: number
  readonly issues: readonly CapabilityAuditIssue[]
  readonly counts: {
    readonly errors: number
    readonly warnings: number
    readonly byRule: Readonly<Record<string, number>>
  }
}

function issue(
  definition: CapabilityDefinition,
  rule: string,
  severity: CapabilityAuditSeverity,
  message: string,
  path?: string,
): CapabilityAuditIssue {
  return {
    typeKey: definition.typeKey,
    rule,
    severity,
    message,
    ...(path !== undefined ? { path } : {}),
  }
}

export class SummaryDocumentationRule implements CapabilityAuditRule {
  readonly id = 'documentation'

  audit(definition: CapabilityDefinition): CapabilityAuditIssue[] {
    const issues: CapabilityAuditIssue[] = []
    if (definition.guidance.summary.trim().length === 0) {
      issues.push(
        issue(definition, this.id, 'error', '节点缺少 description/summary。'),
      )
    }
    if (
      definition.guidance.whenToUse === undefined ||
      definition.guidance.whenToUse.trim().length === 0
    ) {
      issues.push(
        issue(definition, this.id, 'error', '节点缺少 whenToUse 使用场景说明。'),
      )
    }
    return issues
  }
}

export class RequiredInputFieldDocumentationRule
  implements CapabilityAuditRule
{
  readonly id = 'required-input-field-description'

  audit(definition: CapabilityDefinition): CapabilityAuditIssue[] {
    const issues: CapabilityAuditIssue[] = []
    const visit = (
      fields: readonly CapabilityField[],
      prefix: string,
    ): void => {
      for (const field of fields) {
        const path = `${prefix}.${field.name}`
        if (
          field.required === true &&
          (field.description === undefined ||
            field.description.trim().length === 0)
        ) {
          issues.push(
            issue(
              definition,
              this.id,
              'warning',
              `必填输入字段 "${field.name}" 缺少 description。`,
              path,
            ),
          )
        }
        visit(field.children, path)
      }
    }
    visit(definition.inputSchema.fields, 'input')
    return issues
  }
}

export class ExampleValidityRule implements CapabilityAuditRule {
  readonly id = 'example-validity'

  audit(definition: CapabilityDefinition): CapabilityAuditIssue[] {
    const issues: CapabilityAuditIssue[] = []
    definition.examples.forEach((example, index) => {
      const path = `examples[${index}]`
      if (example.input !== undefined) {
        validateExampleObject(
          definition,
          this.id,
          example.input,
          definition.inputSchema,
          `${path}.input`,
          issues,
        )
      }
      if (
        example.properties !== undefined &&
        definition.propertySchema !== undefined
      ) {
        validateExampleObject(
          definition,
          this.id,
          example.properties,
          definition.propertySchema,
          `${path}.properties`,
          issues,
        )
      }
    })
    return issues
  }
}

export class PromptBudgetRule implements CapabilityAuditRule {
  readonly id = 'prompt-budget'

  audit(
    definition: CapabilityDefinition,
    context: CapabilityAuditContext,
  ): CapabilityAuditIssue[] {
    const issues: CapabilityAuditIssue[] = []
    const card = new PlannerCapabilityCardPresenter().present(definition)
    const rendered = new PlannerPromptRenderer(context.budget).render(card)
    const truncation = rendered.truncation
    for (const [flag, path] of [
      [truncation.summaryTruncated, 'description'],
      [truncation.whenToUseTruncated, 'whenToUse'],
      [truncation.inputTruncated, 'input'],
      [truncation.outputTruncated, 'output'],
    ] as const) {
      if (flag) {
        issues.push(
          issue(
            definition,
            this.id,
            'warning',
            '节点说明超过 planner 提示词预算，会被截断。',
            path,
          ),
        )
      }
    }
    for (const section of truncation.omittedSections) {
      if (section === 'examples') continue
      issues.push(
        issue(
          definition,
          this.id,
          'warning',
          `planner 提示词未包含 ${section}。`,
          section,
        ),
      )
    }
    return issues
  }
}

export class CategoryIntegrityRule implements CapabilityAuditRule {
  readonly id = 'category-integrity'

  audit(
    definition: CapabilityDefinition,
    context: CapabilityAuditContext,
  ): CapabilityAuditIssue[] {
    const groups = context.snapshot.groups()
    const category = groups.find(
      (group) => group.category === definition.category,
    )
    if (category === undefined) {
      return [
        issue(
          definition,
          this.id,
          'error',
          `节点分类 "${definition.category ?? '(empty)'}" 不存在。`,
          'category',
        ),
      ]
    }
    const subcategory = definition.subcategory ?? 'general'
    if (
      !category.subcategories.some(
        (item) => item.subcategory === subcategory,
      )
    ) {
      return [
        issue(
          definition,
          this.id,
          'error',
          `节点子分类 "${definition.category}/${subcategory}" 不存在。`,
          'subcategory',
        ),
      ]
    }
    return []
  }
}

export class ConstraintIntegrityRule implements CapabilityAuditRule {
  readonly id = 'constraint-integrity'

  private readonly supportedKinds = new Set([
    'requires_preceding_capability',
    'forbidden_capability',
    'parameter_shape',
  ])

  audit(definition: CapabilityDefinition): CapabilityAuditIssue[] {
    const issues: CapabilityAuditIssue[] = []
    const ids = new Set<string>()
    for (const constraint of definition.constraints) {
      if (constraint.id.trim().length === 0) {
        issues.push(
          issue(definition, this.id, 'error', '约束缺少 id。'),
        )
      }
      if (ids.has(constraint.id)) {
        issues.push(
          issue(
            definition,
            this.id,
            'error',
            `约束 id "${constraint.id}" 重复。`,
          ),
        )
      }
      ids.add(constraint.id)
      if (!this.supportedKinds.has(constraint.kind)) {
        issues.push(
          issue(
            definition,
            this.id,
            'error',
            `约束类型 "${constraint.kind}" 没有对应校验器。`,
          ),
        )
      }
      if (constraint.description.trim().length === 0) {
        issues.push(
          issue(definition, this.id, 'warning', '约束缺少描述。'),
        )
      }
    }
    return issues
  }
}

export const DEFAULT_CAPABILITY_AUDIT_RULES: readonly CapabilityAuditRule[] = [
  new SummaryDocumentationRule(),
  new RequiredInputFieldDocumentationRule(),
  new ExampleValidityRule(),
  new PromptBudgetRule(),
  new CategoryIntegrityRule(),
  new ConstraintIntegrityRule(),
]

/** Deterministic documentation and contract audit over a capability snapshot. */
export class CapabilityAuditor {
  private readonly rules: readonly CapabilityAuditRule[]
  private readonly budget: PromptBudget

  constructor(
    options: {
      rules?: readonly CapabilityAuditRule[]
      budget?: PromptBudget
    } = {},
  ) {
    this.rules = options.rules ?? DEFAULT_CAPABILITY_AUDIT_RULES
    this.budget = options.budget ?? DEFAULT_PLANNER_BUDGET
  }

  audit(snapshot: CapabilitySnapshot): CapabilityAuditReport {
    const issues: CapabilityAuditIssue[] = []
    const context: CapabilityAuditContext = { snapshot, budget: this.budget }
    for (const definition of snapshot.definitions()) {
      for (const rule of this.rules) {
        issues.push(...rule.audit(definition, context))
      }
    }
    const byRule: Record<string, number> = {}
    for (const item of issues) {
      byRule[item.rule] = (byRule[item.rule] ?? 0) + 1
    }
    return {
      snapshotRevision: snapshot.revision,
      capabilityCount: snapshot.definitions().length,
      issues,
      counts: {
        errors: issues.filter((item) => item.severity === 'error').length,
        warnings: issues.filter((item) => item.severity === 'warning').length,
        byRule,
      },
    }
  }
}

function validateExampleObject(
  definition: CapabilityDefinition,
  ruleId: string,
  value: Record<string, unknown>,
  schema: {
    readonly fields: readonly CapabilityField[]
    readonly allowAdditional?: boolean | undefined
  },
  path: string,
  issues: CapabilityAuditIssue[],
): void {
  const fields = new Map(schema.fields.map((field) => [field.name, field]))
  for (const [name, fieldValue] of Object.entries(value)) {
    const field = fields.get(name)
    if (field === undefined) {
      if (schema.allowAdditional !== true) {
        issues.push(
          issue(
            definition,
            ruleId,
            'error',
            `示例包含未声明字段 "${name}"。`,
            `${path}.${name}`,
          ),
        )
      }
      continue
    }
    validateFieldValue(
      definition,
      ruleId,
      fieldValue,
      field,
      `${path}.${name}`,
      issues,
    )
  }
  for (const field of schema.fields) {
    if (
      field.required === true &&
      value[field.name] === undefined
    ) {
      issues.push(
        issue(
          definition,
          ruleId,
          'warning',
          `示例缺少必填字段 "${field.name}"。`,
          `${path}.${field.name}`,
        ),
      )
    }
  }
}

const DYNAMIC_VALUE_EDITORS = new Set([
  'value-input',
  'if-left',
  'if-right',
  'task-var-value',
  'json-any',
])

function validateFieldValue(
  definition: CapabilityDefinition,
  ruleId: string,
  value: unknown,
  field: CapabilityField,
  path: string,
  issues: CapabilityAuditIssue[],
): void {
  if (value === null || value === undefined) return
  if (field.editor !== undefined && DYNAMIC_VALUE_EDITORS.has(field.editor)) {
    return
  }
  const matches = (() => {
    switch (field.valueType) {
      case 'string':
      case 'datetime':
        return typeof value === 'string'
      case 'integer':
        return typeof value === 'number' && Number.isInteger(value)
      case 'number':
        return typeof value === 'number' && Number.isFinite(value)
      case 'boolean':
        return typeof value === 'boolean'
      case 'array':
        return Array.isArray(value)
      case 'object':
        return typeof value === 'object' && !Array.isArray(value)
      default:
        return true
    }
  })()
  if (!matches) {
    issues.push(
      issue(
        definition,
        ruleId,
        'error',
        `示例字段 "${field.name}" 类型应为 ${field.valueType}。`,
        path,
      ),
    )
    return
  }
  if (
    field.valueType === 'object' &&
    field.children.length > 0 &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    validateExampleObject(
      definition,
      ruleId,
      value as Record<string, unknown>,
      { fields: field.children },
      path,
      issues,
    )
  }
}
