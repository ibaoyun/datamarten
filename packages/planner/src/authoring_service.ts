/**
 * Stateful authoring orchestration over planning and transactional apply.
 *
 * A plan is computed without writing. Applying a plan consumes exactly one
 * stored session and records one undoable authoring round.
 */

import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import type { CapabilityCatalog } from '@datamarten/catalog'
import type { FeatureLibraryService } from '@datamarten/feature-library'
import type {
  AgentRuntime,
} from '@datamarten/contracts'
import {
  applyCommands,
  buildWorkflowReadModel,
  EditError,
  GLOBAL_MEMORY_TASK_ID,
  type NodeType,
  type TaskMemoryEntry,
  type TaskMemoryStore,
  type Workflow,
} from '@datamarten/core'
import type {
  McpService,
  TaskTableInfo,
  WebApiService,
  WorkflowService,
} from '@datamarten/service'
import {
  WorkflowAuthoringSession,
  type AuthoringRound,
} from './authoring.ts'
import {
  buildPlanningBrief,
  generateWorkflowBlueprint,
  normalizeWorkflowBlueprint,
  type BlueprintWorkflowRole,
  type FeatureHint,
  type PlanningBrief,
  type WorkflowBlueprint,
} from './blueprint.ts'
import {
  diffWorkflow,
  renderWorkflowDiff,
  type WorkflowDiff,
} from './diff.ts'
import {
  planWorkflowWithRepair,
  type PlanProgress,
  type PlannerUsage,
  type RepairAttempt,
} from './repair.ts'
import type { PlanCommandBatch } from './plan_commands.ts'
import {
  workflowPatchToCommandBatch,
  type WorkflowPatchIssue,
} from './patch_commands.ts'
import {
  newCompileIssues,
  validateWorkflowCompile,
  type WorkflowCompileIssue,
} from './compile_check.ts'
import type { WorkflowPlan } from './schema.ts'
import {
  normalizeResultTableSchema,
  type ResultTableSchema,
} from './result_schema.ts'
import {
  normalizeEntryProbeReport,
  stripEntryProbeResultCandidate,
  type EntryProbeReport,
} from './entry_probe.ts'

export interface AuthoringServiceOptions {
  service: WorkflowService
  catalog: CapabilityCatalog
  nodeTypes: { get(typeKey: string): NodeType | undefined }
  runtime: AgentRuntime
  /** Global WebAPI methods available to api.method plans. */
  webApiService?: WebApiService
  mcpService?: McpService
  /** Per-task user-confirmed memory applied to blueprint and node planning. */
  taskMemoryStore?: TaskMemoryStore
  /** Global site feature library; matching hints are injected into planning. */
  featureLibrary?: FeatureLibraryService
  /** Repair rounds per plan; defaults to 3. */
  maxRounds?: number
  /** Optional JSON file used to persist plan sessions across restarts. */
  plansPath?: string
  /** Maximum retained persisted plan sessions; defaults to 200. */
  maxStoredPlans?: number
  idFactory?: () => string
}

export interface CreateAuthoringPlanInput {
  taskId: string
  workflowId?: string
  goal: string
  preset?: string
  provider?: string
  model?: string
  maxCandidates?: number
  maxSteps?: number
  maxRounds?: number
  /** Nodes focused by the orchestrator for this planning turn. */
  focusNodeIds?: string[]
  /** Concise findings from the orchestrator's staged analysis. */
  analysis?: string
  /** Optional precomputed planning brief. */
  planningBrief?: PlanningBrief
  /** Confirmed result-table schema contract for collection planning. */
  resultSchema?: ResultTableSchema
  /** Confirmed entry-page probe report for collection planning. */
  entryProbeReport?: EntryProbeReport
  /** Optional precomputed workflow blueprint. */
  blueprint?: WorkflowBlueprint
  /** Optional task memories; loaded from taskMemoryStore when omitted. */
  taskMemories?: TaskMemoryEntry[]
  /** Cancellation signal for planner model requests. */
  signal?: AbortSignal
  /** Run failures from a previous attempt, fed into the planner prompt. */
  issues?: string[]
  /** Best-effort planning progress callback. */
  onProgress?: (progress: PlanProgress) => void
}

export interface AuthoringPlanSubplan {
  workflowId: string
  workflowRole?: BlueprintWorkflowRole
  expectedRevision: number
  plan: WorkflowPlan
  batch: PlanCommandBatch
  attempts: RepairAttempt[]
  previewDiff: WorkflowDiff
  previewDiffText: string
  capabilityTrace?: import('./planning_session.ts').PlanningTrace
}

export interface AuthoringPlanSession {
  planId: string
  taskId: string
  workflowId: string
  goal: string
  expectedRevision: number
  plan: WorkflowPlan
  batch: PlanCommandBatch
  attempts: RepairAttempt[]
  /** Token usage reported by the model runtime, when available. */
  usage?: PlannerUsage
  /** Read-only preview of applying the batch at the current revision. */
  previewDiff: WorkflowDiff
  previewDiffText: string
  createdAt: string
  appliedAt?: string
  appliedRevision?: number
  /** Structural architecture used to plan this session. */
  blueprint?: WorkflowBlueprint
  /** Present when one blueprint created/planned multiple workflows. */
  subplans?: AuthoringPlanSubplan[]
  /** Capability snapshot and candidate cards used for the primary plan. */
  capabilityTrace?: import('./planning_session.ts').PlanningTrace
  createdWorkflowIds?: string[]
  createdTableIds?: string[]
}

export interface AppliedWorkflowPlan {
  workflowId: string
  workflowRole?: BlueprintWorkflowRole
  revision: number
  round: AuthoringRound
}

