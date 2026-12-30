import type {
  CapabilityCatalog,
  CapabilitySnapshot,
  CapabilitySummary,
} from '@datamarten/catalog'
import { CapabilitySnapshot as SnapshotClass } from '@datamarten/catalog'
import type { CapabilityDefinition } from '@datamarten/core'
import {
  groupsForBrief,
  type BlueprintWorkflowRole,
  type PlanningBrief,
  type WorkflowBlueprint,
} from './blueprint.ts'
import { StageCapabilityPolicy } from './stage_capability_policy.ts'

export type SelectionReasonKind =
  | 'core_fallback'
  | 'stage_capability'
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

const GOAL_CATEGORY_HINTS: Readonly<Record<string, RegExp>> = {
  media: /视频|音频|ffmpeg|转码|gif|压缩|媒体/iu,
  office: /excel|pdf|markdown|文档|表格文件/iu,
  network: /api|接口|http|url|webapi|请求/iu,
  security: /签名|加密|jwt|鉴权|signature/iu,
  encoding: /base64|gbk|编码|解码/iu,
  mcp: /mcp/iu,
  component: /组件|component/iu,
  script: /脚本|script/iu,
  system: /uuid|时间戳|当前时间|任务id|运行id/iu,
  browser: /浏览器|网页|网站|页面|playwright|采集|抓取|爬取/iu,
  data: /数据|表|字段|对象|数组|json|文本/iu,
  flow: /流程|条件|循环|分支/iu,
  ai: /llm|大模型|模型/iu,
}

/** Select the capabilities implied by each blueprint stage or the goal brief. */
export class BlueprintCandidateSelector implements CandidateSelector {
  private readonly stagePolicy = new StageCapabilityPolicy()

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
    const existingTypes = existingNodeTypes(options.workflow)
    const stages = relevantBlueprint?.stages ?? []
    const legacyGroups =
      stages.length === 0 ? new Set(groupsForBrief(options.brief)) : new Set<string>()
    const webApiRequired =
      options.brief.userConstraints.some(
        (constraint) => constraint.kind === 'mustUseWebApi',
      ) ||
      existingTypes.includes('api.method') ||
      legacyGroups.has('network/api') ||
      stages.some(
        (stage) =>
          stage.kind === 'api_call' ||
          stage.kind === 'submit_external' ||
          stage.bindings?.webApiMethodId !== undefined,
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

    if (stages.length > 0) {
      // Blueprint-driven selection: stage kind decides the focused capability
      // set. Legitimate complex flows may produce many candidates; there is no
      // arbitrary total candidate cap.
      for (const stage of stages) {
        for (const choice of this.stagePolicy.select(stage, snapshot)) {
          add(choice.typeKey, {
            kind: 'stage_capability',
            detail: choice.detail,
          })
        }
      }
      if (
        stages.some(
          (stage) =>
            stage.kind === 'browser_collect' ||
            stage.kind === 'browser_request' ||
            stage.kind === 'navigation',
        ) &&
        !selected.has('browser.playwright.open')
      ) {
        add('browser.playwright.open', {
          kind: 'stage_capability',
          detail: 'playwright-session-precondition',
        })
      }
      // Supplementary discovery stays category- and lexical-precision filtered;
      // it does not cap or expand whole categories.
      const allowedCategories = new Set<string>()
      for (const stage of stages) {
        for (const group of stage.capabilityGroups) {
          const [category] = group.split('/', 2)
          if (category !== undefined) allowedCategories.add(category)
        }
      }
      for (const [category, pattern] of Object.entries(GOAL_CATEGORY_HINTS)) {
        if (pattern.test(options.brief.goal)) allowedCategories.add(category)
      }
      addPreciseGoalSearch({
        snapshot,
        searchText: `${options.brief.goal}\n${options.brief.userConstraints
          .map(
            (constraint) =>
              `${constraint.providerName ?? ''} ${constraint.methodName ?? ''}`,
          )
          .join(' ')}`.trim(),
        allowedCategories,
        add,
        reasonKind: 'goal_search',
      })
    } else {
      // No blueprint (simple / legacy path): use brief-derived groups and a
      // category-filtered goal search for discovery.
      const groups = legacyGroups
      const allowedCategories = new Set<string>()
      for (const group of groups) {
        const [category] = group.split('/', 2)
        if (category !== undefined) allowedCategories.add(category)
      }
      for (const [category, pattern] of Object.entries(GOAL_CATEGORY_HINTS)) {
        if (pattern.test(options.brief.goal)) allowedCategories.add(category)
      }
      const searchText = `${options.brief.goal}\n${options.brief.userConstraints
        .map(
          (constraint) =>
            `${constraint.providerName ?? ''} ${constraint.methodName ?? ''}`,
        )
        .join(' ')}`.trim()
      addPreciseGoalSearch({
        snapshot,
        searchText,
        allowedCategories,
        add,
        reasonKind: 'goal_search',
      })
      for (const group of groups) {
        addGroup(group, 'blueprint_group')
      }
      if (
        options.brief.userConstraints.some(
          (constraint) => constraint.kind === 'mustUsePlaywright',
        )
      ) {
        addGroup('browser/session', 'explicit_constraint')
        addGroup('browser/navigation', 'explicit_constraint')
      }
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
    for (const typeKey of existingTypes) {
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

function addPreciseGoalSearch(options: {
  snapshot: CapabilitySnapshot
  searchText: string
  allowedCategories: ReadonlySet<string>
  add: (typeKey: string, reason: SelectionReason) => void
  reasonKind: SelectionReasonKind
}): void {
  const tokens = goalSearchTokens(options.searchText)
  if (tokens.length === 0) return
  for (const candidate of options.snapshot.search({
    text: options.searchText,
    limit: 200,
  })) {
    const definition = options.snapshot.definition(candidate.typeKey)
    if (definition === undefined) continue
    const category = definition.category ?? 'other'
    if (!options.allowedCategories.has(category)) continue
    if (category === 'component' && !options.allowedCategories.has('component')) {
      continue
    }
    const haystack =
      `${definition.typeKey} ${definition.title} ${definition.tags.join(' ')}`.toLowerCase()
    if (!tokens.some((token) => haystack.includes(token))) continue
    options.add(candidate.typeKey, {
      kind: options.reasonKind,
      detail: 'precise goal match',
    })
  }
}

function goalSearchTokens(text: string): string[] {
  const tokens = new Set<string>()
  const normalized = text
    .toLowerCase()
    .replace(/https?:\/\/[^\s<>"'）)\]】，。；;]+/gu, ' ')
  for (const word of normalized.match(/[a-z][a-z0-9_.-]{2,}/gu) ?? []) {
    tokens.add(word)
  }
  for (const chunk of normalized.match(/[\p{Script=Han}]{2,}/gu) ?? []) {
    for (let index = 0; index + 1 < chunk.length; index += 1) {
      tokens.add(chunk.slice(index, index + 2))
    }
  }
  return [...tokens]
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
    })
    .candidates()
}
