/**
 * Validate-and-repair loop.
 *
 * Runs the planner, converts the plan to commands, dry-runs them, and feeds
 * both semantic and command issues back to the model until the batch is valid
 * or the round budget is exhausted.
 */

import {
  CapabilitySnapshot,
  DEFAULT_PLANNER_BUDGET,
  PlannerCapabilityCardPresenter,
  PlannerPromptRenderer,
} from '@datamarten/catalog'
import {
  applyCommands,
  type EditIssue,
  type Workflow,
} from '@datamarten/core'
import type { AgentRunRequest, AgentRunResult } from '@datamarten/contracts'
import type { PlanCommandBatch, PlanCommandOptions } from './plan_commands.ts'
import { planToCommandBatch } from './plan_commands.ts'
import {
  PlanValidationError,
  WORKFLOW_PLAN_JSON_SCHEMA,
  type WorkflowPlan,
} from './schema.ts'
import {
  buildPlannerPrompt,
  parseWorkflowPlan,
  validatePlan,
  type PlanWorkflowOptions,
} from './planner.ts'
import {
  buildPlanningBrief,
  generateWorkflowBlueprint,
  scopePlanningBrief,
  validatePlanRequirements,
  type PlanningBrief,
  type WorkflowBlueprint,
} from './blueprint.ts'
import { normalizePlanDependencies } from './capability_constraints.ts'
import { expandPlanLoops } from './loops.ts'
import { newCompileIssues, validateWorkflowCompile } from './compile_check.ts'

export type PlanRepairKind = 'validation' | 'type' | 'reference' | 'command' | 'constraint'

export interface PlanProgress {
  round: number
  maxRounds: number
  phase: 'planning' | 'repairing'
  issues?: string[]
  repairKind?: PlanRepairKind
}

export interface PlannerUsage {
  inputTokens?: number
  outputTokens?: number
}

export interface PlanWithRepairOptions extends PlanWorkflowOptions {
  nodeTypes: PlanCommandOptions['nodeTypes']
  /** Domain workflow the generated batch will apply to. */
  domainWorkflow: Workflow
  /** Max plans attempted including the first. Defaults to 3. */
  maxRounds?: number
  /** Runtime failures from a previous run, fed into the planner prompt. */
  contextIssues?: string[]
  /** Best-effort planning progress callback. */
  onProgress?: (progress: PlanProgress) => void
}

export interface RepairAttempt {
  round: number
  issues: string[]
  kind: PlanRepairKind
  plan?: WorkflowPlan
  commandCount?: number
}

export interface PlanRepairResult {
  plan: WorkflowPlan
  batch: PlanCommandBatch
  attempts: RepairAttempt[]
  usage?: PlannerUsage
  capabilityTrace?: import('./planning_session.ts').PlanningTrace
}

/** Final repair failure carrying every attempted round. */
export class PlanRepairError extends Error {
  readonly repairKind: PlanRepairKind

  constructor(readonly attempts: readonly RepairAttempt[]) {
    const kind = attempts.at(-1)?.kind ?? 'validation'
    super(
      `workflow plan was not repaired (${kind}) after ${attempts.length} round(s): ${
        attempts.at(-1)?.issues.join('; ') ?? 'unknown error'
      }`,
    )
    this.name = 'PlanRepairError'
    this.repairKind = kind
  }
}

/**
 * Classify planner failures so callers can decide whether the orchestrator
 * should gather more context, fix capability selection, or regenerate.
 */
export function classifyPlanIssues(
  issues: readonly string[],
  source: 'validation' | 'command' = 'validation',
): PlanRepairKind {
  const text = issues.join('\n')
  if (/typeKey|unknown tool capability|not in the candidate list/i.test(text)) {
    return 'type'
  }
  if (
    /unknown node|unknown step|invalid reference|reference .*does not exist|reference-(node|field)-missing|missing node/i.test(
      text,
    )
  ) {
    return 'reference'
  }
  if (
    /mandatory constraint|mustUseWebApi|mustUsePlaywright|mustNotUseScript|requires a preceding browser\.playwright\.open/i.test(
      text,
    )
  ) {
    return 'constraint'
  }
  return source === 'command' ? 'command' : 'validation'
}