export interface ApplyAuthoringPlanResult {
  /** Absent for a direct command batch. */
  planId?: string
  taskId: string
  workflowId: string
  round: AuthoringRound
  revision: number
  /** All workflows applied for a multi-workflow blueprint plan. */
  workflows?: AppliedWorkflowPlan[]
}

export interface UndoAuthoringResult {
  taskId: string
  workflowId: string
  revision: number
  round: AuthoringRound
  diff: WorkflowDiff
}

export interface CreateAuthoringPatchInput {
  taskId: string
  workflowId?: string
  goal?: string
  expectedRevision?: number
  operations: readonly unknown[]
  /** Validate and preview without writing. */
  dryRun?: boolean
}

export interface AuthoringPatchResult {
  ok: boolean
  applied: boolean
  taskId: string
  workflowId: string
  expectedRevision: number
  revision?: number
  issues: Array<WorkflowPatchIssue | WorkflowCompileIssue>
  previewDiff?: WorkflowDiff
  previewDiffText?: string
  diff?: WorkflowDiff
  diffText?: string
  nodeIds?: Record<string, string>
  connectionIds?: string[]
  /** Raw command count for diagnostics. */
  commandCount?: number
}

export interface CheckWorkflowResult {
  ok: boolean
  taskId: string
  workflowId: string
  revision: number
  issues: WorkflowCompileIssue[]
}

export interface AuthoringHistoryEntry {
  index: number
  roundId: string
  appliedAt: string
  revisionBefore: number
  revisionAfter: number
  summary: string
  diffText: string
  stepCount?: number
}

/** Plan sessions plus per-workflow authoring histories. */
export class AuthoringService {
  private readonly plans = new Map<string, AuthoringPlanSession>()
  private readonly sessions = new Map<string, WorkflowAuthoringSession>()
  private readonly idFactory: () => string

  constructor(private readonly options: AuthoringServiceOptions) {
    this.idFactory = options.idFactory ?? randomUUID
    this.loadPlans()
  }

  /** Immutable view of the live capability catalog for AI lookup tools. */
  capabilitySnapshot(): import('@datamarten/catalog').CapabilitySnapshot {
    return this.options.catalog.snapshot()
  }

  private resolveFeatureHints(
    input: CreateAuthoringPlanInput,
    brief: PlanningBrief,
  ): FeatureHint[] {
    const library = this.options.featureLibrary
    if (library === undefined) return []
    const explicit = brief.featureHints ?? input.planningBrief?.featureHints
    if (explicit !== undefined && explicit.length > 0) return explicit
    const probe = input.entryProbeReport ?? brief.entryProbeReport
    const urlMatch = /https?:\/\/[^\s<>"'）)\]】，。；;]+/iu.exec(
      input.goal,
    )
    const targetUrl =
      probe?.entryUrl ??
      probe?.finalUrl ??
      brief.target?.url ??
      urlMatch?.[0]?.replace(/[.,;:!?]+$/u, '')
    if (targetUrl === undefined) return []
    try {
      return library.lookup(targetUrl, probe?.pageRole).map((record) => ({
        featureKey: record.featureKey,
        content: record.parsed,
      }))
    } catch {
      return []
    }
  }

