import {
  LEGACY_COMPATIBLE_BUDGET,
  PlannerCapabilityCardPresenter,
  PlannerPromptRenderer,
  type CapabilitySnapshot,
  type CapabilitySummary,
  type PlannerCapabilityCard,
  type PlannerCardTruncation,
  type RenderedPlannerCapabilityCard,
} from '@datamarten/catalog'
import {
  BlueprintCandidateSelector,
  type CapabilitySelection,
  type SelectionReason,
} from './capability_selection.ts'
import type {
  BlueprintWorkflowRole,
  PlanningBrief,
  WorkflowBlueprint,
} from './blueprint.ts'

export interface PlanningTraceCandidate {
  readonly typeKey: string
  readonly reasons: readonly SelectionReason[]
  readonly renderedChars: number
  readonly truncation: PlannerCardTruncation
}

/** Compact record of the capability information given to the planner LLM. */
export interface PlanningTrace {
  readonly snapshotRevision: string
  readonly candidates: readonly PlanningTraceCandidate[]
  readonly capabilitySectionChars: number
}

export interface PlanningSessionOptions {
  readonly snapshot: CapabilitySnapshot
  readonly brief: PlanningBrief
  readonly blueprint?: WorkflowBlueprint
  readonly workflowRole?: BlueprintWorkflowRole
  readonly workflow?: unknown
  readonly maxCandidates?: number
}

/**
 * One planning run's capability context.
 *
 * Pins a capability snapshot, selects candidates with reasons, builds
 * structured cards and renders the planner prompt section from one place.
 */
export class PlanningSession {
  readonly snapshot: CapabilitySnapshot
  readonly selection: CapabilitySelection
  readonly cards: readonly PlannerCapabilityCard[]
  readonly renderedCards: readonly RenderedPlannerCapabilityCard[]
  readonly candidates: readonly CapabilitySummary[]
  readonly trace: PlanningTrace

  constructor(options: PlanningSessionOptions) {
    this.snapshot = options.snapshot
    this.selection = new BlueprintCandidateSelector().select({
      snapshot: options.snapshot,
      brief: options.brief,
      ...(options.blueprint !== undefined
        ? { blueprint: options.blueprint }
        : {}),
      ...(options.workflowRole !== undefined
        ? { workflowRole: options.workflowRole }
        : {}),
      ...(options.workflow !== undefined ? { workflow: options.workflow } : {}),
      ...(options.maxCandidates !== undefined
        ? { maxCandidates: options.maxCandidates }
        : {}),
    })
    const cardPresenter = new PlannerCapabilityCardPresenter()
    this.cards = Object.freeze(
      this.selection.definitions().map((definition) =>
        cardPresenter.present(definition),
      ),
    )
    const renderer = new PlannerPromptRenderer(LEGACY_COMPATIBLE_BUDGET)
    this.renderedCards = Object.freeze(
      this.cards.map((card) => renderer.render(card)),
    )
    this.candidates = this.selection.candidates()
    const capabilityText = this.buildCapabilitySection()
    const renderedByKey = new Map(
      this.renderedCards.map((rendered) => [rendered.typeKey, rendered]),
    )
    this.trace = {
      snapshotRevision: options.snapshot.revision,
      candidates: this.selection.items.map((item) => {
        const rendered = renderedByKey.get(item.definition.typeKey)
        return {
          typeKey: item.definition.typeKey,
          reasons: item.reasons,
          renderedChars: rendered?.text.length ?? 0,
          truncation: rendered?.truncation ?? {
            summaryTruncated: false,
            whenToUseTruncated: false,
            inputTruncated: false,
            outputTruncated: false,
            omittedSections: [],
            fieldsTruncated: [],
          },
        }
      }),
      capabilitySectionChars: capabilityText.length,
    }
  }

  buildCapabilitySection(): string {
    return this.renderedCards.map((rendered) => rendered.text).join('\n\n')
  }
}
