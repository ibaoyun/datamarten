import type {
  CapabilityCatalog,
  CapabilitySnapshot,
  CapabilitySummary,
} from '@datamarten/catalog'
import { CapabilitySnapshot as SnapshotClass } from '@datamarten/catalog'
import type { CapabilityDefinition } from '@datamarten/core'
import {
  groupsForBlueprint,
  groupsForBrief,
  type BlueprintWorkflowRole,
  type PlanningBrief,
  type WorkflowBlueprint,
} from './blueprint.ts'

export type SelectionReasonKind =
  | 'core_fallback'
  | 'goal_search'
  | 'blueprint_group'
  | 'existing_node'
  | 'explicit_constraint'

export interface SelectionReason {
  readonly kind: SelectionReasonKind
  readonly detail: string
}

export interface CapabilitySelectionItem {
  readonly definition: CapabilityDefinition
  readonly summary: CapabilitySummary
  readonly reasons: readonly SelectionReason[]
}

/** Ordered candidate capabilities with the reason each one was included. */
export class CapabilitySelection {
  readonly items: readonly CapabilitySelectionItem[]

  constructor(items: readonly CapabilitySelectionItem[]) {
    this.items = Object.freeze([...items])
  }

  candidates(): CapabilitySummary[] {
    return this.items.map((item) => item.summary)
  }

  definitions(): CapabilityDefinition[] {
    return this.items.map((item) => item.definition)
  }
}

export interface CapabilitySelectionContext {
  snapshot: CapabilitySnapshot
  brief: PlanningBrief
  blueprint?: WorkflowBlueprint
  workflowRole?: BlueprintWorkflowRole
  workflow?: unknown
  maxCandidates?: number
}

export interface CandidateSelector {
  select(context: CapabilitySelectionContext): CapabilitySelection
}

/** Select only the capabilities needed by the brief/blueprint plus light search. */
export class BlueprintCandidateSelector implements CandidateSelector {
  select(options: CapabilitySelectionContext): CapabilitySelection {
    const { snapshot } = options
    const known = new Map(snapshot.list().map((item) => [item.typeKey, item]))
    const selected = new Map<
      string,
      {
        definition: CapabilityDefinition
        summary: CapabilitySummary
        reasons: SelectionReason[]
      }
    >()
    const relevantBlueprint =
      options.blueprint !== undefined && options.workflowRole !== undefined
        ? {
            ...options.blueprint,
            stages: options.blueprint.stages.filter(
              (stage) => stage.workflowRole === options.workflowRole,
            ),
          }
        : options.blueprint
    const groups = new Set(
      relevantBlueprint !== undefined
        ? groupsForBlueprint(relevantBlueprint)
        : groupsForBrief(options.brief),
    )
    const webApiRequired =
      groups.has('network/api') ||
      options.brief.userConstraints.some(
        (constraint) => constraint.kind === 'mustUseWebApi',
      ) ||
      existingNodeTypes(options.workflow).some(
        (typeKey) => typeKey === 'api.method',
      )

    const add = (typeKey: string, reason?: SelectionReason): void => {
      if (typeKey === 'api.plugin') return
      if (typeKey === 'api.method' && !webApiRequired) return
      const summary = known.get(typeKey)
      if (summary === undefined) return
      let entry = selected.get(typeKey)
      if (entry === undefined) {
        const definition = snapshot.definition(typeKey)
        if (definition === undefined) return
        entry = { definition, summary, reasons: [] }
        selected.set(typeKey, entry)
      }
      if (
        reason !== undefined &&
        !entry.reasons.some(
          (existing) =>
            existing.kind === reason.kind && existing.detail === reason.detail,
        )
      ) {
        entry.reasons.push(reason)
      }
    }
    const addGroup = (group: string, reasonKind: SelectionReasonKind): void => {
      const [category, subcategory] = group.split('/', 2)
      if (category === undefined || subcategory === undefined) return
      for (const summary of snapshot.search({
        category,
        subcategory,
        limit: 200,
      })) {
        add(summary.typeKey, {
          kind: reasonKind,
          detail: `${category}/${subcategory}`,
        })
      }
    }

    // Core flow/fallback capabilities only; never dump whole categories.
    for (const typeKey of [
      'flow.if',
      'flow.exception',
      'workflow.run',
      'script.run',
    ]) {
      add(typeKey, { kind: 'core_fallback', detail: 'core flow/fallback' })
    }
    const searchText = `${options.brief.goal}\n${options.brief.userConstraints
      .map(
        (constraint) =>
          `${constraint.providerName ?? ''} ${constraint.methodName ?? ''}`,
      )
      .join(' ')}`.trim()
    for (const candidate of snapshot.search({
      text: searchText,
      limit: options.maxCandidates ?? 10,
    })) {
      add(candidate.typeKey, { kind: 'goal_search', detail: 'goal match' })
    }
    for (const group of groups) {
      addGroup(group, 'blueprint_group')
    }
    if (
      options.brief.userConstraints.some(
        (constraint) => constraint.kind === 'mustUseWebApi',
      )
    ) {
      add('api.method', {
        kind: 'explicit_constraint',
        detail: 'mustUseWebApi',
      })
    }
    if (
      options.brief.userConstraints.some(
        (constraint) => constraint.kind === 'mustUsePlaywright',
      )
    ) {
      addGroup('browser/session', 'explicit_constraint')
      addGroup('browser/navigation', 'explicit_constraint')
    }
    for (const typeKey of existingNodeTypes(options.workflow)) {
      add(typeKey, { kind: 'existing_node', detail: 'existing workflow node' })
    }
    return new CapabilitySelection(
      [...selected.values()].map((entry) => ({
        definition: entry.definition,
        summary: entry.summary,
        reasons: entry.reasons,
      })),
    )
  }
}

function existingNodeTypes(workflow: unknown): string[] {
  if (workflow === null || typeof workflow !== 'object') return []
  const rawNodes = (workflow as { nodes?: unknown }).nodes
  const nodes = Array.isArray(rawNodes)
    ? rawNodes
    : rawNodes !== null && typeof rawNodes === 'object'
      ? Object.values(rawNodes)
      : []
  const types = new Set<string>()
  for (const raw of nodes) {
    if (raw === null || typeof raw !== 'object') continue
    const typeKey = (raw as { typeKey?: unknown }).typeKey
    if (typeof typeKey === 'string' && typeKey.length > 0) types.add(typeKey)
  }
  return [...types]
}

/** Backwards-compatible function wrapper used by existing planner callers. */
export function selectPlannerCandidates(options: {
  catalog: CapabilityCatalog | CapabilitySnapshot
  brief: PlanningBrief
  blueprint?: WorkflowBlueprint
  workflowRole?: BlueprintWorkflowRole
  workflow?: unknown
  maxCandidates?: number
}): CapabilitySummary[] {
  const snapshot =
    options.catalog instanceof SnapshotClass
      ? options.catalog
      : options.catalog.snapshot()
  return new BlueprintCandidateSelector()
    .select({
      snapshot,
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
    .candidates()
}