function workflowHasExistingStructure(workflow: Workflow): boolean {
  return Object.values(workflow.nodes).some(
    (node) => node.typeKey !== 'flow.start',
  )
}

/** Plan, validate, and repair until the command batch is valid. */
export async function planWorkflowWithRepair(
  options: PlanWithRepairOptions,
): Promise<PlanRepairResult> {
  if (options.goal.trim().length === 0) {
    throw new PlanValidationError(['goal must not be empty'])
  }
  const maxRounds = Math.max(1, options.maxRounds ?? 3)
  const fullBrief: PlanningBrief =
    options.planningBrief ?? buildPlanningBrief(options)
  const blueprintResult =
    options.blueprint !== undefined
      ? undefined
      : await generateWorkflowBlueprint(
          {
            ...options,
            hasExistingStructure: workflowHasExistingStructure(
              options.domainWorkflow,
            ),
          },
          fullBrief,
        )
  const blueprint: WorkflowBlueprint =
    options.blueprint ?? blueprintResult!.blueprint
  const brief =
    options.blueprintWorkflowRole !== undefined
      ? scopePlanningBrief(
          fullBrief,
          blueprint,
          options.blueprintWorkflowRole,
        )
      : fullBrief
  const effectiveOptions: PlanWithRepairOptions = {
    ...options,
    planningBrief: brief,
    blueprint,
  }
  const {
    prompt: plannerPrompt,
    candidates,
    trace: capabilityTrace,
  } = buildPlannerPrompt(effectiveOptions)
  const runIssues = (options.contextIssues ?? []).filter(
    (issue) => issue.trim().length > 0,
  )
  const basePrompt =
    runIssues.length === 0
      ? plannerPrompt
      : [
          plannerPrompt,
          '',
          '## Previous run issues',
          ...runIssues.map((issue) => `- ${issue}`),
          '',
          'Address these runtime failures in the new plan. Do not repeat the failing configuration.',
        ].join('\n')
  const allowedTypeKeys = new Set(candidates.map((item) => item.typeKey))
  const knownTypeKeys = new Set(
    options.catalog.list().map((item) => item.typeKey),
  )
  const attempts: RepairAttempt[] = []
  let prompt = basePrompt
  let issues: string[] = []
  let repairKind: PlanRepairKind = 'validation'
  let usage: PlannerUsage | undefined
  if (options.initialUsage !== undefined) {
    usage = { ...options.initialUsage }
  }
  if (blueprintResult?.usage !== undefined) {
    usage ??= {}
    if (blueprintResult.usage.inputTokens !== undefined) {
      usage.inputTokens =
        (usage.inputTokens ?? 0) + blueprintResult.usage.inputTokens
    }
    if (blueprintResult.usage.outputTokens !== undefined) {
      usage.outputTokens =
        (usage.outputTokens ?? 0) + blueprintResult.usage.outputTokens
    }
  }
  const notify = (progress: PlanProgress): void => {
    try {
      options.onProgress?.(progress)
    } catch {
      // Progress observers must not affect planning.
    }
  }
  const recordUsage = (result: AgentRunResult): void => {
    if (result.usage === undefined) return
    usage ??= {}
    if (result.usage.inputTokens !== undefined) {
      usage.inputTokens = (usage.inputTokens ?? 0) + result.usage.inputTokens
    }
    if (result.usage.outputTokens !== undefined) {
      usage.outputTokens = (usage.outputTokens ?? 0) + result.usage.outputTokens
    }
  }

  for (let round = 1; round <= maxRounds; round += 1) {
    notify({
      round,
      maxRounds,
      phase: round === 1 ? 'planning' : 'repairing',
      ...(issues.length > 0
        ? { issues: [...issues], repairKind }
        : {}),
    })
    const result = await options.runtime.run(
      request(options, prompt),
    )
    recordUsage(result)
    let plan: WorkflowPlan | undefined
    try {
      plan = normalizePlanDependencies(
        extractPlan(result),
        options.domainWorkflow,
      )
      const validation = {
        allowedTypeKeys,
        knownTypeKeys,
        maxSteps: options.maxSteps ?? 12,
      }
      validatePlan(plan, validation)
      plan = expandPlanLoops(plan, {
        maxSteps: options.maxSteps ?? 12,
      })
      validatePlan(plan, validation)
      const requirementIssues = validatePlanRequirements(plan, {
        brief,
        blueprint,
        snapshot:
          options.catalog instanceof CapabilitySnapshot
            ? options.catalog
            : options.catalog.snapshot(),
        workflow: options.domainWorkflow,
        ...(options.blueprintWorkflowRole !== undefined
          ? { workflowRole: options.blueprintWorkflowRole }
          : {}),
      })
      if (requirementIssues.length > 0) {
        throw new PlanValidationError(requirementIssues)
      }
    } catch (error) {
      issues =
        error instanceof PlanValidationError
          ? [...error.issues]
          : [error instanceof Error ? error.message : String(error)]
      repairKind = classifyPlanIssues(issues, 'validation')
      attempts.push({
        round,
        issues,
        kind: repairKind,
        ...(plan !== undefined ? { plan } : {}),
      })
      const addedCapabilities =
        repairKind === 'type' && plan !== undefined
          ? addKnownPlanCapabilities(
              plan,
              allowedTypeKeys,
              knownTypeKeys,
              options.catalog,
            )
          : ''
      prompt = repairPrompt(
        basePrompt,
        plan,
        issues,
        repairKind,
        allowedTypeKeys,
        addedCapabilities,
      )
      continue
    }

    const batch = planToCommandBatch(plan, {
      nodeTypes: options.nodeTypes,
      workflow: options.domainWorkflow,
    })
    if (batch.issues.length === 0) {
      const previewApplied = applyCommands(
        options.domainWorkflow,
        batch.commands,
        {
          revision: 0,
          nodeTypes: options.nodeTypes,
        },
      )
      const compileIssues = newCompileIssues(
        validateWorkflowCompile(options.domainWorkflow, options.nodeTypes),
        validateWorkflowCompile(previewApplied.workflow, options.nodeTypes),
      ).map((issue) => {
        const location =
          issue.nodeId !== undefined
            ? ` (${issue.nodeId}${issue.paramPath !== undefined ? `/${issue.paramPath}` : ''})`
            : issue.connectionId !== undefined
              ? ` (${issue.connectionId})`
              : ''
        return `${issue.code}${location}: ${issue.message}`
      })
      if (compileIssues.length > 0) {
        issues = compileIssues
        repairKind = classifyPlanIssues(issues, 'command')
        attempts.push({
          round,
          issues,
          kind: repairKind,
          plan,
          commandCount: batch.commands.length,
        })
        prompt = repairPrompt(
          basePrompt,
          plan,
          issues,
          repairKind,
          allowedTypeKeys,
        )
        continue
      }
      attempts.push({
        round,
        issues: [],
        kind: repairKind,
        plan,
        commandCount: batch.commands.length,
      })
      return {
        plan,
        batch,
        attempts,
        ...(usage !== undefined ? { usage } : {}),
        capabilityTrace,
      }
    }

    issues = batch.issues.map(formatIssue)
    repairKind = classifyPlanIssues(issues, 'command')
    attempts.push({
      round,
      issues,
      kind: repairKind,
      plan,
      commandCount: batch.commands.length,
    })
    prompt = repairPrompt(
      basePrompt,
      plan,
      issues,
      repairKind,
      allowedTypeKeys,
    )
  }

  throw new PlanRepairError(attempts)
}

