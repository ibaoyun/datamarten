/**
 * @datamarten/service
 *
 * Application services over the kernel: task documents, workflow revisions,
 * transactional edits and capability lookups. Storage is injected through
 * `TaskDocumentStore`; this package has no Node or Harness dependency.
 */

import { randomUUID } from 'node:crypto'
import { DomainEventBus } from './events.ts'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  CapabilityCatalog,
  type CapabilityDetail,
  type CapabilityGroupSummary,
  type CapabilitySearchQuery,
  type CapabilitySource,
  type CapabilitySummary,
} from '@datamarten/catalog'
import {
  TASK_SCHEMA_VERSION,
  WORKFLOW_SCHEMA_VERSION,
  NodeUpgradeRegistry,
  applyCommands,
  buildParamChildrenFromArrayValues,
  buildParamChildrenFromObjectValues,
  buildWorkflowReadModel,
  containsEmbeddedParamReference,
  createNodeInstance,
  extractEmbeddedParamReference,
  formatNodeParamResolutionError,
  upgradeWorkflowNodes,
  type NodeUpgradeIssue,
  isValidTaskId,
  parseTaskDocumentRecord,
  paramResolutionOptionsForNode,
  resolveParamTree,
  runContextParamSource,
  synchronizeWorkflowParameterMetadata,
  serializeTaskDocument,
  taskSchema,
  validateCommands,
  MemoryTaskRunStateStore,
  WorkflowRunSession,
  type ActiveTaskExecution,
  type EditCommand,
  type EditIssue,
  type LastNodeSnapshot,
  type NodeExecutorContext,
  type NodeExecutorResolver,
  type NodeInstance,
  type NodeRunState,
  type ParamNode,
  type ParamRef,
  type NodeResumeAction,
  type NodeType,
  type RunCheckpoint,
  type RunContext,
  type RunRecord,
  type RunRecordStore,
  type RunStatus,
  type RunWorkflowResult,
  type Task,
  type TaskBrowserSettings,
  type TaskDocumentStore,
  type TaskMemoryStore,
  type TaskImportIssue,
  type TaskImportReport,
  type TaskRunState,
  type TaskRunStateStore,
  type TaskVariable,
  type WebApiMethod,
  type Workflow,
  type WorkflowReadModel,
} from '@datamarten/core'
import {
  convertLegacyTaskReport,
  type LegacyConversionReport,
} from './legacy_import.ts'
import {
  collectTaskExportResources,
  importTaskExportResources,
  type TaskComponentService,
  type TaskExportResources,
} from './resource_bundle.ts'
import { apiMethodSyncCommands } from './api_method_sync.ts'
import {
  TaskRunSummary,
  WorkflowContextRegistry,
  WorkflowRunContext,
} from './run_context.ts'
import { RunRepository } from './run_repository.ts'
import { RunRuntimeRegistry } from './run_runtime.ts'
import { RunVariableScope } from './run_variables.ts'
import { RunEventPublisher, type NodeChangedDetails } from './run_events.ts'
import { TaskRunStateAggregate } from './task_run_state.ts'
import { RunTriggerPolicy, type RunTrigger } from './run_trigger.ts'
export { normalizeRunTrigger } from './run_trigger.ts'
export type { RunTrigger } from './run_trigger.ts'
import {
  deleteTaskScopedFiles,
  ensurePartitionDirectory,
  moveTaskScopedFiles,
  partitionNameKey,
  removePartitionDirectory,
  renamePartitionDirectory,
  resolvePartitionDirectory,
  resolveTaskDirectory,
  validatePartitionStorageName,
} from '@datamarten/storage'
import type { McpService } from './mcp_service.ts'
import type { WebApiService } from './webapi_service.ts'

/** One task partition. */
export interface PartitionView {
  id: string
  name: string
  description?: string
}

/** Persistence for user-created partitions. */
export interface PartitionStore {
  list(): Promise<PartitionView[]>
  write(partitions: readonly PartitionView[]): Promise<void>
}

/** Portable task document returned by the export API. */
export interface TaskExport {
  format: 'datamarten-task'
  version: 1
  exportedAt: string
  task: Task
  workflowRevisions: Record<string, number>
  /** Referenced global WebAPI/MCP definitions for portable import. */
  resources?: TaskExportResources
}

/** Input for importing a portable task document. */
export interface ImportTaskInput {
  document: unknown
  name?: string
  id?: string
  partitionId?: string
  /** sync updates same-id global resources instead of creating copies. */
  resourceMode?: 'merge' | 'sync'
}

/** Result of resolving one legacy import issue. */
export interface ResolveImportIssueResult {
  task: TaskView
  nodeId?: string
}

export interface ImportReplaceNode {
  id: string
  name: string
  typeKey: string
}

export interface ImportReplaceConnection {
  id: string
  sourceId: string
  targetId: string
}

export interface ImportReplaceWorkflow {
  id: string
  currentName?: string
  incomingName?: string
  status: 'added' | 'removed' | 'changed' | 'unchanged'
  addedNodes: ImportReplaceNode[]
  removedNodes: ImportReplaceNode[]
  changedNodes: ImportReplaceNode[]
  unchangedNodes: number
  addedConnections: ImportReplaceConnection[]
  removedConnections: ImportReplaceConnection[]
  changedConnections: ImportReplaceConnection[]
  unchangedConnections: number
}

export interface ImportUndoImpact {
  backupAt: string
  changedWorkflows: string[]
  taskMetadataChanged: boolean
}

export interface ImportReplacePreview {
  kind: 'datamarten' | 'legacy'
  sourceName: string
  currentWorkflowCount: number
  currentNodeCount: number
  incomingWorkflowCount: number
  incomingNodeCount: number
  workflows: ImportReplaceWorkflow[]
}

/** Preview shown before importing a task document. */
export interface ImportPreview {
  kind: 'datamarten' | 'legacy'
  taskName: string
  workflowCount: number
  nodeCount: number
  skippedNodes: Array<{
    workflowName: string
    nodeName: string
    typeKey: string
  }>
  warnings: string[]
}

/** One dataset table exposed to the editor. */
export interface TaskTableInfo {
  id: string
  name: string
  count: number
  cursorRowId?: number
  cursorPosition?: number
  fields: Array<{
    name: string
    valueType: string
    isPrimaryKey?: boolean
    description?: string
  }>
}

/** One page of task table records. */
export interface TaskTableRecordPage {
  rows: Array<Record<string, unknown>>
  rowIds?: number[]
  count: number
  total: number
}

export type TaskTableFilterOperator =
  | 'contains'
  | 'equals'
  | 'notEquals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'empty'
  | 'notEmpty'

export interface TaskTableFilter {
  field: string
  value: string
  operator?: TaskTableFilterOperator
}

export interface TaskTableQuery {
  limit?: number
  offset?: number
  search?: string
  /** Comma-separated fields; `field:desc` for descending. */
  sort?: string
  direction?: 'asc' | 'desc'
  filters?: TaskTableFilter[]
}

export interface LegacyTableField {
  name: string
  dataType?: string
  isPrimaryKey?: boolean
}

export interface LegacyTableDescriptor {
  id: string
  name: string
  fields: LegacyTableField[]
}

export interface LegacyTableImportResult {
  tables: Array<{
    id: string
    rows: number
    fields: number
    expectedRows: number
    rowCountMatches: boolean
    schemaMatch: boolean
    fieldDiff: string[]
  }>
}

export interface TaskTableReader {
  listTables(): Promise<TaskTableInfo[]>
  createTable?(
    tableId: string,
    fields: TaskTableInfo['fields'],
    name?: string,
  ): Promise<void>
  createNamedTable?(
    name: string,
    fields: TaskTableInfo['fields'],
  ): Promise<{ id: string; name: string }>
  renameTableName?(tableId: string, name: string): Promise<void>
  renameTable?(oldId: string, newId: string): Promise<void>
  setCursor?(tableId: string, rowId: number | undefined): Promise<void>
  deleteTable?(tableId: string): Promise<void>
  updateFields?(
    tableId: string,
    fields: TaskTableInfo['fields'],
  ): Promise<void>
  clearRecords?(tableId: string): Promise<void>
  deleteRecords?(
    tableId: string,
    keys: Array<Record<string, unknown>>,
    keyFields: string[],
  ): Promise<number>
  updateRow?(
    tableId: string,
    rowId: number,
    row: Record<string, unknown>,
  ): Promise<boolean>
  deleteRowIds?(tableId: string, rowIds: number[]): Promise<number>
  readRecords(
    tableId: string,
    options?: TaskTableQuery,
  ): Promise<TaskTableRecordPage>
  writeRecords(
    tableId: string,
    rows: Array<Record<string, unknown>>,
    options?: {
      replace?: boolean
      fields?: TaskTableInfo['fields']
      keyFields?: string[]
    },
  ): Promise<number>
  importLegacyTables(
    options: {
      tables: LegacyTableDescriptor[]
      databaseBase64?: string
      signal?: AbortSignal
      replace?: boolean
    },
    onProgress?: (table: {
      id: string
      rows: number
      fields: number
      index: number
      total: number
    }) => void,
  ): Promise<LegacyTableImportResult>
}

/** Opens read-only table readers for task ids. */
export interface TaskTableProvider {
  open(taskId: string): Promise<TaskTableReader>
  /** Close a cached task store before its files move between partitions. */
  closeTask?(taskId: string): void | Promise<void>
}

/** Input for creating or updating a partition. */
export interface PartitionInput {
  id?: string
  name: string
  description?: string
}

/** Summary of one workflow inside a task. */
export interface WorkflowSummary {
  id: string
  name: string
  description?: string
  revision: number
}

/** Task view returned by the editor API. */
export interface TaskView {
  id: string
  /** Stable CLI reference chosen by the user. */
  name: string
  /** Human-facing title. */
  title?: string
  description?: string
  activeWorkflowId?: string
  /** Omitted means the default partition. */
  partitionId?: string
  /** Task-level input parameter definitions. */
  inputParams?: ParamNode[]
  /**
   * Legacy flat view derived from `inputParams`.
   * @deprecated Prefer `inputParams`.
   */
  variables?: TaskVariable[]
  outputParams?: ParamNode[]
  browserSettings?: TaskBrowserSettings
  order?: number
  importIssues?: TaskImportIssue[]
  importReport?: TaskImportReport
  canUndoImport?: boolean
  importBackupAt?: string
  importBackupCount?: number
  importBackupHistory?: Array<{ createdAt: string; reason: string }>
  canUndoImportIssue?: boolean
  importIssueBackupAt?: string
  importIssueBackupCount?: number
  importIssueBackupHistory?: Array<{ createdAt: string; reason: string }>
  lastRunId?: string
  workflows: WorkflowSummary[]
  /** Most recent run summary, when the task has runs. */
  lastRunAt?: string
  lastRunStatus?: RunStatus
  runCount?: number
  /** Workflow and node currently being executed or paused. */
  lastRunWorkflowName?: string
  lastRunNodeId?: string
  lastRunNodeName?: string
  /** Human-readable path including nested workflows. */
  lastRunPath?: string
  /** Most recent node transition across the task's current run contexts. */
  lastNode?: LastNodeSnapshot
  /** Monotonic global run state revision for cross-process sync. */
  runRevision?: number
  /** Node upgrade issues found while loading this task. */
  migrationWarnings?: NodeUpgradeIssue[]
}

/** Task output parameter result derived from the latest completed output node. */
export interface TaskOutputResult {
  taskId: string
  taskName: string
  outputParams: string[]
  runId?: string
  workflowId?: string
  status?: RunStatus
  error?: string
  found: boolean
  output: Record<string, unknown> | null
}

/** Input for duplicating a task. */
export interface DuplicateTaskInput {
  id?: string
  name?: string
}

/** Input for creating a task. */
export interface CreateTaskInput {
  id?: string
  name: string
  title?: string
  description?: string
  workflowName?: string
  partitionId?: string
}

/** Input for adding a workflow to a task. */
export interface CreateWorkflowInput {
  id?: string
  name: string
  description?: string
}

/** Result of applying an edit batch. */
export interface ApplyWorkflowResult {
  workflow: WorkflowReadModel
  revision: number
  inverse: EditCommand[]
}

/** Service construction options. */
export interface GlobalTaskSettings {
  /** When enabled, all tasks use these browser settings. */
  browserOverrideEnabled: boolean
  showBrowserWindow: boolean
  isolatedBrowser: boolean
}

export interface GlobalTaskSettingsStore {
  read(): Promise<GlobalTaskSettings | undefined>
  write(settings: GlobalTaskSettings): Promise<void>
}

/** Lightweight editor state persisted per DataMarten runtime. */
export interface UiState {
  /** Partition filter selected on the task workspace. */
  activePartitionId?: string
}

export interface UiStateStore {
  read(): Promise<UiState | undefined>
  write(state: UiState): Promise<void>
}

export interface WorkflowServiceOptions {
  store: TaskDocumentStore
  capabilities: CapabilitySource
  /** Resolver for node executors; required to start runs. */
  executors?: NodeExecutorResolver
  /** Run record storage; defaults to an in-memory store. */
  runs?: RunRecordStore
  /** Persistence/locking for global per-task run state. */
  taskRunStates?: TaskRunStateStore
  /** Partition persistence; defaults to an in-memory store. */
  partitions?: PartitionStore
  /** Global task settings; defaults to an in-memory store. */
  settings?: GlobalTaskSettingsStore
  /** Editor UI state such as the last active partition. */
  uiState?: UiStateStore
  /** Read-only task dataset tables for the editor. */
  tables?: TaskTableProvider
  /** Per-task long-lived memory cleared when the owning task is deleted. */
  taskMemories?: TaskMemoryStore
  /** Global WebAPI definitions used when exporting/importing tasks. */
  webApis?: WebApiService
  /** Global MCP definitions used when exporting/importing tasks. */
  mcp?: McpService
  /** Custom component definitions used when exporting/importing tasks. */
  components?: TaskComponentService
  /** Reset one counter node's runtime state inside a run (editor debug aid). */
  resetCounter?: (taskId: string, runId: string, nodeId: string) => boolean
  /** Defaults to random UUIDs. */
  idFactory?: () => string
  /** Insert a flow.start node into new tasks/workflows. */
  autoStartNode?: boolean
  /** Versioned node upgrades used when loading old task documents. */
  nodeUpgrades?: NodeUpgradeRegistry
  /** Root directory for persistent Playwright browser profiles. */
  pwProfilesDir?: string
  /** Unified DataMarten root containing tasks/components/browser profiles. */
  rootDir?: string
  /** Task data directory; enables partition directory maintenance. */
  dataDir?: string
}

/** Options for starting a workflow run. */
export interface StartRunOptions {
  runId?: string
  variables?: Record<string, unknown>
  signal?: AbortSignal
  /** Entry point; task card/CLI clears all task runs, editor clears only this workflow. */
  trigger?: RunTrigger
}

/** Run list filters. */
export interface RunFilter {
  taskId?: string
  workflowId?: string
  /** Hide nested child runs and return only top-level task runs. */
  rootOnly?: boolean
}

/** Error codes returned by the service. */
export type WorkflowServiceErrorCode =
  | 'task-not-found'
  | 'workflow-not-found'
  | 'task-exists'
  | 'workflow-exists'
  | 'workflow-order-invalid'
  | 'invalid-workflow-name'
  | 'last-workflow'
  | 'partition-exists'
  | 'partition-not-found'
  | 'partition-busy'
  | 'invalid-partition'
  | 'invalid-variable'
  | 'invalid-input-param'
  | 'invalid-task-order'
  | 'invalid-task-name'
  | 'invalid-task-import'
  | 'import-issue-not-found'
  | 'invalid-import-action'
  | 'import-backup-not-found'
  | 'import-issue-backup-not-found'
  | 'capability-not-found'
  | 'node-upgrade-required'
  | 'invalid-task-id'
  | 'invalid-task'
  | 'run-not-found'
  | 'run-exists'
  | 'run-active'
  | 'run-not-paused'
  | 'invalid-run-id'
  | 'workflow-running'
  | 'node-not-found'
  | 'node-running'
  | 'executors-not-configured'
  | 'tables-not-configured'
  | 'table-row-update-unsupported'
  | 'table-row-delete-unsupported'
  | 'counter-reset-unsupported'

/** Service-level failure. */
export class WorkflowServiceError extends Error {
  constructor(
    readonly code: WorkflowServiceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'WorkflowServiceError'
  }
}

/** Task and workflow editing service. */
export class WorkflowService {
  private readonly store: TaskDocumentStore
  private readonly capabilities: CapabilitySource
  private readonly catalog: CapabilityCatalog
  private readonly idFactory: () => string
  private readonly autoStartNode: boolean
  private readonly executors: NodeExecutorResolver | undefined
  private readonly runs: RunRepository
  private readonly taskRunStates: TaskRunStateStore
  private readonly ownerId = randomUUID()
  private readonly taskStateQueues = new Map<string, Promise<void>>()
  private readonly pendingTaskSnapshots = new Map<string, Set<Promise<void>>>()
  private readonly leaseTimers = new Map<string, ReturnType<typeof setInterval>>()
  private readonly partitions: PartitionStore
  private readonly settingsStore: GlobalTaskSettingsStore
  private globalSettings: GlobalTaskSettings | undefined
  private readonly uiStateStore: UiStateStore
  private uiState: UiState | undefined
  private readonly tables: TaskTableProvider | undefined
  private readonly taskMemories: TaskMemoryStore | undefined
  private readonly webApis: WebApiService | undefined
  private readonly mcp: McpService | undefined
  private readonly components: TaskComponentService | undefined
  private readonly resetCounter:
    | ((taskId: string, runId: string, nodeId: string) => boolean)
    | undefined
  private readonly nodeUpgrades: NodeUpgradeRegistry | undefined
  private readonly pwProfilesDir: string
  private readonly rootDir: string | undefined
  private readonly dataDir: string | undefined
  private readonly migrationIssues = new Map<string, NodeUpgradeIssue[]>()
  private readonly persistQueues = new Map<string, Promise<void>>()
  private readonly contexts = new WorkflowContextRegistry()
  private readonly runtime = new RunRuntimeRegistry()
  readonly events: DomainEventBus = new DomainEventBus()
  private readonly runEvents: RunEventPublisher
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(options: WorkflowServiceOptions) {
    this.store = options.store
    this.capabilities = options.capabilities
    this.catalog = new CapabilityCatalog(options.capabilities)
    this.runEvents = new RunEventPublisher(this.events)
    this.idFactory = options.idFactory ?? randomUUID
    this.autoStartNode = options.autoStartNode === true
    this.executors = options.executors
    this.runs = new RunRepository(options.runs ?? new MemoryRunRecordStore())
    this.taskRunStates =
      options.taskRunStates ?? new MemoryTaskRunStateStore()
    this.partitions = options.partitions ?? new MemoryPartitionStore()
    this.settingsStore = options.settings ?? new MemoryGlobalTaskSettingsStore()
    this.uiStateStore = options.uiState ?? new MemoryUiStateStore()
    this.tables = options.tables
    this.taskMemories = options.taskMemories
    this.webApis = options.webApis
    this.mcp = options.mcp
    this.components = options.components
    this.resetCounter = options.resetCounter
    this.nodeUpgrades = options.nodeUpgrades
    this.pwProfilesDir =
      options.pwProfilesDir ??
      join(homedir(), '.datamarten', 'pwprofiles')
    this.dataDir = options.dataDir
    if (options.rootDir !== undefined) {
      this.rootDir = resolve(options.rootDir)
    } else if (options.dataDir !== undefined) {
      const resolvedData = resolve(options.dataDir)
      this.rootDir =
        basename(resolvedData) === 'tasks'
          ? dirname(resolvedData)
          : resolvedData
    } else {
      this.rootDir = undefined
    }
    if (options.nodeUpgrades !== undefined) {
      const errors = options.nodeUpgrades.validate(options.capabilities)
      if (errors.length > 0) {
        throw new Error(`invalid node upgrade registry: ${errors.join('; ')}`)
      }
    }
  }

  /** Unified DataMarten data root directory, when file-backed. */
  getDataDirectory(): string | undefined {
    return this.rootDir
  }

  /** Global settings shared by every task. */
  async getGlobalTaskSettings(): Promise<GlobalTaskSettings> {
    if (this.globalSettings !== undefined) return this.globalSettings
    const stored = await this.settingsStore.read().catch(() => undefined)
    this.globalSettings = normalizeGlobalTaskSettings(stored)
    return this.globalSettings
  }

  async updateGlobalTaskSettings(
    input: Partial<GlobalTaskSettings>,
  ): Promise<GlobalTaskSettings> {
    const current = await this.getGlobalTaskSettings()
    const next = normalizeGlobalTaskSettings({ ...current, ...input })
    this.globalSettings = next
    await this.settingsStore.write(next)
    this.events.publish({
      type: 'task.settings.changed',
      payload: { scope: 'global-browser' },
    })
    return next
  }

  /** Last partition selected on the task workspace; falls back to default when missing/deleted. */
  async getActivePartitionId(): Promise<string> {
    const stored = (await this.getUiState()).activePartitionId?.trim() ?? ''
    if (stored.length === 0 || stored === DEFAULT_PARTITION.id) {
      return DEFAULT_PARTITION.id
    }
    const partitions = await this.listPartitions()
    if (partitions.some((partition) => partition.id === stored)) {
      return stored
    }
    return DEFAULT_PARTITION.id
  }

  /** Persist the task workspace's active partition for future visits. */
  async setActivePartitionId(partitionId: string): Promise<string> {
    const normalized = partitionId.trim()
    if (normalized.length === 0) {
      throw new WorkflowServiceError(
        'invalid-partition',
        'partition id must not be empty',
      )
    }
    if (normalized !== DEFAULT_PARTITION.id) {
      const partitions = await this.listPartitions()
      if (!partitions.some((partition) => partition.id === normalized)) {
        throw new WorkflowServiceError(
          'partition-not-found',
          `partition "${normalized}" does not exist`,
        )
      }
    }
    await this.updateUiState({ activePartitionId: normalized })
    return normalized
  }

  private async getUiState(): Promise<UiState> {
    if (this.uiState !== undefined) return this.uiState
    const stored = await this.uiStateStore.read().catch(() => undefined)
    this.uiState = normalizeUiState(stored)
    return this.uiState
  }

  private async updateUiState(input: Partial<UiState>): Promise<UiState> {
    const current = await this.getUiState()
    const next = normalizeUiState({ ...current, ...input })
    this.uiState = next
    await this.uiStateStore.write(next)
    return next
  }

  /** List all readable task documents. */
  async listTasks(): Promise<TaskView[]> {
    const tasks: TaskView[] = []
    for (const taskId of await this.store.list()) {
      try {
        tasks.push(
          await this.withRunSummary(this.taskView(await this.load(taskId))),
        )
      } catch {
        // A corrupt or migrating document should not hide the others.
      }
    }
    tasks.sort((left, right) => {
      const leftOrder = left.order ?? Number.MAX_SAFE_INTEGER
      const rightOrder = right.order ?? Number.MAX_SAFE_INTEGER
      if (leftOrder !== rightOrder) return leftOrder - rightOrder
      return 0
    })
    return tasks
  }

  /** Persist the manual order of tasks. */
  async reorderTasks(taskIds: readonly string[]): Promise<TaskView[]> {
    const seen = new Set<string>()
    for (const taskId of taskIds) {
      if (seen.has(taskId)) {
        throw new WorkflowServiceError(
          'invalid-task-order',
          `duplicate task id "${taskId}"`,
        )
      }
      seen.add(taskId)
    }
    for (const taskId of taskIds) await this.load(taskId)
    for (let index = 0; index < taskIds.length; index += 1) {
      const taskId = taskIds[index]!
      await this.runExclusive(taskId, async () => {
        const record = await this.load(taskId)
        record.task.order = index
        await this.save(taskId, record)
      })
    }
    return this.listTasks()
  }

