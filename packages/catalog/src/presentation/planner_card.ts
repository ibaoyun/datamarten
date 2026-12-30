import type {
  CapabilityDefinition,
  CapabilityField,
  NodeExample,
  ParamValueType,
} from '@datamarten/core'
import { CapabilityConstraintPresenter } from './constraints.ts'

export interface PlannerFieldCard {
  readonly name: string
  readonly valueType: ParamValueType
  readonly required: boolean
  readonly title: string | undefined
  readonly description: string | undefined
  readonly defaultValue: unknown
  readonly options: readonly string[] | undefined
  readonly children: readonly PlannerFieldCard[]
}

/** Complete structured capability card shown to the node planner. */
export interface PlannerCapabilityCard {
  readonly typeKey: string
  readonly title: string
  readonly summary: string
  readonly whenToUse: string | undefined
  readonly whenNotToUse: string | undefined
  readonly notes: readonly string[]
  readonly constraints: readonly string[]
  readonly inputs: readonly PlannerFieldCard[]
  readonly outputs: readonly PlannerFieldCard[]
  readonly examples: readonly NodeExample[]
}

export interface PromptBudget {
  readonly summaryMaxChars: number
  readonly whenToUseMaxChars: number
  readonly inputMaxChars: number
  readonly outputMaxChars: number
  readonly includeWhenNotToUse: boolean
  readonly includeFieldDetails: boolean
  readonly includeExamples: boolean
  readonly includeNotes: boolean
}

/**
 * Default planner budget: keeps required field documentation and secondary
 * guidance visible while bounding large cards. Examples stay out of the main
 * prompt to control context size.
 */
export const DEFAULT_PLANNER_BUDGET: PromptBudget = {
  summaryMaxChars: 240,
  whenToUseMaxChars: 240,
  inputMaxChars: 2400,
  outputMaxChars: 1000,
  includeWhenNotToUse: true,
  includeFieldDetails: true,
  includeExamples: false,
  includeNotes: true,
}

export interface PlannerCardTruncation {
  readonly summaryTruncated: boolean
  readonly whenToUseTruncated: boolean
  readonly inputTruncated: boolean
  readonly outputTruncated: boolean
  readonly omittedSections: readonly string[]
  readonly fieldsTruncated: readonly string[]
}

export interface RenderedPlannerCapabilityCard {
  readonly typeKey: string
  readonly text: string
  readonly truncation: PlannerCardTruncation
}

/** Project a capability definition into the planner-facing card model. */
export class PlannerCapabilityCardPresenter {
  private readonly constraintPresenter = new CapabilityConstraintPresenter()

  present(definition: CapabilityDefinition): PlannerCapabilityCard {
    return {
      typeKey: definition.typeKey,
      title: definition.title,
      summary: definition.guidance.summary,
      whenToUse: definition.guidance.whenToUse,
      whenNotToUse: definition.guidance.whenNotToUse,
      notes: definition.guidance.notes,
      constraints: definition.constraints.map((constraint) =>
        this.constraintPresenter.render(constraint),
      ),
      inputs: toFieldCards(definition.inputSchema.fields),
      outputs: toFieldCards(definition.outputSchema.fields),
      examples: definition.examples,
    }
  }
}

/** Render planner cards with an explicit, inspectable prompt budget. */
export class PlannerPromptRenderer {
  readonly budget: PromptBudget

  constructor(budget: PromptBudget = DEFAULT_PLANNER_BUDGET) {
    this.budget = budget
  }