function request(
  options: PlanWithRepairOptions,
  prompt: string,
): AgentRunRequest {
  return {
    prompt,
    outputSchema: WORKFLOW_PLAN_JSON_SCHEMA,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    ...(options.preset !== undefined ? { preset: options.preset } : {}),
    ...(options.provider !== undefined
      ? { provider: options.provider }
      : {}),
    ...(options.model !== undefined ? { model: options.model } : {}),
  }
}

function extractPlan(result: AgentRunResult): WorkflowPlan {
  return parseWorkflowPlan(
    result.structured !== undefined
      ? JSON.stringify(result.structured)
      : result.text,
  )
}

function addKnownPlanCapabilities(
  plan: WorkflowPlan,
  allowedTypeKeys: Set<string>,
  knownTypeKeys: ReadonlySet<string>,
  catalog: PlanWithRepairOptions['catalog'],
): string {
  const snapshot =
    catalog instanceof CapabilitySnapshot ? catalog : catalog.snapshot()
  const cardPresenter = new PlannerCapabilityCardPresenter()
  const renderer = new PlannerPromptRenderer(DEFAULT_PLANNER_BUDGET)
  const added: string[] = []
  for (const step of plan.steps) {
    if (
      step.typeKey === 'api.plugin' ||
      step.typeKey.startsWith('component.')
    ) {
      continue
    }
    if (
      !allowedTypeKeys.has(step.typeKey) &&
      knownTypeKeys.has(step.typeKey)
    ) {
      allowedTypeKeys.add(step.typeKey)
      const definition = snapshot.definition(step.typeKey)
      if (definition === undefined) continue
      added.push(
        renderer.render(cardPresenter.present(definition)).text,
      )
    }
  }
  if (added.length === 0) return ''
  return [
    '## Additional capabilities made available',
    'These known capabilities were added because the previous plan asked for them. Use them only where they fit:',
    added.join('\n\n'),
  ].join('\n')
}