  /** Compute a blueprint, provision its tables, and plan the target workflow(s). */
  async plan(input: CreateAuthoringPlanInput): Promise<AuthoringPlanSession> {
    const workflowId = await this.resolveWorkflowId(
      input.taskId,
      input.workflowId,
    )
    const initialExport = await this.options.service.exportTask(input.taskId)
    const targetWorkflow = initialExport.task.workflows.find(
      (item) => item.id === workflowId,
    )
    if (targetWorkflow === undefined) {
      throw new Error(`workflow "${workflowId}" does not exist`)
    }
    const initialReadModel = await this.options.service.getWorkflow(
      input.taskId,
      workflowId,
    )
    const targetHasExistingStructure = Object.values(targetWorkflow.nodes).some(
      (node) => node.typeKey !== 'flow.start',
    )
    const capabilitySnapshot = this.options.catalog.snapshot()
    const initialTables = await this.options.service
      .listTaskTables(input.taskId)
      .catch(() => [] as TaskTableInfo[])
    const taskMemories: TaskMemoryEntry[] =
      input.taskMemories ??
      (this.options.taskMemoryStore === undefined
        ? []
        : await Promise.all([
            this.options.taskMemoryStore
              .list(input.taskId)
              .catch(() => [] as TaskMemoryEntry[]),
            this.options.taskMemoryStore
              .list(GLOBAL_MEMORY_TASK_ID)
              .catch(() => [] as TaskMemoryEntry[]),
          ]).then(([taskEntries, globalEntries]) => [
            ...globalEntries,
            ...taskEntries,
          ]))
    const webApiDocument = await this.options.webApiService
      ?.list()
      .catch(() => undefined)
    const mcpDocument = await this.options.mcpService
      ?.list()
      .catch(() => undefined)
    const initialResources = planningResources(
      initialExport,
      initialTables,
      webApiDocument,
      mcpDocument,
    )
    const rawResultSchema =
      input.resultSchema ?? input.planningBrief?.resultSchema
    const resultSchema =
      rawResultSchema !== undefined
        ? normalizeResultTableSchema(rawResultSchema)
        : undefined
    const rawEntryProbeReport =
      input.entryProbeReport ?? input.planningBrief?.entryProbeReport
    const normalizedEntryProbeReport =
      rawEntryProbeReport !== undefined
        ? normalizeEntryProbeReport(rawEntryProbeReport)
        : undefined
    const entryProbeReport =
      normalizedEntryProbeReport !== undefined && resultSchema !== undefined
        ? stripEntryProbeResultCandidate(normalizedEntryProbeReport)
        : normalizedEntryProbeReport
    const brief: PlanningBrief =
      input.planningBrief !== undefined
        ? {
            ...input.planningBrief,
            ...(resultSchema !== undefined ? { resultSchema } : {}),
            ...(entryProbeReport !== undefined ? { entryProbeReport } : {}),
          }
        : buildPlanningBrief({
            goal: input.goal,
            ...(input.analysis !== undefined ? { analysis: input.analysis } : {}),
            ...(input.focusNodeIds !== undefined
              ? { focusNodeIds: input.focusNodeIds }
              : {}),
            workflow: initialReadModel,
            ...initialResources,
            ...(resultSchema !== undefined ? { resultSchema } : {}),
            ...(entryProbeReport !== undefined ? { entryProbeReport } : {}),
          })
    const featureHints = this.resolveFeatureHints(input, brief)
    if (featureHints.length > 0) {
      brief.featureHints = featureHints
    }
    const blueprintResult =
      input.blueprint !== undefined
        ? undefined
        : await generateWorkflowBlueprint(
            {
              goal: input.goal,
              catalog: capabilitySnapshot,
              runtime: this.options.runtime,
              workflow: initialReadModel,
              hasExistingStructure: targetHasExistingStructure,
              taskMemories,
              ...initialResources,
              ...(resultSchema !== undefined ? { resultSchema } : {}),
              ...(entryProbeReport !== undefined ? { entryProbeReport } : {}),
              ...(input.analysis !== undefined
                ? { analysis: input.analysis }
                : {}),
              ...(input.focusNodeIds !== undefined
                ? { focusNodeIds: input.focusNodeIds }
                : {}),
              ...(input.preset !== undefined ? { preset: input.preset } : {}),
              ...(input.provider !== undefined
                ? { provider: input.provider }
                : {}),
              ...(input.model !== undefined ? { model: input.model } : {}),
              ...(input.signal !== undefined ? { signal: input.signal } : {}),
            },
            brief,
          )
    let blueprint = normalizeWorkflowBlueprint(
      input.blueprint ?? blueprintResult!.blueprint,
      {
        brief,
        catalog: capabilitySnapshot,
        hasExistingStructure: targetHasExistingStructure,
      },
    )
    let combinedUsage = blueprintResult?.usage
    const tableRollback = {
      createdTableIds: [] as string[],
      previousFields: [] as Array<{
        tableId: string
        fields: TaskTableInfo['fields']
      }>,
    }
    const createdWorkflowIds: string[] = []
    try {
      await this.provisionBlueprintTables(
        input.taskId,
        blueprint,
        tableRollback,
      )
      let currentExport = await this.options.service.exportTask(input.taskId)
      let currentTarget = currentExport.task.workflows.find(
        (item) => item.id === workflowId,
      )
      if (currentTarget === undefined) {
        throw new Error(`workflow "${workflowId}" does not exist`)
      }
      const targetRole = resolveTargetWorkflowRole(
        blueprint,
        currentTarget.name,
        currentTarget.id,
        targetHasExistingStructure,
      )
      const targetEntry = blueprint.workflows.find(
        (workflow) => workflow.role === targetRole,
      )!
      targetEntry.workflowId = workflowId

      const autoCreateWorkflows =
        brief.planningMode === 'full' &&
        !targetHasExistingStructure &&
        blueprint.workflows.length > 1
      if (autoCreateWorkflows) {
        for (const workflow of blueprint.workflows) {
          if (workflow.workflowId !== undefined) continue
          const existing = currentExport.task.workflows.find(
            (item) =>
              item.name.trim().toLowerCase() ===
              workflow.name.trim().toLowerCase(),
          )
          if (existing !== undefined) {
            workflow.workflowId = existing.id
            continue
          }
          const created = await this.options.service.createWorkflow(
            input.taskId,
            {
              name: workflow.name,
              description: workflow.responsibility,
            },
          )
          workflow.workflowId = created.workflowId
          createdWorkflowIds.push(created.workflowId)
        }
        if (createdWorkflowIds.length > 0) {
          await this.options.service.setActiveWorkflow(input.taskId, workflowId)
        }
        currentExport = await this.options.service.exportTask(input.taskId)
      }
      for (const workflow of blueprint.workflows) {
        if (workflow.workflowId !== undefined) continue
        const existing = currentExport.task.workflows.find(
          (item) =>
            item.name.trim().toLowerCase() === workflow.name.trim().toLowerCase(),
        )
        if (existing !== undefined) workflow.workflowId = existing.id
      }

      const planAllWorkflows =
        autoCreateWorkflows &&
        blueprint.workflows.filter(
          (workflow) => workflow.workflowId !== undefined,
        ).length > 1
      const entries = planAllWorkflows
        ? [...blueprint.workflows]
            .filter((workflow) => workflow.workflowId !== undefined)
            .sort(
              (left, right) =>
                Number(left.workflowId === workflowId) -
                Number(right.workflowId === workflowId),
            )
        : [targetEntry]

      const subplans: AuthoringPlanSubplan[] = []
      for (const entry of entries) {
        const entryWorkflowId = entry.workflowId
        if (entryWorkflowId === undefined) continue
        const entryExport = await this.options.service.exportTask(input.taskId)
        const domainWorkflow = entryExport.task.workflows.find(
          (item) => item.id === entryWorkflowId,
        )
        if (domainWorkflow === undefined) {
          throw new Error(`workflow "${entryWorkflowId}" does not exist`)
        }
        const readModel = await this.options.service.getWorkflow(
          input.taskId,
          entryWorkflowId,
        )
        const expectedRevision =
          entryExport.workflowRevisions[entryWorkflowId] ?? readModel.revision
        const entryTables = await this.options.service
          .listTaskTables(input.taskId)
          .catch(() => [] as TaskTableInfo[])
        const entryResources = planningResources(
          entryExport,
          entryTables,
          webApiDocument,
          mcpDocument,
        )
        const result = await planWorkflowWithRepair({
          goal: input.goal,
          catalog: capabilitySnapshot,
          runtime: this.options.runtime,
          nodeTypes: this.options.nodeTypes,
          domainWorkflow: domainWorkflow as Workflow,
          workflow: readModel,
          blueprint,
          planningBrief: brief,
          blueprintWorkflowRole: entry.role,
          taskMemories,
          ...entryResources,
          ...(input.preset !== undefined ? { preset: input.preset } : {}),
          ...(input.provider !== undefined ? { provider: input.provider } : {}),
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.maxCandidates !== undefined
            ? { maxCandidates: input.maxCandidates }
            : {}),
          ...(input.maxSteps !== undefined ? { maxSteps: input.maxSteps } : {}),
          ...(input.maxRounds !== undefined
            ? { maxRounds: input.maxRounds }
            : {}),
          ...(input.focusNodeIds !== undefined
            ? { focusNodeIds: input.focusNodeIds }
            : {}),
          ...(input.analysis !== undefined ? { analysis: input.analysis } : {}),
          ...(input.signal !== undefined ? { signal: input.signal } : {}),
          ...(input.issues !== undefined ? { contextIssues: input.issues } : {}),
          ...(input.onProgress !== undefined
            ? { onProgress: input.onProgress }
            : {}),
          ...(this.options.maxRounds !== undefined &&
          input.maxRounds === undefined
            ? { maxRounds: this.options.maxRounds }
            : {}),
        })
        combinedUsage = addPlannerUsage(combinedUsage, result.usage)
        const previewApplied = applyCommands(
          domainWorkflow,
          result.batch.commands,
          {
            revision: expectedRevision,
            expectedRevision,
            nodeTypes: this.options.nodeTypes,
          },
        )
        const previewDiff = diffWorkflow(
          buildWorkflowReadModel(domainWorkflow, {
            revision: expectedRevision,
          }),
          buildWorkflowReadModel(previewApplied.workflow, {
            revision: previewApplied.revision,
          }),
        )
        subplans.push({
          workflowId: entryWorkflowId,
          workflowRole: entry.role,
          expectedRevision,
          plan: result.plan,
          batch: result.batch,
          attempts: result.attempts,
          previewDiff,
          previewDiffText: renderWorkflowDiff(previewDiff),
          ...(result.capabilityTrace !== undefined
            ? { capabilityTrace: result.capabilityTrace }
            : {}),
        })
      }
      if (subplans.length === 0) {
        throw new Error('planner produced no workflow plan')
      }
      const primary =
        subplans.find((subplan) => subplan.workflowId === workflowId) ??
        subplans[subplans.length - 1]!
      const planId = this.idFactory()
      const session: AuthoringPlanSession = {
        planId,
        taskId: input.taskId,
        workflowId: primary.workflowId,
        goal: input.goal,
        expectedRevision: primary.expectedRevision,
        plan: primary.plan,
        batch: primary.batch,
        attempts: primary.attempts,
        ...(combinedUsage !== undefined ? { usage: combinedUsage } : {}),
        previewDiff: primary.previewDiff,
        previewDiffText: primary.previewDiffText,
        createdAt: new Date().toISOString(),
        blueprint,
        ...(primary.capabilityTrace !== undefined
          ? { capabilityTrace: primary.capabilityTrace }
          : {}),
        ...(subplans.length > 1 ? { subplans } : {}),
        ...(createdWorkflowIds.length > 0 ? { createdWorkflowIds } : {}),
        ...(tableRollback.createdTableIds.length > 0
          ? { createdTableIds: [...tableRollback.createdTableIds] }
          : {}),
      }
      this.plans.set(planId, session)
      this.persistPlans()
      return session
    } catch (error) {
      await this.rollbackBlueprintTables(input.taskId, tableRollback)
      await this.deleteCreatedWorkflows(input.taskId, createdWorkflowIds)
      if (createdWorkflowIds.length > 0) {
        await this.options.service
          .setActiveWorkflow(input.taskId, workflowId)
          .catch(() => undefined)
      }
      throw error
    }
  }

  private async provisionBlueprintTables(
    taskId: string,
    blueprint: WorkflowBlueprint,
    rollback: {
      createdTableIds: string[]
      previousFields: Array<{
        tableId: string
        fields: TaskTableInfo['fields']
      }>
    },
  ): Promise<void> {
    if (blueprint.tables.length === 0) return
    const tables = await this.options.service.listTaskTables(taskId)
    const working = [...tables]
    for (const designed of blueprint.tables) {
      let existing = designed.existingTableId !== undefined
        ? working.find((table) => table.id === designed.existingTableId)
        : undefined
      if (existing === undefined) {
        existing = working.find(
          (table) =>
            table.name.trim().toLowerCase() ===
            designed.name.trim().toLowerCase(),
        )
      }
      if (existing !== undefined) {
        designed.existingTableId = existing.id
        const missing = designed.fields.filter(
          (field) =>
            !existing!.fields.some(
              (current) => current.name === field.name,
            ),
        )
        if (missing.length > 0) {
          rollback.previousFields.push({
            tableId: existing.id,
            fields: existing.fields.map((field) => ({ ...field })),
          })
          const merged = [
            ...existing.fields.map((field) => ({ ...field })),
            ...missing.map((field) => ({
              name: field.name,
              valueType: field.valueType,
              ...(designed.primaryKey.includes(field.name)
                ? { isPrimaryKey: true }
                : {}),
              ...(field.description !== undefined
                ? { description: field.description }
                : {}),
            })),
          ]
          const updated = await this.options.service.updateTaskTableFields(
            taskId,
            existing.id,
            merged,
          )
          const index = working.findIndex((table) => table.id === existing!.id)
          if (index >= 0) working[index] = updated
        }
        continue
      }
      const created = await this.options.service.createTaskTable(
        taskId,
        designed.name,
        designed.fields.map((field) => ({
          name: field.name,
          valueType: field.valueType,
          ...(designed.primaryKey.includes(field.name)
            ? { isPrimaryKey: true }
            : {}),
          ...(field.description !== undefined
            ? { description: field.description }
            : {}),
        })),
      )
      designed.existingTableId = created.id
      rollback.createdTableIds.push(created.id)
      working.push(created)
    }
    mapBlueprintTableBindings(blueprint)
  }

  private async rollbackBlueprintTables(
    taskId: string,
    rollback: {
      createdTableIds: string[]
      previousFields: Array<{
        tableId: string
        fields: TaskTableInfo['fields']
      }>
    },
  ): Promise<void> {
    for (const tableId of [...rollback.createdTableIds].reverse()) {
      await this.options.service.deleteTaskTable(taskId, tableId).catch(() => undefined)
    }
    for (const previous of [...rollback.previousFields].reverse()) {
      await this.options.service
        .updateTaskTableFields(taskId, previous.tableId, previous.fields)
        .catch(() => undefined)
    }
  }

  private async deleteCreatedWorkflows(
    taskId: string,
    workflowIds: readonly string[],
  ): Promise<void> {
    for (const workflowId of [...workflowIds].reverse()) {
      await this.options.service
        .deleteWorkflow(taskId, workflowId)
        .catch(() => undefined)
    }
  }

  /** Read a stored plan session. */
  getPlan(planId: string): AuthoringPlanSession | undefined {
    return this.plans.get(planId)
  }

  /** Apply one planned batch with optimistic revision checking. */
  async apply(
    planId: string,
    options: { expectedRevision?: number } = {},
  ): Promise<ApplyAuthoringPlanResult> {
    const plan = this.plans.get(planId)
    if (plan === undefined) throw new Error(`plan "${planId}" does not exist`)
    if (plan.appliedAt !== undefined) {
      throw new Error(`plan "${planId}" was already applied`)
    }
    if (plan.subplans !== undefined && plan.subplans.length > 1) {
      const applied: AppliedWorkflowPlan[] = []
      try {
        for (const subplan of plan.subplans) {
          const session = this.sessionFor(plan.taskId, subplan.workflowId)
          const expectedRevision =
            subplan.workflowId === plan.workflowId &&
            options.expectedRevision !== undefined
              ? options.expectedRevision
              : subplan.expectedRevision
          const round = await session.applyPlan(
            subplan.plan,
            subplan.batch,
            { expectedRevision },
          )
          applied.push({
            workflowId: subplan.workflowId,
            ...(subplan.workflowRole !== undefined
              ? { workflowRole: subplan.workflowRole }
              : {}),
            revision: round.revisionAfter,
            round,
          })
        }
      } catch (error) {
        for (const item of [...applied].reverse()) {
          await this.sessionFor(plan.taskId, item.workflowId)
            .undoLastRound()
            .catch(() => undefined)
        }
        throw error
      }
      const primary =
        applied.find((item) => item.workflowId === plan.workflowId) ??
        applied[applied.length - 1]!
      plan.appliedAt = new Date().toISOString()
      plan.appliedRevision = primary.revision
      this.persistPlans()
      return {
        planId,
        taskId: plan.taskId,
        workflowId: primary.workflowId,
        round: primary.round,
        revision: primary.revision,
        workflows: applied,
      }
    }
    const session = this.sessionFor(plan.taskId, plan.workflowId)
    const round = await session.applyPlan(plan.plan, plan.batch, {
      expectedRevision: options.expectedRevision ?? plan.expectedRevision,
    })
    plan.appliedAt = new Date().toISOString()
    plan.appliedRevision = round.revisionAfter
    this.persistPlans()
    return {
      planId,
      taskId: plan.taskId,
      workflowId: plan.workflowId,
      round,
      revision: round.revisionAfter,
    }
  }

  /** Apply a direct command batch as one undoable authoring round. */
  async applyCommands(
    taskId: string,
    commands: readonly unknown[],
    options: {
      workflowId?: string
      expectedRevision?: number
      summary?: string
    } = {},
  ): Promise<ApplyAuthoringPlanResult> {
    const workflowId = await this.resolveWorkflowId(
      taskId,
      options.workflowId,
    )
    const round = await this.sessionFor(taskId, workflowId).applyCommands(
      commands,
      {
        ...(options.expectedRevision !== undefined
          ? { expectedRevision: options.expectedRevision }
          : {}),
        ...(options.summary !== undefined ? { summary: options.summary } : {}),
      },
    )
    this.persistPlans()
    return {
      taskId,
      workflowId,
      round,
      revision: round.revisionAfter,
    }
  }

  /**
   * Validate and optionally apply a node-level patch.
   *
   * The patch is always dry-run first. Edit errors and compile-style reference
   * issues carry their target node, parameter path, or connection id.
   */
  async patch(input: CreateAuthoringPatchInput): Promise<AuthoringPatchResult> {
    const workflowId = await this.resolveWorkflowId(
      input.taskId,
      input.workflowId,
    )
    if (input.operations.length === 0) {
      const exported = await this.options.service.exportTask(input.taskId)
      const revision = exported.workflowRevisions[workflowId] ?? 0
      return {
        ok: false,
        applied: false,
        taskId: input.taskId,
        workflowId,
        expectedRevision: input.expectedRevision ?? revision,
        issues: [
          {
            commandIndex: -1,
            code: 'empty-patch',
            message: 'operations must not be empty',
          },
        ],
        commandCount: 0,
      }
    }
    const exported = await this.options.service.exportTask(input.taskId)
    const domainWorkflow = exported.task.workflows.find(
      (item) => item.id === workflowId,
    )
    if (domainWorkflow === undefined) {
      throw new Error(`workflow "${workflowId}" does not exist`)
    }
    const readModel = await this.options.service.getWorkflow(
      input.taskId,
      workflowId,
    )
    const expectedRevision =
      input.expectedRevision ??
      exported.workflowRevisions[workflowId] ??
      readModel.revision
    const batch = workflowPatchToCommandBatch(
      {
        ...(input.goal !== undefined ? { goal: input.goal } : {}),
        operations: input.operations,
      },
      {
        nodeTypes: this.options.nodeTypes,
        workflow: domainWorkflow as Workflow,
        revision: expectedRevision,
      },
    )
    const issues: Array<WorkflowPatchIssue | WorkflowCompileIssue> = [
      ...batch.issues,
    ]
    let previewApplied:
      | ReturnType<typeof applyCommands>
      | undefined
    if (issues.length === 0) {
      try {
        previewApplied = applyCommands(
          domainWorkflow,
          batch.commands,
          {
            revision: expectedRevision,
            expectedRevision,
            nodeTypes: this.options.nodeTypes,
          },
        )
      } catch (error) {
        if (error instanceof EditError) {
          issues.push(...error.issues)
        } else {
          throw error
        }
      }
    }
    let previewDiff: WorkflowDiff | undefined
    if (previewApplied !== undefined) {
      const beforeCompile = validateWorkflowCompile(
        domainWorkflow,
        this.options.nodeTypes,
      )
      const afterCompile = validateWorkflowCompile(
        previewApplied.workflow,
        this.options.nodeTypes,
      )
      issues.push(...newCompileIssues(beforeCompile, afterCompile))
      if (issues.length === 0) {
        previewDiff = diffWorkflow(
          readModel,
          buildWorkflowReadModel(previewApplied.workflow, {
            revision: previewApplied.revision,
          }),
        )
      }
    }
    if (issues.length > 0) {
      return {
        ok: false,
        applied: false,
        taskId: input.taskId,
        workflowId,
        expectedRevision,
        issues,
        nodeIds: batch.nodeIds,
        connectionIds: batch.connectionIds,
        commandCount: batch.commands.length,
      }
    }
    const previewDiffText =
      previewDiff === undefined ? '' : renderWorkflowDiff(previewDiff)
    if (input.dryRun === true) {
      return {
        ok: true,
        applied: false,
        taskId: input.taskId,
        workflowId,
        expectedRevision,
        issues: [],
        ...(previewDiff !== undefined ? { previewDiff } : {}),
        previewDiffText,
        nodeIds: batch.nodeIds,
        connectionIds: batch.connectionIds,
        commandCount: batch.commands.length,
      }
    }
    const round = await this.sessionFor(input.taskId, workflowId).applyCommands(
      batch.commands,
      {
        expectedRevision,
        summary: input.goal ?? 'workflow patch',
      },
    )
    this.persistPlans()
    return {
      ok: true,
      applied: true,
      taskId: input.taskId,
      workflowId,
      expectedRevision,
      revision: round.revisionAfter,
      issues: [],
      ...(previewDiff !== undefined ? { previewDiff } : {}),
      previewDiffText,
      diff: round.diff,
      diffText: round.diffText,
      nodeIds: batch.nodeIds,
      connectionIds: batch.connectionIds,
      commandCount: batch.commands.length,
    }
  }

  /** Run static compile-style checks against the current workflow. */
  async checkWorkflow(
    taskId: string,
    workflowId?: string,
  ): Promise<CheckWorkflowResult> {
    const resolvedWorkflowId = await this.resolveWorkflowId(
      taskId,
      workflowId,
    )
    const exported = await this.options.service.exportTask(taskId)
    const domainWorkflow = exported.task.workflows.find(
      (item) => item.id === resolvedWorkflowId,
    )
    if (domainWorkflow === undefined) {
      throw new Error(`workflow "${resolvedWorkflowId}" does not exist`)
    }
    const revision =
      exported.workflowRevisions[resolvedWorkflowId] ?? 0
    const issues = validateWorkflowCompile(
      domainWorkflow as Workflow,
      this.options.nodeTypes,
      {
        taskOutputParamNames: (exported.task.outputParams ?? []).map(
          (param) => param.name,
        ),
      },
    )
    return {
      ok: issues.length === 0,
      taskId,
      workflowId: resolvedWorkflowId,
      revision,
      issues,
    }
  }

  /** List recent undoable authoring rounds for a workflow. */
  async listHistory(
    taskId: string,
    workflowId?: string,
    options: { limit?: number } = {},
  ): Promise<AuthoringHistoryEntry[]> {
    const resolvedWorkflowId = await this.resolveWorkflowId(
      taskId,
      workflowId,
    )
    const session = this.sessions.get(
      this.sessionKey(taskId, resolvedWorkflowId),
    )
    if (session === undefined) return []
    const limit = Math.min(
      50,
      Math.max(1, Math.trunc(options.limit ?? 20)),
    )
    return session.history
      .slice(-limit)
      .map((round, offset, list) => ({
        index: session.history.length - list.length + offset,
        roundId: round.roundId,
        appliedAt: round.appliedAt,
        revisionBefore: round.revisionBefore,
        revisionAfter: round.revisionAfter,
        summary:
          round.summary ??
          round.plan?.summary ??
          round.diffText.split('\n')[0] ??
          'authoring round',
        diffText: round.diffText,
        ...(round.plan !== undefined
          ? { stepCount: round.plan.steps.length }
          : {}),
      }))
  }

  /** Undo the latest applied authoring round for a workflow. */
  async undoLast(
    taskId: string,
    workflowId?: string,
  ): Promise<UndoAuthoringResult> {
    const resolvedWorkflowId = await this.resolveWorkflowId(
      taskId,
      workflowId,
    )
    const session = this.sessions.get(
      this.sessionKey(taskId, resolvedWorkflowId),
    )
    if (session === undefined || session.history.length === 0) {
      throw new Error('no authoring round to undo')
    }
    const undone = await session.undoLastRound()
    this.persistPlans()
    return {
      taskId,
      workflowId: resolvedWorkflowId,
      revision: undone.revision,
      round: undone.round,
      diff: undone.diff,
    }
  }

  private loadPlans(): void {
    const path = this.options.plansPath
    if (path === undefined || !existsSync(path)) return
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
        plans?: unknown
        histories?: unknown
      }
      if (Array.isArray(parsed.plans)) {
        for (const raw of parsed.plans) {
          if (raw === null || typeof raw !== 'object') continue
          const plan = raw as Partial<AuthoringPlanSession>
          if (
            typeof plan.planId !== 'string' ||
            typeof plan.taskId !== 'string' ||
            typeof plan.workflowId !== 'string' ||
            typeof plan.goal !== 'string' ||
            typeof plan.expectedRevision !== 'number' ||
            plan.plan === undefined ||
            plan.batch === undefined ||
            !Array.isArray(plan.batch.commands) ||
            typeof plan.createdAt !== 'string'
          ) {
            continue
          }
          if (this.plans.has(plan.planId)) continue
          this.plans.set(plan.planId, {
            planId: plan.planId,
            taskId: plan.taskId,
            workflowId: plan.workflowId,
            goal: plan.goal,
            expectedRevision: plan.expectedRevision,
            plan: plan.plan,
            batch: plan.batch,
            attempts: Array.isArray(plan.attempts) ? plan.attempts : [],
            ...(plan.usage !== undefined ? { usage: plan.usage } : {}),
            previewDiff:
              plan.previewDiff ?? {
                workflowId: plan.workflowId,
                revisionBefore: plan.expectedRevision,
                revisionAfter: plan.expectedRevision,
                nodesAdded: [],
                nodesRemoved: [],
                connectionsAdded: [],
                connectionsRemoved: [],
                paramsChanged: [],
              },
            previewDiffText:
              typeof plan.previewDiffText === 'string'
                ? plan.previewDiffText
                : '',
            createdAt: plan.createdAt,
            ...(typeof plan.appliedAt === 'string'
              ? { appliedAt: plan.appliedAt }
              : {}),
            ...(typeof plan.appliedRevision === 'number'
              ? { appliedRevision: plan.appliedRevision }
              : {}),
            ...(plan.blueprint !== undefined
              ? { blueprint: plan.blueprint }
              : {}),
            ...(Array.isArray(plan.subplans)
              ? { subplans: plan.subplans }
              : {}),
            ...(Array.isArray(plan.createdWorkflowIds)
              ? { createdWorkflowIds: plan.createdWorkflowIds }
              : {}),
            ...(Array.isArray(plan.createdTableIds)
              ? { createdTableIds: plan.createdTableIds }
              : {}),
          })
        }
      }
      if (Array.isArray(parsed.histories)) {
        for (const raw of parsed.histories) {
          if (raw === null || typeof raw !== 'object') continue
          const record = raw as {
            taskId?: unknown
            workflowId?: unknown
            rounds?: unknown
          }
          if (
            typeof record.taskId !== 'string' ||
            typeof record.workflowId !== 'string' ||
            !Array.isArray(record.rounds)
          ) {
            continue
          }
          this.sessionFor(record.taskId, record.workflowId).restoreRounds(
            record.rounds as AuthoringRound[],
          )
        }
      }
    } catch {
      // Corrupt or inaccessible plan storage must not block authoring.
    }
  }

  private persistPlans(): void {
    const path = this.options.plansPath
    if (path === undefined) return
    const max = Math.max(1, this.options.maxStoredPlans ?? 200)
    const plans = [...this.plans.values()]
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .slice(-max)
    const histories = [...this.sessions.entries()].map(
      ([key, session]) => {
        const separator = key.indexOf(':')
        const taskId = separator < 0 ? key : key.slice(0, separator)
        const workflowId = separator < 0 ? '' : key.slice(separator + 1)
        return {
          taskId,
          workflowId,
          rounds: session.exportRounds().slice(-50),
        }
      },
    )
    try {
      mkdirSync(dirname(path), { recursive: true })
      const content = `${JSON.stringify({ version: 1, plans, histories }, null, 2)}\n`
      const temporary = `${path}.${process.pid}.tmp`
      writeFileSync(temporary, content, 'utf8')
      try {
        renameSync(temporary, path)
      } catch {
        writeFileSync(path, content, 'utf8')
      }
    } catch {
      // Persistence is best-effort; the in-memory plan remains usable.
    }
  }

  private sessionFor(
    taskId: string,
    workflowId: string,
  ): WorkflowAuthoringSession {
    const key = this.sessionKey(taskId, workflowId)
    const existing = this.sessions.get(key)
    if (existing !== undefined) return existing
    const session = new WorkflowAuthoringSession({
      service: this.options.service,
      taskId,
      workflowId,
      idFactory: this.idFactory,
    })
    this.sessions.set(key, session)
    return session
  }

  private async resolveWorkflowId(
    taskId: string,
    workflowId?: string,
  ): Promise<string> {
    if (workflowId !== undefined && workflowId.length > 0) {
      return workflowId
    }
    const task = await this.options.service.getTask(taskId)
    const id = task.activeWorkflowId ?? task.workflows[0]?.id
    if (id === undefined) {
      throw new Error(`task "${taskId}" has no workflow`)
    }
    return id
  }

  private sessionKey(taskId: string, workflowId: string): string {
    return `${taskId}:${workflowId}`
  }
}