  render(card: PlannerCapabilityCard): RenderedPlannerCapabilityCard {
    const lines: string[] = [`${card.typeKey} — ${card.title}`]
    const summaryTruncated = card.summary.length > this.budget.summaryMaxChars
    lines.push(
      truncateWithEllipsis(card.summary, this.budget.summaryMaxChars),
    )
    let whenToUseTruncated = false
    if (card.whenToUse !== undefined) {
      const line = `When to use: ${card.whenToUse}`
      whenToUseTruncated = line.length > this.budget.whenToUseMaxChars
      lines.push(truncateWithEllipsis(line, this.budget.whenToUseMaxChars))
    }
    if (this.budget.includeWhenNotToUse && card.whenNotToUse !== undefined) {
      lines.push(`When not to use: ${card.whenNotToUse}`)
    }
    if (this.budget.includeNotes && card.notes.length > 0) {
      lines.push(`Notes: ${card.notes.join('; ')}`)
    }
    if (card.constraints.length > 0) {
      lines.push(`Constraints: ${card.constraints.join('; ')}`)
    }
    const inputLine = `Input: ${formatStructuredFields(
      card.inputs,
      this.budget.includeFieldDetails,
    )}`
    const inputTruncated = inputLine.length > this.budget.inputMaxChars
    lines.push(truncateWithEllipsis(inputLine, this.budget.inputMaxChars))
    const outputLine = `Output: ${formatStructuredFields(
      card.outputs,
      this.budget.includeFieldDetails,
    )}`
    const outputTruncated = outputLine.length > this.budget.outputMaxChars
    lines.push(truncateWithEllipsis(outputLine, this.budget.outputMaxChars))
    if (this.budget.includeExamples && card.examples.length > 0) {
      for (const example of card.examples) {
        lines.push(`Example: ${example.title}`)
        if (example.input !== undefined) {
          lines.push(`  input: ${JSON.stringify(example.input)}`)
        }
        if (example.properties !== undefined) {
          lines.push(`  properties: ${JSON.stringify(example.properties)}`)
        }
      }
    }
    const omittedSections: string[] = []
    if (card.whenNotToUse !== undefined && !this.budget.includeWhenNotToUse) {
      omittedSections.push('whenNotToUse')
    }
    if (card.notes.length > 0 && !this.budget.includeNotes) {
      omittedSections.push('notes')
    }
    if (card.examples.length > 0 && !this.budget.includeExamples) {
      omittedSections.push('examples')
    }
    return {
      typeKey: card.typeKey,
      text: lines.join('\n'),
      truncation: {
        summaryTruncated,
        whenToUseTruncated,
        inputTruncated,
        outputTruncated,
        omittedSections,
        fieldsTruncated: this.budget.includeFieldDetails
          ? []
          : collectOmittedFieldDetails(card),
      },
    }
  }
}

function toFieldCards(
  fields: readonly CapabilityField[],
): readonly PlannerFieldCard[] {
  return fields.map((field) => ({
    name: field.name,
    valueType: field.valueType,
    required: field.required === true,
    title: field.title,
    description: field.description,
    defaultValue: field.defaultValue,
    options: field.options,
    children: toFieldCards(field.children),
  }))
}

function formatStructuredFields(
  fields: readonly PlannerFieldCard[],
  includeDetails: boolean,
): string {
  if (fields.length === 0) return '(none)'
  return fields
    .map((field) => {
      const required = field.required ? '!' : ''
      const children =
        field.children.length > 0
          ? `{${formatStructuredFields(field.children, includeDetails)}}`
          : ''
      const details: string[] = []
      if (includeDetails) {
        if (field.title !== undefined && field.title.trim().length > 0) {
          details.push(field.title)
        }
        if (field.options !== undefined && field.options.length > 0) {
          details.push(`options=${field.options.join('|')}`)
        }
        if (field.defaultValue !== undefined) {
          details.push(`default=${JSON.stringify(field.defaultValue)}`)
        }
        if (
          field.description !== undefined &&
          field.description.trim().length > 0
        ) {
          details.push(field.description)
        }
      }
      return `${field.name}:${field.valueType}${required}${children}${
        details.length > 0 ? ` [${details.join('; ')}]` : ''
      }`
    })
    .join(', ')
}

function collectOmittedFieldDetails(
  card: PlannerCapabilityCard,
): readonly string[] {
  const paths: string[] = []
  const visit = (
    parentPath: string,
    fields: readonly PlannerFieldCard[],
  ): void => {
    for (const field of fields) {
      const path = `${parentPath}.${field.name}`
      if (
        field.title !== undefined ||
        field.description !== undefined ||
        field.defaultValue !== undefined ||
        (field.options !== undefined && field.options.length > 0)
      ) {
        paths.push(path)
      }
      visit(path, field.children)
    }
  }
  visit('input', card.inputs)
  visit('output', card.outputs)
  return paths
}

function truncateWithEllipsis(text: string, limit: number): string {
  const normalized = text.replace(/\s+/gu, ' ').trim()
  return normalized.length > limit
    ? `${normalized.slice(0, limit)}…`
    : normalized
}