function repairPrompt(
  basePrompt: string,
  plan: WorkflowPlan | undefined,
  issues: readonly string[],
  kind: PlanRepairKind,
  allowedTypeKeys: ReadonlySet<string>,
  addedCapabilities = '',
): string {
  const guidance: string[] = []
  if (kind === 'type') {
    guidance.push(
      'Allowed typeKey values are: ' +
        [...allowedTypeKeys].join(', ') +
        '. Use only one of these values; for update/delete steps keep the',
      "existing node's current typeKey.",
    )
  } else if (kind === 'reference') {
    guidance.push(
      'Preserve existing node/connection ids from the prompt and only use',
      'requested ids that appear in Existing node ids/connections or step ids',
      'defined in the same plan. Do not invent ids, tables, methods, or params.',
    )
  } else if (kind === 'constraint') {
    guidance.push(
      'Fix every mandatory constraint violation from the Planning brief and',
      'Workflow blueprint. Explicit WebAPI requirements must be satisfied with',
      'api.method using the exact method id; Playwright HTTP requests must have',
      'an upstream browser.playwright.open step. Do not replace required',
      'integrations with other node types.',
    )
  } else {
    guidance.push(
      'Keep steps that had no issues unchanged; fix only the failing steps',
      'unless their dependencies require adjustment.',
    )
  }
  return [
    basePrompt,
    '',
    '## Previous attempt',
    plan === undefined
      ? '(unparseable output; return a complete valid plan)'
      : JSON.stringify(plan, null, 2),
    '',
    '## Validation issues',
    ...issues.map((issue) => `- ${issue}`),
    '',
    ...guidance,
    ...(addedCapabilities.length > 0 ? ['', addedCapabilities] : []),
    '',
    'Return a corrected JSON plan that fixes every issue. Do not repeat the same',
    'invalid typeKey, parameter path, dependency, or reference.',
  ].join('\n')
}

function formatIssue(issue: EditIssue): string {
  return `${issue.code} at command ${issue.commandIndex}${
    issue.path !== undefined ? ` (${issue.path})` : ''
  }: ${issue.message}`
}