type ExportedTask = Awaited<ReturnType<WorkflowService['exportTask']>>
type WebApiDocumentLike = NonNullable<
  Awaited<ReturnType<WebApiService['list']>>
>
type McpDocumentLike = NonNullable<Awaited<ReturnType<McpService['list']>>>

function planningResources(
  exported: ExportedTask,
  tables: TaskTableInfo[],
  webApiDocument: WebApiDocumentLike | undefined,
  mcpDocument: McpDocumentLike | undefined,
): {
  tables: Array<{
    id: string
    name: string
    fields: Array<{ name: string; valueType?: string }>
  }>
  webApis: Array<{
    id: string
    providerName?: string
    name: string
    title?: string
    httpMethod?: string
    path?: string
    inputParams?: string[]
  }>
  mcpTools: Array<{
    serverId: string
    serverName: string
    name: string
    title?: string
    description?: string
    inputParams?: string[]
    destructive?: boolean
  }>
  variables: Array<{
    name: string
    valueType?: string
    description?: string
  }>
  workflows: Array<{
    id: string
    name: string
    description?: string
    params?: Array<{
      name: string
      type?: string
      required?: boolean
      description?: string
    }>
  }>
} {
  return {
    tables: tables.map((table) => ({
      id: table.id,
      name: table.name,
      fields: table.fields.map((field) => ({
        name: field.name,
        valueType: field.valueType,
      })),
    })),
    webApis:
      webApiDocument === undefined
        ? []
        : webApiDocument.methods.map((method) => {
            const provider = webApiDocument.providers.find(
              (item) => item.id === method.providerId,
            )
            return {
              id: method.id,
              ...(provider !== undefined
                ? { providerName: provider.name }
                : {}),
              name: method.name,
              ...(method.title !== undefined ? { title: method.title } : {}),
              httpMethod: method.httpMethod,
              path: method.path,
              inputParams: method.inputParams.map((param) => param.name),
            }
          }),
    mcpTools:
      mcpDocument === undefined
        ? []
        : mcpDocument.tools.map((tool) => {
            const server = mcpDocument.servers.find(
              (item) => item.id === tool.serverId,
            )
            const properties = (
              tool.inputSchema as
                | { properties?: Record<string, unknown> }
                | undefined
            )?.properties
            const inputParams =
              properties != null && typeof properties === 'object'
                ? Object.keys(properties)
                : []
            return {
              serverId: tool.serverId,
              serverName: server?.name ?? tool.serverId,
              name: tool.name,
              ...(tool.title !== undefined ? { title: tool.title } : {}),
              ...(tool.description !== undefined
                ? { description: tool.description }
                : {}),
              inputParams,
              ...(tool.annotations?.destructiveHint === true
                ? { destructive: true }
                : {}),
            }
          }),
    variables: (exported.task.inputParams ?? []).map((param) => ({
      name: param.name,
      valueType: param.valueType,
      ...(param.description !== undefined
        ? { description: param.description }
        : {}),
    })),
    workflows: exported.task.workflows.map((workflow) => {
      const start = Object.values(workflow.nodes).find(
        (node) => node.typeKey === 'flow.start',
      )
      const params =
        workflow.inputParams !== undefined &&
        workflow.inputParams.length > 0
          ? workflow.inputParams
          : start?.input.children ?? []
      return {
        id: workflow.id,
        name: workflow.name,
        ...(workflow.description !== undefined
          ? { description: workflow.description }
          : {}),
        ...(params.length === 0
          ? {}
          : {
              params: params.map((param) => ({
                name: param.name,
                type: param.valueType,
                required: param.required === true,
                ...(param.description !== undefined
                  ? { description: param.description }
                  : {}),
              })),
            }),
      }
    }),
  }
}