  /** Create a task with one empty workflow. */
  async createTask(input: CreateTaskInput): Promise<TaskView> {
    const taskId = input.id ?? this.idFactory()
    this.requireTaskId(taskId)
    return this.runExclusive(taskId, async () => {
      if ((await this.store.read(taskId)) !== undefined) {
        throw new WorkflowServiceError(
          'task-exists',
          `task "${taskId}" already exists`,
        )
      }
      if (
        input.partitionId !== undefined &&
        input.partitionId !== DEFAULT_PARTITION.id &&
        !(await this.partitions.list()).some(
          (partition) => partition.id === input.partitionId,
        )
      ) {
        throw new WorkflowServiceError(
          'partition-not-found',
          `partition "${input.partitionId}" does not exist`,
        )
      }

      const workflowId = this.idFactory()
      const workflow: Workflow = {
        id: workflowId,
        name: input.workflowName ?? '主流程',
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        nodes: {},
        connections: {},
      }
      if (this.autoStartNode && this.capabilities.get('flow.start') != null) {
        const start = this.createNode('flow.start')
        workflow.nodes[start.id] = start
      }
      const task: Task = {
        id: taskId,
        name: input.name,
        ...(input.title !== undefined && input.title.trim().length > 0
          ? { title: input.title.trim() }
          : {}),
        schemaVersion: TASK_SCHEMA_VERSION,
        workflows: [workflow],
        activeWorkflowId: workflowId,
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.partitionId !== undefined
          ? { partitionId: input.partitionId }
          : {}),
      }

      let parsed: Task
      try {
        parsed = taskSchema.parse(task)
      } catch (error) {
        throw new WorkflowServiceError(
          'invalid-task',
          `invalid task: ${String(error)}`,
        )
      }

      const record = {
        task: parsed,
        workflowRevisions: { [workflowId]: 0 },
      }
      await this.save(taskId, record)
      this.events.publish({
        type: 'task.created',
        taskId,
        workflowId,
        payload: { name: parsed.name },
      })
      return this.taskView(record)
    })
  }

  /** Read a task view. */
  async getTask(taskId: string): Promise<TaskView> {
    return this.withRunSummary(this.taskView(await this.load(taskId)))
  }

  /** Read the effective global run state for one task. */
  async getTaskRunState(taskId: string): Promise<TaskRunState | undefined> {
    await this.getTask(taskId)
    const state = await this.taskRunStates.read(taskId)
    if (state === undefined) return undefined
    const effective = new TaskRunStateAggregate(state)
    effective.recomputeSummary()
    return structuredClone(effective.data)
  }

  /**
   * Resolve the task output parameter result from the latest root run's
   * completed flow.output node. Mirrors the editor task output dialog.
   */
  async getTaskOutput(taskId: string): Promise<TaskOutputResult> {
    const view = await this.getTask(taskId)
    const outputParams = view.outputParams ?? []
    const outputParamNames = outputParams
      .map((param) => param.name)
      .filter((name) => name.length > 0)
    const base = {
      taskId: view.id,
      taskName: view.name,
      outputParams: outputParamNames,
    }
    if (view.lastRunId == null) {
      return { ...base, found: false, output: null }
    }
    const runId = view.lastRunId
    let run: RunRecord
    try {
      run = await this.getRun(runId)
    } catch {
      return { ...base, runId, found: false, output: null }
    }
    const runBase = {
      ...base,
      runId,
      workflowId: run.workflowId,
      status: run.status,
      ...(run.error !== undefined ? { error: run.error } : {}),
    }
    if (outputParamNames.length === 0) {
      return { ...runBase, found: false, output: null }
    }
    const record = await this.load(taskId)
    const workflow = record.task.workflows.find(
      (item) => item.id === run.workflowId,
    )
    if (workflow === undefined) {
      return { ...runBase, found: false, output: null }
    }
    let selected: Record<string, unknown> | undefined
    let selectedTime = ''
    for (const node of Object.values(workflow.nodes)) {
      if (node.typeKey !== 'flow.output') continue
      const state = run.nodeStates[node.id]
      if (state?.status !== 'completed') continue
      const output = state.output
      if (
        output == null ||
        typeof output !== 'object' ||
        Array.isArray(output)
      ) {
        continue
      }
      const finishedAt = state.finishedAt ?? ''
      if (selected === undefined || finishedAt >= selectedTime) {
        selected = output as Record<string, unknown>
        selectedTime = finishedAt
      }
    }
    if (selected === undefined) {
      return { ...runBase, found: false, output: null }
    }
    const output: Record<string, unknown> = {}
    for (const param of outputParams) {
      if (param.name.length === 0) continue
      output[param.name] = selected[param.name]
    }
    return { ...runBase, found: true, output }
  }

  /** Export a task document as portable JSON. */
  async exportTask(taskId: string): Promise<TaskExport> {
    const record = await this.load(taskId)
    const resources = await collectTaskExportResources(
      record.task,
      this.webApis,
      this.mcp,
      this.components,
    )
    return {
      format: 'datamarten-task',
      version: 1,
      exportedAt: new Date().toISOString(),
      task: structuredClone(record.task),
      workflowRevisions: structuredClone(record.workflowRevisions),
      ...(resources !== undefined ? { resources } : {}),
    }
  }

  /** Describe what importing a document would produce. */
  async previewImport(document: unknown): Promise<ImportPreview> {
    if (
      typeof document === 'object' &&
      document !== null &&
      (document as { format?: unknown }).format === 'datamarten-task'
    ) {
      const rawTask = (document as { task?: unknown }).task
      if (typeof rawTask !== 'object' || rawTask === null) {
        throw new WorkflowServiceError(
          'invalid-task-import',
          'document is not a datamarten-task v1 export',
        )
      }
      const task = rawTask as {
        name?: unknown
        workflows?: unknown
      }
      const workflows = Array.isArray(task.workflows)
        ? (task.workflows as Array<{ nodes?: Record<string, unknown> }>)
        : []
      const nodeCount = workflows.reduce(
        (total, workflow) =>
          total + (workflow.nodes != null
            ? Object.keys(workflow.nodes).length
            : 0),
        0,
      )
      return {
        kind: 'datamarten',
        taskName:
          typeof task.name === 'string' && task.name.length > 0
            ? task.name
            : '导入任务',
        workflowCount: workflows.length,
        nodeCount,
        skippedNodes: [],
        warnings: [],
      }
    }
    try {
      const report = convertLegacyTaskReport(document, {
        nodeType: (typeKey) => this.capabilities.get(typeKey),
      })
      return {
        kind: 'legacy',
        taskName: report.sourceName,
        workflowCount: report.workflowCount,
        nodeCount: report.nodeCount,
        skippedNodes: report.skippedNodes.map((node) => ({
          workflowName: node.workflowName,
          nodeName: node.nodeName,
          typeKey: node.typeKey,
        })),
        warnings: report.warnings,
      }
    } catch {
      throw new WorkflowServiceError(
        'invalid-task-import',
        'document is neither a DataMarten export nor a dataC task',
      )
    }
  }

  private resolveImportDocument(raw: unknown): {
    document: TaskExport
    legacyIssues?: TaskImportIssue[]
    legacyReport?: LegacyConversionReport
  } {
    let resolved = raw
    let legacyIssues: TaskImportIssue[] | undefined
    let legacyReport: LegacyConversionReport | undefined
    if (
      typeof resolved !== 'object' ||
      resolved === null ||
      (resolved as { format?: unknown }).format !== 'datamarten-task'
    ) {
      try {
        const report = convertLegacyTaskReport(resolved, {
          nodeType: (typeKey) => this.capabilities.get(typeKey),
        })
        resolved = report.document
        legacyReport = report
        if (report.skippedNodes.length > 0) {
          legacyIssues = report.skippedNodes.map((node) => ({
            workflowId: node.workflowId,
            workflowName: node.workflowName,
            nodeName: node.nodeName,
            typeKey: node.typeKey,
            ...(node.details !== undefined ? { details: node.details } : {}),
          }))
        }
      } catch {
        throw new WorkflowServiceError(
          'invalid-task-import',
          'document is neither a DataMarten export nor a dataC task',
        )
      }
    }
    if (
      (resolved as { version?: unknown }).version !== 1 ||
      typeof (resolved as { task?: unknown }).task !== 'object'
    ) {
      throw new WorkflowServiceError(
        'invalid-task-import',
        'document is not a datamarten-task v1 export',
      )
    }
    return {
      document: resolved as TaskExport,
      ...(legacyIssues !== undefined ? { legacyIssues } : {}),
      ...(legacyReport !== undefined ? { legacyReport } : {}),
    }
  }

  /** Import a portable task document under a fresh id. */
  async importTask(input: ImportTaskInput): Promise<TaskView> {
    const resolved = this.resolveImportDocument(input.document)
    const document = resolved.document
    const legacyIssues = resolved.legacyIssues
    const legacyReport = resolved.legacyReport
    const task = structuredClone(document.task)
    migrateTaskBrowserDefaults(task)
    if (legacyIssues !== undefined) task.importIssues = legacyIssues
    if (legacyReport !== undefined) {
      task.importReport = {
        importedAt: new Date().toISOString(),
        sourceName: legacyReport.sourceName,
        workflowCount: legacyReport.workflowCount,
        nodeCount: legacyReport.nodeCount,
        warnings: [...legacyReport.warnings],
        skippedNodes: legacyReport.skippedNodes.map((node) => ({
          workflowId: node.workflowId,
          workflowName: node.workflowName,
          nodeName: node.nodeName,
          typeKey: node.typeKey,
          ...(node.details !== undefined ? { details: node.details } : {}),
        })),
        ...(legacyReport.tableDefinitions.length > 0
          ? { tableDefinitions: legacyReport.tableDefinitions }
          : {}),
      }
    }
    const newId = input.id ?? this.idFactory()
    this.requireTaskId(newId)
    if ((await this.store.read(newId)) !== undefined) {
      throw new WorkflowServiceError(
        'task-exists',
        `task "${newId}" already exists`,
      )
    }
    task.id = newId
    const name = input.name?.trim()
    if (name !== undefined && name.length > 0) task.name = name
    else task.name = `${task.name} 导入`
    delete task.partitionId
    if (
      input.partitionId !== undefined &&
      input.partitionId !== '' &&
      input.partitionId !== 'default'
    ) {
      const partitions = await this.partitions.list()
      if (!partitions.some((partition) => partition.id === input.partitionId)) {
        throw new WorkflowServiceError(
          'partition-not-found',
          `partition "${input.partitionId}" does not exist`,
        )
      }
      task.partitionId = input.partitionId
    }
    taskSchema.parse(task)
    if (document.resources !== undefined) {
      try {
        await importTaskExportResources(
          task,
          document.resources,
          this.webApis,
          this.mcp,
          this.components,
          this.idFactory,
          { mode: input.resourceMode ?? 'merge' },
        )
      } catch (error) {
        throw new WorkflowServiceError(
          'invalid-task-import',
          `could not import task resources: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
      }
    }
    delete task.order
    const upgradedImport = this.upgradeTaskInPlace(task)
    for (const workflow of task.workflows) {
      normalizeFixedOutputsInWorkflow(workflow, this.capabilities)
    }
    this.migrationIssues.set(newId, upgradedImport.issues)
    const parsedTask = taskSchema.parse(task)
    const workflowRevisions: Record<string, number> = {}
    for (const workflow of parsedTask.workflows) {
      const revision = document.workflowRevisions?.[workflow.id]
      workflowRevisions[workflow.id] =
        typeof revision === 'number' && Number.isInteger(revision) && revision >= 0
          ? revision
          : 0
    }
    await this.save(newId, {
      task: parsedTask,
      workflowRevisions,
    })
    return this.withRunSummary(
      this.taskView({ task: parsedTask, workflowRevisions }),
    )
  }

  /** Compare an existing imported task with a new import document. */
  async previewReplaceImportedTask(
    taskId: string,
    document: unknown,
  ): Promise<ImportReplacePreview> {
    const resolved = this.resolveImportDocument(document)
    const record = await this.load(taskId)
    const current = record.task
    const incoming = resolved.document.task
    const currentWorkflows = new Map(
      current.workflows.map((workflow) => [workflow.id, workflow]),
    )
    const incomingWorkflows = new Map(
      incoming.workflows.map((workflow) => [workflow.id, workflow]),
    )
    const workflowIds = [
      ...new Set([...currentWorkflows.keys(), ...incomingWorkflows.keys()]),
    ]
    const workflows: ImportReplaceWorkflow[] = []
    for (const workflowId of workflowIds) {
      const before = currentWorkflows.get(workflowId)
      const after = incomingWorkflows.get(workflowId)
      if (before == null) {
        workflows.push({
          id: workflowId,
          ...(after?.name !== undefined ? { incomingName: after.name } : {}),
          status: 'added',
          addedNodes: Object.values(after?.nodes ?? {}).map(toReplaceNode),
          removedNodes: [],
          changedNodes: [],
          unchangedNodes: 0,
          addedConnections: Object.values(after?.connections ?? {}).map(
            toReplaceConnection,
          ),
          removedConnections: [],
          changedConnections: [],
          unchangedConnections: 0,
        })
        continue
      }
      if (after == null) {
        workflows.push({
          id: workflowId,
          currentName: before.name,
          status: 'removed',
          addedNodes: [],
          removedNodes: Object.values(before.nodes).map(toReplaceNode),
          changedNodes: [],
          unchangedNodes: 0,
          addedConnections: [],
          removedConnections: Object.values(before.connections).map(
            toReplaceConnection,
          ),
          changedConnections: [],
          unchangedConnections: 0,
        })
        continue
      }
      const addedNodes: ImportReplaceNode[] = []
      const removedNodes: ImportReplaceNode[] = []
      const changedNodes: ImportReplaceNode[] = []
      let unchangedNodes = 0
      for (const nodeId of new Set([
        ...Object.keys(before.nodes),
        ...Object.keys(after.nodes),
      ])) {
        const oldNode = before.nodes[nodeId]
        const newNode = after.nodes[nodeId]
        if (oldNode == null && newNode != null) {
          addedNodes.push(toReplaceNode(newNode))
        } else if (oldNode != null && newNode == null) {
          removedNodes.push(toReplaceNode(oldNode))
        } else if (oldNode != null && newNode != null) {
          if (nodeSignature(oldNode) === nodeSignature(newNode)) {
            unchangedNodes += 1
          } else {
            changedNodes.push(toReplaceNode(newNode))
          }
        }
      }
      const addedConnections: ImportReplaceConnection[] = []
      const removedConnections: ImportReplaceConnection[] = []
      const changedConnections: ImportReplaceConnection[] = []
      let unchangedConnections = 0
      for (const connectionId of new Set([
        ...Object.keys(before.connections),
        ...Object.keys(after.connections),
      ])) {
        const oldConnection = before.connections[connectionId]
        const newConnection = after.connections[connectionId]
        if (oldConnection == null && newConnection != null) {
          addedConnections.push(toReplaceConnection(newConnection))
        } else if (oldConnection != null && newConnection == null) {
          removedConnections.push(toReplaceConnection(oldConnection))
        } else if (oldConnection != null && newConnection != null) {
          if (
            JSON.stringify(oldConnection) === JSON.stringify(newConnection)
          ) {
            unchangedConnections += 1
          } else {
            changedConnections.push(toReplaceConnection(newConnection))
          }
        }
      }
      const changed =
        before.name !== after.name ||
        addedNodes.length > 0 ||
        removedNodes.length > 0 ||
        changedNodes.length > 0 ||
        addedConnections.length > 0 ||
        removedConnections.length > 0 ||
        changedConnections.length > 0
      workflows.push({
        id: workflowId,
        currentName: before.name,
        incomingName: after.name,
        status: changed ? 'changed' : 'unchanged',
        addedNodes,
        removedNodes,
        changedNodes,
        unchangedNodes,
        addedConnections,
        removedConnections,
        changedConnections,
        unchangedConnections,
      })
    }
    return {
      kind:
        (document as { format?: unknown } | null)?.format === 'datamarten-task'
          ? 'datamarten'
          : 'legacy',
      sourceName:
        resolved.legacyReport?.sourceName ??
        incoming.name,
      currentWorkflowCount: current.workflows.length,
      currentNodeCount: current.workflows.reduce(
        (total, workflow) => total + Object.keys(workflow.nodes).length,
        0,
      ),
      incomingWorkflowCount: incoming.workflows.length,
      incomingNodeCount: incoming.workflows.reduce(
        (total, workflow) => total + Object.keys(workflow.nodes).length,
        0,
      ),
      workflows,
    }
  }

  /** Replace an existing task's imported content, keeping its identity. */
  async replaceImportedTask(
    taskId: string,
    input: {
      document: unknown
      name?: string
      resourceMode?: 'merge' | 'sync'
      workflowIds?: string[]
      nodeSelections?: Array<{ workflowId: string; nodeIds: string[] }>
      connectionSelections?: Array<{
        workflowId: string
        connectionIds: string[]
      }>
    },
  ): Promise<TaskView> {
    const resolved = this.resolveImportDocument(input.document)
    const incoming = structuredClone(resolved.document.task)
    return this.runExclusive(taskId, async () => {
      if (resolved.document.resources !== undefined) {
        try {
          await importTaskExportResources(
            incoming,
            resolved.document.resources,
            this.webApis,
            this.mcp,
            this.components,
            this.idFactory,
            { mode: input.resourceMode ?? 'merge' },
          )
        } catch (error) {
          throw new WorkflowServiceError(
            'invalid-task-import',
            `could not import task resources: ${
              error instanceof Error ? error.message : String(error)
            }`,
          )
        }
      }
      const record = await this.load(taskId)
      if (
        input.workflowIds !== undefined ||
        input.nodeSelections !== undefined ||
        input.connectionSelections !== undefined
      ) {
        const selectedWorkflows = new Set(input.workflowIds ?? [])
        const incomingWorkflows = new Map(
          incoming.workflows.map((workflow) => [workflow.id, workflow]),
        )
        const workflows = record.task.workflows
          .filter((workflow) => !selectedWorkflows.has(workflow.id))
          .concat(
            [...selectedWorkflows]
              .map((workflowId) => incomingWorkflows.get(workflowId))
              .filter(
                (workflow): workflow is Workflow => workflow !== undefined,
              )
              .map((workflow) => structuredClone(workflow)),
          )
        const workflowRevisions = { ...record.workflowRevisions }
        for (const workflowId of selectedWorkflows) {
          if (incomingWorkflows.has(workflowId)) {
            workflowRevisions[workflowId] = 0
          } else {
            delete workflowRevisions[workflowId]
          }
        }
        for (const selection of input.nodeSelections ?? []) {
          if (selectedWorkflows.has(selection.workflowId)) continue
          const index = workflows.findIndex(
            (workflow) => workflow.id === selection.workflowId,
          )
          const incomingWorkflow = incomingWorkflows.get(selection.workflowId)
          if (index < 0 || incomingWorkflow === undefined) continue
          const currentWorkflow = workflows[index]!
          const selectedNodes = new Set(selection.nodeIds)
          const nodes = structuredClone(currentWorkflow.nodes)
          for (const nodeId of selectedNodes) {
            const nextNode = incomingWorkflow.nodes[nodeId]
            if (nextNode !== undefined) {
              nodes[nodeId] = structuredClone(nextNode)
            } else {
              delete nodes[nodeId]
            }
          }
          const connections = structuredClone(currentWorkflow.connections)
          for (const connection of Object.values(connections)) {
            if (
              selectedNodes.has(connection.sourceId) ||
              selectedNodes.has(connection.targetId)
            ) {
              delete connections[connection.id]
            }
          }
          for (const connection of Object.values(
            incomingWorkflow.connections,
          )) {
            if (
              nodes[connection.sourceId] !== undefined &&
              nodes[connection.targetId] !== undefined &&
              (selectedNodes.has(connection.sourceId) ||
                selectedNodes.has(connection.targetId))
            ) {
              connections[connection.id] = structuredClone(connection)
            }
          }
          workflows[index] = {
            ...currentWorkflow,
            nodes,
            connections,
          }
          workflowRevisions[selection.workflowId] = 0
        }
        for (const selection of input.connectionSelections ?? []) {
          if (selectedWorkflows.has(selection.workflowId)) continue
          const index = workflows.findIndex(
            (workflow) => workflow.id === selection.workflowId,
          )
          const incomingWorkflow = incomingWorkflows.get(selection.workflowId)
          if (index < 0 || incomingWorkflow === undefined) continue
          const currentWorkflow = workflows[index]!
          const connections = structuredClone(currentWorkflow.connections)
          for (const connectionId of selection.connectionIds) {
            const nextConnection =
              incomingWorkflow.connections[connectionId]
            if (
              nextConnection !== undefined &&
              currentWorkflow.nodes[nextConnection.sourceId] !== undefined &&
              currentWorkflow.nodes[nextConnection.targetId] !== undefined
            ) {
              connections[connectionId] = structuredClone(nextConnection)
            } else {
              delete connections[connectionId]
            }
          }
          workflows[index] = { ...currentWorkflow, connections }
          workflowRevisions[selection.workflowId] = 0
        }
        let activeWorkflowId = record.task.activeWorkflowId
        if (
          activeWorkflowId == null ||
          !workflows.some((workflow) => workflow.id === activeWorkflowId)
        ) {
          activeWorkflowId = workflows[0]?.id
        }
        const nextTask = {
          ...record.task,
          ...(input.name !== undefined && input.name.trim().length > 0
            ? { name: input.name.trim() }
            : {}),
          workflows,
          importBackups: nextImportBackups(record.task, record),
          ...(activeWorkflowId !== undefined ? { activeWorkflowId } : {}),
        }
        delete nextTask.importBackup
        if (activeWorkflowId === undefined) delete nextTask.activeWorkflowId
        const parsed = taskSchema.parse(nextTask)
        await this.save(taskId, {
          task: parsed,
          workflowRevisions,
        })
        return this.withRunSummary(
          this.taskView({ task: parsed, workflowRevisions }),
        )
      }
      incoming.id = taskId
      migrateTaskBrowserDefaults(incoming)
      const upgradedIncoming = this.upgradeTaskInPlace(incoming)
      this.migrationIssues.set(taskId, upgradedIncoming.issues)
      if (input.name !== undefined && input.name.trim().length > 0) {
        incoming.name = input.name.trim()
      }
      if (record.task.partitionId !== undefined) {
        incoming.partitionId = record.task.partitionId
      } else {
        delete incoming.partitionId
      }
      if (record.task.order !== undefined) {
        incoming.order = record.task.order
      } else {
        delete incoming.order
      }
      if (
        resolved.legacyIssues !== undefined &&
        resolved.legacyIssues.length > 0
      ) {
        incoming.importIssues = resolved.legacyIssues
      }
      if (resolved.legacyReport !== undefined) {
        const report = resolved.legacyReport
        incoming.importReport = {
          importedAt: new Date().toISOString(),
          sourceName: report.sourceName,
          workflowCount: report.workflowCount,
          nodeCount: report.nodeCount,
          warnings: [...report.warnings],
          skippedNodes: report.skippedNodes.map((node) => ({
            workflowId: node.workflowId,
            workflowName: node.workflowName,
            nodeName: node.nodeName,
            typeKey: node.typeKey,
            ...(node.details !== undefined ? { details: node.details } : {}),
          })),
          ...(report.tableDefinitions.length > 0
            ? { tableDefinitions: report.tableDefinitions }
            : {}),
        }
      }
      incoming.importBackups = nextImportBackups(record.task, record)
      delete incoming.importBackup
      const parsedTask = taskSchema.parse(incoming)
      const workflowRevisions: Record<string, number> = {}
      for (const workflow of parsedTask.workflows) {
        workflowRevisions[workflow.id] = 0
      }
      const next = { task: parsedTask, workflowRevisions }
      await this.save(taskId, next)
      return this.withRunSummary(this.taskView(next))
    })
  }

  /** Restore the task document saved before the last import update. */
  async inspectImportedTaskUndo(
    taskId: string,
    index?: number,
  ): Promise<ImportUndoImpact> {
    const record = await this.load(taskId)
    const backups = [...(record.task.importBackups ?? [])]
    const legacyBackup = record.task.importBackup
    let backup: (typeof backups)[number] | undefined
    if (index === undefined) {
      backup = backups[backups.length - 1] ?? legacyBackup
    } else if (backups.length > 0) {
      backup = backups[index]
    } else if (index === 0) {
      backup = legacyBackup
    }
    if (backup === undefined) {
      throw new WorkflowServiceError(
        'import-backup-not-found',
        'there is no import update to undo',
      )
    }
    const snapshot = parseTaskDocumentRecord(backup.document)
    migrateTaskVariablesToInputParams(snapshot.task)
    const snapshotWorkflows = new Map(
      snapshot.task.workflows.map((workflow) => [workflow.id, workflow]),
    )
    const changedWorkflows = record.task.workflows
      .filter((workflow) => {
        const previous = snapshotWorkflows.get(workflow.id)
        if (previous === undefined) return true
        return (
          (record.workflowRevisions[workflow.id] ?? 0) !==
          (snapshot.workflowRevisions[workflow.id] ?? 0)
        )
      })
      .map((workflow) => workflow.name)
    const taskMetadataChanged =
      record.task.name !== snapshot.task.name ||
      record.task.description !== snapshot.task.description ||
      record.task.partitionId !== snapshot.task.partitionId ||
      record.task.order !== snapshot.task.order ||
      JSON.stringify(record.task.inputParams ?? []) !==
        JSON.stringify(snapshot.task.inputParams ?? [])
    return {
      backupAt: backup.createdAt,
      changedWorkflows,
      taskMetadataChanged,
    }
  }

  async undoImportedTaskUpdate(
    taskId: string,
    index?: number,
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const backups = [...(record.task.importBackups ?? [])]
      const legacyBackup = record.task.importBackup
      let backup: (typeof backups)[number] | undefined
      let remaining: typeof backups
      if (index === undefined) {
        backup = backups.pop() ?? legacyBackup
        remaining = backups
      } else if (backups.length > 0) {
        if (index < 0 || index >= backups.length) {
          throw new WorkflowServiceError(
            'import-backup-not-found',
            `import backup ${index} does not exist`,
          )
        }
        backup = backups[index]
        remaining = backups.slice(0, index)
      } else if (index === 0) {
        backup = legacyBackup
        remaining = []
      } else {
        backup = undefined
        remaining = []
      }
      if (backup === undefined) {
        throw new WorkflowServiceError(
          'import-backup-not-found',
          'there is no import update to undo',
        )
      }
      const restored = parseTaskDocumentRecord(backup.document)
      restored.task.id = taskId
      delete restored.task.importBackup
      if (remaining.length > 0) {
        restored.task.importBackups = remaining
      } else {
        delete restored.task.importBackups
      }
      this.upgradeTaskInPlace(restored.task)
      const parsed = taskSchema.parse(restored.task)
      const next = {
        task: parsed,
        workflowRevisions: restored.workflowRevisions,
      }
      await this.save(taskId, next)
      return this.withRunSummary(this.taskView(next))
    })
  }

  /** Resolve one legacy import issue: create a placeholder node or dismiss it. */
  async resolveImportIssue(
    taskId: string,
    index: number,
    input: {
      action: 'placeholder' | 'dismiss'
      typeKey?: string
      script?: string
    },
  ): Promise<ResolveImportIssueResult> {
    let createdNodeId: string | undefined
    const record = await this.load(taskId)
    const issue = record.task.importIssues?.[index]
    if (issue === undefined) {
      throw new WorkflowServiceError(
        'import-issue-not-found',
        `import issue ${index} does not exist`,
      )
    }
    record.task.issueBackups = nextIssueBackups(
      record.task,
      record,
      input.action === 'placeholder'
        ? `创建占位: ${issue.nodeName}`
        : `标记已处理: ${issue.nodeName}`,
    )
    await this.save(taskId, record)
    if (input.action === 'placeholder') {
      const workflow =
        record.task.workflows.find(
          (item) =>
            issue.workflowId !== undefined && item.id === issue.workflowId,
        ) ??
        record.task.workflows.find((item) => item.name === issue.workflowName)
      if (workflow === undefined) {
        throw new WorkflowServiceError(
          'workflow-not-found',
          `workflow "${issue.workflowName}" does not exist`,
        )
      }
      const resolvedTypeKey = input.typeKey ?? 'script.run'
      const node = this.createNode(resolvedTypeKey)
      node.name = `待修复: ${issue.nodeName}`
      if (resolvedTypeKey === 'script.run' && issue.details !== undefined) {
        const script = node.input.children.find(
          (child) => child.name === 'script',
        )
        if (script !== undefined) {
          script.value = input.script ?? legacyScriptStub(issue.details)
        }
      }
      createdNodeId = node.id
      await this.applyWorkflow(
        taskId,
        workflow.id,
        record.workflowRevisions[workflow.id] ?? 0,
        [{ op: 'add_node', node }],
      )
    } else if (input.action !== 'dismiss') {
      throw new WorkflowServiceError(
        'invalid-import-action',
        `unsupported import issue action "${input.action}"`,
      )
    }
    return this.runExclusive(taskId, async () => {
      const latest = await this.load(taskId)
      latest.task.importIssues = (latest.task.importIssues ?? []).filter(
        (_, itemIndex) => itemIndex !== index,
      )
      if (latest.task.importIssues.length === 0) {
        delete latest.task.importIssues
      }
      await this.save(taskId, latest)
      return {
        task: await this.withRunSummary(this.taskView(latest)),
        ...(createdNodeId !== undefined ? { nodeId: createdNodeId } : {}),
      }
    })
  }

  /** Create placeholder nodes for every resolvable import issue. */
  async createPlaceholdersForIssues(
    taskId: string,
    input: { typeKey?: string; indexes?: number[] },
  ): Promise<TaskView> {
    const record = await this.load(taskId)
    const issues = [...(record.task.importIssues ?? [])]
    if (issues.length === 0) {
      return this.withRunSummary(this.taskView(record))
    }
    const typeKey = input.typeKey ?? 'script.run'
    const selectedIndexes =
      input.indexes === undefined ? undefined : new Set(input.indexes)
    const selectedCount =
      input.indexes === undefined ? issues.length : input.indexes.length
    record.task.issueBackups = nextIssueBackups(
      record.task,
      record,
      input.indexes === undefined
        ? `全部创建占位（${selectedCount}）`
        : `筛选创建占位（${selectedCount}）`,
    )
    await this.save(taskId, record)
    this.createNode(typeKey)
    const pendingIndexes = new Set<number>()
    for (let index = 0; index < issues.length; index += 1) {
      const issue = issues[index]!
      if (selectedIndexes !== undefined && !selectedIndexes.has(index)) {
        pendingIndexes.add(index)
        continue
      }
      const fresh = await this.load(taskId)
      const workflow =
        fresh.task.workflows.find(
          (item) =>
            issue.workflowId !== undefined && item.id === issue.workflowId,
        ) ??
        fresh.task.workflows.find((item) => item.name === issue.workflowName)
      if (workflow === undefined) {
        pendingIndexes.add(index)
        continue
      }
      const node = this.createNode(typeKey)
      node.name = `待修复: ${issue.nodeName}`
      if (typeKey === 'script.run' && issue.details !== undefined) {
        const script = node.input.children.find(
          (child) => child.name === 'script',
        )
        if (script !== undefined) {
          script.value = legacyScriptStub(issue.details)
        }
      }
      await this.applyWorkflow(
        taskId,
        workflow.id,
        fresh.workflowRevisions[workflow.id] ?? 0,
        [{ op: 'add_node', node }],
      )
    }
    return this.runExclusive(taskId, async () => {
      const latest = await this.load(taskId)
      const remaining = issues.filter((_, index) =>
        pendingIndexes.has(index),
      )
      if (remaining.length === 0) {
        delete latest.task.importIssues
      } else {
        latest.task.importIssues = remaining
      }
      await this.save(taskId, latest)
      return this.withRunSummary(this.taskView(latest))
    })
  }

  /** Dismiss legacy import issues (all, or selected indexes). */
  async clearImportIssues(
    taskId: string,
    indexes?: number[],
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const issues = record.task.importIssues ?? []
      if (issues.length > 0) {
        record.task.issueBackups = nextIssueBackups(
          record.task,
          record,
          indexes === undefined
            ? `全部标记已处理（${issues.length}）`
            : `筛选标记已处理（${indexes.length}）`,
        )
      }
      if (indexes === undefined) {
        delete record.task.importIssues
      } else {
        const selected = new Set(indexes)
        const remaining = (record.task.importIssues ?? []).filter(
          (_, index) => !selected.has(index),
        )
        if (remaining.length === 0) {
          delete record.task.importIssues
        } else {
          record.task.importIssues = remaining
        }
      }
      await this.save(taskId, record)
      return this.withRunSummary(this.taskView(record))
    })
  }

  /** Undo the latest import-issue operation (placeholder/dismiss/bulk). */
  async undoImportIssue(
    taskId: string,
    index?: number,
    count?: number,
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const backups = [...(record.task.issueBackups ?? [])]
      if (backups.length === 0) {
        throw new WorkflowServiceError(
          'import-issue-backup-not-found',
          'there is no import issue operation to undo',
        )
      }
      let backup: (typeof backups)[number] | undefined
      let remaining: typeof backups
      if (count !== undefined) {
        if (!Number.isInteger(count) || count < 1) {
          throw new WorkflowServiceError(
            'invalid-import-action',
            'undo count must be a positive integer',
          )
        }
        const steps = Math.min(count, backups.length)
        const target = backups.length - steps
        backup = backups[target]
        remaining = backups.slice(0, target)
      } else if (index === undefined) {
        backup = backups[backups.length - 1]
        remaining = backups.slice(0, -1)
      } else {
        if (index < 0 || index >= backups.length) {
          throw new WorkflowServiceError(
            'import-issue-backup-not-found',
            `import issue backup ${index} does not exist`,
          )
        }
        backup = backups[index]
        remaining = backups.slice(0, index)
      }
      if (backup === undefined) {
        throw new WorkflowServiceError(
          'import-issue-backup-not-found',
          'there is no import issue operation to undo',
        )
      }
      const restored = parseTaskDocumentRecord(backup.document)
      const task = structuredClone(record.task)
      task.workflows = restored.task.workflows
      task.activeWorkflowId = restored.task.activeWorkflowId
      if (restored.task.importIssues !== undefined) {
        task.importIssues = restored.task.importIssues
      } else {
        delete task.importIssues
      }
      if (remaining.length > 0) {
        task.issueBackups = remaining
      } else {
        delete task.issueBackups
      }
      const parsed = taskSchema.parse(task)
      const next = {
        task: parsed,
        workflowRevisions: { ...restored.workflowRevisions },
      }
      await this.save(taskId, next)
      return this.withRunSummary(this.taskView(next))
    })
  }

  /** Update task name/description. */
  async updateTask(
    taskId: string,
    input: {
      name?: string
      title?: string | null
      description?: string | null
      inputParams?: ParamNode[]
      outputParams?: ParamNode[]
    },
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      if (input.name !== undefined) {
        const name = input.name.trim()
        if (name.length === 0) {
          throw new WorkflowServiceError(
            'invalid-task-name',
            'task name must not be empty',
          )
        }
        record.task.name = name
      }
      if (input.title !== undefined) {
        if (input.title === null || input.title.trim().length === 0) {
          delete record.task.title
        } else {
          record.task.title = input.title.trim()
        }
      }
      if (input.description !== undefined) {
        if (input.description === null || input.description.trim().length === 0) {
          delete record.task.description
        } else {
          record.task.description = input.description.trim()
        }
      }
      if (input.inputParams !== undefined) {
        const normalized = normalizeTaskInputParams(taskId, input.inputParams)
        if (normalized.length === 0) {
          delete record.task.inputParams
        } else {
          record.task.inputParams = normalized
        }
      }
      if (input.outputParams !== undefined) {
        if (input.outputParams.length === 0) {
          delete record.task.outputParams
        } else {
          record.task.outputParams = structuredClone(input.outputParams)
        }
        for (const workflow of record.task.workflows) {
          syncFlowOutputNodes(
            workflow,
            record.task.outputParams ?? [],
          )
        }
      }
      record.task = taskSchema.parse(record.task)
      await this.save(taskId, record)
      this.events.publish({ type: 'task.updated', taskId, payload: {} })
      return this.withRunSummary(this.taskView(record))
    })
  }

  /** Update task-wide Playwright browser defaults. */
  async updateBrowserSettings(
    taskId: string,
    settings: TaskBrowserSettings,
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      record.task.browserSettings = {
        showBrowserWindow: settings.showBrowserWindow,
        isolatedBrowser: settings.isolatedBrowser,
      }
      record.task = taskSchema.parse(record.task)
      await this.save(taskId, record)
      this.events.publish({
        type: 'task.browser.changed',
        taskId,
        payload: {},
      })
      return this.withRunSummary(this.taskView(record))
    })
  }

  /** Copy a task document with a fresh id, name, and workflow ids. */
  async duplicateTask(
    taskId: string,
    input: DuplicateTaskInput = {},
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const newId = input.id ?? this.idFactory()
      this.requireTaskId(newId)
      if ((await this.store.read(newId)) !== undefined) {
        throw new WorkflowServiceError(
          'task-exists',
          `task "${newId}" already exists`,
        )
      }
      const task = structuredClone(record.task)
      task.id = newId
      task.name = input.name?.trim() || `${record.task.name} 副本`
      if (task.title !== undefined) {
        task.title = `${task.title} 副本`
      }
      const activeOld = task.activeWorkflowId
      const workflowRevisions: Record<string, number> = {}
      task.workflows = task.workflows.map((workflow) => {
        const id = this.idFactory()
        workflowRevisions[id] = 0
        const cloned = { ...workflow, id }
        if (activeOld !== undefined && workflow.id === activeOld) {
          task.activeWorkflowId = id
        }
        return cloned
      })
      const parsed = taskSchema.parse(task)
      const view = this.taskView({ task: parsed, workflowRevisions })
      await this.save(newId, { task: parsed, workflowRevisions })
      return view
    })
  }

  /** Read a workflow as the AI/editor projection. */
  async getWorkflow(
    taskId: string,
    workflowId: string,
  ): Promise<WorkflowReadModel> {
    const record = await this.load(taskId)
    const workflow = findWorkflow(record.task, workflowId)
    return buildWorkflowReadModel(workflow, {
      revision: record.workflowRevisions[workflowId] ?? 0,
    })
  }

  /** Remember the workflow most recently opened for this task. */
  async setActiveWorkflow(
    taskId: string,
    workflowId: string,
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      findWorkflow(record.task, workflowId)
      if (record.task.activeWorkflowId === workflowId) {
        return this.withRunSummary(this.taskView(record))
      }
      record.task.activeWorkflowId = workflowId
      await this.save(taskId, record)
      this.events.publish({ type: 'task.updated', taskId, payload: {} })
      return this.withRunSummary(this.taskView(record))
    })
  }

  /** Dataset tables owned by one task. */
  async listTaskTables(taskId: string): Promise<TaskTableInfo[]> {
    await this.load(taskId)
    if (this.tables === undefined) {
      throw new WorkflowServiceError(
        'tables-not-configured',
        'dataset tables are not available in this deployment',
      )
    }
    return (await this.tables.open(taskId)).listTables()
  }

  /** One page of records from a task table. */
  async readTaskTableRecords(
    taskId: string,
    tableId: string,
    options: TaskTableQuery = {},
  ): Promise<TaskTableRecordPage> {
    await this.load(taskId)
    if (this.tables === undefined) {
      throw new WorkflowServiceError(
        'tables-not-configured',
        'dataset tables are not available in this deployment',
      )
    }
    return (await this.tables.open(taskId)).readRecords(tableId, options)
  }

  /** Create one task table; the id is generated from the display name. */
  async createTaskTable(
    taskId: string,
    name: string,
    fields: TaskTableInfo['fields'],
  ): Promise<TaskTableInfo> {
    const reader = await this.requireTables(taskId)
    const created = await reader.createNamedTable!(name, fields)
    const table = (await reader.listTables()).find(
      (item) => item.id === created.id,
    )
    if (table == null) throw new Error(`table "${name}" was not created`)
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId: table.id,
      payload: { operation: 'schema' },
    })
    return table
  }

  /** Rename a table's display name; node references keep using its id. */
  async renameTaskTableName(
    taskId: string,
    tableId: string,
    name: string,
  ): Promise<TaskTableInfo> {
    const reader = await this.requireTables(taskId)
    await reader.renameTableName!(tableId, name)
    const table = (await reader.listTables()).find((item) => item.id === tableId)
    if (table == null) throw new Error(`table "${tableId}" does not exist`)
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId,
      payload: { operation: 'schema' },
    })
    return table
  }

  /** Rename one task table id, keeping rows. */
  async renameTaskTable(
    taskId: string,
    tableId: string,
    newId: string,
    syncNodes: boolean = true,
  ): Promise<TaskTableInfo> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const reader = await this.requireTables(taskId)
      await reader.renameTable!(tableId, newId)
      if (syncNodes) {
        let changed = false
        for (const workflow of record.task.workflows) {
          let workflowChanged = false
          for (const node of Object.values(workflow.nodes)) {
            for (const child of node.input.children) {
              if (child.name === 'table' && child.value === tableId) {
                child.value = newId
                changed = true
                workflowChanged = true
              }
            }
          }
          if (workflowChanged) {
            record.workflowRevisions[workflow.id] =
              (record.workflowRevisions[workflow.id] ?? 0) + 1
          }
        }
        if (changed) await this.save(taskId, record)
      }
      const table = (await reader.listTables()).find((item) => item.id === newId)
      if (table == null) throw new Error(`table "${newId}" does not exist`)
      return table
    })
  }

  /** Delete one task table and all rows. */
  async deleteTaskTable(taskId: string, tableId: string): Promise<void> {
    const reader = await this.requireTables(taskId)
    await reader.deleteTable!(tableId)
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId,
      payload: { operation: 'delete' },
    })
  }

  /** Replace one task table's field schema. */
  async updateTaskTableFields(
    taskId: string,
    tableId: string,
    fields: TaskTableInfo['fields'],
  ): Promise<TaskTableInfo> {
    const reader = await this.requireTables(taskId)
    await reader.updateFields!(tableId, fields)
    const table = (await reader.listTables()).find((item) => item.id === tableId)
    if (table == null) throw new Error(`table "${tableId}" does not exist`)
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId,
      payload: { operation: 'schema' },
    })
    return table
  }

  /** Set or clear the table cursor. */
  async setTaskTableCursor(
    taskId: string,
    tableId: string,
    rowId: number | undefined,
  ): Promise<TaskTableInfo> {
    const reader = await this.requireTables(taskId)
    if (reader.setCursor == null) {
      throw new WorkflowServiceError(
        'tables-not-configured',
        'table cursors are not available in this deployment',
      )
    }
    await reader.setCursor(tableId, rowId)
    const table = (await reader.listTables()).find((item) => item.id === tableId)
    if (table == null) throw new Error(`table "${tableId}" does not exist`)
    return table
  }

  /** Clear every row in one task table. */
  async clearTaskTable(taskId: string, tableId: string): Promise<void> {
    const reader = await this.requireTables(taskId)
    await reader.clearRecords!(tableId)
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId,
      payload: { operation: 'clear' },
    })
  }

  /** Insert or upsert records in one task table. */
  async writeTaskTableRecords(
    taskId: string,
    tableId: string,
    rows: Array<Record<string, unknown>>,
    keyFields: string[] = [],
  ): Promise<number> {
    const reader = await this.requireTables(taskId)
    const written = await reader.writeRecords(tableId, rows, { keyFields })
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId,
      payload: { operation: 'write', affectedRows: written },
    })
    return written
  }

  /** Delete rows by primary key values. */
  async deleteTaskTableRecords(
    taskId: string,
    tableId: string,
    keys: Array<Record<string, unknown>>,
    keyFields: string[],
  ): Promise<number> {
    const reader = await this.requireTables(taskId)
    const deleted = await reader.deleteRecords!(tableId, keys, keyFields)
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId,
      payload: { operation: 'delete', affectedRows: deleted },
    })
    return deleted
  }

  /** Update one table row by its stable rowid. */
  async updateTaskTableRow(
    taskId: string,
    tableId: string,
    rowId: number,
    row: Record<string, unknown>,
  ): Promise<boolean> {
    const reader = await this.requireTables(taskId)
    if (reader.updateRow == null) {
      throw new WorkflowServiceError(
        'table-row-update-unsupported',
        'table row updates are not available in this deployment',
      )
    }
    const updated = await reader.updateRow(tableId, rowId, row)
    if (updated) {
      this.events.publish({
        type: 'table.changed',
        taskId,
        tableId,
        payload: { operation: 'write', affectedRows: 1 },
      })
    }
    return updated
  }

  /** Delete table rows by stable rowids. */
  async deleteTaskTableRows(
    taskId: string,
    tableId: string,
    rowIds: number[],
  ): Promise<number> {
    const reader = await this.requireTables(taskId)
    if (reader.deleteRowIds == null) {
      throw new WorkflowServiceError(
        'table-row-delete-unsupported',
        'table row deletion is not available in this deployment',
      )
    }
    const deleted = await reader.deleteRowIds(tableId, rowIds)
    this.events.publish({
      type: 'table.changed',
      taskId,
      tableId,
      payload: { operation: 'delete', affectedRows: deleted },
    })
    return deleted
  }

  private async requireTables(taskId: string): Promise<TaskTableReader> {
    await this.load(taskId)
    if (this.tables === undefined) {
      throw new WorkflowServiceError(
        'tables-not-configured',
        'dataset tables are not available in this deployment',
      )
    }
    return this.tables.open(taskId)
  }

  /** Restore table schemas and records from a cleanup backup. */
  async restoreTaskTables(
    taskId: string,
    tables: Array<{
      id: string
      name?: string
      fields: TaskTableInfo['fields']
      rows: Array<Record<string, unknown>>
      cursorRowId?: number
    }>,
  ): Promise<{ tables: Array<{ id: string; rows: number }> }> {
    await this.load(taskId)
    if (this.tables === undefined) {
      throw new WorkflowServiceError(
        'tables-not-configured',
        'dataset tables are not available in this deployment',
      )
    }
    const reader = await this.tables.open(taskId)
    const restored: Array<{ id: string; rows: number }> = []
    for (const table of tables) {
      if (reader.createTable != null) {
        await reader.createTable(table.id, table.fields, table.name)
      }
      const written = await reader.writeRecords(table.id, table.rows, {
        replace: true,
        fields: table.fields,
      })
      if (table.cursorRowId !== undefined && reader.setCursor != null) {
        await reader.setCursor(table.id, table.cursorRowId)
      }
      restored.push({ id: table.id, rows: written })
    }
    return { tables: restored }
  }

  /**
   * Sync task tables from a portable bundle.
   *
   * Without `overwriteRecords`, schemas are ensured while existing rows stay
   * untouched. With it, the task's tables are replaced by the bundle contents.
   */
  async syncTaskTables(
    taskId: string,
    tables: Array<{
      id: string
      name?: string
      fields: TaskTableInfo['fields']
      rows: Array<Record<string, unknown>>
      cursorRowId?: number
    }>,
    options: { overwriteRecords?: boolean } = {},
  ): Promise<{ tables: Array<{ id: string; rows: number }> }> {
    await this.load(taskId)
    if (this.tables === undefined) {
      throw new WorkflowServiceError(
        'tables-not-configured',
        'dataset tables are not available in this deployment',
      )
    }
    const reader = await this.tables.open(taskId)
    const overwrite = options.overwriteRecords === true
    const incomingIds = new Set(tables.map((table) => table.id))
    if (overwrite && reader.deleteTable != null) {
      for (const current of await reader.listTables()) {
        if (!incomingIds.has(current.id)) {
          await reader.deleteTable(current.id)
        }
      }
    }
    const synced: Array<{ id: string; rows: number }> = []
    for (const table of tables) {
      if (reader.createTable != null) {
        await reader.createTable(table.id, table.fields, table.name)
      } else if (reader.updateFields != null) {
        await reader.updateFields(table.id, table.fields)
      }
      if (!overwrite) {
        const current = (await reader.listTables()).find(
          (item) => item.id === table.id,
        )
        synced.push({ id: table.id, rows: current?.count ?? 0 })
        continue
      }
      const written = await reader.writeRecords(table.id, table.rows, {
        replace: true,
        fields: table.fields,
      })
      if (reader.setCursor != null) {
        await reader.setCursor(table.id, table.cursorRowId)
      }
      synced.push({ id: table.id, rows: written })
    }
    return { tables: synced }
  }

  /** Import dataC table schemas and rows into a task's SQLite store. */
  async importTaskTables(
    taskId: string,
    options: {
      tables: LegacyTableDescriptor[]
      databaseBase64?: string
      signal?: AbortSignal
      replace?: boolean
      onProgress?: (table: {
        id: string
        rows: number
        fields: number
        index: number
        total: number
      }) => void
    },
  ): Promise<LegacyTableImportResult> {
    await this.load(taskId)
    if (this.tables === undefined) {
      throw new WorkflowServiceError(
        'tables-not-configured',
        'dataset tables are not available in this deployment',
      )
    }
    const result = await (
      await this.tables.open(taskId)
    ).importLegacyTables(options, options.onProgress)
    await this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      if (record.task.importReport !== undefined) {
        record.task.importReport.tables = result.tables
        await this.save(taskId, record)
      }
    })
    return result
  }

  /** Default partition plus every user-created partition. */
  async listPartitions(): Promise<PartitionView[]> {
    const stored = await this.partitions.list()
    const defaultEntry =
      stored.find((partition) => partition.id === DEFAULT_PARTITION.id) ??
      DEFAULT_PARTITION
    return [
      defaultEntry,
      ...stored.filter((partition) => partition.id !== DEFAULT_PARTITION.id),
    ]
  }

  /** Create a partition. */
  async createPartition(input: PartitionInput): Promise<PartitionView> {
    const name = input.name.trim()
    if (name.length === 0) {
      throw new WorkflowServiceError(
        'invalid-partition',
        'partition name must not be empty',
      )
    }
    try {
      validatePartitionStorageName(name)
    } catch (error) {
      throw new WorkflowServiceError(
        'invalid-partition',
        error instanceof Error ? error.message : String(error),
      )
    }
    const existing = await this.partitions.list()
    const partitions = await this.listPartitions()
    const nameKey = partitionNameKey(name)
    if (partitions.some((partition) => partitionNameKey(partition.name) === nameKey)) {
      throw new WorkflowServiceError(
        'partition-exists',
        `partition "${name}" already exists`,
      )
    }
    const id = input.id ?? this.idFactory()
    if (partitions.some((partition) => partition.id === id)) {
      throw new WorkflowServiceError(
        'partition-exists',
        `partition "${id}" already exists`,
      )
    }
    const partition: PartitionView = {
      id,
      name,
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
    }
    await this.partitions.write([...existing, partition])
    if (this.dataDir !== undefined) {
      try {
        await ensurePartitionDirectory(this.dataDir, id)
      } catch (error) {
        await this.partitions.write(existing).catch(() => undefined)
        throw new WorkflowServiceError(
          'invalid-partition',
          error instanceof Error ? error.message : String(error),
        )
      }
    }
    return partition
  }

  /** Rename or update a partition, including the default partition's label. */
  async updatePartition(
    partitionId: string,
    input: Partial<PartitionInput>,
  ): Promise<PartitionView> {
    const existing = await this.partitions.list()
    const stored = existing.find(
      (partition) => partition.id === partitionId,
    )
    const current =
      stored ??
      (partitionId === DEFAULT_PARTITION.id ? DEFAULT_PARTITION : undefined)
    if (current == null) {
      throw new WorkflowServiceError(
        'partition-not-found',
        `partition "${partitionId}" does not exist`,
      )
    }
    const name = input.name?.trim() ?? current.name
    if (name.length === 0) {
      throw new WorkflowServiceError(
        'invalid-partition',
        'partition name must not be empty',
      )
    }
    if (stored !== undefined && name !== current.name) {
      try {
        validatePartitionStorageName(name)
      } catch (error) {
        throw new WorkflowServiceError(
          'invalid-partition',
          error instanceof Error ? error.message : String(error),
        )
      }
    }
    const partitions = await this.listPartitions()
    const nameKey = partitionNameKey(name)
    if (
      partitions.some(
        (partition) =>
          partition.id !== partitionId &&
          partitionNameKey(partition.name) === nameKey,
      )
    ) {
      throw new WorkflowServiceError(
        'partition-exists',
        `partition "${name}" already exists`,
      )
    }
    const next: PartitionView = {
      ...current,
      name,
      ...(input.description !== undefined &&
      input.description.trim().length > 0
        ? { description: input.description.trim() }
        : {}),
    }
    if (input.description !== undefined && input.description.trim().length === 0) {
      delete next.description
    }
    const nextStored = existing.filter(
      (partition) => partition.id !== partitionId,
    )
    nextStored.push(next)
    const renameDirectory =
      stored !== undefined &&
      name !== current.name &&
      this.dataDir !== undefined
    let renamed = false
    if (renameDirectory && this.dataDir !== undefined) {
      if (await this.partitionHasActiveTasks(partitionId)) {
        throw new WorkflowServiceError(
          'partition-busy',
          `partition "${current.name}" has active or paused tasks`,
        )
      }
      await this.closePartitionTableStores(partitionId)
      await renamePartitionDirectory(this.dataDir, current.name, name)
      renamed = true
    }
    try {
      await this.partitions.write(nextStored)
    } catch (error) {
      if (renamed && this.dataDir !== undefined) {
        await renamePartitionDirectory(this.dataDir, name, current.name).catch(
          () => undefined,
        )
      }
      throw error
    }
    return next
  }

  /** Delete a partition, moving its tasks back to the default partition. */
  async deletePartition(partitionId: string): Promise<boolean> {
    if (partitionId === DEFAULT_PARTITION.id) {
      throw new WorkflowServiceError(
        'invalid-partition',
        'the default partition cannot be deleted',
      )
    }
    const existing = await this.partitions.list()
    const current = existing.find((partition) => partition.id === partitionId)
    if (current === undefined) return false
    const next = existing.filter((partition) => partition.id !== partitionId)
    if (await this.partitionHasActiveTasks(partitionId)) {
      throw new WorkflowServiceError(
        'partition-busy',
        `partition "${current.name}" has active or paused tasks`,
      )
    }
    const taskIds = await this.partitionTaskIds(partitionId)
    for (const taskId of taskIds) {
      await this.runExclusive(taskId, async () => {
        const record = await this.load(taskId)
        if (record.task.partitionId !== partitionId) return
        await this.closeTaskTableStores(taskId)
        if (this.dataDir !== undefined) {
          const fromDir = await resolvePartitionDirectory(
            this.dataDir,
            partitionId,
          )
          if (fromDir !== this.dataDir) {
            await moveTaskScopedFiles(taskId, fromDir, this.dataDir)
          }
        }
        delete record.task.partitionId
        await this.save(taskId, record)
      })
    }
    await this.partitions.write(next)
    if ((await this.getUiState()).activePartitionId === partitionId) {
      await this.updateUiState({ activePartitionId: DEFAULT_PARTITION.id })
    }
    if (this.dataDir !== undefined) {
      await removePartitionDirectory(this.dataDir, current.name)
    }
    return true
  }

  /** Move a task to a partition, or to the default partition when omitted. */
  async moveTask(
    taskId: string,
    partitionId?: string,
  ): Promise<TaskView> {
    const target =
      partitionId === undefined || partitionId === DEFAULT_PARTITION.id
        ? undefined
        : partitionId
    let targetPartition: PartitionView | undefined
    if (target !== undefined) {
      targetPartition = (await this.listPartitions()).find(
        (partition) => partition.id === target,
      )
      if (targetPartition === undefined) {
        throw new WorkflowServiceError(
          'partition-not-found',
          `partition "${target}" does not exist`,
        )
      }
    }
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const currentPartition =
        record.task.partitionId === undefined ||
        record.task.partitionId === DEFAULT_PARTITION.id
          ? undefined
          : record.task.partitionId
      if (currentPartition === target) {
        return this.withRunSummary(this.taskView(record))
      }
      const runs = await this.listRuns({ taskId })
      if (
        runs.some(
          (run) => run.status === 'running' || run.status === 'paused',
        )
      ) {
        throw new WorkflowServiceError(
          'workflow-running',
          `task "${taskId}" has an active or paused run`,
        )
      }
      const taskState = await this.taskRunStates.read(taskId).catch(
        () => undefined,
      )
      if (
        taskState?.status === 'running' ||
        taskState?.status === 'paused'
      ) {
        throw new WorkflowServiceError(
          'workflow-running',
          `task "${taskId}" has an active or paused run`,
        )
      }
      await this.closeTaskTableStores(taskId)
      let fromDir: string | undefined
      let toDir: string | undefined
      if (this.dataDir !== undefined) {
        fromDir = await resolvePartitionDirectory(
          this.dataDir,
          currentPartition,
        )
        if (target !== undefined) {
          await ensurePartitionDirectory(this.dataDir, target)
        }
        toDir = await resolvePartitionDirectory(this.dataDir, target)
        if (fromDir !== toDir) {
          await moveTaskScopedFiles(taskId, fromDir, toDir)
        }
      }
      if (target === undefined) delete record.task.partitionId
      else record.task.partitionId = target
      try {
        await this.save(taskId, record)
      } catch (error) {
        if (
          this.dataDir !== undefined &&
          fromDir !== undefined &&
          toDir !== undefined &&
          fromDir !== toDir
        ) {
          await moveTaskScopedFiles(taskId, toDir, fromDir).catch(
            () => undefined,
          )
        }
        throw error
      }
      return this.withRunSummary(this.taskView(record))
    })
  }

  private async closeTaskTableStores(taskId: string): Promise<void> {
    if (this.tables == null) return
    const closeTask = this.tables.closeTask
    if (typeof closeTask === 'function') {
      await closeTask.call(this.tables, taskId)
    }
  }

  private async closePartitionTableStores(partitionId: string): Promise<void> {
    for (const taskId of await this.partitionTaskIds(partitionId)) {
      await this.closeTaskTableStores(taskId)
    }
  }

  private async partitionTaskIds(partitionId: string): Promise<string[]> {
    const ids: string[] = []
    for (const taskId of await this.store.list()) {
      try {
        const record = await this.load(taskId)
        if (record.task.partitionId === partitionId) ids.push(taskId)
      } catch {
        // Ignore unreadable task documents while checking a partition.
      }
    }
    return ids
  }

  private async partitionHasActiveTasks(
    partitionId: string,
  ): Promise<boolean> {
    for (const taskId of await this.partitionTaskIds(partitionId)) {
      const runs = await this.listRuns({ taskId })
      if (
        runs.some(
          (run) => run.status === 'running' || run.status === 'paused',
        )
      ) {
        return true
      }
      const state = await this.taskRunStates.read(taskId).catch(
        () => undefined,
      )
      if (state?.status === 'running' || state?.status === 'paused') {
        return true
      }
    }
    return false
  }

  /** Replace a task's input parameter definitions. */
  async setTaskInputParams(
    taskId: string,
    inputParams: readonly ParamNode[],
  ): Promise<TaskView> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const normalized = normalizeTaskInputParams(taskId, inputParams)
      if (normalized.length === 0) delete record.task.inputParams
      else record.task.inputParams = normalized
      const parsed = taskSchema.parse(record.task)
      record.task = parsed
      await this.save(taskId, record)
      this.events.publish({
        type: 'variables.changed',
        taskId,
        payload: { count: normalized.length },
      })
      return this.withRunSummary(this.taskView(record))
    })
  }

  /**
   * Replace a task's input parameter definitions from legacy variable entries.
   * @deprecated Use {@link setTaskInputParams}.
   */
  async setTaskVariables(
    taskId: string,
    variables: readonly TaskVariable[],
  ): Promise<TaskView> {
    const names = new Set<string>()
    for (const variable of variables) {
      const name = variable.name.trim()
      if (name.length === 0) {
        throw new WorkflowServiceError(
          'invalid-variable',
          'variable name must not be empty',
        )
      }
      if (names.has(name)) {
        throw new WorkflowServiceError(
          'invalid-variable',
          `duplicate variable "${name}"`,
        )
      }
      names.add(name)
    }
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const existingByName = new Map(
        (record.task.inputParams ?? []).map((param) => [param.name, param]),
      )
      const normalized = normalizeTaskInputParams(
        taskId,
        variables.map((variable, index) =>
          taskVariableToInputParam(
            taskId,
            variable,
            index,
            existingByName.get(variable.name.trim()),
          ),
        ),
      )
      if (normalized.length === 0) delete record.task.inputParams
      else record.task.inputParams = normalized
      const parsed = taskSchema.parse(record.task)
      record.task = parsed
      await this.save(taskId, record)
      this.events.publish({
        type: 'variables.changed',
        taskId,
        payload: { count: normalized.length },
      })
      return this.withRunSummary(this.taskView(record))
    })
  }

  /** Add an empty workflow to a task. */
  async createWorkflow(
    taskId: string,
    input: CreateWorkflowInput,
  ): Promise<WorkflowReadModel> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const workflowId = input.id ?? this.idFactory()
      if (record.task.workflows.some((item) => item.id === workflowId)) {
        throw new WorkflowServiceError(
          'workflow-exists',
          `workflow "${workflowId}" already exists`,
        )
      }

      const workflow: Workflow = {
        id: workflowId,
        name: input.name,
        ...(input.description !== undefined &&
        input.description.trim().length > 0
          ? { description: input.description.trim() }
          : {}),
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        nodes: {},
        connections: {},
      }
      if (this.autoStartNode && this.capabilities.get('flow.start') != null) {
        const start = this.createNode('flow.start')
        workflow.nodes[start.id] = start
      }
      record.task.workflows.push(workflow)
      // A newly created workflow becomes the task's default editor view.
      record.task.activeWorkflowId = workflowId
      record.workflowRevisions[workflowId] = 0
      await this.save(taskId, record)
      this.events.publish({
        type: 'workflow.created',
        taskId,
        workflowId,
        payload: { name: workflow.name },
      })
      this.events.publish({ type: 'task.updated', taskId, payload: {} })
      return buildWorkflowReadModel(workflow, { revision: 0 })
    })
  }

  /** Update a workflow's name and optional description and bump its revision. */
  async renameWorkflow(
    taskId: string,
    workflowId: string,
    name: string,
    description?: string | null,
  ): Promise<WorkflowReadModel> {
    const trimmed = name.trim()
    if (trimmed === '') {
      throw new WorkflowServiceError(
        'invalid-workflow-name',
        'workflow name must not be empty',
      )
    }
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const workflow = findWorkflow(record.task, workflowId)
      workflow.name = trimmed
      if (description !== undefined) {
        const trimmedDescription =
          description === null ? '' : description.trim()
        if (trimmedDescription === '') delete workflow.description
        else workflow.description = trimmedDescription
      }
      const revision = (record.workflowRevisions[workflowId] ?? 0) + 1
      record.workflowRevisions[workflowId] = revision
      await this.save(taskId, record)
      this.events.publish({
        type: 'workflow.updated',
        taskId,
        workflowId,
        payload: {
          revision,
          name: workflow.name,
          ...(workflow.description !== undefined
            ? { description: workflow.description }
            : {}),
        },
      })
      return buildWorkflowReadModel(workflow, { revision })
    })
  }

  /** Reorder workflows; ids must be a permutation of the current workflows. */
  async reorderWorkflows(
    taskId: string,
    workflowIds: readonly string[],
  ): Promise<WorkflowSummary[]> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const current = record.task.workflows.map((workflow) => workflow.id)
      if (
        workflowIds.length !== current.length ||
        new Set(workflowIds).size !== workflowIds.length ||
        current.some((id) => !workflowIds.includes(id))
      ) {
        throw new WorkflowServiceError(
          'workflow-order-invalid',
          'workflowIds must contain every workflow exactly once',
        )
      }
      const byId = new Map(
        record.task.workflows.map((workflow) => [workflow.id, workflow]),
      )
      record.task.workflows = workflowIds.map((id) => byId.get(id)!)
      await this.save(taskId, record)
      return buildWorkflowSummaries(record)
    })
  }

  /** Duplicate a workflow with fresh node and connection ids. */
  async duplicateWorkflow(
    taskId: string,
    workflowId: string,
    input: { name?: string; id?: string } = {},
  ): Promise<WorkflowReadModel> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const source = record.task.workflows.find(
        (workflow) => workflow.id === workflowId,
      )
      if (source === undefined) {
        throw new WorkflowServiceError(
          'workflow-not-found',
          `workflow "${workflowId}" does not exist`,
        )
      }
      const nextId = input.id ?? this.idFactory()
      if (record.task.workflows.some((workflow) => workflow.id === nextId)) {
        throw new WorkflowServiceError(
          'workflow-exists',
          `workflow "${nextId}" already exists`,
        )
      }
      const nodeIds = new Map<string, string>()
      const nodes: Workflow['nodes'] = {}
      for (const [nodeId, node] of Object.entries(source.nodes)) {
        const nextNodeId = this.idFactory()
        nodeIds.set(nodeId, nextNodeId)
        nodes[nextNodeId] = { ...structuredClone(node), id: nextNodeId }
      }
      const connections: Workflow['connections'] = {}
      for (const connection of Object.values(source.connections)) {
        const nextConnectionId = this.idFactory()
        connections[nextConnectionId] = {
          ...structuredClone(connection),
          id: nextConnectionId,
          sourceId: nodeIds.get(connection.sourceId) ?? connection.sourceId,
          targetId: nodeIds.get(connection.targetId) ?? connection.targetId,
        }
      }
      const workflow: Workflow = {
        ...structuredClone(source),
        id: nextId,
        name: input.name ?? `${source.name} 副本`,
        nodes,
        connections,
      }
      record.task.workflows.push(workflow)
      record.workflowRevisions[nextId] = 0
      await this.save(taskId, record)
      return buildWorkflowReadModel(workflow, { revision: 0 })
    })
  }

  /** Delete a workflow; the last workflow cannot be removed. */
  async deleteWorkflow(
    taskId: string,
    workflowId: string,
  ): Promise<{ taskId: string; workflowId: string; activeWorkflowId?: string }> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      if (record.task.workflows.length <= 1) {
        throw new WorkflowServiceError(
          'last-workflow',
          'the last workflow cannot be deleted',
        )
      }
      const index = record.task.workflows.findIndex(
        (workflow) => workflow.id === workflowId,
      )
      if (index < 0) {
        throw new WorkflowServiceError(
          'workflow-not-found',
          `workflow "${workflowId}" does not exist`,
        )
      }
      record.task.workflows.splice(index, 1)
      delete record.workflowRevisions[workflowId]
      if (record.task.activeWorkflowId === workflowId) {
        record.task.activeWorkflowId = record.task.workflows[0]?.id
      }
      await this.save(taskId, record)
      this.events.publish({
        type: 'workflow.deleted',
        taskId,
        workflowId,
        payload: {},
      })
      return {
        taskId,
        workflowId,
        ...(record.task.activeWorkflowId !== undefined
          ? { activeWorkflowId: record.task.activeWorkflowId }
          : {}),
      }
    })
  }

  /** Remove a task document and its partition-scoped files. */
  async deleteTask(taskId: string): Promise<boolean> {
    this.requireTaskId(taskId)
    const taskDir =
      this.dataDir === undefined
        ? undefined
        : await resolveTaskDirectory(this.dataDir, taskId)
    await this.closeTaskTableStores(taskId)
    const deleted = await this.runExclusive(taskId, () =>
      this.store.delete(taskId),
    )
    if (deleted) {
      await this.taskRunStates.delete(taskId).catch(() => false)
      await this.taskMemories?.clear(taskId).catch(() => false)
      if (this.dataDir !== undefined && taskDir !== undefined) {
        await deleteTaskScopedFiles(taskId, taskDir)
      }
      this.events.publish({ type: 'task.deleted', taskId, payload: {} })
    }
    return deleted
  }

  /** Search the capability catalog. */
  listCapabilities(
    query: CapabilitySearchQuery = {},
  ): CapabilitySummary[] {
    return this.catalog.search(query)
  }

  /** Compact category/subcategory directory for on-demand capability loading. */
  listCapabilityGroups(): CapabilityGroupSummary[] {
    return this.catalog.groups()
  }

  /** Read one capability detail. */
  getCapability(typeKey: string): CapabilityDetail {
    try {
      return this.catalog.require(typeKey)
    } catch {
      throw new WorkflowServiceError(
        'capability-not-found',
        `capability "${typeKey}" is not registered`,
      )
    }
  }

  /** Create a default node instance from a capability. */
  createNode(typeKey: string, id?: string): NodeInstance {
    const type: NodeType | undefined = this.capabilities.get(typeKey)
    if (type == null) {
      throw new WorkflowServiceError(
        'capability-not-found',
        `capability "${typeKey}" is not registered`,
      )
    }
    return createNodeInstance(type, {
      id: id ?? this.idFactory(),
      idFactory: () => this.idFactory(),
    })
  }

  /** Dry-run a command batch. */
  async validateWorkflow(
    taskId: string,
    workflowId: string,
    commands: readonly unknown[],
  ): Promise<EditIssue[]> {
    const record = await this.load(taskId)
    const workflow = findWorkflow(record.task, workflowId)
    return validateCommands(workflow, commands, {
      revision: record.workflowRevisions[workflowId] ?? 0,
      nodeTypes: this.capabilities,
    })
  }

  /**
   * Synchronize existing `api.method` nodes after a WebAPI method changes.
   *
   * Node input/output parameter trees are rebuilt from the new method
   * definition; customized values/references are preserved while values that
   * still matched the previous method default move to the new default.
   */
  async syncApiMethodNodes(
    methodId: string,
    previous: WebApiMethod | undefined,
    next: WebApiMethod,
  ): Promise<number> {
    let changedNodes = 0
    for (const taskId of await this.store.list()) {
      try {
        await this.runExclusive(taskId, async () => {
          const record = await this.load(taskId)
          const changedWorkflows: Array<{
            index: number
            workflowId: string
            workflow: Workflow
            revision: number
          }> = []
          for (
            let index = 0;
            index < record.task.workflows.length;
            index += 1
          ) {
            const workflow = record.task.workflows[index]!
            const commands: EditCommand[] = []
            for (const node of Object.values(workflow.nodes)) {
              if (node.typeKey !== 'api.method') continue
              const methodChild = node.input.children.find(
                (child) => child.name === 'method',
              )
              if (methodChild?.value !== methodId) continue
              const nodeCommands = apiMethodSyncCommands(node, previous, next)
              if (nodeCommands.length === 0) continue
              commands.push(...nodeCommands)
              changedNodes += 1
            }
            if (commands.length === 0) continue
            const revision = record.workflowRevisions[workflow.id] ?? 0
            const result = applyCommands(workflow, commands, {
              revision,
              nodeTypes: this.capabilities,
            })
            migrateWorkflowReferences(result.workflow)
            migrateWorkflowKeyValueReferences(result.workflow)
            for (const node of Object.values(result.workflow.nodes)) {
              normalizeIfReferences(node)
            }
            synchronizeWorkflowParameterMetadata(
              result.workflow,
              this.capabilities,
            )
            record.task.workflows[index] = result.workflow
            record.workflowRevisions[workflow.id] = result.revision
            changedWorkflows.push({
              index,
              workflowId: workflow.id,
              workflow: result.workflow,
              revision: result.revision,
            })
          }
          if (changedWorkflows.length === 0) return
          await this.save(taskId, record)
          for (const changed of changedWorkflows) {
            this.syncActiveRunWorkflow(taskId, changed.workflow)
            this.events.publish({
              type: 'workflow.updated',
              taskId,
              workflowId: changed.workflowId,
              payload: { revision: changed.revision },
            })
          }
        })
      } catch {
        // A corrupt or inaccessible task must not block syncing other tasks.
      }
    }
    return changedNodes
  }

  /** Apply a command batch atomically and persist the new revision. */
  async applyWorkflow(
    taskId: string,
    workflowId: string,
    expectedRevision: number,
    commands: readonly unknown[],
    options: { originClientId?: string } = {},
  ): Promise<ApplyWorkflowResult> {
    return this.runExclusive(taskId, async () => {
      const record = await this.load(taskId)
      const index = record.task.workflows.findIndex(
        (item) => item.id === workflowId,
      )
      if (index < 0) {
        throw new WorkflowServiceError(
          'workflow-not-found',
          `workflow "${workflowId}" does not exist`,
        )
      }

      const workflow = record.task.workflows[index]!
      const result = applyCommands(workflow, commands, {
        revision: record.workflowRevisions[workflowId] ?? 0,
        expectedRevision,
        nodeTypes: this.capabilities,
      })
      if (migrateWorkflowReferences(result.workflow)) {
        // Legacy # references are normalized to $ references.
      }
      migrateWorkflowKeyValueReferences(result.workflow)
      for (const node of Object.values(result.workflow.nodes)) {
        normalizeIfReferences(node)
      }
      synchronizeWorkflowParameterMetadata(
        result.workflow,
        this.capabilities,
      )
      syncFlowOutputNodes(result.workflow, record.task.outputParams ?? [])
      normalizeFixedOutputsInWorkflow(result.workflow, this.capabilities)

      record.task.workflows[index] = result.workflow
      record.workflowRevisions[workflowId] = result.revision
      await this.save(taskId, record)
      this.syncActiveRunWorkflow(taskId, result.workflow)
      this.events.publish({
        type: 'workflow.updated',
        taskId,
        workflowId,
        payload: {
          revision: result.revision,
          ...(options.originClientId !== undefined
            ? { originClientId: options.originClientId }
            : {}),
        },
      })

      return {
        workflow: buildWorkflowReadModel(result.workflow, {
          revision: result.revision,
        }),
        revision: result.revision,
        inverse: result.inverse,
      }
    })
  }

  /** Push edited node definitions into active, nested and paused run sessions. */
  private syncActiveRunWorkflow(taskId: string, workflow: Workflow): void {
    for (const session of this.runtime.sessions()) {
      if (
        session.runContext.taskId === taskId &&
        session.runContext.workflowId === workflow.id
      ) {
        session.syncWorkflow(workflow)
      }
    }
    const context = this.contexts.get(taskId, workflow.id)
    context?.configureWorkflow(workflow)
  }

  /** Start a workflow run and return its initial record immediately. */
  private nestedExecutorResolver(taskId: string): NodeExecutorResolver {
    return (node) => {
      if (node.typeKey === 'workflow.run') {
        return {
          execute: (context) => this.executeNestedWorkflow(taskId, context),
        }
      }
      return this.executors?.(node)
    }
  }

  private async executeNestedWorkflow(
    taskId: string,
    context: NodeExecutorContext,
  ): Promise<unknown> {
    const input =
      context.input != null && typeof context.input === 'object'
        ? (context.input as Record<string, unknown>)
        : {}
    const reference =
      typeof input['workflow'] === 'string' ? input['workflow'] : ''
    if (reference.length === 0) {
      throw new Error('workflow.run requires a "workflow" id or name')
    }
    const record = await this.load(taskId)
    const nested = record.task.workflows.find(
      (workflow) => workflow.id === reference,
    )
    if (nested === undefined) {
      throw new Error(
        `workflow id "${reference}" does not exist; use a workflowId from the task workflows`,
      )
    }
    if (nested.id === context.runContext.workflowId) {
      throw new Error('workflow.run cannot run the current workflow recursively')
    }
    this.assertNodeUpgrades(taskId, nested)
    const variables =
      input['variables'] != null &&
      typeof input['variables'] === 'object' &&
      !Array.isArray(input['variables'])
        ? (input['variables'] as Record<string, unknown>)
        : {}
    const parentRecord = await this.runs
      .read(context.runContext.runId)
      .catch(() => undefined)
    const parentWorkflow = record.task.workflows.find(
      (workflow) => workflow.id === context.runContext.workflowId,
    )
    const parentWorkflowName =
      parentWorkflow?.name ?? context.runContext.workflowId
    const parentNodeName =
      parentWorkflow?.nodes[context.node.id]?.name ?? context.node.id
    const parentPathPrefix = [
      ...(parentRecord?.workflowPath ?? []),
      parentWorkflowName,
      parentNodeName,
    ]
    const rootRunId =
      parentRecord?.rootRunId ??
      parentRecord?.runId ??
      context.runContext.runId
    const nestedKey = `${context.runContext.runId}:${context.node.id}`
    const existingSession = this.runtime.nestedSession(nestedKey)
    let childRunId!: string
    let childContext!: WorkflowRunContext
    let session!: WorkflowRunSession
    let isContinuation = existingSession !== undefined
    let continuationOriginal: RunRecord | undefined
    const createChildSession = (
      runId: string,
      checkpoint?: RunCheckpoint,
    ): WorkflowRunSession =>
      new WorkflowRunSession(nested, {
        taskId,
        runId,
        variables: childContext.data.variables,
        state: childContext,
        ...(checkpoint !== undefined ? { checkpoint } : {}),
        resolveExecutor: this.nestedExecutorResolver(taskId),
        signal: context.signal,
        onNodeStateChanged: (state) => {
          this.publishTableNode(taskId, runId, nested, state)
          this.queueContextAndSnapshot(taskId, childContext)
          this.runEvents.publishNodeChanged(taskId, childContext, state)
        },
      })

    await this.runs.withLock('runs', async () => {
      const targetRuns = await this.listRuns({
        taskId,
        workflowId: nested.id,
      })
      const storedTarget =
        targetRuns.find((run) => run.contextVersion === 1) ?? targetRuns[0]
      const storedBusy =
        storedTarget !== undefined &&
        (storedTarget.status === 'running' ||
          Object.values(storedTarget.nodeStates).some(
            (state) => state.status === 'running',
          ))

      if (existingSession !== undefined) {
        // Resuming the parent workflow.run node continues its paused child
        // context instead of resetting the target workflow again.
        existingSession.syncWorkflow(nested)
        childRunId = existingSession.runContext.runId
        const cached = this.contexts.get(taskId, nested.id)
        childContext =
          cached ??
          new WorkflowRunContext(
            existingSession.runContext as RunRecord,
            nested,
          )
        childContext.configureWorkflow(nested)
        this.contexts.set(taskId, nested.id, childContext)
        session = existingSession
        if (storedTarget?.status === 'paused') {
          continuationOriginal = storedTarget
          const claimed: RunRecord = { ...storedTarget, status: 'running' }
          delete claimed.finishedAt
          delete claimed.pausedNodeId
          delete claimed.failedNodeId
          delete claimed.error
          delete claimed.checkpoint
          await this.runs.write(childRunId, claimed)
          await this.enqueueTaskRunState(taskId, (state) => {
            state.syncContextFromRecord(claimed)
          })
        } else {
          await this.enqueueTaskRunState(taskId, (state) => {
            state.syncContextFromRecord(childContext.snapshot())
          })
        }
        return
      }

      if (storedBusy) {
        throw new Error(
          `workflow "${nested.name}" is already running in another process`,
        )
      }

      const resumedContext =
        storedTarget !== undefined &&
        storedTarget.status === 'paused' &&
        storedTarget.parentRunId === context.runContext.runId &&
        storedTarget.parentNodeId === context.node.id
          ? WorkflowRunContext.fromRecord(storedTarget, nested)
          : undefined

      if (resumedContext !== undefined) {
        // Service restart: rebuild the paused child execution from its
        // persisted context and checkpoint, then continue at the next node.
        childContext = resumedContext
        childContext.configureWorkflow(nested)
        childRunId = childContext.runId
        this.contexts.set(taskId, nested.id, childContext)
        session = createChildSession(childRunId, childContext.data.checkpoint)
        isContinuation = true
        continuationOriginal = storedTarget
        const claimed: RunRecord = {
          ...storedTarget!,
          status: 'running',
        }
        delete claimed.finishedAt
        delete claimed.pausedNodeId
        delete claimed.failedNodeId
        delete claimed.error
        delete claimed.checkpoint
        await this.runs.write(childRunId, claimed)
        await this.enqueueTaskRunState(taskId, (state) => {
          state.syncContextFromRecord(claimed)
        })
      } else {
        // Rule 4: a new workflow.run execution rebuilds the target workflow
        // context from scratch.
        await this.clearRunScope(taskId, nested.id)
        childRunId = randomUUID()
        childContext = WorkflowRunContext.freshWorkflowRun({
          taskId,
          workflow: nested,
          runId: childRunId,
          variables: resolveStartVariables(
            nested,
            RunVariableScope.forNestedWorkflow(
              context.runContext.variables,
              variables,
            ),
          ),
          rootRunId,
          parentRunId: context.runContext.runId,
          parentNodeId: context.node.id,
          workflowPath: parentPathPrefix,
        })
        this.contexts.set(taskId, nested.id, childContext)
        session = createChildSession(childRunId)
        const initial = childContext.snapshot()
        await this.runs.write(childRunId, initial)
        await this.enqueueTaskRunState(taskId, (state) => {
          state.syncContextFromRecord(initial)
        })
      }
    })

    let result: RunWorkflowResult
    try {
      result = isContinuation
        ? await session.resume('rerunCurrent')
        : await session.run()
    } catch (error) {
      if (continuationOriginal !== undefined) {
        await this.runs
          .withLock('runs', async () => {
            const current = await this.runs.read(childRunId)
            if (current?.status === 'running') {
              await this.runs.write(childRunId, continuationOriginal!)
            }
          })
          .catch(() => undefined)
        await this.enqueueTaskRunState(taskId, (state) => {
          state.syncContextFromRecord(continuationOriginal!)
        }).catch(() => undefined)
      }
      throw error
    }
    await this.flushTaskRunState(taskId)
    await this.flushTaskSnapshots(taskId)
    const finalRecord = childContext.snapshot()
    await this.enqueueTaskRunState(taskId, (state) => {
      state.syncContextFromRecord(finalRecord)
    })
    await this.runs.writeQueued(childRunId, finalRecord)
    await this.runs.flush(childRunId)
    if (result.status === 'paused') {
      this.runtime.saveNestedSession(nestedKey, session)
      const pausedNodeId = result.pausedNodeId ?? result.failedNodeId
      const pausedNode =
        pausedNodeId != null ? nested.nodes[pausedNodeId] : undefined
      const nodeLabel = pausedNode?.name ?? pausedNodeId ?? 'unknown node'
      const reason =
        result.error != null
          ? `: ${result.error}`
          : '; resume this node to continue'
      throw new Error(
        `nested workflow "${nested.name}" paused at "${nodeLabel}"${reason}`,
      )
    }
    this.runtime.deleteNestedSession(nestedKey)
    if (result.status !== 'completed') {
      throw new Error(
        `nested workflow "${nested.name}" finished with status ${result.status}` +
          (result.error != null ? `: ${result.error}` : ''),
      )
    }
    const outputs = resolveWorkflowOutputs(nested, result.context)
    return {
      workflowId: nested.id,
      workflowName: nested.name,
      variables: result.context.variables,
      nodeStates: result.context.nodeStates,
      ...(outputs ?? {}),
    }
  }

  private async readTaskRunStateAggregate(
    taskId: string,
  ): Promise<TaskRunStateAggregate> {
    const existing = await this.taskRunStates.read(taskId)
    if (existing !== undefined) return new TaskRunStateAggregate(existing)
    const aggregate = TaskRunStateAggregate.empty(taskId)
    const runs = await this.listRuns({ taskId })
    const byWorkflow = new Map<string, RunRecord>()
    for (const run of runs) {
      if (!byWorkflow.has(run.workflowId)) {
        byWorkflow.set(run.workflowId, run)
      }
    }
    for (const run of byWorkflow.values()) {
      aggregate.syncContextFromRecord(run)
    }
    aggregate.recomputeSummary()
    return aggregate
  }

  private async inspectTaskRunState(
    taskId: string,
  ): Promise<TaskRunStateAggregate> {
    return this.taskRunStates.withTaskLock(taskId, async () =>
      this.readTaskRunStateAggregate(taskId),
    )
  }

  private async mutateTaskRunState(
    taskId: string,
    mutate: (state: TaskRunStateAggregate) => void,
    options: { bump?: boolean } = {},
  ): Promise<TaskRunState> {
    return this.taskRunStates.withTaskLock(taskId, async () => {
      const aggregate = await this.readTaskRunStateAggregate(taskId)
      mutate(aggregate)
      if (options.bump !== false) aggregate.bump()
      const state = aggregate.data
      await this.taskRunStates.write(taskId, state)
      return state
    })
  }

  private enqueueTaskRunState(
    taskId: string,
    mutate: (state: TaskRunStateAggregate) => void,
    options: { bump?: boolean } = {},
  ): Promise<TaskRunState> {
    const previous = this.taskStateQueues.get(taskId) ?? Promise.resolve()
    const run = previous.then(
      () => this.mutateTaskRunState(taskId, mutate, options),
      () => this.mutateTaskRunState(taskId, mutate, options),
    )
    const tail = run.then(
      () => undefined,
      () => undefined,
    )
    this.taskStateQueues.set(taskId, tail)
    void tail.finally(() => {
      if (this.taskStateQueues.get(taskId) === tail) {
        this.taskStateQueues.delete(taskId)
      }
    })
    return run
  }

  private async flushTaskRunState(taskId: string): Promise<void> {
    await this.taskStateQueues.get(taskId)
  }

  private interruptedRunRecord(
    record: RunRecord,
    now: string,
  ): RunRecord {
    let changed = false
    const nodeStates = Object.fromEntries(
      Object.entries(record.nodeStates).map(([nodeId, state]) => {
        if (state.status !== 'running') return [nodeId, state]
        changed = true
        return [
          nodeId,
          {
            ...state,
            status: 'failed' as const,
            error: state.error ?? 'interrupted',
            finishedAt: state.finishedAt ?? now,
          },
        ]
      }),
    )
    const next: RunRecord = {
      ...record,
      nodeStates,
    }
    if (next.status === 'running') {
      changed = true
      next.status = 'stopped'
      next.finishedAt = next.finishedAt ?? now
      next.error = next.error ?? 'interrupted'
      delete next.pausedNodeId
      delete next.failedNodeId
      delete next.checkpoint
    }
    if (next.lastNode?.status === 'running') {
      changed = true
      next.lastNode = {
        ...next.lastNode,
        status: 'failed',
        error: next.lastNode.error ?? 'interrupted',
        finishedAt: next.lastNode.finishedAt ?? now,
        updatedAt: now,
      }
    }
    return changed ? next : record
  }

  /**
   * Recover state left behind by a crashed/expired execution. Must be called
   * while holding the cross-process run transition lock.
   */
  private async repairTaskRunStateLocked(taskId: string): Promise<void> {
    const aggregate = await this.inspectTaskRunState(taskId)
    const now = new Date()
    const nowIso = now.toISOString()
    // A task execution is only valid when its lease is live AND its stored
    // task status agrees with the aggregate invariant (execution => running).
    if (
      aggregate.hasLiveExecution(now) &&
      aggregate.data.status === 'running'
    ) {
      return
    }
    const taskStateStale =
      aggregate.execution !== undefined ||
      aggregate.data.lastNode?.status === 'running' ||
      Object.values(aggregate.contexts).some(
        (ref) =>
          ref.status === 'running' || ref.lastNode?.status === 'running',
      )
    const runs = await this.listRuns({ taskId })
    const staleRuns = runs.filter((run) =>
      this.recordHasActiveExecution(run),
    )
    if (!taskStateStale && staleRuns.length === 0) return
    await this.enqueueTaskRunState(taskId, (state) => {
      state.clearExecution()
      state.interruptStaleContexts(nowIso)
    })
    for (const run of staleRuns) {
      const repaired = this.interruptedRunRecord(run, nowIso)
      if (repaired === run) continue
      await this.runs.flush(run.runId).catch(() => undefined)
      await this.runs.write(run.runId, repaired).catch(() => undefined)
    }
  }

  private taskLeaseExpiry(now = Date.now()): string {
    return new Date(now + 30_000).toISOString()
  }

  private newTaskExecution(input: {
    executionId: string
    rootRunId: string
    workflowId: string
    kind: 'workflow' | 'node'
    nodeId?: string
    trigger?: string
    startedAt: string
  }): ActiveTaskExecution {
    return {
      executionId: input.executionId,
      rootRunId: input.rootRunId,
      workflowId: input.workflowId,
      kind: input.kind,
      ...(input.nodeId !== undefined ? { nodeId: input.nodeId } : {}),
      ...(input.trigger !== undefined ? { trigger: input.trigger } : {}),
      ownerId: this.ownerId,
      startedAt: input.startedAt,
      leaseExpiresAt: this.taskLeaseExpiry(),
    }
  }

  private startLeaseHeartbeat(taskId: string, executionId: string): void {
    const key = `${taskId}:${executionId}`
    this.stopLeaseHeartbeat(taskId, executionId)
    const timer = setInterval(() => {
      void this.enqueueTaskRunState(
        taskId,
        (state) => {
          state.renewExecutionLease(
            executionId,
            this.ownerId,
            this.taskLeaseExpiry(),
          )
        },
        { bump: false },
      ).catch(() => undefined)
    }, 10_000)
    ;(timer as { unref?: () => void }).unref?.()
    this.leaseTimers.set(key, timer)
  }

  private stopLeaseHeartbeat(taskId: string, executionId: string): void {
    const key = `${taskId}:${executionId}`
    const timer = this.leaseTimers.get(key)
    if (timer !== undefined) {
      clearInterval(timer)
      this.leaseTimers.delete(key)
    }
  }

  private queueContextAndSnapshot(
    taskId: string,
    context: WorkflowRunContext,
  ): void {
    const snapshot = context.snapshot()
    const promise = this.enqueueTaskRunState(taskId, (state) => {
      state.syncContextFromRecord(snapshot)
    })
      .then(
        async () => {
          await this.runs.queueSnapshot(snapshot)
        },
        async () => {
          await this.runs.queueSnapshot(snapshot)
        },
      )
      .catch(() => undefined)
    let pending = this.pendingTaskSnapshots.get(taskId)
    if (pending === undefined) {
      pending = new Set()
      this.pendingTaskSnapshots.set(taskId, pending)
    }
    pending.add(promise)
    void promise.finally(() => {
      const current = this.pendingTaskSnapshots.get(taskId)
      if (current === undefined) return
      current.delete(promise)
      if (current.size === 0) this.pendingTaskSnapshots.delete(taskId)
    })
  }

  private async flushTaskSnapshots(taskId: string): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const pending = this.pendingTaskSnapshots.get(taskId)
      if (pending === undefined || pending.size === 0) return
      await Promise.all([...pending])
    }
  }

  private contextMatches(
    record: RunRecord,
    taskId: string,
    workflowId?: string,
  ): boolean {
    if (record.taskId !== taskId) return false
    return workflowId === undefined || record.workflowId === workflowId
  }

  private async clearRunScope(
    taskId: string,
    workflowId?: string,
  ): Promise<void> {
    const matching = new Map<string, RunRecord>()
    for (const runId of await this.runs.list()) {
      const record = await this.runs.read(runId).catch(() => undefined)
      if (record === undefined) continue
      if (this.contextMatches(record, taskId, workflowId)) {
        matching.set(runId, record)
      }
    }
    for (const [runId, session] of this.runtime.pausedEntries()) {
      if (this.contextMatches(session.runContext, taskId, workflowId)) {
        matching.set(runId, matching.get(runId) ?? { ...session.runContext })
      }
    }
    for (const [runId, session] of this.runtime.activeEntries()) {
      if (this.contextMatches(session.runContext, taskId, workflowId)) {
        matching.set(runId, matching.get(runId) ?? { ...session.runContext })
      }
    }
    for (const [nodeKey, runId] of this.runtime.nodeRunEntries()) {
      if (
        nodeKey.startsWith(`${taskId}:`) &&
        (workflowId === undefined ||
          nodeKey.startsWith(`${taskId}:${workflowId}:`))
      ) {
        const run = await this.runs.read(runId).catch(() => undefined)
        matching.set(
          runId,
          matching.get(runId) ??
            run ?? {
              runId,
              taskId,
              workflowId: workflowId ?? '',
              status: 'running',
              startedAt: new Date().toISOString(),
              nodeStates: {},
              variables: {},
            },
        )
        this.runtime.nodeController(runId)?.abort()
      }
    }
    const pendingTasks: Promise<unknown>[] = []
    for (const runId of matching.keys()) {
      if (this.runtime.hasPausedSession(runId)) {
        await this.cancelRun(runId).catch(() => undefined)
      } else if (
        this.runtime.hasActiveRun(runId) ||
        this.runtime.activeSession(runId) !== undefined
      ) {
        this.runtime.activeSession(runId)?.cancel()
        this.runtime.activeController(runId)?.abort()
        await this.cancelRun(runId).catch(() => undefined)
        const task = this.runtime.runTask(runId)
        if (task !== undefined) pendingTasks.push(task)
      }
    }
    // Include active node executions belonging to the removed contexts.
    for (const nodeKey of this.runtime.nodeRunEntries().map(([key]) => key)) {
      if (
        nodeKey.startsWith(`${taskId}:`) &&
        (workflowId === undefined ||
          nodeKey.startsWith(`${taskId}:${workflowId}:`))
      ) {
        const task = this.runtime.nodeTask(nodeKey)
        if (task !== undefined) pendingTasks.push(task)
      }
    }
    if (pendingTasks.length > 0) {
      await Promise.race([
        Promise.allSettled(pendingTasks),
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ])
    }
    for (const runId of matching.keys()) {
      await this.runs.flush(runId).catch(() => undefined)
      await this.runs.delete(runId).catch(() => false)
      this.runtime.discardRun(
        runId,
        `${matching.get(runId)?.taskId ?? taskId}:${matching.get(runId)?.workflowId ?? ''}`,
      )
    }
    this.contexts.deleteWhere((context) =>
      this.contextMatches(context.data, taskId, workflowId),
    )
  }

  async startRun(
    taskId: string,
    workflowId: string,
    options: StartRunOptions = {},
  ): Promise<RunRecord> {
    if (this.executors == null) {
      throw new WorkflowServiceError(
        'executors-not-configured',
        'no node executors are configured for this service',
      )
    }

    const record = await this.load(taskId)
    const policy = new RunTriggerPolicy(
      options.trigger ?? 'editor-workflow',
    )
    const targetWorkflowId = policy.startsFromMainWorkflow
      ? record.task.workflows[0]?.id ?? workflowId
      : workflowId
    const workflow = findWorkflow(record.task, targetWorkflowId)
    workflowId = workflow.id
    this.assertNodeUpgrades(taskId, workflow)
    const runId = options.runId ?? this.idFactory()
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) {
      throw new WorkflowServiceError(
        'invalid-run-id',
        `invalid run id "${runId}"`,
      )
    }

    const workflowKey = `${taskId}:${workflowId}`
    const controller = new AbortController()
    if (options.signal != null) {
      if (options.signal.aborted) controller.abort()
      else {
        options.signal.addEventListener('abort', () => controller.abort(), {
          once: true,
        })
      }
    }
    const globalSettings = await this.getGlobalTaskSettings()
    const variables = resolveStartVariables(
      workflow,
      RunVariableScope.forWorkflowStart({
        taskInputs: taskInputParamValues(record.task.inputParams),
        ...(options.variables !== undefined
          ? { overrides: options.variables }
          : {}),
        // Global/task browser switches are runtime-owned and cannot be overridden.
        runtime: browserSettingVariables(
          record.task,
          taskId,
          globalSettings,
          this.pwProfilesDir,
        ),
      }),
    )
    const context = WorkflowRunContext.freshWorkflowRun({
      taskId,
      workflow,
      runId,
      variables,
    })
    const session = new WorkflowRunSession(workflow, {
      taskId,
      runId,
      variables,
      state: context,
      resolveExecutor: this.nestedExecutorResolver(taskId),
      signal: controller.signal,
      onNodeStateChanged: (state) => {
        this.publishTableNode(taskId, runId, workflow, state)
        this.queueContextAndSnapshot(taskId, context)
        this.runEvents.publishNodeChanged(taskId, context, state)
      },
    })
    const initial = context.snapshot()
    delete initial.lastNode

    await this.flushTaskRunState(taskId)
    await this.runs.withLock('runs', async () => {
      await this.repairTaskRunStateLocked(taskId)
      const allRuns = await this.listRuns({ taskId })
      const taskState = await this.inspectTaskRunState(taskId)
      const now = new Date()
      const liveExecution = taskState.hasLiveExecution(now)
        ? taskState.execution
        : undefined
      const activeRuns = allRuns.filter((run) =>
        this.recordHasActiveExecution(run),
      )
      if (policy.resetsAllTaskContexts) {
        const foreignActive =
          activeRuns.find(
            (run) => !this.runtime.ownsExecution(run.runId),
          ) !== undefined ||
          (liveExecution !== undefined &&
            liveExecution.ownerId !== this.ownerId)
        if (foreignActive) {
          throw new WorkflowServiceError(
            'workflow-running',
            `task "${taskId}" has an active run in another process`,
          )
        }
      } else if (liveExecution !== undefined || activeRuns.length > 0) {
        throw new WorkflowServiceError(
          'workflow-running',
          `task "${taskId}" already has an active run`,
        )
      }
      if (policy.resetsAllTaskContexts) {
        await this.clearRunScope(taskId)
      } else {
        if (this.runtime.hasActiveWorkflow(workflowKey)) {
          const paused = this.runtime.pausedSessionForWorkflow(
            taskId,
            workflowId,
          )
          if (paused === undefined) {
            throw new WorkflowServiceError(
              'workflow-running',
              `workflow "${workflowId}" already has an active run`,
            )
          }
        }
        await this.clearRunScope(taskId, workflowId)
      }
      if ((await this.runs.read(runId)) !== undefined) {
        throw new WorkflowServiceError(
          'run-exists',
          `run "${runId}" already exists`,
        )
      }
      this.contexts.set(taskId, workflowId, context)
      await this.runs.write(runId, initial)
      await this.enqueueTaskRunState(taskId, (state) => {
        state.clearExpiredExecution()
        if (policy.resetsAllTaskContexts) state.clearContexts()
        else state.removeContext(workflowId)
        state.setExecution(
          this.newTaskExecution({
            executionId: runId,
            rootRunId: runId,
            workflowId,
            kind: 'workflow',
            trigger: policy.trigger,
            startedAt: initial.startedAt,
          }),
        )
        state.syncContextFromRecord(initial)
      })
      this.runtime.setActiveRun(runId, controller)
      this.runtime.setActiveSession(runId, session)
      this.runtime.setActiveWorkflow(workflowKey, runId)
    })

    this.startLeaseHeartbeat(taskId, runId)
    this.runEvents.publishStarted(taskId, context.data, workflow.name)
    const taskPromise = this.executeSession(session, workflowKey)
    this.runtime.trackRunTask(runId, taskPromise)
    return initial
  }

  /** Execute one node in the current workflow context without resetting it. */
  async runNode(
    taskId: string,
    workflowId: string,
    nodeId: string,
  ): Promise<RunRecord> {
    const record = await this.load(taskId)
    const workflow = findWorkflow(record.task, workflowId)
    const node = workflow.nodes[nodeId]
    if (node == null) {
      throw new WorkflowServiceError(
        'node-not-found',
        `node "${nodeId}" does not exist`,
      )
    }
    this.assertNodeUpgrades(taskId, workflow, nodeId)
    const workflowKey = `${taskId}:${workflowId}`
    const pausedSession = this.runtime.pausedSessionForWorkflow(
      taskId,
      workflowId,
    )
    if (
      this.runtime.hasActiveWorkflow(workflowKey) &&
      pausedSession === undefined
    ) {
      throw new WorkflowServiceError(
        'workflow-running',
        `workflow "${workflowId}" already has an active run`,
      )
    }
    const nodeKey = `${taskId}:${workflowId}:${nodeId}`
    if (this.runtime.hasActiveNode(nodeKey)) {
      throw new WorkflowServiceError(
        'node-running',
        `node "${nodeId}" is already running`,
      )
    }

    const executor = this.nestedExecutorResolver(taskId)(node)
    const globalSettings = await this.getGlobalTaskSettings()
    const controller = new AbortController()
    let settleNodeTask!: () => void
    const nodeTask = new Promise<void>((resolve) => {
      settleNodeTask = resolve
    })
    let activeContext!: WorkflowRunContext
    let runId = ''
    let createdContext = false
    let nodeStartedAt = ''
    let nodeExecutionId = ''
    const names = {
      workflowName: workflow.name,
      nodeName: node.name ?? nodeId,
    }

    await this.flushTaskRunState(taskId)
    await this.runs.withLock('runs', async () => {
      await this.repairTaskRunStateLocked(taskId)
      const taskState = await this.inspectTaskRunState(taskId)
      const now = new Date()
      const liveExecution = taskState.hasLiveExecution(now)
        ? taskState.execution
        : undefined
      if (liveExecution !== undefined) {
        if (
          liveExecution.kind === 'node' &&
          liveExecution.nodeId === nodeId
        ) {
          throw new WorkflowServiceError(
            'node-running',
            `node "${nodeId}" is already running`,
          )
        }
        throw new WorkflowServiceError(
          'workflow-running',
          `task "${taskId}" already has an active run`,
        )
      }
      const storedRuns = await this.listRuns({ taskId, workflowId })
      const stored =
        storedRuns.find((run) => run.contextVersion === 1) ?? storedRuns[0]
      if (stored !== undefined) {
        if (stored.nodeStates[nodeId]?.status === 'running') {
          throw new WorkflowServiceError(
            'node-running',
            `node "${nodeId}" is already running`,
          )
        }
        const runningOther = Object.values(stored.nodeStates).find(
          (state) => state.status === 'running',
        )
        if (stored.status === 'running' || runningOther !== undefined) {
          throw new WorkflowServiceError(
            'workflow-running',
            `workflow "${workflowId}" already has an active run`,
          )
        }
        activeContext = WorkflowRunContext.fromRecord(stored, workflow)
        createdContext = false
      } else if (pausedSession !== undefined) {
        activeContext = new WorkflowRunContext(
          pausedSession.runContext as RunRecord,
          workflow,
        )
        createdContext = false
      } else {
        const variables = resolveStartVariables(
          workflow,
          RunVariableScope.forStandaloneNode({
            taskInputs: taskInputParamValues(record.task.inputParams),
            runtime: browserSettingVariables(
              record.task,
              taskId,
              globalSettings,
              this.pwProfilesDir,
            ),
          }),
          { enforceRequired: false },
        )
        activeContext = WorkflowRunContext.freshNodeRun({
          taskId,
          workflowId,
          workflow,
          runId: this.idFactory(),
          variables,
        })
        createdContext = true
      }
      activeContext.configureWorkflow(workflow)
      runId = activeContext.runId
      // Preserve existing values while filling missing workflow input defaults.
      activeContext.runContext.variables = resolveStartVariables(
        workflow,
        activeContext.runContext.variables,
        { enforceRequired: false },
      )
      // Browser switches are runtime-owned; refresh them without clearing the
      // rest of the preserved workflow context.
      activeContext.runContext.variables = RunVariableScope.refreshRuntime(
        activeContext.runContext.variables,
        browserSettingVariables(
          record.task,
          taskId,
          globalSettings,
          this.pwProfilesDir,
        ),
      )
      activeContext.resetNode(nodeId)
      nodeStartedAt = new Date().toISOString()
      activeContext.beginNode(nodeId, names, nodeStartedAt)
      this.contexts.set(taskId, workflowId, activeContext)
      await this.runs.write(runId, activeContext.snapshot())
      nodeExecutionId = `node-${runId}-${nodeId}-${randomUUID()}`
      await this.enqueueTaskRunState(taskId, (state) => {
        state.clearExpiredExecution()
        state.setExecution(
          this.newTaskExecution({
            executionId: nodeExecutionId,
            rootRunId: activeContext.data.rootRunId ?? runId,
            workflowId,
            kind: 'node',
            nodeId,
            startedAt: nodeStartedAt,
          }),
        )
        state.syncContextFromRecord(activeContext.snapshot())
      })
      this.runtime.registerNodeRun(nodeKey, runId, controller, nodeTask)
    })

    this.startLeaseHeartbeat(taskId, nodeExecutionId)

    const active = activeContext
    const emitNodeChanged = (details: NodeChangedDetails): void => {
      this.runEvents.publishNodeChanged(taskId, active, details, {
        runKind: 'node',
      })
    }
    try {
      if (controller.signal.aborted) throw new Error('cancelled')
      emitNodeChanged({
        nodeId,
        status: 'running',
        startedAt: nodeStartedAt,
      })
      if (executor == null) {
        throw new Error(`no executor for node type "${node.typeKey}"`)
      }
      const source = runContextParamSource(active.runContext)
      const input = resolveParamTree(
        node.input,
        source,
        paramResolutionOptionsForNode(node),
      )
      const properties = resolveParamTree(node.properties, source)
      const output = await executor.execute({
        node,
        input,
        properties,
        signal: controller.signal,
        runContext: active.runContext,
        recordSession: (sessionId) => {
          active.setNodeSessionId(nodeId, sessionId)
        },
      })
      if (controller.signal.aborted) throw new Error('cancelled')
      const state = active.completeNode(nodeId, output, names)
      if (createdContext) {
        active.setRunStatus('completed', {
          ...(state.finishedAt !== undefined
            ? { finishedAt: state.finishedAt }
            : {}),
        })
      }
    } catch (error) {
      const message = formatNodeParamResolutionError(error, node)
      const state = active.failNode(nodeId, message, names)
      if (createdContext) {
        active.setRunStatus(
          controller.signal.aborted ? 'stopped' : 'failed',
          {
            ...(state.finishedAt !== undefined
              ? { finishedAt: state.finishedAt }
              : {}),
            error: message,
          },
        )
      }
    }
    const result = active.snapshot()
    try {
      await this.enqueueTaskRunState(taskId, (state) => {
        state.syncContextFromRecord(result)
        state.clearExecution(nodeExecutionId, this.ownerId)
      }).catch(() => undefined)
      await this.runs.write(runId, result).catch(() => undefined)
      await this.publishTableChanges(result)
      const finalState = active.data.nodeStates[nodeId]!
      emitNodeChanged({
        nodeId,
        status: finalState.status,
        ...(finalState.startedAt !== undefined
          ? { startedAt: finalState.startedAt }
          : {}),
        ...(finalState.finishedAt !== undefined
          ? { finishedAt: finalState.finishedAt }
          : {}),
        ...(finalState.error !== undefined
          ? { error: finalState.error }
          : {}),
      })
      return result
    } finally {
      this.stopLeaseHeartbeat(taskId, nodeExecutionId)
      settleNodeTask()
      this.runtime.finishNodeRun(nodeKey, runId)
    }
  }

  /** Stop an independently running node. */
  stopNodeRun(taskId: string, workflowId: string, nodeId: string): boolean {
    return this.runtime.abortNodeRun(`${taskId}:${workflowId}:${nodeId}`)
  }

  /** Read a run record. */
  /** Reset one counter node's runtime state for a run (editor debug reset). */
  async resetRunCounter(
    taskId: string,
    runId: string,
    nodeId: string,
  ): Promise<boolean> {
    await this.load(taskId)
    if (runId.trim().length === 0 || nodeId.trim().length === 0) {
      throw new WorkflowServiceError(
        'invalid-run-id',
        'runId and counter node id must not be empty',
      )
    }
    if (this.resetCounter == null) {
      throw new WorkflowServiceError(
        'counter-reset-unsupported',
        'counter reset is not available in this deployment',
      )
    }
    return this.resetCounter(taskId, runId.trim(), nodeId.trim())
  }

  async getRun(runId: string): Promise<RunRecord> {
    const record = await this.runs.read(runId)
    if (record == null) {
      throw new WorkflowServiceError(
        'run-not-found',
        `run "${runId}" does not exist`,
      )
    }
    return record
  }

  private recordHasActiveExecution(record: RunRecord): boolean {
    if (record.status === 'running') return true
    return Object.values(record.nodeStates).some(
      (state) => state.status === 'running',
    )
  }

  /** Delete one finished run and its nested child runs. */
  async deleteRun(runId: string): Promise<boolean> {
    const record = await this.getRun(runId)
    if (
      this.runtime.isRunBusy(runId) ||
      this.recordHasActiveExecution(record)
    ) {
      throw new WorkflowServiceError(
        'run-active',
        `run "${runId}" is still active; stop it before deleting`,
      )
    }
    await this.runs.flush(runId)
    const deleted = await this.runs.delete(runId)
    this.contexts.deleteIfRun(record.taskId, record.workflowId, runId)
    const deletedContexts = new Map<string, string>()
    for (const childId of await this.runs.list()) {
      const child = await this.runs.read(childId).catch(() => undefined)
      if (child?.parentRunId === runId) {
        await this.runs.flush(childId)
        await this.runs.delete(childId)
        this.contexts.deleteIfRun(child.taskId, child.workflowId, childId)
        deletedContexts.set(child.workflowId, childId)
      }
    }
    await this.enqueueTaskRunState(record.taskId, (state) => {
      if (state.contexts[record.workflowId]?.runId === runId) {
        state.removeContext(record.workflowId)
      }
      for (const [workflowId, childRunId] of deletedContexts) {
        if (state.contexts[workflowId]?.runId === childRunId) {
          state.removeContext(workflowId)
        }
      }
    }).catch(() => undefined)
    return deleted
  }

  /** Delete finished runs matching a task/workflow filter. */
  async deleteRuns(filter: RunFilter = {}): Promise<number> {
    const candidates: string[] = []
    const records = new Map<string, RunRecord>()
    for (const runId of await this.runs.list()) {
      const record = await this.runs.read(runId).catch(() => undefined)
      if (record == null) continue
      if (filter.taskId != null && record.taskId !== filter.taskId) continue
      if (
        filter.workflowId != null &&
        record.workflowId !== filter.workflowId
      ) {
        continue
      }
      if (
        this.runtime.isRunBusy(runId) ||
        this.recordHasActiveExecution(record)
      ) {
        continue
      }
      records.set(runId, record)
      candidates.push(runId)
    }
    // Include nested children of the matched runs.
    for (const runId of await this.runs.list()) {
      if (records.has(runId)) continue
      const record = await this.runs.read(runId).catch(() => undefined)
      if (record?.parentRunId != null && records.has(record.parentRunId)) {
        records.set(runId, record)
        candidates.push(runId)
      }
    }
    let deleted = 0
    for (const runId of candidates) {
      await this.runs.flush(runId)
      if (await this.runs.delete(runId)) deleted += 1
      const record = records.get(runId)
      if (record == null) continue
      this.contexts.deleteIfRun(record.taskId, record.workflowId, runId)
      await this.enqueueTaskRunState(record.taskId, (state) => {
        if (state.contexts[record.workflowId]?.runId === runId) {
          state.removeContext(record.workflowId)
        }
      }).catch(() => undefined)
    }
    return deleted
  }

  /** Node-id -> agent-session-id mapping for one run. */
  async getRunSessions(runId: string): Promise<Record<string, string>> {
    const record = await this.getRun(runId)
    return { ...(record.nodeSessionIds ?? {}) }
  }

  /** List run records, newest first. */
  async listRuns(filter: RunFilter = {}): Promise<RunRecord[]> {
    const records: RunRecord[] = []
    for (const runId of await this.runs.list()) {
      try {
        const record = await this.runs.read(runId)
        if (record == null) continue
        if (filter.taskId != null && record.taskId !== filter.taskId) continue
        if (
          filter.workflowId != null &&
          record.workflowId !== filter.workflowId
        ) {
          continue
        }
        if (filter.rootOnly === true && record.parentRunId != null) {
          continue
        }
        records.push(record)
      } catch {
        // Skip a corrupt record rather than hiding the rest.
      }
    }
    return records.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }

  /**
   * Request a pause at the next node boundary. Returns false when the run is
   * not active (already finished or not started).
   */
  async pauseRun(runId: string): Promise<boolean> {
    if (this.runtime.hasPausedSession(runId)) return true

    const session = this.runtime.activeSession(runId)
    if (session != null) {
      session.requestPause()
      return true
    }

    if ((await this.runs.read(runId)) == null) {
      throw new WorkflowServiceError(
        'run-not-found',
        `run "${runId}" does not exist`,
      )
    }
    return false
  }

  /**
   * Resume a paused run. `action` overrides the failed node's `resumeAction`.
   * After a user pause the run continues at the next node.
   */
  async resumeRun(
    runId: string,
    action?: NodeResumeAction,
  ): Promise<RunRecord> {
    const initialRecord = await this.getRun(runId)
    const workflowKey = `${initialRecord.taskId}:${initialRecord.workflowId}`
    let latestWorkflow: Workflow | undefined
    try {
      const latest = await this.load(initialRecord.taskId)
      latestWorkflow = latest.task.workflows.find(
        (workflow) => workflow.id === initialRecord.workflowId,
      )
    } catch {
      // Keep the paused session's snapshot if the task cannot be reloaded.
    }

    type ResumeDecision =
      | { kind: 'return'; record: RunRecord }
      | {
          kind: 'execute'
          original: RunRecord
          session: WorkflowRunSession
          workflowKey: string
        }

    await this.flushTaskRunState(initialRecord.taskId)
    const resumeController = new AbortController()
    const decision = await this.runs.withLock(
      'runs',
      async (): Promise<ResumeDecision> => {
        await this.repairTaskRunStateLocked(initialRecord.taskId)
        const latest = await this.getRun(runId)
        if (latest.status !== 'paused') {
          if (latest.status === 'running') {
            // Another process (or an overlapping request) already claimed
            // this resume. Return the current state instead of running again.
            return { kind: 'return', record: latest }
          }
          throw new WorkflowServiceError(
            'run-not-paused',
            `run "${runId}" is not paused`,
          )
        }
        const taskState = await this.inspectTaskRunState(latest.taskId)
        const now = new Date()
        const liveExecution = taskState.hasLiveExecution(now)
          ? taskState.execution
          : undefined
        if (
          liveExecution !== undefined &&
          liveExecution.executionId !== runId
        ) {
          throw new WorkflowServiceError(
            'workflow-running',
            `task "${latest.taskId}" already has an active run`,
          )
        }
        let workflow = latestWorkflow
        if (workflow === undefined) {
          try {
            const latestTask = await this.load(latest.taskId)
            workflow = latestTask.task.workflows.find(
              (item) => item.id === latest.workflowId,
            )
          } catch {
            workflow = undefined
          }
        }
        if (workflow === undefined) {
          throw new WorkflowServiceError(
            'workflow-not-found',
            `workflow "${latest.workflowId}" does not exist`,
          )
        }

        let session = this.runtime.pausedSession(runId)
        if (session == null) {
          const cached = this.contexts.get(latest.taskId, latest.workflowId)
          const context =
            cached?.runId === latest.runId && cached.data.status === 'paused'
              ? cached
              : WorkflowRunContext.fromRecord(latest, workflow)
          context.configureWorkflow(workflow)
          this.contexts.set(latest.taskId, latest.workflowId, context)
          const checkpoint =
            latest.checkpoint ??
            (latest.failedNodeId !== undefined ||
            latest.pausedNodeId !== undefined
              ? {
                  index: 0,
                  ...(latest.failedNodeId !== undefined
                    ? { failedNodeId: latest.failedNodeId }
                    : {}),
                  ...(latest.failedNodeId === undefined &&
                  latest.pausedNodeId !== undefined
                    ? { nextNodeId: latest.pausedNodeId }
                    : {}),
                }
              : undefined)
          session = new WorkflowRunSession(workflow, {
            taskId: latest.taskId,
            runId: latest.runId,
            variables: latest.variables,
            state: context,
            signal: resumeController.signal,
            ...(checkpoint !== undefined ? { checkpoint } : {}),
            resolveExecutor: this.nestedExecutorResolver(latest.taskId),
          })
          this.runtime.setActiveRun(runId, resumeController)
          this.runtime.setActiveSession(runId, session)
          this.runtime.setActiveWorkflow(workflowKey, runId)
        } else {
          session.syncWorkflow(workflow)
          this.contexts.configure(
            latest.taskId,
            latest.workflowId,
            workflow,
          )
        }

        // Claim the pause -> running transition before releasing the lock so
        // duplicate commands from other processes observe `running` and do
        // not start a second execution.
        const claimed: RunRecord = {
          ...latest,
          status: 'running',
        }
        delete claimed.finishedAt
        delete claimed.pausedNodeId
        delete claimed.failedNodeId
        delete claimed.error
        delete claimed.checkpoint
        await this.runs.write(runId, claimed)
        await this.enqueueTaskRunState(latest.taskId, (state) => {
          state.clearExpiredExecution()
          state.setExecution(
            this.newTaskExecution({
              executionId: runId,
              rootRunId: latest.rootRunId ?? runId,
              workflowId: latest.workflowId,
              kind: 'workflow',
              startedAt: latest.startedAt,
            }),
          )
          state.syncContextFromRecord(claimed)
        })
        return {
          kind: 'execute',
          original: latest,
          session,
          workflowKey,
        }
      },
    )
    if (decision.kind === 'return') return decision.record

    const { original, session, workflowKey: key } = decision
    this.startLeaseHeartbeat(original.taskId, runId)
    this.runtime.deletePausedSession(runId)
    this.runEvents.publishStarted(original.taskId, original)
    let settleResume!: () => void
    this.runtime.trackRunTask(
      runId,
      new Promise<void>((resolve) => {
        settleResume = resolve
      }),
    )

    try {
      try {
        const result = await session.resume(action)
        const saved = await this.persistResult(runId, result)
        if (result.status === 'paused') {
          this.runtime.setPausedSession(runId, session)
        } else {
          this.cleanupRun(runId, key)
        }
        return saved
      } catch (error) {
        await this.runs
          .withLock('runs', async () => {
            const current = await this.runs.read(runId)
            if (current?.status === 'running') {
              await this.runs.write(runId, original)
            }
          })
          .catch(() => undefined)
        await this.enqueueTaskRunState(original.taskId, (state) => {
          state.syncContextFromRecord(original)
          state.clearExecution(runId, this.ownerId)
        }).catch(() => undefined)
        this.stopLeaseHeartbeat(original.taskId, runId)
        this.runtime.setPausedSession(runId, session)
        throw error
      }
    } finally {
      settleResume()
    }
  }

  /** Cancel an active or paused run. Returns false when it already finished. */
  async cancelRun(runId: string): Promise<boolean> {
    const paused = this.runtime.pausedSession(runId)
    if (paused != null) {
      const record = await this.getRun(runId)
      const stopped: RunRecord = {
        ...record,
        status: 'stopped',
        finishedAt: new Date().toISOString(),
        error: 'cancelled',
      }
      delete stopped.checkpoint
      delete stopped.pausedNodeId
      delete stopped.failedNodeId
      await this.runs.write(runId, stopped)
      await this.enqueueTaskRunState(stopped.taskId, (state) => {
        state.syncContextFromRecord(stopped)
      }).catch(() => undefined)
      this.runEvents.publishFinished(stopped)
      this.runtime.deletePausedSession(runId)
      this.runtime.activeController(runId)?.abort()
      this.cleanupRun(runId, `${record.taskId}:${record.workflowId}`)
      return true
    }

    const controller = this.runtime.activeController(runId)
    if (controller != null) {
      controller.abort()
      this.runtime.activeSession(runId)?.cancel()
      return true
    }
    const record = await this.runs.read(runId)
    if (record == null) {
      throw new WorkflowServiceError(
        'run-not-found',
        `run "${runId}" does not exist`,
      )
    }
    if (record.status === 'paused' || record.status === 'running') {
      if (this.recordHasActiveExecution(record)) {
        const taskState = await this.taskRunStates.read(record.taskId)
        const execution = taskState?.execution
        if (
          execution !== undefined &&
          Date.parse(execution.leaseExpiresAt) > Date.now() &&
          !this.runtime.isRunBusy(runId)
        ) {
          throw new WorkflowServiceError(
            'run-active',
            `run "${runId}" is executing in another process`,
          )
        }
      }
      const stopped: RunRecord = {
        ...record,
        status: 'stopped',
        finishedAt: new Date().toISOString(),
        error: 'cancelled',
      }
      delete stopped.checkpoint
      delete stopped.pausedNodeId
      delete stopped.failedNodeId
      await this.runs.write(runId, stopped)
      await this.enqueueTaskRunState(stopped.taskId, (state) => {
        state.syncContextFromRecord(stopped)
      }).catch(() => undefined)
      this.runEvents.publishFinished(stopped)
      this.cleanupRun(runId, `${record.taskId}:${record.workflowId}`)
      return true
    }
    return false
  }

  private async executeSession(
    session: WorkflowRunSession,
    workflowKey: string,
  ): Promise<void> {
    const runId = session.runContext.runId
    try {
      const result = await session.run()
      await this.persistResult(runId, result)
      if (result.status === 'paused') {
        this.runtime.setPausedSession(runId, session)
      } else {
        this.cleanupRun(runId, workflowKey)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const finishedAt = new Date().toISOString()
      const base = session.runContext as RunRecord
      const cached = this.contexts.get(base.taskId, base.workflowId)
      if (cached?.runId === runId) {
        cached.setRunStatus('failed', { finishedAt, error: message })
      }
      const source =
        cached?.runId === runId
          ? cached.snapshot()
          : (() => {
              const {
                checkpoint: _checkpoint,
                pausedNodeId: _pausedNodeId,
                failedNodeId: _failedNodeId,
                error: _error,
                ...rest
              } = base
              return rest
            })()
      const failed: RunRecord = {
        ...source,
        status: 'failed',
        finishedAt,
        error: message,
      }
      await this.flushTaskRunState(failed.taskId).catch(() => undefined)
      await this.flushTaskSnapshots(failed.taskId).catch(() => undefined)
      await this.enqueueTaskRunState(failed.taskId, (state) => {
        state.syncContextFromRecord(failed)
        state.clearExecution(runId, this.ownerId)
      }).catch(() => undefined)
      this.stopLeaseHeartbeat(failed.taskId, runId)
      await this.runs.flush(runId)
      await this.runs.write(runId, failed).catch(() => undefined)
      this.runEvents.publishFinished(failed)
      this.cleanupRun(runId, workflowKey)
    }
  }

  private async persistResult(
    runId: string,
    result: RunWorkflowResult,
  ): Promise<RunRecord> {
    const shared = result.context as RunRecord
    if (result.error !== undefined) shared.error = result.error
    else delete shared.error
    if (result.pausedNodeId !== undefined) {
      shared.pausedNodeId = result.pausedNodeId
    } else {
      delete shared.pausedNodeId
    }
    if (result.failedNodeId !== undefined) {
      shared.failedNodeId = result.failedNodeId
    } else {
      delete shared.failedNodeId
    }
    const record: RunRecord = {
      ...shared,
    }
    await this.flushTaskRunState(record.taskId)
    await this.flushTaskSnapshots(record.taskId)
    await this.enqueueTaskRunState(record.taskId, (state) => {
      state.syncContextFromRecord(record)
      state.clearExecution(runId, this.ownerId)
    })
    this.stopLeaseHeartbeat(record.taskId, runId)
    await this.runs.flush(runId)
    await this.runs.write(runId, record)
    this.runEvents.publishFinished(record)
    await this.publishTableChanges(record)
    return record
  }

  private readonly publishedTableStates = new Set<string>()

  private async publishTableChanges(record: RunRecord): Promise<void> {
    const loaded = await this.load(record.taskId).catch(() => undefined)
    const workflow = loaded?.task.workflows.find(
      (item) => item.id === record.workflowId,
    )
    if (workflow === undefined) return
    for (const state of Object.values(record.nodeStates)) {
      this.publishTableNode(record.taskId, record.runId, workflow, state)
    }
  }

  private publishTableNode(
    taskId: string,
    runId: string,
    workflow: Workflow,
    state: NodeRunState,
  ): void {
    if (state.status !== 'completed') return
    const node = workflow.nodes[state.nodeId]
    if (node === undefined || !node.typeKey.startsWith('data.table_')) return
    const key = `${runId}:${state.nodeId}:${state.finishedAt ?? ''}`
    if (this.publishedTableStates.has(key)) return
    this.publishedTableStates.add(key)
    const tableId = node.input.children.find(
      (child) => child.name === 'table',
    )?.value
    this.events.publish({
      type: 'table.changed',
      taskId,
      workflowId: workflow.id,
      ...(typeof tableId === 'string' ? { tableId } : {}),
      payload: { operation: 'run', nodeId: state.nodeId },
    })
    if (this.publishedTableStates.size > 5000) {
      this.publishedTableStates.clear()
    }
  }

  private cleanupRun(runId: string, workflowKey: string): void {
    this.runtime.cleanupRun(runId, workflowKey)
  }

  private taskView(record: {
    task: Task
    workflowRevisions: Record<string, number>
  }): TaskView {
    return toTaskView(record, this.migrationIssues.get(record.task.id))
  }

  private async withRunSummary(view: TaskView): Promise<TaskView> {
    let taskState = await this.taskRunStates.read(view.id)
    if (taskState !== undefined) {
      const execution = taskState.execution
      const live =
        execution !== undefined &&
        taskState.status === 'running' &&
        Date.parse(execution.leaseExpiresAt) > Date.now()
      const stale =
        !live &&
        (execution !== undefined ||
          taskState.lastNode?.status === 'running' ||
          Object.values(taskState.contexts ?? {}).some(
            (ref) =>
              ref.status === 'running' ||
              ref.lastNode?.status === 'running',
          ))
      if (stale) {
        await this.runs
          .withLock('runs', () => this.repairTaskRunStateLocked(view.id))
          .catch(() => undefined)
        taskState = await this.taskRunStates.read(view.id)
      }
    }
    let runCount: number
    let lastNode
    let lastRunAt: string | undefined
    let lastRunStatus: TaskRunState['status'] | undefined
    let lastRunId: string | undefined
    let runRevision: number | undefined
    if (taskState !== undefined) {
      const effective = new TaskRunStateAggregate(taskState)
      effective.recomputeSummary()
      const current = effective.data
      runRevision = current.revision
      const contexts = Object.values(current.contexts ?? {})
      if (contexts.length === 0) {
        return { ...view, runCount: 0, runRevision: current.revision }
      }
      runCount = contexts.length
      lastNode = current.lastNode
      lastRunAt = current.lastRunAt
      lastRunStatus = current.status
      lastRunId = current.lastRunId
    } else {
      const runs = await this.listRuns({ taskId: view.id })
      if (runs.length === 0) return view
      const summary = new TaskRunSummary(runs)
      runCount = summary.runCount
      lastNode = summary.lastNode
      lastRunAt = summary.lastRunAt
      lastRunStatus = summary.lastRunStatus
      lastRunId = summary.lastRunId
    }
    const lastRunPath =
      lastNode?.path !== undefined && lastNode.path.length > 0
        ? lastNode.path.join(' / ')
        : undefined
    return {
      ...view,
      runCount,
      ...(lastRunAt !== undefined ? { lastRunAt } : {}),
      ...(lastRunStatus !== undefined ? { lastRunStatus } : {}),
      ...(lastRunId !== undefined ? { lastRunId } : {}),
      ...(lastNode !== undefined ? { lastNode } : {}),
      ...(lastNode !== undefined
        ? {
            lastRunWorkflowName: lastNode.workflowName,
            lastRunNodeId: lastNode.nodeId,
            lastRunNodeName: lastNode.nodeName,
          }
        : {}),
      ...(lastRunPath !== undefined ? { lastRunPath } : {}),
      ...(runRevision !== undefined ? { runRevision } : {}),
    }
  }

  private async load(taskId: string) {
    this.requireTaskId(taskId)
    const text = await this.store.read(taskId)
    if (text === undefined) {
      throw new WorkflowServiceError(
        'task-not-found',
        `task "${taskId}" does not exist`,
      )
    }
    try {
      const record = parseTaskDocumentRecord(text)
      migrateTaskBrowserDefaults(record.task)
      const upgraded = this.upgradeTaskInPlace(record.task)
      for (const workflow of record.task.workflows) {
        normalizeFixedOutputsInWorkflow(workflow, this.capabilities)
      }
      this.migrationIssues.set(taskId, upgraded.issues)
      if (upgraded.changed) {
        await this.persistTask(
          taskId,
          serializeTaskDocument(record.task, {
            workflowRevisions: record.workflowRevisions,
          }),
        )
      }
      return record
    } catch (error) {
      throw new WorkflowServiceError(
        'invalid-task',
        `task "${taskId}" could not be parsed: ${String(error)}`,
      )
    }
  }

  private upgradeTaskInPlace(task: Task): {
    changed: boolean
    issues: NodeUpgradeIssue[]
  } {
    let changed = migrateLegacyReferences(task)
    if (migrateTaskVariablesToInputParams(task)) changed = true
    for (const workflow of task.workflows) {
      if (migrateWorkflowKeyValueReferences(workflow)) changed = true
      if (migrateScriptRunOutputFields(workflow)) changed = true
      if (migrateApiMethodResponseOutput(workflow)) changed = true
      for (const node of Object.values(workflow.nodes)) {
        if (ensurePlaywrightIndependentTabField(node)) changed = true
        if (migratePlaywrightSelectorFields(node)) {
          changed = true
        }
        if (node.typeKey !== 'data.table_write') continue
        const rows = node.input.children.find(
          (child) => child.name === 'rows',
        )
        if (rows !== undefined && rows.editor !== 'table-rows') {
          rows.editor = 'table-rows'
          changed = true
        }
      }
    }
    const issues: NodeUpgradeIssue[] = []
    if (task.schemaVersion < 3) {
      migrateTaskNodeInstances(task)
      for (const workflow of task.workflows) {
        for (const node of Object.values(workflow.nodes)) {
          node.version = 1
        }
      }
      changed = true
    }
    if (task.schemaVersion < TASK_SCHEMA_VERSION) {
      task.schemaVersion = TASK_SCHEMA_VERSION
      changed = true
    }
    for (const workflow of task.workflows) {
      const result = upgradeWorkflowNodes(
        workflow,
        this.capabilities,
        this.nodeUpgrades,
      )
      issues.push(...result.issues)
      if (result.changed) changed = true
      for (const node of Object.values(workflow.nodes)) {
        if (normalizeIfReferences(node)) changed = true
      }
    }
    return { changed, issues }
  }

  private assertNodeUpgrades(
    taskId: string,
    workflow: Workflow,
    nodeId?: string,
  ): void {
    const issues = this.migrationIssues.get(taskId) ?? []
    const relevant = issues.filter(
      (issue) =>
        issue.workflowId === workflow.id &&
        (nodeId === undefined || issue.nodeId === nodeId),
    )
    if (relevant.length > 0) {
      throw new WorkflowServiceError(
        'node-upgrade-required',
        relevant[0]!.message,
      )
    }
  }

  private persistTask(taskId: string, content: string): Promise<void> {
    const previous = this.persistQueues.get(taskId) ?? Promise.resolve()
    const next = previous.then(
      () => this.store.write(taskId, content),
      () => this.store.write(taskId, content),
    )
    this.persistQueues.set(taskId, next.catch(() => undefined))
    return next
  }

  private async save(
    taskId: string,
    record: {
      task: Task
      workflowRevisions: Record<string, number>
    },
  ): Promise<void> {
    await this.persistTask(
      taskId,
      serializeTaskDocument(record.task, {
        workflowRevisions: record.workflowRevisions,
      }),
    )
  }

  private requireTaskId(taskId: string): void {
    if (!isValidTaskId(taskId)) {
      throw new WorkflowServiceError(
        'invalid-task-id',
        `invalid task id "${taskId}"`,
      )
    }
  }

  private runExclusive<T>(
    key: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve()
    const next = previous.then(operation, operation)
    this.queues.set(
      key,
      next.catch(() => undefined),
    )
    return next
  }
}

class MemoryPartitionStore implements PartitionStore {
  private partitions: PartitionView[] = []

  async list(): Promise<PartitionView[]> {
    return [...this.partitions]
  }

  async write(partitions: readonly PartitionView[]): Promise<void> {
    this.partitions = [...partitions]
  }
}

function normalizeGlobalTaskSettings(
  input: Partial<GlobalTaskSettings> | undefined,
): GlobalTaskSettings {
  return {
    browserOverrideEnabled: input?.browserOverrideEnabled === true,
    showBrowserWindow: input?.showBrowserWindow === true,
    isolatedBrowser: input?.isolatedBrowser !== false,
  }
}

class MemoryGlobalTaskSettingsStore implements GlobalTaskSettingsStore {
  private value: GlobalTaskSettings | undefined

  async read(): Promise<GlobalTaskSettings | undefined> {
    return this.value
  }

  async write(settings: GlobalTaskSettings): Promise<void> {
    this.value = settings
  }
}

function normalizeUiState(input: Partial<UiState> | undefined): UiState {
  const activePartitionId =
    typeof input?.activePartitionId === 'string'
      ? input.activePartitionId.trim()
      : ''
  return activePartitionId.length > 0 ? { activePartitionId } : {}
}

class MemoryUiStateStore implements UiStateStore {
  private value: UiState | undefined

  async read(): Promise<UiState | undefined> {
    return this.value
  }

  async write(state: UiState): Promise<void> {
    this.value = state
  }
}

class MemoryRunRecordStore implements RunRecordStore {
  private readonly records = new Map<string, RunRecord>()

  async read(runId: string): Promise<RunRecord | undefined> {
    return this.records.get(runId)
  }

  async write(runId: string, record: RunRecord): Promise<void> {
    this.records.set(runId, record)
  }

  async list(): Promise<string[]> {
    return [...this.records.keys()].sort()
  }

  async delete(runId: string): Promise<boolean> {
    return this.records.delete(runId)
  }
}

function createImportBackup(
  record: {
    task: Task
    workflowRevisions: Record<string, number>
  },
  reason = 'replace-import',
): NonNullable<Task['importBackup']> {
  const snapshot = structuredClone(record.task)
  delete snapshot.importBackup
  delete snapshot.importBackups
  delete snapshot.issueBackups
  return {
    createdAt: new Date().toISOString(),
    reason,
    document: serializeTaskDocument(snapshot, {
      workflowRevisions: record.workflowRevisions,
    }),
  }
}

function nextIssueBackups(
  task: Task,
  record: {
    task: Task
    workflowRevisions: Record<string, number>
  },
  reason: string,
): NonNullable<Task['issueBackups']> {
  const backups = [...(task.issueBackups ?? [])]
  backups.push(createImportBackup(record, reason))
  return backups.slice(-5)
}

function nextImportBackups(
  task: Task,
  record: { task: Task; workflowRevisions: Record<string, number> },
): NonNullable<Task['importBackups']> {
  const backups = [...(task.importBackups ?? [])]
  if (backups.length === 0 && task.importBackup !== undefined) {
    backups.push(task.importBackup)
  }
  backups.push(createImportBackup(record))
  return backups.slice(-5)
}

function toReplaceNode(node: NodeInstance): ImportReplaceNode {
  return { id: node.id, name: node.name, typeKey: node.typeKey }
}

function toReplaceConnection(connection: {
  id: string
  sourceId: string
  targetId: string
}): ImportReplaceConnection {
  return {
    id: connection.id,
    sourceId: connection.sourceId,
    targetId: connection.targetId,
  }
}

function nodeSignature(node: NodeInstance): string {
  return JSON.stringify(node)
}

function legacyScriptStub(details: string): string {
  const comment = details
    .split('\n')
    .slice(0, 40)
    .map((line) => `// ${line}`)
    .join('\n')
  return [
    '// TODO: 将旧版脚本重写为 DataMarten Node ESM。',
    '// 旧版脚本来源信息：',
    comment,
    "console.log('TODO: migrate legacy script');",
  ].join('\n')
}

function taskInputParamId(
  taskId: string,
  index: number,
  name: string,
): string {
  return `task/${taskId}/inputParams/${index}/${name}`
}

function taskVariableToInputParam(
  taskId: string,
  variable: TaskVariable,
  index: number,
  existing?: ParamNode,
): ParamNode {
  const name = variable.name.trim()
  const param: ParamNode =
    existing !== undefined
      ? structuredClone(existing)
      : {
          id: taskInputParamId(taskId, index, name),
          name,
          valueType: variable.valueType,
          children: [],
        }
  param.name = name
  param.valueType = variable.valueType
  if (!Array.isArray(param.children)) param.children = []
  if (variable.value !== undefined) {
    param.value = structuredClone(variable.value)
  } else {
    delete param.value
  }
  if (variable.defaultValue !== undefined) {
    param.defaultValue = structuredClone(variable.defaultValue)
  } else {
    delete param.defaultValue
  }
  if (variable.description !== undefined) {
    param.description = variable.description
  } else {
    delete param.description
  }
  return param
}

function normalizeTaskInputParams(
  taskId: string,
  inputParams: readonly ParamNode[],
): ParamNode[] {
  const names = new Set<string>()
  return inputParams.map((param, index) => {
    const name = param.name.trim()
    if (name.length === 0) {
      throw new WorkflowServiceError(
        'invalid-input-param',
        'input parameter name must not be empty',
      )
    }
    if (name.startsWith('__')) {
      throw new WorkflowServiceError(
        'invalid-input-param',
        `input parameter name must not start with __: "${name}"`,
      )
    }
    if (names.has(name)) {
      throw new WorkflowServiceError(
        'invalid-input-param',
        `duplicate input parameter "${name}"`,
      )
    }
    names.add(name)
    const normalized = structuredClone(param)
    normalized.name = name
    if (
      typeof normalized.id !== 'string' ||
      normalized.id.trim().length === 0
    ) {
      normalized.id = taskInputParamId(taskId, index, name)
    }
    if (!Array.isArray(normalized.children)) normalized.children = []
    return normalized
  })
}

function migrateTaskVariablesToInputParams(task: Task): boolean {
  if (task.variables === undefined) return false
  const existing = task.inputParams ?? []
  const names = new Set(existing.map((param) => param.name))
  const converted: ParamNode[] = []
  task.variables.forEach((variable, index) => {
    const name = variable.name.trim()
    if (name.length === 0 || names.has(name)) return
    names.add(name)
    converted.push(
      taskVariableToInputParam(
        task.id,
        { ...variable, name },
        existing.length + index,
      ),
    )
  })
  const merged = [...existing, ...converted]
  if (merged.length > 0) task.inputParams = merged
  else delete task.inputParams
  delete task.variables
  return true
}

function taskInputParamValue(param: ParamNode): unknown {
  if (param.value !== undefined) return param.value
  if (param.defaultValue !== undefined) return param.defaultValue
  if (param.children.length === 0) return undefined
  if (param.valueType === 'array') {
    return param.children.map((child) => taskInputParamValue(child))
  }
  const result: Record<string, unknown> = {}
  for (const child of param.children) {
    const value = taskInputParamValue(child)
    if (value !== undefined) result[child.name] = value
  }
  return result
}

function taskInputParamValues(
  inputParams: readonly ParamNode[] | undefined,
): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const param of inputParams ?? []) {
    if (param.name.startsWith('__')) continue
    const value = taskInputParamValue(param)
    if (value !== undefined) values[param.name] = value
  }
  return values
}

function legacyTaskVariablesFromInputParams(
  inputParams: readonly ParamNode[] | undefined,
): TaskVariable[] | undefined {
  if (inputParams === undefined || inputParams.length === 0) return undefined
  return inputParams.map((param) => ({
    name: param.name,
    valueType: param.valueType,
    ...(param.value !== undefined
      ? { value: structuredClone(param.value) }
      : {}),
    ...(param.defaultValue !== undefined
      ? { defaultValue: structuredClone(param.defaultValue) }
      : {}),
    ...(param.description !== undefined
      ? { description: param.description }
      : {}),
  }))
}


/** Upgrade persisted node instances that predate a capability contract change. */
const PLAYWRIGHT_BASE_OUTPUT = ['ok', 'action', 'url', 'title']

function playwrightOutputNamesForAction(action: string): string[] {
  const base = PLAYWRIGHT_BASE_OUTPUT
  switch (action) {
    case 'open':
    case 'goto':
    case 'go_back':
    case 'go_forward':
    case 'reload':
      return [...base, 'waitUntil']
    case 'close':
      return ['ok', 'action', 'closed']
    case 'close_tab':
      return [...base, 'closed', 'pages', 'pageCount']
    case 'config_print':
      return [...base, 'browser', 'version', 'userAgent']
    case 'fill':
      return [...base, 'submitted']
    case 'select':
      return [...base, 'selected']
    case 'upload':
      return [...base, 'uploaded']
    case 'resize':
      return [...base, 'width', 'height']
    case 'wait':
      return [...base, 'selector', 'state']
    case 'session':
      return [...base, 'pages', 'pageCount', 'browser', 'closed']
    case 'storage':
      return [
        ...base,
        'outputFile',
        'loaded',
        'pages',
        'cookies',
        'origins',
        'state',
      ]
    case 'storage_data':
      return [...base, 'value', 'items']
    case 'attach':
      return [...base, 'browser']
    case 'cookie':
      return [...base, 'cookies', 'cookieCount']
    case 'network':
      return [...base, 'requests']
    case 'route':
      return [...base, 'routes', 'pattern', 'mode']
    case 'snapshot':
      return [...base, 'snapshot']
    case 'screenshot':
    case 'pdf':
      return [...base, 'outputFile']
    case 'tracing':
      return [...base, 'outputFile', 'tracing']
    case 'dialog':
      return [...base, 'message', 'dialogType', 'accepted']
    case 'tabs':
      return [...base, 'pages', 'pageCount']
    case 'mouse':
      return [...base, 'x', 'y']
    case 'get_element_html':
      return [...base, 'html', 'iframes']
    case 'get_attribute':
      return [...base, 'value']
    case 'get_page_info':
      return [...base, 'userAgent', 'viewport']
    case 'testing':
      return [...base, 'value', 'matched']
    case 'eval':
      return [...base, 'result']
    case 'request':
      return [
        ...base,
        'status',
        'statusText',
        'contentType',
        'outputFile',
        'fileName',
        'fileSize',
        'body',
        'json',
      ]
    default:
      return base
  }
}

function playwrightOutputType(
  action: string,
  name: string,
): ParamNode['valueType'] {
  if (
    (action === 'session' || action === 'tabs' || action === 'close_tab') &&
    name === 'pages'
  ) {
    return 'array'
  }
  if (action === 'storage' && name === 'pages') return 'integer'
  if (action === 'cookie' && name === 'cookies') return 'array'
  if (action === 'storage' && name === 'state') return 'object'
  if (action === 'storage_data' && name === 'items') return 'object'
  if (action === 'get_element_html' && name === 'iframes') return 'array'
  switch (name) {
    case 'ok':
    case 'closed':
    case 'submitted':
    case 'tracing':
    case 'matched':
    case 'accepted':
      return 'boolean'
    case 'uploaded':
    case 'width':
    case 'height':
    case 'pages':
    case 'pageCount':
    case 'cookies':
    case 'cookieCount':
    case 'origins':
    case 'routes':
    case 'x':
    case 'y':
    case 'status':
    case 'fileSize':
      return 'integer'
    case 'selected':
    case 'cookies':
    case 'requests':
      return 'array'
    case 'viewport':
    case 'state':
    case 'result':
    case 'json':
      return 'object'
    default:
      return 'string'
  }
}

function playwrightOutputTitle(action: string, name: string): string {
  if (name === 'selector' && action === 'wait') return '等待选择器'
  if (name === 'state' && action === 'storage') return '存储状态'
  if (name === 'value') {
    if (action === 'get_attribute') return '属性值'
    if (action === 'storage_data') return '存储值'
    return '测试结果值'
  }
  if (name === 'items' && action === 'storage_data') return '全部存储项'
  const titles: Record<string, string> = {
    ok: '是否成功',
    action: '动作',
    url: '页面地址',
    title: '页面标题',
    waitUntil: '等待条件',
    closed: '是否已关闭',
    browser: '浏览器类型',
    version: '浏览器版本',
    userAgent: 'User-Agent',
    submitted: '是否已提交',
    selected: '已选值',
    uploaded: '上传数量',
    width: '宽度',
    height: '高度',
    state: '等待状态',
    pages: '页面地址列表',
    pageCount: '页面数量',
    outputFile: '输出文件',
    loaded: '加载来源',
    cookies: 'Cookie 列表',
    cookieCount: 'Cookie 数量',
    origins: '来源数量',
    requests: '网络请求列表',
    routes: '路由数量',
    pattern: '匹配模式',
    mode: '处理模式',
    snapshot: '页面快照',
    tracing: '是否已开始追踪',
    message: '对话框内容',
    dialogType: '对话框类型',
    accepted: '是否已接受',
    x: 'X 坐标',
    y: 'Y 坐标',
    html: 'HTML 内容',
    viewport: '视口尺寸',
    matched: '是否匹配预期',
    result: '脚本执行结果',
    status: 'HTTP 状态码',
    statusText: 'HTTP 状态文本',
    contentType: '响应 Content-Type',
    fileName: '二进制文件名',
    fileSize: '二进制文件大小',
    body: '响应文本',
    json: '响应 JSON',
  }
  return titles[name] ?? name
}

function buildFixedOutputNodes(
  fields: readonly NodeType['output']['fields'][number][],
  existing: readonly ParamNode[],
): ParamNode[] {
  const oldByName = new Map(existing.map((child) => [child.name, child]))
  return fields.map((field) => {
    const child: ParamNode =
      oldByName.get(field.name) ?? {
        id: randomUUID(),
        name: field.name,
        valueType: field.valueType,
        children: [],
      }
    child.name = field.name
    child.valueType = field.valueType
    if (field.title !== undefined) child.title = field.title
    else delete child.title
    if (field.description !== undefined) child.description = field.description
    else delete child.description
    if (field.required === true) child.required = true
    else delete child.required
    if (field.defaultValue !== undefined) {
      child.defaultValue = field.defaultValue
    } else {
      delete child.defaultValue
    }
    if (field.editor !== undefined) child.editor = field.editor
    else delete child.editor
    if (field.options !== undefined) child.options = [...field.options]
    else delete child.options
    if (field.order !== undefined) child.order = field.order
    else delete child.order
    if (field.visible !== undefined) child.visible = field.visible
    else delete child.visible
    child.children =
      field.children !== undefined
        ? buildFixedOutputNodes(field.children, child.children ?? [])
        : []
    return child
  })
}

function normalizeFixedOutputsInWorkflow(
  workflow: Workflow,
  capabilities: CapabilitySource,
): void {
  for (const node of Object.values(workflow.nodes)) {
    const type = capabilities.get(node.typeKey)
    if (type === undefined || type.output.allowAdditional === true) continue
    node.output.children = buildFixedOutputNodes(
      type.output.fields,
      node.output.children,
    )
  }
}

function clearStaleBlobValues(children: ParamNode[]): void {
  for (const child of children) {
    if (typeof child.value === 'string' && child.value.startsWith('blob:')) {
      delete child.value
    }
    if (child.children.length > 0) clearStaleBlobValues(child.children)
  }
}

function selectorItemsFromParam(param: ParamNode): ParamNode[] {
  const items: ParamNode[] = []
  const pushValue = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const line of value.split(/\r?\n/)) {
        const text = line.trim()
        if (text.length === 0) continue
        items.push({
          id: randomUUID(),
          name: `[${items.length}]`,
          valueType: 'string',
          value: text,
          children: [],
        })
      }
      return
    }
    if (Array.isArray(value)) {
      for (const entry of value) pushValue(entry)
      return
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      pushValue(String(value))
    }
  }
  const pushRef = (ref: string): void => {
    items.push({
      id: randomUUID(),
      name: `[${items.length}]`,
      valueType: 'string',
      ref,
      children: [],
    })
  }
  if (param.children.length > 0) {
    for (const child of param.children) {
      if (child.ref !== undefined && child.ref !== '') {
        pushRef(child.ref)
      } else if (child.value !== undefined && child.value !== null) {
        pushValue(child.value)
      }
    }
    return items
  }
  if (param.ref !== undefined && param.ref !== '') {
    pushRef(param.ref)
    return items
  }
  if (param.value !== undefined && param.value !== null) {
    pushValue(param.value)
  }
  return items
}