function resolveTargetWorkflowRole(
  blueprint: WorkflowBlueprint,
  targetName: string,
  targetId: string,
  hasExistingStructure: boolean,
): BlueprintWorkflowRole {
  const direct = blueprint.workflows.find(
    (workflow) =>
      workflow.workflowId === targetId ||
      workflow.name.trim().toLowerCase() === targetName.trim().toLowerCase(),
  )
  if (direct !== undefined) return direct.role
  if (hasExistingStructure) {
    return (
      blueprint.workflows.find((workflow) => workflow.role === 'main')?.role ??
      blueprint.workflows[0]!.role
    )
  }
  return (
    blueprint.workflows.find((workflow) => workflow.role === 'main')?.role ??
    blueprint.workflows[0]!.role
  )
}

function mapBlueprintTableBindings(blueprint: WorkflowBlueprint): void {
  for (const stage of blueprint.stages) {
    if (stage.bindings?.tableId !== undefined) continue
    const tableName = stage.bindings?.tableName
    if (tableName === undefined) continue
    const table = blueprint.tables.find(
      (item) =>
        item.name.trim().toLowerCase() === tableName.trim().toLowerCase(),
    )
    if (table?.existingTableId !== undefined) {
      stage.bindings = { ...stage.bindings, tableId: table.existingTableId }
    }
  }
}

function addPlannerUsage(
  current: PlannerUsage | undefined,
  extra: PlannerUsage | undefined,
): PlannerUsage | undefined {
  if (current === undefined && extra === undefined) return undefined
  const combined: PlannerUsage = { ...(current ?? {}) }
  if (extra?.inputTokens !== undefined) {
    combined.inputTokens = (combined.inputTokens ?? 0) + extra.inputTokens
  }
  if (extra?.outputTokens !== undefined) {
    combined.outputTokens = (combined.outputTokens ?? 0) + extra.outputTokens
  }
  return combined
}