function mergeSelectorItems(...groups: ParamNode[][]): ParamNode[] {
  const result: ParamNode[] = []
  const seen = new Set<string>()
  for (const items of groups) {
    for (const item of items) {
      const key =
        item.ref !== undefined
          ? `ref:${item.ref}`
          : `value:${String(item.value ?? '')}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push({
        id: item.id || randomUUID(),
        name: `[${result.length}]`,
        valueType: item.valueType ?? 'string',
        children: [],
        ...(item.ref !== undefined ? { ref: item.ref } : {}),
        ...(item.value !== undefined ? { value: item.value } : {}),
      })
    }
  }
  return result
}

function migrateSelectorListField(
  children: ParamNode[],
  fieldName: string,
  legacyFieldName?: string,
): boolean {
  const field = children.find((child) => child.name === fieldName)
  const legacyField =
    legacyFieldName === undefined
      ? undefined
      : children.find((child) => child.name === legacyFieldName)
  if (field === undefined) {
    if (legacyField === undefined) return false
    const items = mergeSelectorItems(selectorItemsFromParam(legacyField))
    const created: ParamNode = {
      id: randomUUID(),
      name: fieldName,
      valueType: 'array',
      title: '选择器',
      value: [],
      children: items,
    }
    children.splice(children.indexOf(legacyField), 1, created)
    return true
  }
  const legacyShape =
    typeof field.value === 'string' ||
    field.ref !== undefined ||
    (field.value !== undefined && !Array.isArray(field.value))
  if (
    field.valueType === 'array' &&
    legacyField === undefined &&
    !legacyShape
  ) {
    return false
  }
  const items = mergeSelectorItems(
    selectorItemsFromParam(field),
    ...(legacyField === undefined
      ? []
      : [selectorItemsFromParam(legacyField)]),
  )
  field.valueType = 'array'
  field.value = []
  field.children = items
  delete field.ref
  delete field.required
  delete field.editor
  if (legacyField !== undefined) {
    children.splice(children.indexOf(legacyField), 1)
  }
  return true
}

function migratePlaywrightSelectorFields(node: NodeInstance): boolean {
  if (!node.typeKey.startsWith('browser.playwright.')) return false
  const action = node.typeKey.slice('browser.playwright.'.length)
  let changed = migrateSelectorListField(
    node.input.children,
    'selector',
    action === 'get_element_html' ? 'selectors' : undefined,
  )
  if (action === 'drag') {
    if (migrateSelectorListField(node.input.children, 'source')) changed = true
    if (migrateSelectorListField(node.input.children, 'target')) changed = true
  }
  if (action === 'snapshot' || action === 'screenshot') {
    if (migrateSelectorListField(node.input.children, 'target')) changed = true
  }
  return changed
}

function ensurePlaywrightIndependentTabField(node: NodeInstance): boolean {
  if (node.typeKey !== 'browser.playwright.open') return false
  if (node.input.children.some((child) => child.name === 'useIndependentTab')) {
    return false
  }
  const urlIndex = node.input.children.findIndex(
    (child) => child.name === 'url',
  )
  node.input.children.splice(urlIndex >= 0 ? urlIndex + 1 : 0, 0, {
    id: randomUUID(),
    name: 'useIndependentTab',
    valueType: 'boolean',
    value: true,
    defaultValue: true,
    title: '使用独立标签页',
    description:
      '开启时（默认）当前工作流在共享浏览器上下文中使用独立标签页，父子流程页面互不覆盖；关闭时复用任务共享页面，恢复多个流程共用同一页面的行为。',
    children: [],
  })
  return true
}

function migrateTaskNodeInstances(task: Task): void {
  for (const workflow of task.workflows) {
    const legacyCounterIds = new Map<string, string>()
    const counterNodeIds = new Set<string>()
    for (const node of Object.values(workflow.nodes)) {
      if (node.typeKey !== 'flow.counter') continue
      counterNodeIds.add(node.id)
      const legacyName = node.input.children.find(
        (child) => child.name === 'name',
      )?.value
      if (
        typeof legacyName === 'string' &&
        legacyName.trim().length > 0 &&
        !legacyCounterIds.has(legacyName.trim())
      ) {
        legacyCounterIds.set(legacyName.trim(), node.id)
      }
    }
    for (const node of Object.values(workflow.nodes)) {
      clearStaleBlobValues(node.input.children)
      if (
        node.typeKey.startsWith('ffmpeg.') ||
        node.typeKey === 'office.excel_write' ||
        node.typeKey === 'markitdown.convert'
      ) {
        for (const child of node.input.children) {
          if (
            (node.typeKey.startsWith('ffmpeg.') &&
              child.name === 'outputFile') ||
            (node.typeKey === 'office.excel_write' &&
              child.name === 'path') ||
            (node.typeKey === 'markitdown.convert' &&
              child.name === 'outputFile')
          ) {
            delete child.required
          }
        }
      }
      if (node.typeKey === 'flow.comment') {
        const legacyText = node.input.children.find(
          (child) => child.name === 'text',
        )?.value
        node.input.children = []
        node.output.children = []
        let text = node.properties.children.find(
          (child) => child.name === 'text',
        )
        if (text == null) {
          text = {
            id: `${node.id}-comment-text`,
            name: 'text',
            valueType: 'string',
            title: '注释内容',
            editor: 'textarea',
            children: [],
            ...(legacyText !== undefined ? { value: legacyText } : {}),
          }
          node.properties.children.push(text)
        }
        for (const [name, value] of [
          ['width', 240],
          ['height', 120],
        ] as const) {
          if (!node.properties.children.some((child) => child.name === name)) {
            node.properties.children.push({
              id: `${node.id}-comment-${name}`,
              name,
              valueType: 'number',
              value,
              visible: false,
              children: [],
            })
          }
        }
        continue
      }
      if (node.typeKey.startsWith('browser.playwright.')) {
        const action = node.typeKey.slice('browser.playwright.'.length)
        for (const child of node.input.children) {
          if (
            child.name === 'selector' &&
            action !== 'get_element_html' &&
            child.valueType !== 'array'
          ) {
            delete child.editor
            child.title = '选择器'
            child.description = 'CSS 或 XPath 选择器，支持引用前序节点输出。'
          }
        }
        if (action === 'dialog') {
          for (const child of node.input.children) {
            if (child.name === 'mode') child.name = 'operation'
          }
        }
        if (action === 'snapshot') {
          node.input.children = node.input.children.filter(
            (child) => child.name !== 'filename',
          )
        }
        if (action === 'screenshot') {
          const byName = new Map(
            node.input.children.map((child) => [child.name, child]),
          )
          const order = ['target', 'path', 'filename', 'timeoutMs'] as const
          node.input.children = order
            .map((name) => byName.get(name))
            .filter((child): child is ParamNode => child !== undefined)
        }
        if (
          action === 'cookie' &&
          !node.input.children.some((child) => child.name === 'name')
        ) {
          node.input.children.push({
            id: randomUUID(),
            name: 'name',
            valueType: 'string',
            children: [],
          })
        }
        if (action === 'storage') {
          const stateChild = node.input.children.find(
            (child) => child.name === 'state',
          )
          if (stateChild !== undefined) {
            if (stateChild.value === undefined && stateChild.ref == null) {
              node.input.children = node.input.children.filter(
                (child) => child !== stateChild,
              )
            } else {
              stateChild.visible = false
            }
          }
        }
        if (
          action === 'storage_data' &&
          node.name === 'Playwright Web Storage'
        ) {
          node.name = 'Playwright 网页存储'
        }
        const inputMeta: Record<
          string,
          Record<
            string,
            {
              title: string
              description: string
              editor?: string
              options?: string[]
              defaultValue?: unknown
            }
          >
        > = {
          session: {
            operation: {
              title: '操作',
              description:
                '会话操作：查看信息（info）、新建页面（new_page）、切换页面（activate）或关闭会话（close）。',
              editor: 'select',
              options: ['info', 'new_page', 'activate', 'close'],
            },
            pageIndex: {
              title: '页面序号',
              description: '从 1 开始；仅“切换页面（activate）”时生效。',
            },
          },
          tabs: {
            operation: {
              title: '操作',
              description:
                '标签页操作：列出（list）、新建（new）、切换（select）或关闭（close）标签页。',
              editor: 'select',
              options: ['list', 'new', 'select', 'close'],
            },
            pageIndex: {
              title: '页面序号',
              description:
                '从 1 开始；仅“切换标签页（select）”和“关闭标签页（close）”时生效。',
            },
          },
          keyboard: {
            operation: {
              title: '操作',
              description:
                'press 按键、type 逐字输入文本、down 按下按键、up 抬起按键。可选值：press、type、down、up。',
              editor: 'select',
              options: ['press', 'type', 'down', 'up'],
            },
            key: {
              title: '按键名称',
              editor: 'playwright-key',
              description:
                '从常用按键标签中选择，例如 Enter、Escape、Tab、ArrowDown、Shift、a、1；press / down / up 使用。',
            },
            text: {
              title: '输入文本',
              description: '要逐字输入的文本；仅 type 操作使用。',
            },
          },
          dialog: {
            operation: {
              title: '处理方式',
              description: 'accept 接受对话框；dismiss 关闭或取消对话框。',
              editor: 'select',
              options: ['accept', 'dismiss'],
            },
            promptText: {
              title: '输入内容',
              description:
                '仅处理 prompt 对话框并选择“接受”时生效，作为用户输入文本提交；留空提交空字符串；alert/confirm 会忽略此项。',
            },
          },
          tracing: {
            operation: {
              title: '操作',
              description: 'start 开始录制追踪；stop 停止录制并保存追踪文件。',
              editor: 'select',
              options: ['start', 'stop'],
            },
            path: {
              title: '保存路径',
              description:
                '追踪 zip 文件保存路径；仅 stop 操作使用，留空时自动保存到系统临时目录下的 datamarten-traces 目录；目录不存在会自动创建。',
            },
          },
          snapshot: {
            target: {
              title: '快照范围限定',
              description: 'CSS 选择器（如 "#main"）或 XPath，留空则捕获整个页面。',
            },
            depth: {
              title: '深度',
              description: '限制快照树深度（如 4），留空不限制。',
            },
          },
          attach: {
            endpoint: {
              title: 'CDP 端点',
              description:
                'Chrome DevTools Protocol 端点地址，例如 http://127.0.0.1:9222 或 ws://127.0.0.1:9222/devtools/browser/...；需先以 --remote-debugging-port=9222 启动浏览器。',
            },
          },
          type: {
            text: {
              title: '输入文本',
              description: '要逐字符输入到目标元素中的文本，支持引用前序节点输出。',
            },
            delay: {
              title: '输入间隔（毫秒）',
              description: '相邻字符之间的输入延迟，单位毫秒，默认 0（不延迟）。',
              defaultValue: 0,
            },
          },
          select: {
            selector: {
              title: '选择器',
              description:
                '指向 select 元素的 CSS 或 XPath 选择器，支持引用前序节点输出。',
            },
            values: {
              title: '选项值',
              description:
                '要选择的 option 的 value 或 label；添加多个值表示多选；每个值支持引用前序节点输出。',
            },
          },
          drag: {
            source: {
              title: '拖拽源选择器',
              description:
                '要拖拽的元素的 CSS 或 XPath 选择器，支持引用前序节点输出。',
            },
            target: {
              title: '拖拽目标选择器',
              description:
                '拖拽释放目标元素的 CSS 或 XPath 选择器，支持引用前序节点输出。',
            },
          },
          upload: {
            selector: {
              title: '文件输入框选择器',
              description:
                '指向 input[type="file"] 元素的 CSS 或 XPath 选择器，支持引用前序节点输出。',
            },
            files: {
              title: '待上传文件',
              description:
                '要上传的本地文件路径列表；可点击“选择文件”从本地选择（支持多选），也可引用前序节点输出。',
            },
          },
          testing: {
            selector: {
              title: '元素选择器',
              description:
                '要检查的元素的 CSS 或 XPath 选择器，支持引用前序节点输出。',
            },
            operation: {
              title: '操作',
              description:
                'visible 检查元素是否可见并与期望值比较；count 返回元素数量；text 返回元素文本内容。',
              editor: 'select',
              options: ['visible', 'count', 'text'],
            },
            expected: {
              title: '期望可见',
              description:
                '仅 visible 操作使用：开启期望元素可见，关闭期望元素不可见。',
            },
          },
          cookie: {
            operation: {
              title: '操作',
              description:
                'get 读取 Cookie（可按 URL 过滤）；set 添加 Cookie；delete 按名称删除 Cookie；clear 清空全部 Cookie。',
              editor: 'select',
              options: ['get', 'set', 'clear', 'delete'],
            },
            urls: {
              title: 'URL 过滤',
              description:
                '仅 get 操作使用：只返回匹配这些 URL 的 Cookie；每个元素为一个 URL，留空返回全部 Cookie。',
            },
            cookies: {
              title: 'Cookie 列表',
              description:
                '仅 set 操作使用：要设置的 Cookie 对象数组，每项至少包含 name、value，以及 url 或 domain/path；支持引用前序节点输出。',
            },
            name: {
              title: 'Cookie 名称',
              description: '仅 delete 操作使用：要删除的 Cookie 名称。',
            },
          },
          storage: {
            operation: {
              title: '操作',
              description:
                'save 保存当前浏览器 Cookie 与 localStorage 到 JSON 文件；load 从 JSON 文件恢复登录状态。',
              editor: 'select',
              options: ['save', 'load'],
            },
            path: {
              title: '状态文件路径',
              description:
                'save：保存认证状态的 JSON 文件路径，留空时自动保存到系统临时目录下的 datamarten-storage 目录并使用 GUID 文件名；load：要加载的认证状态 JSON 文件路径，必填。',
            },
          },
          storage_data: {
            operation: {
              title: '操作',
              description:
                'list 列出所有键值对；get 读取指定键；set 设置键值对；remove 删除指定键；clear 清空当前存储。',
              editor: 'select',
              options: ['list', 'get', 'set', 'remove', 'clear'],
            },
            area: {
              title: '存储类型',
              description:
                'local 对应 localStorage（本地存储，长期保留）；session 对应 sessionStorage（会话存储，关闭标签页后清除）。',
              editor: 'select',
              options: ['local', 'session'],
            },
            key: {
              title: '键名',
              description: 'get、set、remove 操作要使用的键名；list 与 clear 不使用。',
            },
            value: {
              title: '值',
              description: '仅 set 操作使用：要写入的字符串值，支持引用前序节点输出。',
            },
          },
          network: {
            operation: {
              title: '操作',
              description:
                'start 开始记录网络请求（会重置之前记录）；stop 停止记录并返回捕获的请求列表；clear 清空已捕获的请求并继续记录。',
              editor: 'select',
              options: ['start', 'stop', 'clear'],
            },
            allowedOrigins: {
              title: '允许的来源',
              description:
                '只记录这些来源的请求；留空表示不限制。填写 Origin（协议 + 域名 + 端口），例如 https://api.example.com，不含后面的路径；仅 start 使用。',
            },
            blockedOrigins: {
              title: '排除的来源',
              description:
                '不记录这些来源的请求，优先级高于允许的来源。填写 Origin（协议 + 域名 + 端口），例如 https://analytics.example.com，不含后面的路径；仅 start 使用。',
            },
          },
          route: {
            operation: {
              title: '操作',
              description:
                'add 添加路由拦截规则；remove 移除指定匹配模式的路由规则；clear 移除当前会话的全部路由规则。',
              editor: 'select',
              options: ['add', 'remove', 'clear'],
            },
            pattern: {
              title: 'URL 匹配模式',
              description:
                '要拦截的 URL glob 模式，例如 **/api/users 或 **/*.png；add 和 remove 操作使用，支持引用前序节点输出。',
            },
            mode: {
              title: '处理方式',
              description:
                'continue 放行请求；abort 中止请求（模拟网络失败或屏蔽资源）；fulfill 直接返回自定义模拟响应；仅 add 操作使用。',
              editor: 'select',
              options: ['continue', 'abort', 'fulfill'],
            },
            status: {
              title: '响应状态码',
              description:
                '仅处理方式为 fulfill 时使用，默认 200，例如 200、404、500。',
            },
            contentType: {
              title: '响应 Content-Type',
              description:
                '仅处理方式为 fulfill 时使用，例如 application/json、text/html。',
            },
            body: {
              title: '响应体',
              description:
                '仅处理方式为 fulfill 时使用，返回的响应体文本（如 JSON 字符串），支持引用前序节点输出。',
            },
          },
          screenshot: {
            target: {
              title: '截图目标',
              description: '要截图的元素选择器（CSS 或 XPath）；留空时截取整个页面。',
            },
            path: {
              title: '保存目录',
              description:
                '截图保存目录；留空时自动保存到系统临时目录下的 datamarten-screenshots 目录；目录不存在会自动创建。',
            },
            filename: {
              title: '文件名',
              description:
                '截图文件名；留空时使用随机 GUID 命名（自动添加 .png 后缀），避免重复覆盖。',
            },
          },
          pdf: {
            path: {
              title: '保存目录',
              description:
                'PDF 保存目录；留空时自动保存到系统临时目录下的 datamarten-pdfs 目录；目录不存在会自动创建。',
            },
            filename: {
              title: '文件名',
              description:
                'PDF 文件名；留空时使用随机 GUID 命名（自动添加 .pdf 后缀），避免重复覆盖。',
            },
            format: {
              title: '纸张格式',
              description: '选择 PDF 纸张格式，默认 A4。',
              editor: 'select',
              options: [
                'A4',
                'A3',
                'A5',
                'A6',
                'Letter',
                'Legal',
                'Tabloid',
                'Ledger',
                'A0',
                'A1',
                'A2',
              ],
              defaultValue: 'A4',
            },
            printBackground: {
              title: '打印背景',
              description: '是否打印 CSS 背景颜色和背景图片，默认开启。',
            },
          },
          mouse: {
            operation: {
              title: '操作',
              description:
                'click 点击、move 移动、down 按下、up 抬起、wheel 滚动。可选值：click、move、down、up、wheel。',
              editor: 'select',
              options: ['click', 'move', 'down', 'up', 'wheel'],
            },
            x: {
              title: 'X 坐标',
              description: '页面坐标 X；click 和 move 使用。',
            },
            y: {
              title: 'Y 坐标',
              description: '页面坐标 Y；click 和 move 使用。',
            },
            deltaX: {
              title: '水平滚动量',
              description: '水平滚动像素，正值向右；仅 wheel 操作使用。',
            },
            deltaY: {
              title: '垂直滚动量',
              description: '垂直滚动像素，正值向下；仅 wheel 操作使用。',
            },
          },
        }
        for (const child of node.input.children) {
          const meta = inputMeta[action]?.[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
          if (meta.editor !== undefined) child.editor = meta.editor
          if (meta.options !== undefined) {
            const current = child.value?.toString() ?? ''
            child.options =
              current !== '' && !meta.options.includes(current)
                ? [...meta.options, current]
                : meta.options
          }
          if (meta.defaultValue !== undefined) {
            child.defaultValue = meta.defaultValue
          }
        }
        const outputNames = playwrightOutputNamesForAction(action)
        const oldOutputs = new Map(
          node.output.children.map((child) => [child.name, child]),
        )
        node.output.children = outputNames.map((name) => {
          const existing = oldOutputs.get(name)
          const valueType = playwrightOutputType(action, name)
          const child: ParamNode =
            existing ?? {
              id: randomUUID(),
              name,
              valueType,
              children: [],
            }
          child.name = name
          child.valueType = valueType
          child.title = playwrightOutputTitle(action, name)
          if (name === 'selector' && action === 'wait') {
            child.description = '实际等待的选择器，XPath 会自动加 xpath= 前缀。'
          } else if (name === 'state' && action === 'wait') {
            child.description = '元素达到的等待状态。'
          } else if (name === 'state' && action === 'storage') {
            child.description = '保存或加载的浏览器存储状态。'
          } else if (name === 'cookies' && action === 'cookie') {
            child.description = '读取时为 Cookie 列表，设置或清空时返回数量。'
          } else {
            delete child.description
          }
          child.children = []
          delete child.editor
          return child
        })
      }
      if (node.typeKey === 'browser.playwright.wait') {
        node.input.children = node.input.children.filter(
          (child) =>
            child.name !== 'delayMs' && child.name !== 'selectorType',
        )
        for (const child of node.input.children) {
          if (child.name === 'selector') {
            child.title = '选择器'
            child.description =
              '要等待的页面元素选择器列表；按顺序尝试，第一个在页面中存在的选择器生效，后续选择器会被忽略。支持 CSS 或 XPath 表达式，系统自动识别类型；每项支持引用前序节点输出。'
            delete child.editor
          } else if (child.name === 'state') {
            child.title = '等待状态'
            child.description = '等待元素达到的状态；默认可见（visible）。'
            child.editor = 'select'
            child.options = ['visible', 'hidden', 'attached', 'detached']
          } else if (child.name === 'timeoutMs') {
            child.title = '超时（毫秒）'
            child.description = '操作等待超时时间，默认 30000 毫秒。'
          }
        }
        continue
      }
      if (node.typeKey === 'office.table_pdf_export') {
        const oldBy = new Map(
          node.input.children.map((child) => [child.name, child]),
        )
        const oldPath = oldBy.get('path')?.value
        let locationValue = oldBy.get('location')?.value
        let exportNameValue = oldBy.get('exportFileName')?.value
        if (
          typeof locationValue !== 'string' &&
          typeof oldPath === 'string' &&
          oldPath.trim() !== ''
        ) {
          const normalized = oldPath.trim().replace(/\\/g, '/')
          const slash = normalized.lastIndexOf('/')
          if (slash >= 0) {
            locationValue = normalized.slice(0, slash) || '.'
            exportNameValue = normalized.slice(slash + 1)
          } else {
            exportNameValue = normalized
          }
        }
        const oldTitle = oldBy.get('title')?.value
        const buildHeading = (
          name: string,
          title: string,
          description: string,
          defaults: {
            text: string
            align: string
            bold: boolean
            fontSize: number
          },
          legacyText?: string,
        ): ParamNode => {
          const existing = oldBy.get(name)
          const oldChildren = new Map(
            (existing?.children ?? []).map((child) => [child.name, child]),
          )
          const valueOf = (childName: string, fallback: unknown) =>
            oldChildren.get(childName)?.value ?? fallback
          return {
            id: existing?.id ?? randomUUID(),
            name,
            valueType: 'object',
            title,
            description,
            children: [
              {
                id: oldChildren.get('text')?.id ?? randomUUID(),
                name: 'text',
                valueType: 'string',
                title: '文本',
                description: '标题文本，留空不显示。',
                value: legacyText ?? valueOf('text', defaults.text),
                children: [],
              },
              {
                id: oldChildren.get('align')?.id ?? randomUUID(),
                name: 'align',
                valueType: 'string',
                title: '对齐',
                editor: 'select',
                options: ['left', 'center', 'right'],
                value: valueOf('align', defaults.align),
                children: [],
              },
              {
                id: oldChildren.get('bold')?.id ?? randomUUID(),
                name: 'bold',
                valueType: 'boolean',
                title: '加粗',
                value: valueOf('bold', defaults.bold),
                children: [],
              },
              {
                id: oldChildren.get('fontSize')?.id ?? randomUUID(),
                name: 'fontSize',
                valueType: 'number',
                title: '字号',
                value: valueOf('fontSize', defaults.fontSize),
                children: [],
              },
            ],
          }
        }
        const oldTable = oldBy.get('table')
        const oldLocation = oldBy.get('location')
        const oldExportName = oldBy.get('exportFileName')
        const oldLayout = oldBy.get('layoutMode')
        const oldStyles = oldBy.get('fieldStyles')
        const children: ParamNode[] = [
          {
            id: oldTable?.id ?? randomUUID(),
            name: 'table',
            valueType: 'string',
            required: true,
            editor: 'table',
            title: '数据表',
            description: '选择当前任务中要导出的数据表。',
            children: [],
            ...(oldTable?.value !== undefined ? { value: oldTable.value } : {}),
            ...(oldTable?.ref !== undefined ? { ref: oldTable.ref } : {}),
          },
          {
            id: oldLocation?.id ?? randomUUID(),
            name: 'location',
            valueType: 'string',
            required: true,
            title: '导出目录',
            description:
              'PDF 文件保存目录，目录不存在时自动创建；支持引用前序节点输出。',
            children: [],
            ...(locationValue !== undefined ? { value: locationValue } : {}),
            ...(oldLocation?.ref !== undefined ? { ref: oldLocation.ref } : {}),
          },
          {
            id: oldExportName?.id ?? randomUUID(),
            name: 'exportFileName',
            valueType: 'string',
            title: '文件名',
            description:
              '导出文件名，可省略 .pdf 后缀；留空自动生成“表名_日期_时间.pdf”；支持引用前序节点输出。',
            children: [],
            ...(exportNameValue !== undefined
              ? { value: exportNameValue }
              : {}),
            ...(oldExportName?.ref !== undefined
              ? { ref: oldExportName.ref }
              : {}),
          },
          {
            id: oldLayout?.id ?? randomUUID(),
            name: 'layoutMode',
            valueType: 'string',
            defaultValue: 'table',
            editor: 'select',
            options: ['table', 'block'],
            title: '正文模式',
            description:
              'table：以表格形式展示每条记录；block：每条记录作为独立区块展示。',
            value: oldLayout?.value ?? 'table',
            children: [],
          },
          buildHeading(
            'header',
            '页眉',
            '显示在每一页顶部，文本留空则不显示页眉。',
            { text: '', align: 'center', bold: false, fontSize: 12 },
          ),
          buildHeading(
            'footer',
            '页脚',
            '显示在每一页底部，支持 {page} 页码和 {total} 总页数占位符；文本留空则不显示页脚。',
            { text: '', align: 'center', bold: false, fontSize: 9 },
          ),
          buildHeading(
            'title',
            '主标题',
            '显示在正文开头（仅第一页）。',
            { text: '', align: 'center', bold: true, fontSize: 20 },
            typeof oldTitle === 'string' ? oldTitle : undefined,
          ),
          buildHeading(
            'subtitle',
            '副标题',
            '显示在主标题下方（仅第一页），文本留空不显示。',
            { text: '', align: 'center', bold: false, fontSize: 14 },
          ),
          {
            id: oldStyles?.id ?? randomUUID(),
            name: 'fieldStyles',
            valueType: 'array',
            editor: 'table-pdf-field-styles',
            title: '字段配置',
            description:
              '配置导出字段的顺序、是否输出、字号、加粗、对齐和颜色；元素格式：{fieldName, fontSize, bold, align, color, enabled}。留空时按数据表字段默认样式全部导出。',
            value:
              Array.isArray(oldStyles?.value) && oldStyles.value.length > 0
                ? oldStyles.value
                : [],
            children: [],
          },
        ]
        node.input.children = children
        continue
      }
      if (node.typeKey === 'office.excel_read') {
        const metadata: Record<
          string,
          { title: string; description: string; defaultValue?: unknown }
        > = {
          path: {
            title: 'Excel 文件路径',
            description:
              '要读取的 .xlsx 文件完整路径，支持引用前序节点输出。',
          },
          sheet: {
            title: '工作表名称',
            description: '选择要读取的工作表；选择 Excel 文件后自动解析工作表列表，留空时读取第一个工作表。',
          },
          headerRow: {
            title: '表头行号',
            description:
              '指定第几行作为表头并转换为对象数组，默认 1；设为 0 时返回二维数组矩阵（包含全部行）。',
            defaultValue: 1,
          },
        }
        for (const child of node.input.children) {
          const meta = metadata[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
          if (meta.defaultValue !== undefined) {
            child.defaultValue = meta.defaultValue
          }
        }
        for (const [name, valueType, title] of [
          ['excelSheetsPath', 'string', '工作表缓存路径'],
          ['excelSheets', 'array', '工作表缓存'],
        ] as const) {
          if (!node.properties.children.some((child) => child.name === name)) {
            node.properties.children.push({
              id: randomUUID(),
              name,
              valueType,
              visible: false,
              title,
              children: [],
            })
          }
        }
        continue
      }
      if (node.typeKey === 'script.run') {
        const inputMeta: Record<
          string,
          {
            title: string
            description: string
            editor?: string
            defaultValue?: unknown
          }
        > = {
          script: {
            title: '脚本代码',
            description:
              '要执行的 Node.js ESM 脚本内容（保存为 script.mjs）。脚本在临时目录中运行，默认启用 Node 权限模型，仅允许读写该临时目录；使用 console.log 输出结果，stdout 解析结果会写入 data 输出。',
            editor: 'textarea',
          },
          args: {
            title: '脚本参数',
            description:
              '可选。脚本参数对象；每个子字段会作为同名 JSON 键传入 process.env.DATAMARTEN_ARGS 和 stdin，字段名需与脚本读取的键一致；支持引用前序节点输出。',
          },
          timeoutMs: {
            title: '超时（毫秒）',
            description:
              '脚本最长运行时间，默认 30000 毫秒；范围 10–300000 毫秒；超时会终止脚本并报错。',
            defaultValue: 30000,
          },
          memoryMb: {
            title: '内存上限（MB）',
            description:
              'Node.js 堆内存上限（--max-old-space-size），默认 128 MB；范围 16–1024 MB。',
            defaultValue: 128,
          },
        }
        for (const child of node.input.children) {
          const meta = inputMeta[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
          if (meta.editor !== undefined) child.editor = meta.editor
          if (meta.defaultValue !== undefined) child.defaultValue = meta.defaultValue
        }
        const outputMeta: Record<string, { title: string; description: string }> = {
          ok: { title: '是否成功', description: '脚本退出码为 0 时为 true。' },
          stdout: {
            title: '标准输出',
            description: '脚本标准输出文本；stdout 与 stderr 合计最多保留约 1MB。',
          },
          stderr: {
            title: '错误输出',
            description: '脚本标准错误输出文本；stdout 与 stderr 合计最多保留约 1MB。',
          },
          exitCode: {
            title: '退出码',
            description: '脚本进程退出码；0 表示成功。',
          },
          durationMs: {
            title: '耗时（毫秒）',
            description: '执行脚本所花费的时间。',
          },
          json: {
            title: 'JSON 结果',
            description:
              '当 stdout 是合法 JSON 时返回的解析结果；可能是对象、数组或标量。',
          },
        }
        for (const child of node.output.children) {
          const meta = outputMeta[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
        }
        continue
      }
      if (node.typeKey === 'agent.run') {
        const inputMeta: Record<
          string,
          {
            title: string
            description: string
            editor?: string
            visible?: boolean
            defaultValue?: unknown
          }
        > = {
          prompt: {
            title: '任务提示词',
            description:
              '交给 Agent 执行的开放式任务说明，包含目标、输入数据、期望输出和约束；支持引用前序节点输出。',
            editor: 'textarea',
          },
          preset: {
            title: 'Agent 预设',
            description:
              '可选。Harness Agent 预设 ID；留空使用当前 Harness 默认预设。',
          },
          tools: {
            title: '可用节点工具',
            description:
              '可选。允许本步 Agent 调用的节点能力列表；留空不额外注册节点工具，仅使用 Harness 默认工具；建议只选择完成任务所需的能力。',
            editor: 'agent-tools',
          },
          outputSchema: {
            title: '结构化输出 Schema',
            description:
              '可选。填写 JSON Schema 后，要求 Agent 返回符合该结构的 JSON，并写入 structured 输出。',
            editor: 'json',
          },
          provider: { title: '模型提供方', description: '', visible: false },
          model: {
            title: '模型选择',
            description: '可选。选择 Agent 使用的 Harness 模型路由；留空使用 Harness 默认模型。',
            editor: 'model',
          },
          timeoutMs: {
            title: '超时（毫秒）',
            description:
              'Agent 单次运行的最长时间，默认 600000 毫秒（10 分钟）；复杂分析或多步工具调用可适当放大。',
            defaultValue: 600000,
          },
        }
        for (const child of node.input.children) {
          const meta = inputMeta[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          if (meta.description.length > 0) child.description = meta.description
          if (meta.editor !== undefined) child.editor = meta.editor
          if (meta.visible !== undefined) child.visible = meta.visible
          if (meta.defaultValue !== undefined) child.defaultValue = meta.defaultValue
          if (
            child.name === 'timeoutMs' &&
            (child.value === 120000 || child.value === undefined)
          ) {
            child.value = 600000
          }
        }
        const outputMeta: Record<string, { title: string; description: string }> = {
          text: { title: '文本结果', description: 'Agent 最终返回的文本内容。' },
          structured: {
            title: '结构化结果',
            description: '提供 outputSchema 且解析成功时返回的 JSON 对象。',
          },
          structuredError: {
            title: '结构化解析错误',
            description: '提供 outputSchema 但结果解析失败时的错误信息。',
          },
          sessionId: {
            title: 'Agent 会话 ID',
            description: '本次 Agent 运行对应的 Harness 会话标识。',
          },
          events: {
            title: '执行事件',
            description: 'assistant 消息、工具调用与工具结果事件列表。',
          },
          inputTokens: {
            title: '输入 Token',
            description: 'Agent 本次运行消耗的输入 Token 数。',
          },
          outputTokens: {
            title: '输出 Token',
            description: 'Agent 本次运行消耗的输出 Token 数。',
          },
        }
        if (!node.output.children.some((child) => child.name === 'structuredError')) {
          node.output.children.push({
            id: randomUUID(),
            name: 'structuredError',
            valueType: 'string',
            children: [],
          })
        }
        for (const child of node.output.children) {
          const meta = outputMeta[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
        }
        continue
      }
      if (node.typeKey.startsWith('ffmpeg.')) {
        const renamedTitles: Record<string, [string, string]> = {
          'ffmpeg.transcode': ['视频转码', 'FFmpeg 转码'],
          'ffmpeg.trim': ['裁剪音视频', 'FFmpeg 裁剪音视频'],
          'ffmpeg.extract_audio': ['提取音频', 'FFmpeg 提取音频'],
          'ffmpeg.gif': ['视频转 GIF', 'FFmpeg 视频转 GIF'],
          'ffmpeg.download': ['下载音视频', 'FFmpeg 下载音视频'],
          'ffmpeg.run_raw': ['原始 ffmpeg 命令', 'FFmpeg 原始命令'],
        }
        const rename = renamedTitles[node.typeKey]
        if (rename !== undefined && node.name === rename[0]) {
          node.name = rename[1]
        }
        const filenameDescriptions: Record<string, string> = {
          'ffmpeg.transcode':
            '输出文件名，可省略扩展名；留空时沿用输入文件名（扩展名改为 .mp4），无法获取时使用随机 GUID；扩展名按视频容器校正，未指定或无法识别时使用 .mp4；支持引用前序节点输出。',
          'ffmpeg.trim':
            '输出文件名，可省略扩展名；留空时从输入文件名获取，无法获取时使用随机 GUID；未指定扩展名时沿用输入文件扩展名，无法识别时使用 .mp4；支持引用前序节点输出。',
          'ffmpeg.extract_audio':
            '输出文件名，可省略扩展名；留空时从输入文件名获取并替换为音频扩展名，无法获取时使用随机 GUID；非 copy 格式时扩展名按音频格式自动校正（如 .mp3）；支持引用前序节点输出。',
          'ffmpeg.gif':
            '输出文件名，可省略扩展名；留空时从输入文件名获取并替换为 .gif，无法获取时使用随机 GUID；扩展名始终自动校正为 .gif；支持引用前序节点输出。',
          'ffmpeg.download':
            '输出文件名，可省略扩展名；留空时优先从来源 URL、重定向地址或 Content-Disposition 获取，获取失败时使用随机 GUID；扩展名未指定或无法识别时从来源 URL/Content-Type 推断，推断失败时使用 .mp4；支持引用前序节点输出。',
        }
        const legacyOutputFile = node.input.children.find(
          (child) => child.name === 'outputFile',
        )
        if (legacyOutputFile !== undefined) {
          const legacyValue =
            typeof legacyOutputFile.value === 'string'
              ? legacyOutputFile.value.trim()
              : ''
          const split = splitLegacyOutputPath(legacyValue)
          const keepLegacyRef = legacyOutputFile.ref !== undefined
          node.input.children = node.input.children.filter(
            (child) => child !== legacyOutputFile || keepLegacyRef,
          )
          if (keepLegacyRef) legacyOutputFile.visible = false
          const hasPath = node.input.children.some(
            (child) => child.name === 'path',
          )
          const hasFilename = node.input.children.some(
            (child) => child.name === 'filename',
          )
          const additions: ParamNode[] = []
          if (!hasPath) {
            additions.push({
              id: randomUUID(),
              name: 'path',
              valueType: 'string',
              children: [],
              ...(split.directory.length > 0 ? { value: split.directory } : {}),
            })
          }
          if (!hasFilename) {
            additions.push({
              id: randomUUID(),
              name: 'filename',
              valueType: 'string',
              children: [],
              ...(split.filename.length > 0 ? { value: split.filename } : {}),
            })
          }
          const anchorIndex = node.input.children.findIndex(
            (child) => child.name === 'inputFile' || child.name === 'url',
          )
          const insertAt = anchorIndex >= 0 ? anchorIndex + 1 : 0
          node.input.children.splice(insertAt, 0, ...additions)
        }
        const commonMeta: Record<
          string,
          {
            title: string
            description: string
            defaultValue?: unknown
            editor?: string
            options?: string[]
          }
        > = {
          inputFile: {
            title: '输入文件路径',
            description:
              '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
          },
          path: {
            title: '保存目录',
            description:
              '输出目录完整路径；留空时保存到系统下载目录；目录不存在时自动创建；支持引用前序节点输出。',
          },
          filename: {
            title: '文件名',
            description:
              filenameDescriptions[node.typeKey] ??
              '输出文件名，可省略扩展名；留空时从来源获取，获取失败时使用随机 GUID；扩展名会自动校正；支持引用前序节点输出。',
          },
          overwrite: {
            title: '覆盖已有文件',
            description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
          },
          timeoutMs: {
            title: '超时（毫秒）',
            description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
          },
          videoCodec: {
            title: '视频编码器',
            description:
              '视频编码方案：auto 由 FFmpeg 自动选择；copy 不重新编码直接复制视频流；也可选择 H.264/H.265/VP9/MPEG-4 或 NVIDIA 硬件编码。',
            defaultValue: 'auto',
            editor: 'select',
            options: [
              'auto',
              'copy',
              'libx264',
              'libx265',
              'libvpx-vp9',
              'mpeg4',
              'h264_nvenc',
              'hevc_nvenc',
            ],
          },
          audioCodec: {
            title: '音频编码器',
            description:
              '音频编码方案：auto 由 FFmpeg 自动选择；copy 不重新编码直接复制音频流；也可选择 AAC/MP3/Opus/AC-3/PCM。',
            defaultValue: 'auto',
            editor: 'select',
            options: [
              'auto',
              'copy',
              'aac',
              'libmp3lame',
              'libopus',
              'ac3',
              'pcm_s16le',
            ],
          },
          bitrate: {
            title: node.typeKey === 'ffmpeg.extract_audio' ? '音频码率' : '视频码率',
            description:
              node.typeKey === 'ffmpeg.extract_audio'
                ? '音频目标码率；format 选择 copy 时忽略此参数。'
                : '视频目标码率：auto 使用 FFmpeg 默认码率；可选择常用码率。',
            ...(node.typeKey === 'ffmpeg.extract_audio'
              ? {
                  defaultValue: '192k',
                  editor: 'select',
                  options: ['64k', '96k', '128k', '192k', '256k', '320k'],
                }
              : {
                  defaultValue: 'auto',
                  editor: 'select',
                  options: ['auto', '500k', '1M', '2M', '4M', '8M', '10M'],
                }),
          },
          start: {
            title: '开始时间',
            description: '截取起始时间，格式如 00:00:10 或 10（秒），默认 0。',
          },
          duration: {
            title: '持续时长',
            description: '从开始时间截取的时长，格式如 00:00:30 或 30（秒）；留空表示到结尾。',
          },
          format: {
            title: '音频格式',
            description:
              '音频输出格式：mp3、wav、aac、m4a；选择 copy 时保留原始音频编码直接复制。',
            editor: 'select',
            options: ['mp3', 'wav', 'aac', 'm4a', 'copy'],
          },
          fps: {
            title: '帧率（FPS）',
            description: 'GIF 每秒帧数，范围 1-60，默认 10。',
          },
          width: {
            title: '输出宽度（像素）',
            description: 'GIF 宽度（像素），高度按比例缩放，范围 16-4096，默认 480。',
          },
          url: {
            title: '音视频地址',
            description:
              '要通过 ffmpeg 下载或拉取的音视频地址（如 http/https/rtmp 直链）；支持引用前序节点输出。',
          },
          args: {
            title: 'ffmpeg 参数列表',
            description:
              '完整 ffmpeg 参数数组，不经过 shell；例如 ["-i","input.mp4","output.mp4"]；每项为字符串，支持引用前序节点输出。',
          },
        }
        for (const child of node.input.children) {
          const meta = commonMeta[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
          if (meta.defaultValue !== undefined) child.defaultValue = meta.defaultValue
          if (meta.editor !== undefined) child.editor = meta.editor
          if (meta.options !== undefined) child.options = meta.options
        }
        const outputMeta: Record<string, { title: string; description: string }> = {
          ok: { title: '是否成功', description: '命令退出码为 0 时为 true。' },
          exitCode: { title: '退出码', description: 'ffmpeg 命令退出码。' },
          outputFile: {
            title: '输出文件',
            description:
              '实际生成或保存的输出文件完整路径（保存目录 + 文件名）；输入留空自动生成时也会在这里返回。原始命令未指定输出文件时可能为空。',
          },
          stderr: {
            title: '错误输出',
            description: 'ffmpeg 标准错误输出（最多保留约 1MB）；成功时通常为空。',
          },
          durationMs: { title: '耗时（毫秒）', description: '执行 ffmpeg 所花费的时间。' },
        }
        for (const child of node.output.children) {
          const meta = outputMeta[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
        }
        continue
      }
      if (node.typeKey === 'markitdown.convert') {
        const metadata: Record<
          string,
          {
            title: string
            description: string
            defaultValue?: unknown
          }
        > = {
          inputFile: {
            title: '输入文件路径',
            description:
              '要转换的本地文件完整路径（支持 PDF、Word、Excel、PowerPoint、HTML 等 MarkItDown 支持的格式）；支持引用前序节点输出。',
          },
          outputFile: {
            title: '输出 Markdown 文件',
            description:
              '可选。填写后把转换结果保存到该文件路径（建议使用 .md 后缀），父目录不存在时自动创建；留空时自动生成到系统临时目录下的 datamarten-markdown 目录，并使用随机 GUID 文件名，同时返回 markdown 文本和实际 outputFile 路径；支持引用前序节点输出。',
          },
          timeoutMs: {
            title: '超时（毫秒）',
            description: '转换命令最长运行时间，默认 120000 毫秒。',
            defaultValue: 120000,
          },
        }
        const outputMetadata: Record<
          string,
          { title: string; description: string }
        > = {
          ok: {
            title: '是否成功',
            description: '转换命令退出码为 0 时为 true。',
          },
          exitCode: {
            title: '退出码',
            description: 'MarkItDown 命令退出码。',
          },
          markdown: {
            title: 'Markdown 内容',
            description: '未指定输出文件时返回的转换结果文本；指定输出文件时由文件保存。',
          },
          outputFile: {
            title: '输出文件',
            description:
              '实际保存的 Markdown 文件完整路径；输入输出文件留空时返回自动生成的临时文件路径。',
          },
          stderr: {
            title: '错误输出',
            description: '命令的标准错误输出；成功时通常为空。',
          },
          durationMs: {
            title: '耗时（毫秒）',
            description: '执行转换所花费的时间。',
          },
        }
        const ensureField = (
          children: ParamNode[],
          name: string,
          valueType: 'string' | 'integer',
          meta: { title: string; description: string; defaultValue?: unknown },
        ): void => {
          if (children.some((child) => child.name === name)) return
          children.push({
            id: randomUUID(),
            name,
            valueType,
            title: meta.title,
            description: meta.description,
            children: [],
            ...(valueType === 'integer' && meta.defaultValue !== undefined
              ? { value: meta.defaultValue, defaultValue: meta.defaultValue }
              : {}),
          })
        }
        ensureField(node.input.children, 'inputFile', 'string', metadata['inputFile']!)
        ensureField(node.input.children, 'outputFile', 'string', metadata['outputFile']!)
        ensureField(node.input.children, 'timeoutMs', 'integer', metadata['timeoutMs']!)
        for (const child of node.input.children) {
          const meta = metadata[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
          if (meta.defaultValue !== undefined) {
            child.defaultValue = meta.defaultValue
          }
        }
        for (const child of node.output.children) {
          const meta = outputMetadata[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
        }
        continue
      }
      if (node.typeKey === 'office.excel_write') {
        const metadata: Record<
          string,
          { title: string; description: string; defaultValue?: unknown }
        > = {
          path: {
            title: 'Excel 文件路径',
            description:
              '保存的 .xlsx 文件完整路径；缺少 .xlsx 后缀时会自动补全；父目录不存在时会自动创建；留空时自动生成到系统临时目录下的 datamarten-excel 目录，并使用随机 GUID 文件名；支持引用前序节点输出。',
          },
          sheet: {
            title: '工作表名称',
            description: '要写入的工作表名称，默认 Sheet1。',
            defaultValue: 'Sheet1',
          },
          rows: {
            title: '数据行',
            description:
              '要写入的数据行对象数组；每个元素为 JSON 对象，键名默认作为表头，例如 [{"name":"A","value":1}]；支持引用前序节点输出。',
          },
          headers: {
            title: '表头列',
            description:
              '指定写入的列顺序和表头名称；留空时使用第一行对象的键名；每项为字符串。',
          },
          overwrite: {
            title: '覆盖已有文件',
            description:
              '开启时创建或覆盖整个 Excel 文件；关闭时若文件已存在，则追加到同名工作表已有数据之后。',
          },
        }
        for (const child of node.input.children) {
          const meta = metadata[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
          if (meta.defaultValue !== undefined) {
            child.defaultValue = meta.defaultValue
          }
        }
        continue
      }
      if (node.typeKey === 'io.file_delete') {
        for (const child of node.input.children) {
          if (child.name === 'path') {
            child.title = '文件或目录路径'
            child.description =
              '要删除的文件或目录完整路径，支持引用前序节点输出；路径不存在时不会报错。'
          } else if (child.name === 'recursive') {
            child.title = '递归删除目录'
            child.description =
              '开启后，路径为目录时会递归删除目录及其全部内容；关闭时仅可删除文件或空目录。删除后不可恢复。'
          }
        }
        continue
      }
      if (node.typeKey === 'io.file_path') {
        if (node.name === '文件路径') node.name = '文件路径拆解'
        node.input.children = node.input.children.filter(
          (child) => child.name === 'path',
        )
        let pathChild = node.input.children.find(
          (child) => child.name === 'path',
        )
        if (pathChild === undefined) {
          pathChild = {
            id: randomUUID(),
            name: 'path',
            valueType: 'string',
            required: true,
            children: [],
          }
          node.input.children.push(pathChild)
        }
        pathChild.title = '文件路径'
        pathChild.description =
          '要拆解的完整文件路径，例如 C:/data/report.pdf；支持引用前序节点输出。'
        continue
      }
      if (node.typeKey === 'io.path_exists') {
        if (node.name === '路径存在判断' || node.name === '文件存在判断') {
          node.name = '路径/文件存在性'
        }
        for (const child of node.input.children) {
          if (child.name === 'path') {
            child.title = '路径'
            child.description =
              '要检查的文件或目录完整路径，支持引用前序节点输出。'
          }
        }
        continue
      }
      if (node.typeKey === 'io.files') {
        if (node.name === '列出目录') node.name = '获取目录文件'
        const pathChild = node.input.children.find(
          (child) => child.name === 'path',
        )
        if (pathChild !== undefined) {
          pathChild.title = '目录路径'
          pathChild.description =
            '要读取的目录路径，例如 C:/data 或 downloads；支持引用前序节点输出。'
        }
        let includeChild = node.input.children.find(
          (child) => child.name === 'includeSubdirectories',
        )
        if (includeChild === undefined) {
          includeChild = {
            id: randomUUID(),
            name: 'includeSubdirectories',
            valueType: 'boolean',
            defaultValue: false,
            value: false,
            children: [],
          }
          node.input.children.push(includeChild)
        }
        includeChild.title = '包含子目录'
        includeChild.description =
          '开启后递归读取子目录中的文件；关闭时只读取当前目录。'
        let extensionsChild = node.input.children.find(
          (child) => child.name === 'extensions',
        )
        if (extensionsChild === undefined) {
          extensionsChild = {
            id: randomUUID(),
            name: 'extensions',
            valueType: 'array',
            children: [],
          }
          node.input.children.push(extensionsChild)
        }
        extensionsChild.title = '文件类型过滤'
        extensionsChild.description =
          '只返回指定扩展名的文件，例如 .txt、.json、.png；不带点也可（如 txt，会自动补全为 .txt）；留空返回所有文件；每项支持引用前序节点输出。'
        continue
      }
      if (node.typeKey === 'io.file_read_write') {
        const metadata: Record<
          string,
          {
            title: string
            description: string
            editor?: string
            options?: string[]
          }
        > = {
          operation: {
            title: '操作',
            description:
              'read 读取文件内容到 value；write 覆盖写入文件；append 追加内容到文件末尾。',
            editor: 'select',
            options: ['read', 'write', 'append'],
          },
          path: {
            title: '文件路径',
            description:
              '要读取或写入的文件完整路径；write/append 时父目录不存在会自动创建；支持引用前序节点输出。',
          },
          encoding: {
            title: '编码',
            description:
              'utf8 按 UTF-8 文本处理；base64 读取时返回 Base64 字符串，写入时把输入文本按 Base64 解码后写入文件。默认 utf8。',
            editor: 'select',
            options: ['utf8', 'base64'],
          },
          text: {
            title: '写入内容',
            description:
              'write 写入或 append 追加的文本内容，支持引用前序节点输出；read 操作不使用。',
            editor: 'textarea',
          },
        }
        for (const child of node.input.children) {
          const meta = metadata[child.name]
          if (meta === undefined) continue
          child.title = meta.title
          child.description = meta.description
          if (meta.editor !== undefined) child.editor = meta.editor
          if (meta.options !== undefined) child.options = meta.options
          if (
            child.name === 'encoding' &&
            typeof child.value === 'string'
          ) {
            const normalized = child.value.trim().toLowerCase()
            if (normalized === 'utf8' || normalized === 'utf-8') {
              child.value = 'utf8'
            } else if (normalized === 'base64') {
              child.value = 'base64'
            }
          }
        }
        continue
      }
      if (node.typeKey === 'flow.if') {
        node.input.children = node.input.children.filter(
          (child) => child.name !== 'ignoreCase',
        )
        for (const child of node.input.children) {
          if (child.name === 'operator') {
            child.description = '比较方式；字符串比较不区分大小写。'
          }
        }
        continue
      }
      if (node.typeKey === 'flow.wait') {
        for (const child of node.input.children) {
          if (child.name === 'delayMs') {
            child.title = '等待时间（毫秒）'
            child.description = '暂停执行指定的毫秒数后继续，最大 600000 毫秒。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'waitedMs') {
            child.title = '实际等待（毫秒）'
            child.description = '本次实际等待的毫秒数。'
          }
        }
        continue
      }
      if (node.typeKey === 'data.table_define') {
        for (const child of node.input.children) {
          if (child.name === 'table') {
            child.title = '表名'
            child.description =
              '要定义的数据表名称；不存在时自动创建，已存在时更新字段定义。'
            delete child.editor
          }
          if (child.name === 'fields') {
            child.title = '字段定义'
            child.description = '字段定义数组：{name, valueType, required}。'
          }
        }
        continue
      }
      if (node.typeKey === 'data.construct') {
        for (const child of node.input.children) {
          if (child.name === 'value') {
            child.valueType = 'object'
            child.required = true
            child.editor = 'json-any'
            child.title = '构造值'
            child.description =
              '要原样输出的 JSON 值，支持对象、数组、文本、数字、布尔及引用前序节点输出。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.title = '构造结果'
            child.description = '原样输出的值。'
          }
        }
        continue
      }
      if (node.typeKey === 'data.array_info') {
        for (const child of node.input.children) {
          if (child.name === 'value') {
            child.title = '数组'
            child.description = '要分析的数组，支持引用前序节点输出。'
          }
        }
        const outputMetadata: Record<string, [string, string | undefined]> = {
          length: ['长度', undefined],
          first: ['首项', '数组第一个元素；空数组时为 null。'],
          last: ['末项', '数组最后一个元素；空数组时为 null。'],
          isEmpty: ['是否为空', undefined],
          uniqueCount: ['唯一值数量', undefined],
        }
        for (const child of node.output.children) {
          const entry = outputMetadata[child.name]
          if (entry !== undefined) {
            child.title = entry[0]
            if (entry[1] !== undefined) child.description = entry[1]
          }
        }
        continue
      }
      if (node.typeKey === 'data.operation') {
        for (const child of node.input.children) {
          if (child.name === 'a') {
            child.title = '操作数 A'
            child.description = '左侧数值操作数。'
          }
          if (child.name === 'b') {
            child.title = '操作数 B'
            child.description = '右侧数值操作数。'
          }
          if (child.name === 'operator') {
            child.editor = 'select'
            child.options = ['+', '-', '*', '/', '%', '**']
            child.defaultValue = '+'
            child.title = '运算符'
            child.description = '选择要执行的数值运算符；除数为 0 时会报错。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.title = '运算结果'
            child.description = '两个操作数按所选运算符计算的结果。'
          }
        }
        continue
      }
      if (node.typeKey === 'string.concat') {
        node.typeKey = 'text.construct'
        const valuesChild = node.input.children.find(
          (child) => child.name === 'values',
        )
        const separatorChild = node.input.children.find(
          (child) => child.name === 'separator',
        )
        const separator =
          typeof separatorChild?.value === 'string'
            ? separatorChild.value
            : ''
        const childItems = valuesChild?.children ?? []
        const literalItems =
          childItems.length === 0 && Array.isArray(valuesChild?.value)
            ? valuesChild.value
            : []
        const anyRef = childItems.some((item) => item.ref != null)
        const count =
          childItems.length > 0 ? childItems.length : literalItems.length
        const placeholders: string[] = []
        const paramsValue: Record<string, unknown> = {}
        const paramsChildren: ParamNode[] = []
        for (let index = 0; index < count; index += 1) {
          const name = `p${index + 1}`
          placeholders.push(`{{${name}}}`)
          if (anyRef) {
            const item = childItems[index]
            paramsChildren.push({
              id: item?.id ?? randomUUID(),
              name,
              valueType: 'object',
              editor: 'value-input',
              children: [],
              ...(item?.ref != null
                ? { ref: item.ref }
                : { value: item?.value ?? '' }),
            })
          } else if (childItems.length > 0) {
            paramsValue[name] = childItems[index]?.value ?? ''
          } else {
            paramsValue[name] = literalItems[index]
          }
        }
        const template = placeholders.join(separator)
        node.input.children = [
          {
            id: valuesChild?.id ?? randomUUID(),
            name: 'params',
            valueType: 'object',
            title: '构造参数',
            description:
              '定义模板中使用的参数名和参数值；值支持文本、数字、布尔、JSON 及前序节点引用。',
            children: anyRef ? paramsChildren : [],
            ...(anyRef ? {} : { value: paramsValue }),
          },
          {
            id: randomUUID(),
            name: 'template',
            valueType: 'string',
            required: true,
            editor: 'textarea',
            title: '文本内容',
            description:
              '使用 {{参数名}} 引用上方参数值，例如 Hello {{name}}；可多行编辑。',
            value: template,
            children: [],
          },
        ]
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.title = '构造结果'
            child.description = '替换参数后的文本。'
          }
        }
        continue
      }
      if (node.typeKey === 'datetime.format') {
        for (const child of node.input.children) {
          if (child.name === 'value') {
            child.valueType = 'object'
            child.editor = 'value-input'
            child.title = '日期时间'
            child.description =
              '日期时间字符串或毫秒时间戳，留空使用当前时间；支持引用前序节点输出。'
          }
          if (child.name === 'format') {
            child.title = '输出格式'
            child.description =
              '支持 YYYY、MM、DD、HH、mm、ss、SSS 等占位符，例如 YYYY-MM-DD HH:mm:ss。'
          }
        }
        const outputMetadata: Record<string, [string, string | undefined]> = {
          value: ['格式化结果', undefined],
          timestamp: ['时间戳', '毫秒时间戳。'],
          iso: ['ISO 时间', 'ISO 8601 字符串。'],
        }
        for (const child of node.output.children) {
          const entry = outputMetadata[child.name]
          if (entry !== undefined) {
            child.title = entry[0]
            if (entry[1] !== undefined) child.description = entry[1]
          }
        }
        continue
      }
      if (node.typeKey === 'datetime.boundary') {
        node.input.children = node.input.children.filter(
          (child) => child.name !== 'unit' && child.name !== 'edge',
        )
        for (const child of node.input.children) {
          if (child.name === 'value') {
            child.valueType = 'object'
            child.editor = 'value-input'
            child.title = '日期'
            child.description =
              '日期或日期时间字符串（如 2026-09-02 或 2026-09-02 12:00:00）或毫秒时间戳，留空使用当前日期；支持引用前序节点输出。'
          }
        }
        const names = node.output.children
          .map((child) => child.name)
          .sort()
          .join(',')
        if (names !== 'end,start') {
          node.output.children = [
            {
              id: randomUUID(),
              name: 'start',
              valueType: 'string',
              title: '开始时间',
              description: '指定日期当天 00:00:00 的时间边界。',
              children: [],
            },
            {
              id: randomUUID(),
              name: 'end',
              valueType: 'string',
              title: '结束时间',
              description: '指定日期当天 23:59:59.999 的时间边界。',
              children: [],
            },
          ]
        } else {
          for (const child of node.output.children) {
            if (child.name === 'start') {
              child.valueType = 'string'
              child.title = '开始时间'
              child.description = '指定日期当天 00:00:00 的时间边界。'
            }
            if (child.name === 'end') {
              child.valueType = 'string'
              child.title = '结束时间'
              child.description = '指定日期当天 23:59:59.999 的时间边界。'
            }
          }
        }
        continue
      }
      if (node.typeKey === 'datetime.operation') {
        for (const child of node.input.children) {
          if (child.name === 'value') {
            child.valueType = 'object'
            child.editor = 'value-input'
            child.title = '基准时间'
            child.description =
              '基准日期时间字符串或毫秒时间戳，留空使用当前时间；支持引用前序节点输出。'
          }
          if (child.name === 'amount') {
            child.title = '数量'
            child.description = '要增加或减少的数量。'
          }
          if (child.name === 'unit') {
            child.editor = 'select'
            child.options = [
              'second',
              'minute',
              'hour',
              'day',
              'month',
              'year',
            ]
            child.defaultValue = 'day'
            child.title = '单位'
            child.description = '加减数量的时间单位。'
          }
          if (child.name === 'operation') {
            child.editor = 'select'
            child.options = ['add', 'subtract']
            child.defaultValue = 'add'
            child.title = '运算'
            child.description = '在基准时间上增加或减少指定数量。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.title = '计算结果'
            child.description = '计算后的 ISO 8601 时间字符串。'
          }
          if (child.name === 'timestamp') {
            child.title = '时间戳'
            child.description = '毫秒时间戳。'
          }
        }
        continue
      }
      if (node.typeKey === 'url.parse') {
        for (const child of node.input.children) {
          if (child.name === 'value') {
            child.title = 'URL 地址'
            child.description = '要解析的完整 URL，支持引用前序节点输出。'
          }
        }
        const outputMetadata: Record<string, [string, string | undefined]> = {
          protocol: ['协议', undefined],
          host: ['主机（含端口）', undefined],
          hostname: ['主机名', undefined],
          port: ['端口', undefined],
          pathname: ['路径', undefined],
          search: ['查询字符串', undefined],
          hash: ['锚点', undefined],
          query: ['查询参数', 'URL 查询参数键值对象。'],
        }
        for (const [name, [title, description]] of Object.entries(
          outputMetadata,
        )) {
          if (!node.output.children.some((child) => child.name === name)) {
            node.output.children.push({
              id: randomUUID(),
              name,
              valueType: name === 'query' ? 'object' : 'string',
              title,
              ...(description !== undefined ? { description } : {}),
              children: [],
            })
          }
        }
        for (const child of node.output.children) {
          const entry = outputMetadata[child.name]
          if (entry !== undefined) {
            child.title = entry[0]
            if (entry[1] !== undefined) child.description = entry[1]
          }
        }
        continue
      }
      if (node.typeKey === 'data.object_merge') {
        for (const child of node.input.children) {
          if (child.name === 'objects') {
            child.title = '对象列表'
            child.description =
              '按顺序合并的对象列表；每一项可引用前序节点输出的对象，或填写 JSON 对象。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'object') {
            child.title = '合并结果'
            child.description = '浅合并后的对象。'
          }
        }
        continue
      }
      if (node.typeKey === 'data.object_destruct') {
        for (const child of node.input.children) {
          if (child.name === 'source') {
            child.title = '拆解对象'
            child.description =
              '要拆解的对象或合法 JSON 对象文本，支持引用前序节点输出。'
          }
          if (child.name === 'properties') {
            child.title = '拆解属性'
            child.description =
              '定义要输出的属性名称和类型；可通过 $节点ID/属性名 引用各输出属性。'
          }
        }
        continue
      }
      if (node.typeKey === 'string.replace') {
        const metadata: Record<string, [string, string]> = {
          input: ['输入文本', '要替换的原始文本，支持引用前序节点输出。'],
          pattern: [
            '查找内容',
            '普通模式下按字面文本查找；开启正则模式时按正则表达式解析。',
          ],
          replacement: [
            '替换为',
            '替换后的文本；正则模式下支持 $1 等分组引用。',
          ],
          regex: ['使用正则表达式', '开启后“查找内容”按正则表达式处理。'],
          flags: [
            '正则标志',
            '仅正则模式生效，如 g（全局）、i（忽略大小写）、m（多行）。',
          ],
        }
        for (const child of node.input.children) {
          const entry = metadata[child.name]
          if (entry !== undefined) {
            child.title = entry[0]
            child.description = entry[1]
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.title = '替换结果'
            child.description = '替换后的文本。'
          }
        }
        continue
      }
      if (node.typeKey === 'text.regex') {
        const metadata: Record<string, [string, string]> = {
          input: ['提取源', '要从中提取内容的原始文本，支持引用前序节点输出。'],
          pattern: ['正则表达式', '用于匹配和捕获的正则表达式。'],
          flags: [
            '正则标志',
            '如 g（全局）、i（忽略大小写）、m（多行）、s（点号匹配换行）。',
          ],
          format: [
            '结果重组',
            '使用 $1、$2、$3… 引用捕获分组重新组合结果，$0 表示完整匹配；例如 $1-$2。',
          ],
          asArray: [
            '组装为数组',
            '匹配到多个重复项（如列表）时开启，输出所有重组结果；关闭时只输出第一个结果。',
          ],
          resultType: ['结果类型', '把每个重组结果转换为指定数据类型。'],
        }
        const ensureChild = (
          name: string,
          valueType: ParamNode['valueType'],
          value: unknown,
          editor?: string,
          options?: string[],
        ): ParamNode => {
          let child = node.input.children.find((item) => item.name === name)
          if (child === undefined) {
            child = {
              id: randomUUID(),
              name,
              valueType,
              children: [],
            }
            node.input.children.push(child)
          }
          child.valueType = valueType
          if (child.value === undefined && value !== undefined) {
            child.value = value
          }
          if (editor !== undefined) child.editor = editor
          if (options !== undefined) child.options = options
          const entry = metadata[name]
          if (entry !== undefined) {
            child.title = entry[0]
            child.description = entry[1]
          }
          return child
        }
        ensureChild('input', 'string', undefined)
        ensureChild('pattern', 'string', undefined)
        const flagsChild = ensureChild('flags', 'string', 'g')
        flagsChild.defaultValue = 'g'
        const formatChild = ensureChild('format', 'string', '$0')
        formatChild.defaultValue = '$0'
        const asArrayChild = ensureChild('asArray', 'boolean', false)
        asArrayChild.defaultValue = false
        const resultTypeChild = ensureChild(
          'resultType',
          'string',
          'string',
          'select',
          ['string', 'integer', 'number', 'boolean'],
        )
        resultTypeChild.defaultValue = 'string'
        const outputNames = node.output.children
          .map((child) => child.name)
          .sort()
          .join(',')
        if (outputNames !== 'count,value') {
          node.output.children = [
            {
              id: randomUUID(),
              name: 'value',
              valueType: 'object',
              title: '提取结果',
              description:
                '单个重组结果；开启“组装为数组”时为结果数组。',
              children: [],
            },
            {
              id: randomUUID(),
              name: 'count',
              valueType: 'integer',
              title: '匹配数量',
              description: '匹配项总数。',
              children: [],
            },
          ]
        } else {
          for (const child of node.output.children) {
            if (child.name === 'value') {
              child.title = '提取结果'
              child.description =
                '单个重组结果；开启“组装为数组”时为结果数组。'
            }
            if (child.name === 'count') {
              child.title = '匹配数量'
              child.description = '匹配项总数。'
            }
          }
        }
        continue
      }
      if (node.typeKey === 'html.clean') {
        const metadata: Record<string, [string, string]> = {
          html: ['HTML 内容', '要清洗的 HTML 文本，支持引用前序节点输出。'],
          textOnly: [
            '仅提取文本',
            '开启后移除所有标签，仅输出纯文本；忽略标签和属性配置。',
          ],
          preserveTags: [
            '保留标签',
            '勾选常用或输入其他需要保留的标签；未选中的标签会被移除。script、style 等内容型标签会连同内容一起删除，其他标签只移除标签本身并保留内部文本。',
          ],
          clearAttributes: [
            '清理属性',
            '开启后仅保留“保留属性”中列出的属性，其余属性全部移除。',
          ],
          preserveAttributes: [
            '保留属性',
            '多个属性名用逗号分隔；支持 data-* 前缀通配；仅在“清理属性”开启时生效。',
          ],
          removeComments: ['移除注释', '移除 HTML 注释，减少无效内容。'],
        }
        const ensureChild = (
          name: string,
          valueType: ParamNode['valueType'],
          value: unknown,
          editor?: string,
        ): ParamNode => {
          let child = node.input.children.find((item) => item.name === name)
          if (child === undefined) {
            child = {
              id: randomUUID(),
              name,
              valueType,
              children: [],
            }
            node.input.children.push(child)
          }
          child.valueType = valueType
          if (child.value === undefined && value !== undefined) {
            child.value = value
          }
          if (editor !== undefined) child.editor = editor
          const entry = metadata[name]
          if (entry !== undefined) {
            child.title = entry[0]
            child.description = entry[1]
          }
          return child
        }
        const hadRemoveTags = node.input.children.some(
          (child) => child.name === 'removeTags',
        )
        node.input.children = node.input.children.filter(
          (child) => child.name !== 'removeTags',
        )
        ensureChild('html', 'string', undefined)
        const textOnlyChild = ensureChild('textOnly', 'boolean', false)
        textOnlyChild.defaultValue = false
        const legacyDefaultPreserveTags =
          'div,span,p,a,img,ul,ol,li,table,thead,tbody,tr,td,th,h1,h2,h3,h4,h5,h6,strong,em,b,i,br,hr,pre,code,article,section,main,figure,figcaption'
        const defaultPreserveTags =
          'div,table,thead,tbody,tr,td,th,ul,ol,li,a,img'
        const preserveTagsChild = ensureChild(
          'preserveTags',
          'string',
          defaultPreserveTags,
          'html-tag-list',
        )
        preserveTagsChild.defaultValue = defaultPreserveTags
        if (
          hadRemoveTags ||
          preserveTagsChild.value === legacyDefaultPreserveTags
        ) {
          if (
            typeof preserveTagsChild.value !== 'string' ||
            preserveTagsChild.value.trim().length === 0 ||
            preserveTagsChild.value === legacyDefaultPreserveTags
          ) {
            preserveTagsChild.value = defaultPreserveTags
          }
        }
        const clearAttributesChild = ensureChild(
          'clearAttributes',
          'boolean',
          true,
        )
        clearAttributesChild.defaultValue = true
        const preserveAttributesChild = ensureChild(
          'preserveAttributes',
          'string',
          'id,name,href',
        )
        preserveAttributesChild.defaultValue = 'id,name,href'
        const removeCommentsChild = ensureChild(
          'removeComments',
          'boolean',
          true,
        )
        removeCommentsChild.defaultValue = true
        for (const child of node.output.children) {
          if (child.name === 'text') {
            child.title = '清理结果'
            child.description =
              '清理后的 HTML；开启“仅提取文本”时为纯文本。'
          }
        }
        continue
      }
      if (node.typeKey === 'encode.base64' || node.typeKey === 'url.encode') {
        const isUrl = node.typeKey === 'url.encode'
        for (const child of node.input.children) {
          if (child.name === 'operation') {
            child.editor = 'select'
            child.options = ['encode', 'decode']
            child.defaultValue = 'encode'
            child.title = '操作'
            child.description = isUrl
              ? '对文本进行 URL 编码或解码。'
              : '编码为 Base64 文本，或从 Base64 解码为原始文本。'
          }
          if (child.name === 'value') {
            child.title = '输入内容'
            child.description = isUrl
              ? '要编码或解码的文本，支持引用前序节点输出。'
              : '编码时填写原始文本；解码时填写 Base64 字符串；支持引用前序节点输出。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.title = '输出结果'
            child.description = isUrl
              ? 'URL 编码或解码后的文本。'
              : '编码或解码后的文本。'
          }
        }
        continue
      }
      if (node.typeKey === 'encode.gbk') {
        let operationChild = node.input.children.find(
          (child) => child.name === 'operation',
        )
        if (operationChild === undefined) {
          operationChild = {
            id: randomUUID(),
            name: 'operation',
            valueType: 'string',
            value: 'encode',
            children: [],
          }
        }
        operationChild.valueType = 'string'
        operationChild.editor = 'select'
        operationChild.options = ['encode', 'decode']
        operationChild.defaultValue = 'encode'
        operationChild.title = '操作类型'
        operationChild.description =
          '编码：字符串 → 字节数组；解码：字节数组 → 字符串。'
        if (
          typeof operationChild.value !== 'string' ||
          !['encode', 'decode'].includes(operationChild.value)
        ) {
          operationChild.value = 'encode'
        }
        let valueChild = node.input.children.find(
          (child) => child.name === 'value',
        )
        if (valueChild === undefined) {
          valueChild = {
            id: randomUUID(),
            name: 'value',
            valueType: 'object',
            children: [],
          }
        }
        valueChild.valueType = 'object'
        valueChild.required = true
        valueChild.editor = 'value-input'
        valueChild.title = '输入数据'
        valueChild.description =
          '编码时填写字符串；解码时提供 GBK 字节数组（如 [214,208,206,196]）；支持引用前序节点输出。'
        node.input.children = [operationChild, valueChild]
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.valueType = 'object'
            child.title = '输出结果'
            child.description =
              '编码操作为 GBK 字节数组（整数数组）；解码操作为字符串。'
          }
        }
        continue
      }
      if (node.typeKey === 'security.signature') {
        for (const child of node.input.children) {
          if (child.name === 'algorithm') {
            child.editor = 'select'
            child.options = ['md5', 'sha1', 'sha256', 'sha384', 'sha512']
            child.defaultValue = 'sha256'
            child.title = '哈希算法'
            child.description = '用于计算 HMAC 的哈希算法。'
          }
          if (child.name === 'secret') {
            child.title = '密钥'
            child.description = '用于 HMAC 签名的密钥文本。'
          }
          if (child.name === 'payload') {
            child.title = '签名内容'
            child.description = '要签名的原始文本，支持引用前序节点输出。'
            child.editor = 'textarea'
          }
          if (child.name === 'encoding') {
            child.editor = 'select'
            child.options = ['hex', 'base64']
            child.defaultValue = 'hex'
            child.title = '输出编码'
            child.description = '签名结果的文本编码格式。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'signature') {
            child.title = '签名结果'
            child.description = '按所选编码输出的 HMAC 签名。'
          }
          if (child.name === 'algorithm') {
            child.title = '算法'
            child.description = '实际使用的哈希算法。'
          }
        }
        continue
      }
      if (node.typeKey === 'security.jwt') {
        for (const child of node.input.children) {
          if (child.name === 'operation') {
            child.editor = 'select'
            child.options = ['sign', 'verify']
            child.defaultValue = 'sign'
            child.title = '操作'
            child.description = '签发新的 JWT，或校验已有 JWT。'
          }
          if (child.name === 'secret') {
            child.title = '密钥'
            child.description = 'HS256 签名密钥。'
          }
          if (child.name === 'payload') {
            child.editor = 'json'
            child.title = '载荷'
            child.description =
              '签发时写入 JWT 的 JSON 载荷，支持引用前序对象输出。'
          }
          if (child.name === 'token') {
            child.title = '待校验令牌'
            child.description = '仅校验操作使用；签发时忽略。'
          }
          if (child.name === 'expiresInSeconds') {
            child.title = '有效期（秒）'
            child.description =
              '仅签发操作使用；填写后会写入 exp 过期时间，留空不设置。'
          }
        }
        const outputMetadata: Record<string, [string, string]> = {
          token: ['JWT 令牌', '签发操作生成的 JWT；校验操作不返回。'],
          valid: ['是否有效', '校验操作的结果。'],
          payload: ['载荷内容', '签发或校验解析出的 JWT 载荷对象。'],
          reason: ['失败原因', '校验失败时的原因说明。'],
        }
        if (
          !node.output.children.some((child) => child.name === 'reason')
        ) {
          node.output.children.push({
            id: randomUUID(),
            name: 'reason',
            valueType: 'string',
            title: '失败原因',
            description: '校验失败时的原因说明。',
            children: [],
          })
        }
        for (const child of node.output.children) {
          const entry = outputMetadata[child.name]
          if (entry !== undefined) {
            child.title = entry[0]
            child.description = entry[1]
          }
        }
        continue
      }
      if (node.typeKey === 'curl.run') {
        const old = new Map(
          node.input.children.map((child) => [child.name, child]),
        )
        const buildCurlField = (
          name: string,
          valueType: ParamNode['valueType'],
          title: string,
          description: string,
          options: {
            editor?: string
            required?: boolean
            options?: string[]
            defaultValue?: unknown
          } = {},
        ): ParamNode => {
          const child =
            old.get(name) ?? {
              id: randomUUID(),
              name,
              valueType,
              children: [],
            }
          child.name = name
          child.valueType = valueType
          child.title = title
          child.description = description
          if (options.editor !== undefined) child.editor = options.editor
          else delete child.editor
          if (options.required === true) child.required = true
          else delete child.required
          if (options.options !== undefined) child.options = options.options
          if (options.defaultValue !== undefined) {
            child.defaultValue = options.defaultValue
            if (child.value === undefined) child.value = options.defaultValue
          }
          delete child.visible
          return child
        }
        const curlUrl = buildCurlField(
          'url',
          'string',
          'URL 地址',
          '请求或下载地址，支持引用前序节点输出。',
          { required: true },
        )
        const curlMethod = buildCurlField(
          'method',
          'string',
          '请求方法',
          'HTTP 请求方法。',
          {
            editor: 'select',
            options: [
              'GET',
              'POST',
              'PUT',
              'PATCH',
              'DELETE',
              'HEAD',
              'OPTIONS',
            ],
            defaultValue: 'GET',
          },
        )
        const curlHeaders = buildCurlField(
          'headers',
          'object',
          '请求头',
          '请求头；每个值可引用前序节点输出。',
          { editor: 'key-value-ref' },
        )
        const curlBody = buildCurlField(
          'body',
          'string',
          '请求体',
          '请求体文本；支持引用前序节点输出，留空不发送。',
          { editor: 'textarea' },
        )
        const curlCookie = buildCurlField(
          'cookie',
          'string',
          'Cookie',
          '附加 Cookie 请求头，例如 a=1; b=2。',
        )
        const curlUsername = buildCurlField(
          'username',
          'string',
          '用户名',
          'HTTP Basic Auth 用户名；留空不启用。',
        )
        const curlPassword = buildCurlField(
          'password',
          'string',
          '密码',
          'HTTP Basic Auth 密码，仅填写用户名时生效。',
        )
        const curlOutputFile = buildCurlField(
          'outputFile',
          'string',
          '输出文件',
          '响应保存到的完整文件路径；留空时响应输出到 stdout；下载文件时建议填写。',
        )
        const curlFollowRedirects = buildCurlField(
          'followRedirects',
          'boolean',
          '跟随重定向',
          '是否自动跟随 3xx 重定向。',
          { defaultValue: true },
        )
        const curlInsecure = buildCurlField(
          'insecure',
          'boolean',
          '跳过 SSL 验证',
          '跳过 TLS 证书验证（不安全，仅调试用）。',
          { defaultValue: false },
        )
        const curlTimeoutMs = buildCurlField(
          'timeoutMs',
          'integer',
          '超时（毫秒）',
          'Curl 请求总超时，单位毫秒，默认 120000；设为 0 表示不限制超时。',
          { defaultValue: 120000 },
        )
        if (curlTimeoutMs.value === 60000) curlTimeoutMs.value = 120000
        node.input.children = [
          curlUrl,
          curlMethod,
          curlHeaders,
          curlBody,
          curlCookie,
          curlUsername,
          curlPassword,
          curlOutputFile,
          curlFollowRedirects,
          curlInsecure,
          curlTimeoutMs,
        ]
        const outputMetadata: Record<string, [string, string | undefined]> = {
          ok: ['是否成功', undefined],
          exitCode: ['退出码', 'curl 进程退出码，0 表示成功。'],
          stdout: ['标准输出', '未写入输出文件时的响应内容。'],
          stderr: ['标准错误', 'curl 输出的错误信息。'],
          outputFile: ['输出文件', '填写了输出文件时的保存路径。'],
          durationMs: ['耗时（毫秒）', undefined],
        }
        for (const child of node.output.children) {
          const entry = outputMetadata[child.name]
          if (entry !== undefined) {
            child.title = entry[0]
            if (entry[1] !== undefined) child.description = entry[1]
          }
        }
        continue
      }
      if (node.typeKey === 'http.request') {
        const old = new Map(
          node.input.children.map((child) => [child.name, child]),
        )
        const build = (
          name: string,
          valueType: ParamNode['valueType'],
          title: string,
          description: string,
          options: {
            source?: ParamNode | undefined
            editor?: string
            required?: boolean
            defaultValue?: unknown
            value?: unknown
            options?: string[]
          } = {},
        ): ParamNode => {
          const child =
            options.source ??
            old.get(name) ?? {
              id: randomUUID(),
              name,
              valueType,
              children: [],
            }
          child.name = name
          child.valueType = valueType
          child.title = title
          child.description = description
          if (options.editor !== undefined) child.editor = options.editor
          else delete child.editor
          if (options.required === true) child.required = true
          else delete child.required
          if (options.defaultValue !== undefined) {
            child.defaultValue = options.defaultValue
            if (child.value === undefined) child.value = options.defaultValue
          }
          if (options.value !== undefined && child.value === undefined) {
            child.value = options.value
          }
          if (options.options !== undefined) child.options = options.options
          delete child.visible
          return child
        }
        let bodyData: ParamNode | undefined
        const body = old.get('body')
        if (
          !old.has('data') &&
          !old.has('json') &&
          body !== undefined &&
          typeof body.value === 'string'
        ) {
          try {
            const parsed = JSON.parse(body.value) as unknown
            if (
              parsed !== null &&
              typeof parsed === 'object' &&
              !Array.isArray(parsed)
            ) {
              bodyData = {
                id: body.id,
                name: 'data',
                valueType: 'object',
                value: parsed,
                children: [],
              }
            }
          } catch {
            // Raw non-JSON bodies have no structured equivalent.
          }
        }
        const url = build(
          'url',
          'string',
          'URL 地址',
          '请求地址，支持引用前序节点输出。',
          { required: true },
        )
        const method = build(
          'method',
          'string',
          '请求方法',
          'HTTP 请求方法。',
          {
            editor: 'select',
            defaultValue: 'GET',
            options: [
              'GET',
              'POST',
              'PUT',
              'PATCH',
              'DELETE',
              'HEAD',
              'OPTIONS',
            ],
          },
        )
        const params = build(
          'params',
          'object',
          '查询参数',
          'URL 查询参数；每个值可引用前序节点输出。',
          {
            source: old.get('params') ?? old.get('query'),
            editor: 'key-value-ref',
          },
        )
        const headers = build(
          'headers',
          'object',
          '请求头',
          '请求头；每个值可引用前序节点输出。',
          { editor: 'key-value-ref' },
        )
        const contentType = build(
          'contentType',
          'string',
          'Content-Type',
          '请求体 Content-Type 类型。',
          { defaultValue: 'application/json' },
        )
        const contentTypeExtra = build(
          'contentTypeExtra',
          'string',
          'Content-Type 附加参数',
          'Content-Type 附加参数，例如 charset=utf-8。',
          { defaultValue: 'charset=utf-8' },
        )
        const data = build(
          'data',
          'object',
          '请求体',
          '请求体键值；每个值可引用前序节点输出；按 Content-Type 序列化为 JSON、表单或 multipart。',
          {
            source: old.get('data') ?? old.get('json') ?? bodyData,
            editor: 'key-value-ref',
          },
        )
        const savePath = build(
          'savePath',
          'string',
          '保存目录',
          '响应文件保存目录；留空不保存。',
        )
        const fileName = build(
          'fileName',
          'string',
          '文件名',
          '响应文件名；留空自动命名。',
        )
        const followRedirects = build(
          'followRedirects',
          'boolean',
          '跟随重定向',
          '是否自动跟随 3xx 重定向。',
          { defaultValue: true },
        )
        const timeoutMs = build(
          'timeoutMs',
          'integer',
          '无响应超时（毫秒）',
          '等待服务器响应或相邻数据块的超时时间，默认 120000；设为 0 表示不限制超时。',
          {
            source: old.get('timeoutMs') ?? old.get('timeoutSeconds'),
            defaultValue: 120000,
          },
        )
        const legacyTimeout = old.get('timeoutSeconds')
        if (
          legacyTimeout !== undefined &&
          typeof legacyTimeout.value === 'number' &&
          Number.isFinite(legacyTimeout.value)
        ) {
          timeoutMs.value = legacyTimeout.value * 1000
        }
        if (timeoutMs.value === undefined || timeoutMs.value === 30000) {
          timeoutMs.value = 120000
        }
        node.input.children = [
          url,
          method,
          params,
          headers,
          contentType,
          contentTypeExtra,
          data,
          savePath,
          fileName,
          followRedirects,
          timeoutMs,
        ]
        const outputMetadata: Record<string, [string, string | undefined]> = {
          status: ['状态码', 'HTTP 响应状态码。'],
          ok: ['是否成功', '状态码是否在 2xx 范围内。'],
          contentType: ['响应 Content-Type', '响应头中的 Content-Type。'],
          headers: ['响应头', '响应头键值对象。'],
          body: [
            '响应体',
            '文本响应体；二进制响应不返回正文而保存为文件。',
          ],
          json: ['JSON 响应', '响应体解析后的 JSON；非 JSON 时为空。'],
          outputFile: ['保存文件', '二进制响应保存后的完整文件路径。'],
          fileName: ['文件名', undefined],
          fileSize: ['文件大小（字节）', undefined],
        }
        if (
          !node.output.children.some((child) => child.name === 'outputFile')
        ) {
          node.output.children.push(
            {
              id: randomUUID(),
              name: 'outputFile',
              valueType: 'string',
              title: '保存文件',
              description: '二进制响应保存后的完整文件路径。',
              children: [],
            },
            {
              id: randomUUID(),
              name: 'fileName',
              valueType: 'string',
              title: '文件名',
              children: [],
            },
            {
              id: randomUUID(),
              name: 'fileSize',
              valueType: 'integer',
              title: '文件大小（字节）',
              children: [],
            },
          )
        }
        for (const child of node.output.children) {
          const entry = outputMetadata[child.name]
          if (entry !== undefined) {
            child.title = entry[0]
            if (entry[1] !== undefined) child.description = entry[1]
          }
        }
        continue
      }
      if (node.typeKey === 'data.object_make') {
        for (const child of node.input.children) {
          if (child.name === 'values') {
            child.title = '对象属性'
            child.description =
              '逐行填写属性名和属性值；属性值支持文本、数字、布尔、JSON 及前序节点引用。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'object') {
            child.title = '构造结果'
            child.description = '由属性名和属性值组成的对象。'
          }
        }
        continue
      }
      if (node.typeKey === 'data.first_not_null') {
        for (const child of node.input.children) {
          if (child.name === 'values') {
            child.title = '候选值'
            child.description =
              '按顺序检查的候选值，每一项都可以输入文本或引用前序节点输出；空字符串、null 或不存在的引用会被跳过。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'value') child.title = '命中值'
          if (child.name === 'index') {
            child.title = '命中位置'
            child.description = '命中候选值的索引；未找到时为 -1。'
          }
          if (child.name === 'found') {
            child.title = '是否找到'
            child.description = '是否找到非空候选值。'
          }
        }
        continue
      }
      if (node.typeKey === 'data.type_convert') {
        for (const child of node.input.children) {
          if (child.name === 'value') {
            child.valueType = 'object'
            child.editor = 'value-input'
            child.required = true
            child.title = '输入值'
            child.description = '要转换的值，支持任意类型及引用前序节点输出。'
          }
          if (child.name === 'targetType') {
            child.valueType = 'string'
            child.editor = 'select'
            child.options = [
              'string',
              'integer',
              'number',
              'boolean',
              'object',
              'array',
            ]
            child.defaultValue = 'string'
            child.title = '目标类型'
            child.description = '转换后的目标数据类型。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'value') {
            child.title = '转换结果'
            child.description = '转换后的值，实际类型由目标类型决定。'
          }
        }
        continue
      }
      if (node.typeKey === 'data.json') {
        const operation = node.input.children.find(
          (child) => child.name === 'operation',
        )?.value
        const stringify = operation === 'stringify'
        node.typeKey = stringify
          ? 'data.json_stringify'
          : 'data.json_parse'
        node.input.children = node.input.children.filter(
          (child) => child.name !== 'operation',
        )
        if (stringify) {
          let valueChild = node.input.children.find(
            (child) => child.name === 'value',
          )
          if (valueChild === undefined) {
            valueChild = {
              id: randomUUID(),
              name: 'value',
              valueType: 'object',
              children: [],
            }
            node.input.children.push(valueChild)
          }
          valueChild.valueType = 'object'
          valueChild.editor = 'value-input'
          valueChild.required = true
          valueChild.title = '值'
          valueChild.description = '要序列化的值，支持引用前序节点输出。'
          const outputChild = node.output.children[0]
          if (outputChild === undefined) {
            node.output.children = [
              {
                id: randomUUID(),
                name: 'text',
                valueType: 'string',
                title: 'JSON 文本',
                children: [],
              },
            ]
          } else {
            outputChild.name = 'text'
            outputChild.valueType = 'string'
            outputChild.title = 'JSON 文本'
          }
        } else {
          let textChild = node.input.children.find(
            (child) => child.name === 'value' || child.name === 'text',
          )
          if (textChild === undefined) {
            textChild = {
              id: randomUUID(),
              name: 'text',
              valueType: 'string',
              children: [],
            }
            node.input.children.push(textChild)
          }
          textChild.name = 'text'
          textChild.valueType = 'string'
          textChild.required = true
          textChild.title = 'JSON 文本'
          textChild.description = '要解析的 JSON 字符串，支持引用前序节点输出。'
          delete textChild.editor
          if (
            textChild.value !== undefined &&
            typeof textChild.value !== 'string'
          ) {
            textChild.value = JSON.stringify(textChild.value)
          }
          const outputChild = node.output.children[0]
          if (outputChild === undefined) {
            node.output.children = [
              {
                id: randomUUID(),
                name: 'value',
                valueType: 'object',
                title: '解析结果',
                children: [],
              },
            ]
          } else {
            outputChild.name = 'value'
            outputChild.valueType = 'object'
            outputChild.title = '解析结果'
          }
        }
        continue
      }
      if (node.typeKey === 'data.var') {
        node.input.children = node.input.children.filter(
          (child) => child.name !== 'name',
        )
        for (const child of node.input.children) {
          if (child.name === 'variableId') child.name = 'variableName'
          if (child.name === 'operation') {
            const legacy =
              typeof child.value === 'string' ? child.value : ''
            child.value =
              legacy === 'set'
                ? 'write'
                : legacy === 'get' || legacy === 'remove'
                  ? 'read'
                  : legacy === 'write'
                    ? 'write'
                    : 'read'
            child.valueType = 'string'
            child.editor = 'select'
            child.options = ['read', 'write']
            child.defaultValue = 'read'
            child.title = '操作'
            child.description = '读取参数当前值，或把新值写入参数。'
          }
          if (child.name === 'variableName') {
            child.valueType = 'string'
            child.editor = 'task-var-name'
            child.required = true
            child.title = '参数名'
            child.description =
              '输入要读取或写入的参数名称；也可点击右侧按钮从任务输入参数中选择。写入时参数不存在会自动创建。'
          }
          if (child.name === 'value') {
            child.valueType = 'object'
            child.editor = 'task-var-value'
            child.title = '参数值'
            child.description =
              '仅写入时使用；填写要写入的新值，支持引用前序节点输出。'
          }
        }
        for (const child of node.output.children) {
          if (child.name === 'name') child.title = '参数名'
          if (child.name === 'value') child.title = '参数值'
        }
        continue
      }
      if (node.typeKey === 'data.table_query') {
        const labels: Record<string, [string, string]> = {
          table: ['数据表', '要查询的数据表。'],
          conditions: [
            '查询条件',
            '每个条件由字段、运算符和匹配值组成；支持等于、比较、包含、开头/结尾和 IN/NOT IN。',
          ],
          logic: ['条件关系', 'AND：所有条件同时满足；OR：任一条件满足。'],
          limit: ['最多返回条数', '单次最多返回的记录数，默认 100。'],
          offset: ['跳过条数', '跳过前面的记录数，用于分页，默认 0。'],
        }
        node.input.children = node.input.children.filter(
          (child) =>
            child.name !== 'fromCursor' && child.name !== 'moveCursor',
        )
        node.output.children = node.output.children.filter(
          (child) => child.name !== 'cursorPosition',
        )
        let conditionsNode = node.input.children.find(
          (child) => child.name === 'conditions',
        )
        const whereNode = node.input.children.find(
          (child) => child.name === 'where',
        )
        if (conditionsNode === undefined) {
          conditionsNode = {
            id: randomUUID(),
            name: 'conditions',
            valueType: 'array',
            editor: 'table-conditions',
            children: [],
          }
          node.input.children.push(conditionsNode)
        }
        if (whereNode !== undefined) {
          if (conditionsNode.children.length === 0) {
            const legacyConditions: ParamNode[] = []
            if (
              whereNode.value != null &&
              typeof whereNode.value === 'object' &&
              !Array.isArray(whereNode.value)
            ) {
              for (const [field, value] of Object.entries(
                whereNode.value as Record<string, unknown>,
              )) {
                legacyConditions.push({
                  id: randomUUID(),
                  name: `condition-${legacyConditions.length}`,
                  valueType: 'object',
                  children: [
                    {
                      id: randomUUID(),
                      name: 'field',
                      valueType: 'string',
                      value: field,
                      children: [],
                    },
                    {
                      id: randomUUID(),
                      name: 'operator',
                      valueType: 'string',
                      value: 'equals',
                      children: [],
                    },
                    {
                      id: randomUUID(),
                      name: 'value',
                      valueType: 'object',
                      editor: 'table-condition-value',
                      value,
                      children: [],
                    },
                  ],
                })
              }
            } else {
              for (const legacy of whereNode.children) {
                const valueChild: ParamNode = {
                  id: randomUUID(),
                  name: 'value',
                  valueType: 'object',
                  editor: 'table-condition-value',
                  children: [],
                }
                if (legacy.ref != null) valueChild.ref = legacy.ref
                else if (legacy.value !== undefined) valueChild.value = legacy.value
                legacyConditions.push({
                  id: randomUUID(),
                  name: `condition-${legacyConditions.length}`,
                  valueType: 'object',
                  children: [
                    {
                      id: randomUUID(),
                      name: 'field',
                      valueType: 'string',
                      value: legacy.name,
                      children: [],
                    },
                    {
                      id: randomUUID(),
                      name: 'operator',
                      valueType: 'string',
                      value: 'equals',
                      children: [],
                    },
                    valueChild,
                  ],
                })
              }
            }
            conditionsNode.children = legacyConditions
          }
          node.input.children = node.input.children.filter(
            (child) => child.name !== 'where',
          )
        }
        if (!node.input.children.some((child) => child.name === 'logic')) {
          node.input.children.push({
            id: randomUUID(),
            name: 'logic',
            valueType: 'string',
            value: 'and',
            editor: 'select',
            options: ['and', 'or'],
            visible: false,
            children: [],
          })
        }
        for (const child of node.input.children) {
          const label = labels[child.name]
          if (label !== undefined) {
            child.title = label[0]
            child.description = label[1]
          }
          if (child.name === 'conditions') {
            child.valueType = 'array'
            child.editor = 'table-conditions'
          }
          if (child.name === 'logic') {
            child.valueType = 'string'
            child.editor = 'select'
            child.options = ['and', 'or']
            child.visible = false
            if (child.value === undefined) child.value = 'and'
          }
        }
        continue
      }
      if (node.typeKey === 'data.table_read') {
        const hadLegacy = node.input.children.some(
          (child) => child.name === 'where' || child.name === 'fromCursor',
        )
        node.input.children = node.input.children.filter(
          (child) =>
            child.name !== 'where' && child.name !== 'fromCursor',
        )
        for (const child of node.input.children) {
          if (child.name === 'table') {
            child.title = '数据表'
            child.description = '要读取的数据表。'
          }
          if (child.name === 'moveCursor') {
            child.title = '读取后移动游标'
            child.description = '读取后把游标移动到下一条未读记录，默认开启。'
            child.defaultValue = true
            if (hadLegacy) child.value = true
          }
        }
        continue
      }
      if (node.typeKey === 'flow.counter') {
        node.input.children = node.input.children.filter(
          (child) =>
            child.name !== 'name' &&
            child.name !== 'operation' &&
            child.name !== 'value',
        )
        const titles: Record<string, string> = {
          initialValue: '初始值',
          step: '步长',
        }
        for (const child of node.input.children) {
          const title = titles[child.name]
          if (title !== undefined) child.title = title
          if (child.name === 'initialValue') {
            child.description = '计数器尚未创建时的起始值。'
          }
          if (child.name === 'step') {
            child.description = '正数增加，负数减少。'
          }
        }
        if (!node.input.children.some((child) => child.name === 'initialValue')) {
          const stepIndex = node.input.children.findIndex(
            (child) => child.name === 'step',
          )
          node.input.children.splice(
            stepIndex >= 0 ? stepIndex : node.input.children.length,
            0,
            {
              id: `${node.id}-counter-initial`,
              name: 'initialValue',
              valueType: 'integer',
              defaultValue: 0,
              title: '初始值',
              description: '计数器尚未创建时的起始值。',
              children: [],
            },
          )
        }
        const outputTitles: Record<string, string> = {
          name: '计数器名称',
          value: '当前值',
          previous: '操作前值',
        }
        for (const child of node.output.children) {
          const title = outputTitles[child.name]
          if (title !== undefined) child.title = title
        }
        continue
      }
      if (node.typeKey === 'flow.counter_reset') {
        let target = node.input.children.find(
          (child) => child.name === 'targetCounter',
        )
        if (target == null) {
          const legacy = node.input.children.find(
            (child) => child.name === 'name',
          )
          if (legacy != null) {
            const legacyValue = legacy.value?.toString().trim() ?? ''
            const mapped =
              legacyCounterIds.get(legacyValue) ??
              (counterNodeIds.has(legacyValue) ? legacyValue : undefined)
            legacy.name = 'targetCounter'
            legacy.title = '目标计数器'
            legacy.description = '选择要重置的计数器节点。'
            legacy.required = true
            if (mapped !== undefined) legacy.value = mapped
            else delete legacy.value
            target = legacy
          } else {
            target = {
              id: `${node.id}-counter-target`,
              name: 'targetCounter',
              valueType: 'string',
              required: true,
              title: '目标计数器',
              description: '选择要重置的计数器节点。',
              children: [],
            }
            node.input.children.push(target)
          }
        } else {
          target.title = '目标计数器'
        }
        for (const child of node.output.children) {
          if (child.name === 'name') child.title = '目标计数器'
          if (child.name === 'value') child.title = '重置后值'
        }
        continue
      }
      if (node.typeKey === 'flow.exception') {
        for (const child of node.input.children) {
          if (child.name === 'message') {
            child.title = '异常消息'
            child.description =
              '节点执行时抛出该异常消息，可用于测试错误处理流程。'
          }
        }
        continue
      }
      if (node.typeKey !== 'data.object_destruct') continue
      const source = node.input.children.find((child) => child.name === 'source')
      if (source !== undefined) {
        if (source.title == null || source.title.trim().length === 0) {
          source.title = '拆解对象'
        }
        source.editor = 'object-input'
        if (
          source.description == null ||
          source.description.trim().length === 0
        ) {
          source.description = '要拆解的对象。'
        }
      }
      const properties = node.input.children.find(
        (child) => child.name === 'properties',
      )
      if (properties !== undefined) {
        if (
          properties.title == null ||
          properties.title.trim().length === 0
        ) {
          properties.title = '拆解属性'
        }
        properties.editor = 'object-properties'
        continue
      }
      const keys = node.input.children.find((child) => child.name === 'keys')
      if (keys === undefined) continue
      const names = Array.isArray(keys.value)
        ? keys.value.map(String)
        : keys.children.map((child) =>
            String(child.value ?? child.name),
          )
      keys.name = 'properties'
      keys.title = '拆解属性'
      keys.editor = 'object-properties'
      keys.valueType = 'array'
      keys.children = []
      keys.value = names
        .filter((name) => name.length > 0)
        .map((name) => ({ name, valueType: 'string' }))
      node.output.children = names
        .filter((name) => name.length > 0)
        .map((name, index) => ({
          id: `${node.id}-destruct-${index}`,
          name,
          valueType: 'string',
          children: [],
        }))
    }
    const commentIds = new Set(
      Object.values(workflow.nodes)
        .filter((node) => node.typeKey === 'flow.comment')
        .map((node) => node.id),
    )
    if (commentIds.size > 0) {
      for (const [connectionId, connection] of Object.entries(
        workflow.connections,
      )) {
        if (
          commentIds.has(connection.sourceId) ||
          commentIds.has(connection.targetId)
        ) {
          delete workflow.connections[connectionId]
        }
      }
    }
    for (const [candidateId, candidate] of Object.entries(workflow.nodes)) {
      if (
        candidate.typeKey !== 'api.sign' &&
        candidate.typeKey !== 'io.input' &&
        candidate.typeKey !== 'office.excel_export' &&
        candidate.typeKey !== 'pdf.extract_text' &&
        candidate.typeKey !== 'agent.run'
      ) {
        continue
      }
      delete workflow.nodes[candidateId]
      for (const [connectionId, connection] of Object.entries(
        workflow.connections,
      )) {
        if (
          connection.sourceId === candidateId ||
          connection.targetId === candidateId
        ) {
          delete workflow.connections[connectionId]
        }
      }
    }
    syncFlowOutputNodes(workflow, task.outputParams ?? [])
  }
}

/** Keep flow.output node inputs aligned with the workflow output schema. */
function syncFlowOutputNodes(
  workflow: Workflow,
  taskOutputParams: readonly ParamNode[],
): void {
  const build = (
    params: readonly ParamNode[],
    previous: readonly ParamNode[],
    prefix: string,
  ): ParamNode[] => {
    const byName = new Map(previous.map((child) => [child.name, child]))
    return params.map((param, index) => {
      const old = byName.get(param.name)
      const clone = structuredClone(param)
      clone.id = old?.id ?? `${prefix}-${index}-${param.name}`
      if (old?.value !== undefined) clone.value = old.value
      if (old?.ref !== undefined) clone.ref = old.ref
      clone.children = build(
        param.children ?? [],
        old?.children ?? [],
        clone.id,
      )
      return clone
    })
  }
  const workflowOutputParams = workflow.outputParams ?? []
  for (const node of Object.values(workflow.nodes)) {
    if (node.typeKey !== 'flow.output' && node.typeKey !== 'flow.return') {
      continue
    }
    const params =
      node.typeKey === 'flow.output'
        ? taskOutputParams
        : workflowOutputParams
    node.input.children = build(params, node.input.children, `${node.id}-output`)
    node.output.children = []
  }
}

function migrateTaskBrowserDefaults(task: Task): void {
  if (task.schemaVersion >= 2) return
  if (task.browserSettings !== undefined) {
    task.browserSettings.isolatedBrowser = true
  }
  task.schemaVersion = 2
}

function browserSettingVariables(
  task: Task,
  taskId: string,
  global: GlobalTaskSettings,
  pwProfilesDir: string,
): Record<string, unknown> {
  const settings = global.browserOverrideEnabled
    ? {
        showBrowserWindow: global.showBrowserWindow,
        isolatedBrowser: global.isolatedBrowser,
      }
    : (task.browserSettings ?? {
        showBrowserWindow: true,
        isolatedBrowser: true,
      })
  return {
    __pw_show_browser_window: settings.showBrowserWindow,
    __pw_isolated_browser: settings.isolatedBrowser,
    ...(settings.isolatedBrowser
      ? {
          __pw_user_data_dir: join(pwProfilesDir, taskId),
        }
      : {}),
  }
}

function resolveWorkflowOutputs(
  workflow: Workflow,
  context: RunContext,
): Record<string, unknown> | undefined {
  if (workflow.outputParams === undefined || workflow.outputParams.length === 0) {
    return undefined
  }
  let selected: Record<string, unknown> | undefined
  let selectedTime = ''
  for (const node of Object.values(workflow.nodes)) {
    if (node.typeKey !== 'flow.return') continue
    const state = context.nodeStates[node.id]
    if (state?.status !== 'completed') continue
    if (
      state.output == null ||
      typeof state.output !== 'object' ||
      Array.isArray(state.output)
    ) {
      continue
    }
    const time = state.finishedAt ?? ''
    if (selected === undefined || time >= selectedTime) {
      selected = state.output as Record<string, unknown>
      selectedTime = time
    }
  }
  if (selected !== undefined) {
    const assigned = selected
    return Object.fromEntries(
      workflow.outputParams.map((param) => [param.name, assigned[param.name]]),
    )
  }
  const root: ParamNode = {
    id: '__workflow_outputs',
    name: 'outputs',
    valueType: 'object',
    children: workflow.outputParams,
  }
  return resolveParamTree(root, runContextParamSource(context)) as Record<
    string,
    unknown
  >
}

function resolveStartVariables(
  workflow: Workflow,
  provided: Record<string, unknown>,
  options: { enforceRequired?: boolean } = {},
): Record<string, unknown> {
  const enforceRequired = options.enforceRequired ?? true
  const variables = { ...provided }
  const start = Object.values(workflow.nodes).find(
    (node) => node.typeKey === 'flow.start',
  )
  const children =
    workflow.inputParams !== undefined && workflow.inputParams.length > 0
      ? workflow.inputParams
      : start?.input.children ?? []
  for (const child of children) {
    if (child.name.length === 0) continue
    if (variables[child.name] != null) continue
    const fallback = child.defaultValue ?? child.value
    if (fallback !== undefined && fallback !== null) {
      variables[child.name] = fallback
      continue
    }
    if (
      (fallback === undefined || fallback === null) &&
      enforceRequired &&
      child.required === true
    ) {
      throw new Error(
        `workflow "${workflow.name}" requires parameter "${child.name}"`,
      )
    }
  }
  return variables
}

function findWorkflow(task: Task, workflowId: string): Workflow {
  const workflow = task.workflows.find((item) => item.id === workflowId)
  if (workflow == null) {
    throw new WorkflowServiceError(
      'workflow-not-found',
      `workflow "${workflowId}" does not exist`,
    )
  }
  return workflow
}

function buildWorkflowSummaries(record: {
  task: Task
  workflowRevisions: Record<string, number>
}): WorkflowSummary[] {
  return record.task.workflows.map((workflow) => ({
    id: workflow.id,
    name: workflow.name,
    ...(workflow.description !== undefined &&
    workflow.description.trim().length > 0
      ? { description: workflow.description }
      : {}),
    revision: record.workflowRevisions[workflow.id] ?? 0,
  }))
}

function toTaskView(
  record: {
    task: Task
    workflowRevisions: Record<string, number>
  },
  migrationWarnings?: readonly NodeUpgradeIssue[],
): TaskView {
  const view: TaskView = {
    id: record.task.id,
    name: record.task.name,
    ...(record.task.title !== undefined
      ? { title: record.task.title }
      : {}),
    workflows: buildWorkflowSummaries(record),
    ...(migrationWarnings !== undefined && migrationWarnings.length > 0
      ? { migrationWarnings: structuredClone([...migrationWarnings]) }
      : {}),
  }
  if (record.task.description !== undefined) {
    view.description = record.task.description
  }
  if (record.task.activeWorkflowId !== undefined) {
    view.activeWorkflowId = record.task.activeWorkflowId
  }
  if (record.task.partitionId !== undefined) {
    view.partitionId = record.task.partitionId
  }
  if (record.task.inputParams !== undefined) {
    view.inputParams = structuredClone(record.task.inputParams)
  }
  const legacyVariables = legacyTaskVariablesFromInputParams(
    record.task.inputParams,
  )
  if (legacyVariables !== undefined) {
    view.variables = legacyVariables
  } else if (record.task.variables !== undefined) {
    view.variables = structuredClone(record.task.variables)
  }
  if (record.task.outputParams !== undefined) {
    view.outputParams = structuredClone(record.task.outputParams)
  }
  if (record.task.browserSettings !== undefined) {
    view.browserSettings = structuredClone(record.task.browserSettings)
  }
  if (record.task.order !== undefined) {
    view.order = record.task.order
  }
  if (record.task.importIssues !== undefined) {
    view.importIssues = structuredClone(record.task.importIssues)
  }
  if (record.task.importReport !== undefined) {
    view.importReport = structuredClone(record.task.importReport)
  }
  const backups = record.task.importBackups ?? []
  if (backups.length > 0) {
    view.canUndoImport = true
    view.importBackupCount = backups.length
    view.importBackupAt = backups[backups.length - 1]!.createdAt
    view.importBackupHistory = backups.map((backup) => ({
      createdAt: backup.createdAt,
      reason: backup.reason,
    }))
  } else if (record.task.importBackup !== undefined) {
    view.canUndoImport = true
    view.importBackupCount = 1
    view.importBackupAt = record.task.importBackup.createdAt
    view.importBackupHistory = [
      {
        createdAt: record.task.importBackup.createdAt,
        reason: record.task.importBackup.reason,
      },
    ]
  }
  const issueBackups = record.task.issueBackups ?? []
  if (issueBackups.length > 0) {
    view.canUndoImportIssue = true
    view.importIssueBackupCount = issueBackups.length
    view.importIssueBackupAt = issueBackups[issueBackups.length - 1]!.createdAt
    view.importIssueBackupHistory = issueBackups.map((backup) => ({
      createdAt: backup.createdAt,
      reason: backup.reason,
    }))
  }
  return view
}

const DEFAULT_PARTITION: PartitionView = {
  id: 'default',
  name: '默认分区',
}

export * from './events.ts'
export * from './webapi_service.ts'
export * from './mcp_service.ts'
function splitLegacyOutputPath(raw: string): {
  directory: string
  filename: string
} {
  const value = raw.trim()
  if (value.length === 0) return { directory: '', filename: '' }
  const normalized = value.replace(/\\/gu, '/')
  const index = normalized.lastIndexOf('/')
  if (index < 0) return { directory: '', filename: value }
  return {
    directory: value.slice(0, index + 1).trim(),
    filename: value.slice(index + 1).trim(),
  }
}
function migrateLegacyReferences(task: Task): boolean {
  let changed = false
  const visitParam = (node: ParamNode): void => {
    if (typeof node.ref === 'string' && node.ref.startsWith('#')) {
      node.ref = `$${node.ref.slice(1)}` as ParamRef
      changed = true
    }
    if (
      typeof node.defaultValueRef === 'string' &&
      node.defaultValueRef.startsWith('#')
    ) {
      node.defaultValueRef = `$${node.defaultValueRef.slice(1)}` as ParamRef
      changed = true
    }
    for (const child of node.children) visitParam(child)
  }
  for (const workflow of task.workflows) {
    if (migrateWorkflowReferences(workflow)) changed = true
  }
  for (const param of task.inputParams ?? []) visitParam(param)
  for (const param of task.outputParams ?? []) visitParam(param)
  return changed
}

const KEY_VALUE_OBJECT_FIELDS = new Map<string, readonly string[]>([
  ['data.object_make', ['values']],
  ['text.construct', ['params']],
  ['script.run', ['args']],
  ['llm.complete', ['variables']],
  ['http.request', ['headers', 'query']],
  ['browser.playwright.request', ['params', 'headers', 'data']],
])

/**
 * Convert key-value object literals that contain references into child params.
 *
 * AI plans used to store `{ key: "$node/field" }` as a literal map on
 * `data.object_make.values`. The UI and runtime expect child params with
 * `ref`, so migrate those values on load and after edits.
 */
function migrateWorkflowKeyValueReferences(workflow: Workflow): boolean {
  const knownNodeIds = new Set<string>([
    ...Object.keys(workflow.nodes),
    '__vars',
  ])
  let changed = false
  for (const node of Object.values(workflow.nodes)) {
    if (migrateReferenceLeafEditors(node.input)) changed = true
    const fieldNames = KEY_VALUE_OBJECT_FIELDS.get(node.typeKey)
    if (fieldNames !== undefined) {
      for (const fieldName of fieldNames) {
        const param = node.input.children.find(
          (child) => child.name === fieldName,
        )
        if (
          param !== undefined &&
          repairMalformedKeyValueWrapper(param, fieldName)
        ) {
          changed = true
        }
        if (
          param === undefined ||
          param.children.length > 0 ||
          param.ref !== undefined
        ) {
          continue
        }
        const value = param.value
        if (
          value === null ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          !containsEmbeddedParamReference(value, knownNodeIds)
        ) {
          continue
        }
        const children = buildParamChildrenFromObjectValues(
          value as Record<string, unknown>,
          {
            idPrefix: `${node.id}/input/${fieldName}`,
            knownNodeIds,
          },
        )
        if (children.length === 0) continue
        param.children = children
        delete param.value
        changed = true
      }
    }
    for (const param of node.input.children) {
      if (
        param.valueType !== 'array' ||
        param.children.length > 0 ||
        param.ref !== undefined ||
        !Array.isArray(param.value)
      ) {
        continue
      }
      const decomposeObjects =
        (node.typeKey === 'data.table_write' && param.name === 'rows') ||
        (node.typeKey === 'data.table_query' && param.name === 'conditions')
      if (param.value.length === 0) continue
      const hasTopLevelRefs = param.value.some(
        (item) =>
          extractEmbeddedParamReference(item, knownNodeIds) !== undefined,
      )
      if (!decomposeObjects && !hasTopLevelRefs) continue
      param.children = buildParamChildrenFromArrayValues(param.value, {
        idPrefix: `${node.id}/input/${param.name}`,
        knownNodeIds,
        decomposeObjects,
      })
      delete param.value
      changed = true
    }
  }
  return changed
}

function migrateReferenceLeafEditors(
  param: ParamNode,
  insideArray = false,
): boolean {
  let changed = false
  const inArray = insideArray || param.valueType === 'array'
  for (const child of param.children) {
    if (inArray && child.ref !== undefined && child.editor === undefined) {
      child.editor = 'value-input'
      changed = true
    }
    if (migrateReferenceLeafEditors(child, inArray)) changed = true
  }
  return changed
}

function repairMalformedKeyValueWrapper(
  param: ParamNode,
  fieldName: string,
): boolean {
  const children = param.children
  if (children.length === 0) return false
  const nameChild = children.find(
    (child) => child.name === 'name' && typeof child.value === 'string',
  )
  if (nameChild !== undefined && nameChild.value !== fieldName) return false
  const typeChild = children.find(
    (child) =>
      (child.name === 'type' || child.name === 'valueType') &&
      typeof child.value === 'string',
  )
  const childrenChild = children.find(
    (child) =>
      child.name === 'children' &&
      child.valueType === 'array' &&
      child.children.length > 0 &&
      child.children.every((item) => /^\[\d+\]$/u.test(item.name)),
  )
  if (childrenChild === undefined) return false
  const metadataNames = new Set([
    'id',
    'name',
    'type',
    'valueType',
    'title',
    'description',
    'editor',
    'required',
    'defaultValue',
    'options',
    'order',
    'visible',
    'sensitive',
    'masked',
    'children',
  ])
  const hasMetadataSibling =
    nameChild !== undefined ||
    typeChild !== undefined ||
    children.some((child) => metadataNames.has(child.name))
  if (!hasMetadataSibling) return false
  const itemFieldMaps = childrenChild.children.map(
    (item) => new Map(item.children.map((child) => [child.name, child])),
  )
  if (
    !itemFieldMaps.every((fields) => {
      const leafName = fields.get('name')?.value
      return (
        typeof leafName === 'string' && leafName.trim().length > 0
      )
    })
  ) {
    return false
  }
  if (
    !itemFieldMaps.some(
      (fields) =>
        fields.has('ref') ||
        fields.has('value') ||
        fields.has('type') ||
        fields.has('valueType') ||
        fields.has('children'),
    )
  ) {
    return false
  }
  const paramTypes = new Set([
    'string',
    'integer',
    'number',
    'boolean',
    'datetime',
    'object',
    'array',
  ])
  const extracted: ParamNode[] = []
  for (const fields of itemFieldMaps) {
    const leafName = fields.get('name')?.value
    if (typeof leafName !== 'string' || leafName.trim().length === 0) {
      continue
    }
    const rawType =
      fields.get('type')?.value ?? fields.get('valueType')?.value
    const valueType =
      typeof rawType === 'string' && paramTypes.has(rawType)
        ? (rawType as ParamNode['valueType'])
        : 'object'
    const title = fields.get('title')?.value
    const description = fields.get('description')?.value
    const refField = fields.get('ref')
    const valueField = fields.get('value')
    const rawRef =
      refField?.ref ??
      (typeof refField?.value === 'string' ? refField.value : undefined) ??
      valueField?.ref
    const extractedNode: ParamNode = {
      id: `${param.id}.${leafName.trim()}`,
      name: leafName.trim(),
      valueType,
      editor: 'value-input',
      children: [],
      ...(typeof title === 'string' && title.trim().length > 0
        ? { title: title.trim() }
        : {}),
      ...(typeof description === 'string' && description.trim().length > 0
        ? { description: description.trim() }
        : {}),
    }
    if (
      typeof rawRef === 'string' &&
      (rawRef.startsWith('$') || rawRef.startsWith('#'))
    ) {
      extractedNode.ref = (
        rawRef.startsWith('#') ? `$${rawRef.slice(1)}` : rawRef
      ) as NonNullable<ParamNode['ref']>
    } else if (
      valueField !== undefined &&
      Object.prototype.hasOwnProperty.call(valueField, 'value')
    ) {
      extractedNode.value = structuredClone(valueField.value)
    }
    extracted.push(extractedNode)
  }
  if (extracted.length === 0) return false
  const cleaned = children.filter(
    (child) => !metadataNames.has(child.name),
  )
  const extractedByName = new Map(
    extracted.map((child) => [child.name, child]),
  )
  const seen = new Set<string>()
  for (const child of cleaned) {
    const update = extractedByName.get(child.name)
    if (update === undefined) continue
    seen.add(child.name)
    if (update.ref !== undefined) {
      child.ref = update.ref
      delete child.value
    } else if (Object.prototype.hasOwnProperty.call(update, 'value')) {
      child.value = structuredClone(update.value)
      delete child.ref
    }
    if (child.editor === undefined) child.editor = 'value-input'
    if (child.title === undefined && update.title !== undefined) {
      child.title = update.title
    }
    if (
      child.description === undefined &&
      update.description !== undefined
    ) {
      child.description = update.description
    }
  }
  for (const update of extracted) {
    if (!seen.has(update.name)) cleaned.push(update)
  }
  param.children = cleaned
  return true
}

function migrateScriptRunOutputFields(workflow: Workflow): boolean {
  let changed = false
  for (const node of Object.values(workflow.nodes)) {
    if (node.typeKey !== 'script.run') continue
    for (const child of node.output.children) {
      if (child.name !== 'json') continue
      child.name = 'data'
      changed = true
    }
  }
  return changed
}

function migrateApiMethodResponseOutput(workflow: Workflow): boolean {
  let changed = false
  for (const node of Object.values(workflow.nodes)) {
    if (node.typeKey !== 'api.method') continue
    const response = node.output.children.find(
      (child) => child.name === 'response',
    )
    if (response === undefined) continue
    const nextChildren = response.children.filter(
      (child) => child.name !== 'data',
    )
    if (nextChildren.length !== response.children.length) {
      response.children = nextChildren
      changed = true
    }
  }
  return changed
}

function migrateWorkflowReferences(workflow: Workflow): boolean {
  let changed = false
  const visitParam = (node: ParamNode): void => {
    if (typeof node.ref === 'string' && node.ref.startsWith('#')) {
      node.ref = `$${node.ref.slice(1)}` as ParamRef
      changed = true
    }
    if (
      typeof node.defaultValueRef === 'string' &&
      node.defaultValueRef.startsWith('#')
    ) {
      node.defaultValueRef = `$${node.defaultValueRef.slice(1)}` as ParamRef
      changed = true
    }
    for (const child of node.children) visitParam(child)
  }
  for (const node of Object.values(workflow.nodes)) {
    visitParam(node.input)
    visitParam(node.output)
    visitParam(node.properties)
  }
  for (const param of workflow.inputParams ?? []) visitParam(param)
  for (const param of workflow.outputParams ?? []) visitParam(param)
  return changed
}

function normalizeIfReferences(node: NodeInstance): boolean {
  if (node.typeKey !== 'flow.if') return false
  let changed = false
  for (const name of ['left', 'right']) {
    const child = node.input.children.find((item) => item.name === name)
    if (child === undefined) continue
    if (typeof child.ref === 'string' && child.ref.startsWith('#')) {
      child.ref = `$${child.ref.slice(1)}` as ParamRef
      changed = true
    }
    if (child.ref !== undefined) {
      if (
        typeof child.value === 'string' &&
        (child.value.trim() === child.ref ||
          `$${child.value.trim().slice(1)}` === child.ref)
      ) {
        delete child.value
        changed = true
      }
      continue
    }
    if (typeof child.value !== 'string') continue
    const value = child.value.trim()
    if (!/^[$#][^/\s]+(?:\/[^\s/]+)*$/u.test(value)) continue
    child.ref = (value.startsWith('#') ? `$${value.slice(1)}` : value) as ParamRef
    delete child.value
    changed = true
  }
  return changed
}
