/**
 * @datamarten/planner
 *
 * Requirements -> capability candidates -> validated step plan. The planner is
 * intentionally between "understand" and "edit": it does not emit commands or
 * mutate a workflow. WP5.4 turns a plan into command batches.
 */

import type { CapabilityCatalog, CapabilitySummary } from '@datamarten/catalog'
import type { AgentRuntime } from '@datamarten/contracts'
import {
  renderTaskMemoryPrompt,
  type TaskMemoryEntry,
} from '@datamarten/core'
import {
  PlanValidationError,
  WORKFLOW_PLAN_JSON_SCHEMA,
  workflowPlanSchema,
  type WorkflowPlan,
} from './schema.ts'
import { expandPlanLoops } from './loops.ts'
import {
  buildPlanningBrief,
  generateWorkflowBlueprint,
  scopePlanningBrief,
  selectPlannerCandidates,
  validatePlanRequirements,
  type BlueprintWorkflowRole,
  type PlanningBrief,
  type WorkflowBlueprint,
} from './blueprint.ts'
import {
  probeExpectsLandingOnly,
  type EntryProbeReport,
} from './entry_probe.ts'

export * from './schema.ts'
export * from './plan_commands.ts'

export interface PlanWorkflowOptions {
  goal: string
  catalog: CapabilityCatalog
  runtime: AgentRuntime
  /** Existing workflow read model, when the user is changing one. */
  workflow?: unknown
  /** Other workflows available in the same task. */
  variables?: Array<{
    id?: string
    name: string
    title?: string
    valueType?: string
    description?: string
  }>
  tables?: Array<{
    id: string
    name: string
    fields?: Array<{ name: string; valueType?: string }>
  }>
  webApis?: Array<{
    id: string
    providerName?: string
    name: string
    title?: string
    httpMethod?: string
    path?: string
    inputParams?: string[]
  }>
  mcpTools?: Array<{
    serverId: string
    serverName: string
    name: string
    title?: string
    description?: string
    inputParams?: string[]
    destructive?: boolean
  }>
  workflows?: Array<{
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
  preset?: string
  provider?: string
  model?: string
  /** Candidate capabilities included in the prompt. Defaults to 10. */
  maxCandidates?: number
  maxSteps?: number
  /** Nodes explicitly focused by the orchestrator / user mention. */
  focusNodeIds?: string[]
  /** Concise findings gathered by the orchestrator before planning. */
  analysis?: string
  /** Precomputed planning brief; derived from the goal when omitted. */
  planningBrief?: PlanningBrief
  /** Confirmed result-table schema contract for new collection flows. */
  resultSchema?: import('./result_schema.ts').ResultTableSchema
  /** Confirmed entry-page probe report for collection planning. */
  entryProbeReport?: EntryProbeReport
  /** User-confirmed task memories injected into blueprint and node planning. */
  taskMemories?: TaskMemoryEntry[]
  /** Precomputed workflow blueprint; generated before planning when omitted. */
  blueprint?: WorkflowBlueprint
  /** When planning one workflow from a multi-workflow blueprint. */
  blueprintWorkflowRole?: BlueprintWorkflowRole
  /** Usage already spent before this planner invocation (for example blueprint). */
  initialUsage?: {
    inputTokens?: number
    outputTokens?: number
  }
  /** Cancellation signal for the planner model requests. */
  signal?: AbortSignal
}

/** Compress a capability description while preserving input/output field names. */
function compactCapabilityDescription(raw: string): string {
  const lines = raw.split('\n')
  const out: string[] = []
  for (const line of lines) {
    if (out.length === 0) {
      out.push(line)
      continue
    }
    if (
      line.startsWith('Group:') ||
      line.startsWith('When not to use:') ||
      line.startsWith('Properties:') ||
      line.startsWith('Side effects:') ||
      line.startsWith('Tags:') ||
      line.startsWith('Example:')
    ) {
      continue
    }
    if (line.startsWith('When to use:')) {
      out.push(line.slice(0, 160))
      continue
    }
    if (line.startsWith('Input:') || line.startsWith('Output:')) {
      const stripped = line
        .replace(/\s*\[[^\]]*\]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim()
      const limit = line.startsWith('Input:') ? 620 : 260
      out.push(
        stripped.length > limit ? `${stripped.slice(0, limit)}…` : stripped,
      )
      continue
    }
    if (out.length === 1) {
      out.push(line.slice(0, 180))
    }
  }
  return out.join('\n')
}

export interface PlannerResult {
  plan: WorkflowPlan
  candidates: CapabilitySummary[]
  text: string
  sessionId?: string
  usage?: {
    inputTokens?: number
    outputTokens?: number
  }
}

/** Build the planner prompt and return the candidates it embedded. */
export function buildPlannerPrompt(
  options: Pick<
    PlanWorkflowOptions,
    | 'goal'
    | 'catalog'
    | 'workflow'
    | 'workflows'
    | 'variables'
    | 'tables'
    | 'webApis'
    | 'mcpTools'
    | 'maxCandidates'
    | 'maxSteps'
    | 'focusNodeIds'
    | 'analysis'
    | 'planningBrief'
    | 'blueprint'
    | 'blueprintWorkflowRole'
    | 'taskMemories'
  >,
): { prompt: string; candidates: CapabilitySummary[] } {
  const analysisText = options.analysis?.trim() ?? ''
  const currentWorkflowId = readWorkflowId(options.workflow)
  const memoryText = renderTaskMemoryPrompt(options.taskMemories, {
    ...(currentWorkflowId !== undefined
      ? { workflowId: currentWorkflowId }
      : {}),
  })
  const rawBrief = options.planningBrief ?? buildPlanningBrief(options)
  const brief =
    options.blueprint !== undefined && options.blueprintWorkflowRole !== undefined
      ? scopePlanningBrief(
          rawBrief,
          options.blueprint,
          options.blueprintWorkflowRole,
        )
      : rawBrief
  const entryProbe = brief.entryProbeReport
  const landingOnly = probeExpectsLandingOnly(entryProbe)
  const candidates = selectPlannerCandidates({
    catalog: options.catalog,
    brief,
    ...(options.blueprint !== undefined ? { blueprint: options.blueprint } : {}),
    ...(options.blueprintWorkflowRole !== undefined
      ? { workflowRole: options.blueprintWorkflowRole }
      : {}),
    ...(options.workflow !== undefined ? { workflow: options.workflow } : {}),
    ...(options.maxCandidates !== undefined
      ? { maxCandidates: options.maxCandidates }
      : {}),
  })

  const capabilityText = candidates
    .map((candidate) =>
      compactCapabilityDescription(
        options.catalog.describe(candidate.typeKey),
      ),
    )
    .join('\n\n')

  const workflowText =
    options.workflow === undefined
      ? '(none; this is a new workflow)'
      : workflowOverviewText(options.workflow)
  const workflowParamText = (key: 'inputParams' | 'outputParams'): string => {
    if (
      options.workflow === null ||
      typeof options.workflow !== 'object'
    ) {
      return '[]'
    }
    const params = (options.workflow as Record<string, unknown>)[key]
    if (!Array.isArray(params) || params.length === 0) return '[]'
    return truncate(JSON.stringify(params, null, 2), 4_000)
  }
  const nodeText = existingNodeSummary(options.workflow)
  const connectionText = existingConnectionSummary(options.workflow)
  const focusText = focusedNodeDetails(
    options.workflow,
    options.focusNodeIds ?? [],
  )
  const prompt = [
    'You are DataMarten\'s workflow planner.',
    'Turn the user goal into a short, reviewable step plan. Plan only; do not',
    'emit edit commands and do not mutate the workflow.',
    '',
    '## Goal',
    options.goal,
    ...(analysisText.length > 0
      ? ['', '## Orchestrator analysis', truncate(analysisText, 4_000)]
      : []),
    ...(memoryText.length > 0 ? ['', memoryText] : []),
    '',
    '## Planning brief and mandatory constraints',
    `planningMode: ${brief.planningMode}`,
    ...(brief.target?.url !== undefined
      ? [`targetUrl: ${brief.target.url}`]
      : []),
    ...(brief.userConstraints.length === 0
      ? ['constraints: (none)']
      : brief.userConstraints.map(
          (constraint) =>
            `- ${constraint.kind}: ${constraint.value} — ${constraint.reason}` +
            (constraint.providerName !== undefined
              ? ` (provider=${constraint.providerName})`
              : '') +
            (constraint.methodName !== undefined
              ? ` (method=${constraint.methodName})`
              : ''),
        )),
    '',
    ...(options.blueprint !== undefined
      ? [
          '## Workflow blueprint',
          JSON.stringify(options.blueprint, null, 2),
          '',
        ]
      : []),
    ...(options.blueprintWorkflowRole !== undefined
      ? [
          '## Current workflow role',
          options.blueprintWorkflowRole,
          `Plan only workflow blueprint stages whose workflowRole is "${options.blueprintWorkflowRole}". Other workflows are planned separately; reference their workflowId from Task workflows through workflow.run.`,
          '',
        ]
      : []),
    '## Existing workflow',
    workflowText,
    '',
    '## Current workflow parameters',
    `inputParams: ${workflowParamText('inputParams')}`,
    `outputParams: ${workflowParamText('outputParams')}`,
    '',
    '## Existing node ids',
    nodeText,
    '',
    '## Existing connections',
    connectionText,
    '',
    ...(focusText.length > 0
      ? ['## Focused node details', focusText, '']
      : []),
    '## Task workflows',
    options.workflows === undefined || options.workflows.length === 0
      ? '(none)'
      : options.workflows
          .map(
            (workflow) =>
              `- ${workflow.id} — ${workflow.name}` +
              (workflow.description === undefined
                ? ''
                : ` — ${workflow.description}`) +
              (workflow.params === undefined || workflow.params.length === 0
                ? ''
                : ` — params: ${workflow.params
                    .map(
                      (param) =>
                        `${param.name}:${param.type ?? 'string'}` +
                        (param.required === true ? '*' : ''),
                    )
                    .join(', ')}`),
          )
          .join('\n'),
    '',
    '## Task input parameters',
    options.variables === undefined || options.variables.length === 0
      ? '(none)'
      : options.variables
          .map(
            (variable) =>
              `- name=${variable.name}` +
              (variable.valueType === undefined
                ? ''
                : ` type=${variable.valueType}`),
          )
          .join('\n'),
    '',
    '## Task tables',
    options.tables === undefined || options.tables.length === 0
      ? '(none)'
      : options.tables
          .map(
            (table) =>
              `- ${table.id} — ${table.name}` +
              (table.fields === undefined || table.fields.length === 0
                ? ''
                : ` — fields: ${table.fields
                    .map((field) => field.name)
                    .join(', ')}`),
          )
          .join('\n'),
    '',
    '## Task WebAPI methods',
    options.webApis === undefined || options.webApis.length === 0
      ? '(none)'
      : [
          ...options.webApis.map(
            (method) =>
              `- ${method.id} — ${method.providerName ?? ''}` +
              `${method.providerName == null ? '' : ' / '}` +
              `${method.title ?? method.name}` +
              ` — ${method.httpMethod ?? 'GET'} ${method.path ?? ''}` +
              (method.inputParams === undefined ||
              method.inputParams.length === 0
                ? ''
                : ` — inputs: ${method.inputParams.join(', ')}`),
          ),
          'These are optional configured resources, not required steps. Do not add an api.method step unless the goal or Planning brief explicitly requires it.',
        ].join('\n'),
    '',
    '## MCP tools',
    options.mcpTools === undefined || options.mcpTools.length === 0
      ? '(none)'
      : options.mcpTools
          .map(
            (tool) =>
              `- server=${tool.serverId} (${tool.serverName})` +
              ` tool=${tool.name}` +
              ` — ${tool.title ?? tool.name}` +
              (tool.inputParams === undefined ||
              tool.inputParams.length === 0
                ? ''
                : ` — inputs: ${tool.inputParams.join(', ')}`) +
              (tool.destructive === true ? ' — destructive' : ''),
          )
          .join('\n'),
    '',
    ...(entryProbe !== undefined
      ? [
          '',
          '## Entry page probe report',
          JSON.stringify(entryProbe, null, 2),
        ]
      : []),
    '',
    '## Candidate capabilities',
    capabilityText,
    '',
    '## Rules',
    '- Follow the Workflow blueprint as the structural source of truth: implement its workflow roles, table design, ordered stages, bindings, and capability groups rather than inventing a different structure.',
    '- Task memory entries are user-confirmed rules: follow them unless the current user goal explicitly overrides them.',
    '- When Current workflow role is set, plan only blueprint stages whose workflowRole matches that role. Do not copy other workflows\' stages into this workflow; use workflow.run with the target workflowId for subflow stages.',
    '- Mandatory constraints in the Planning brief are non-negotiable. If mustUseWebApi is listed, the plan MUST include an api.method step whose input.method is that exact method id, and must never replace it with http.request or browser.playwright.request.',
    '- If mustUsePlaywright is listed, the collection/browser stage MUST use browser.playwright.* nodes; plain http.request cannot replace website collection or browser-session work.',
    '- Every browser.playwright.request step MUST have a preceding browser.playwright.open step in the same workflow (upstream through dependsOn or connections, or an existing connected open node). Never plan browser.playwright.request as the first Playwright step; open the page/session first.',
    ...(options.blueprint !== undefined
      ? [
          '- Use the blueprint tables: when a step reads or writes a table, set its table input to the corresponding existingTableId from Task tables. For stages bound with tableName/tableId, map to the actual table id in Task tables. Never invent a table id.',
          '- When a blueprint stage has bindings.webApiMethodId, the matching step must be api.method with input.method set to that method id.',
        ]
      : []),
    '- Implement exactly the scope the user asked for. When the goal or the Workflow blueprint explicitly requests a complete collection flow, implement the standard blueprint structure rather than stopping at a partial fragment; otherwise do not complete an unrequested end-to-end pipeline.',
    '- If the goal asks for one node, return one step. If it asks to modify',
    '  existing nodes, do not add unrelated nodes or rebuild the workflow.',
    '- Do not invent data tables, input parameters, downloads, notifications, or',
    '  validation steps that the goal did not request.',
    '- Preserve existing nodes and connections unless the goal explicitly',
    '  changes or removes them.',
    '- Treat the Existing node ids, Existing connections, and Focused node details',
    '  sections as the current workflow truth. Do not claim a node or connection',
    '  is absent without checking those sections.',
    '- If the requested scope is ambiguous, put the question in notes and plan',
    '  the smallest reasonable change instead of guessing extra work.',
    ...(landingOnly
      ? [
          '- For this full collection, the Entry page probe report expects direct landing collection (no transition table/workflow): main starts a new run by clearing the result table (data.table_clear, preserving schema) then calls landing_collect via workflow.run; landing_collect checks collected_marker existence by the result unique key with data.table_query (limit 1) and skips when count>0; otherwise opens the entry landing page URL(s) from report entryUrl/landingLocator via Playwright, collects rendered HTML, analyzes HTML with llm.complete, writes the complete result record to the result table (data.table_write, keyFields=uniqueKey, autoAddFields=false), then writes the identifier into collected_marker (autoAddFields=false). Do NOT create or read a transition table and do NOT add data.table_cursor_reset/data.table_read loops. Main must not call transition_collect. When Current workflow role is set, apply this rule only to the current role.',
          ...(entryProbe?.pageRole === 'navigation'
            ? [
                '- Entry page probe report says pageRole=navigation: the landing entry URL is a navigation page. First use Playwright to open entryUrl and follow navigationCandidates (stable menu/category/region/filter links or selectors) through navigation steps to reach the landing page; pure navigation pages store no data and create no tables. Do not extract business fields from the navigation page. After reaching the landing page, check collected_marker, collect landing HTML, analyze with llm.complete, write result table and collected_marker.',
              ]
            : []),
          '- Concrete direct landing collected check: data.table_query the collected_marker table with conditions [{ field: "<result uniqueKey field>", operator: "equals", value: "<entry identifier or $nodeId/field reference>" }] and limit 1; flow.if(left "$node-query-collected/count", operator "greaterThan", right 0) skips when already collected; otherwise open the entry landing URL, analyze HTML with llm.complete, write the complete result row, then write the identifier to collected_marker.',
        ]
      : [
          '- For a full multi-stage collection, follow the Workflow blueprint workflow roles exactly: main starts a new run by clearing the result table (data.table_clear, preserving schema) then calls the transition/list collection workflow via workflow.run; transition_collect processes transition pages in batches (open and collect rendered HTML, analyze HTML with llm.complete into one batch of transition records, shape rows, write the transition table), then immediately calls the landing collection workflow via workflow.run, then clears the transition table (data.table_clear) before the next batch; landing_collect resets the transition table cursor (data.table_cursor_reset), reads one transition row (data.table_read with moveCursor=true), ends when found=false or row is empty, checks collected_marker existence by the result unique key with data.table_query and skips rows that already exist, otherwise opens the landing page via Playwright, collects rendered HTML, analyzes HTML with llm.complete, merges transition fields and landing fields by the unique key into the confirmed result schema, writes the result table, writes the unique key identifier into collected_marker, and loops back to read the next row. Main must NOT call the landing workflow directly, and transition/landing workflows must implement only their own responsibilities. When Current workflow role is set, apply this rule only to the current role.',
          ...(entryProbe?.pageRole === 'navigation'
            ? [
                '- Entry page probe report says pageRole=navigation: pure navigation pages store no data; at the start of transition_collect plan navigation/menu/region/filter steps using navigationCandidates to reach the transition/list page, then continue the batch transition -> landing flow. Do not create business tables for pure navigation pages.',
              ]
            : []),
          ...(entryProbe?.plannerHints.useApiFirst === true
            ? [
                '- Probe hints useApiFirst=true: when the captured JSON list/detail endpoint supplies the needed fields, prefer browser.playwright.request reusing the task browser session; still keep the transition/landing table lifecycle rules.',
              ]
            : []),
        ]),
    '- Collected status is existence-based only: query collected_marker for the unique key; exactly one matching row means already collected, so skip opening the landing page and skip writing the result; never use a business status field value as the collected marker. After writing the result, write the identifier (prefer a data ID, otherwise the landing URL) into collected_marker. collected_marker is long-lived and is never cleared together with result or transition tables.',
    '- The result table stores complete target records for the current collection run. Main clears it with data.table_clear at the start of every new run (preserve schema); landing writes only confirmed result schema fields (prefer data.table_write with autoAddFields=false) and merges transition + landing fields without overwriting existing transition fields with empty/null landing values.',
    ...(landingOnly
      ? [
          '- Use the Entry page probe report entryUrl/landingLocator to choose landing URL(s), landingFields for LLM extraction, and pagination/nextPageVerification hints when present; confirmed result schema fields remain the write contract.',
        ]
      : [
          '- The transition table is only the current batch queue of rows ready for landing collection: transition-page fields + landing URL or data sufficient to construct the landing URL + result unique key. Transition workflow writes one batch, immediately runs the landing workflow, and clears the transition table after the landing workflow returns. Never use the transition table for long-term history or collected status.',
          ...(entryProbe?.transitionFields !== undefined
            ? [
                `- Use the probe report transitionFields for the transition table where they fit: ${JSON.stringify(entryProbe.transitionFields)}.`,
              ]
            : []),
          ...(entryProbe?.landingLocator !== undefined
            ? [`- Landing locator from probe report: ${JSON.stringify(entryProbe.landingLocator)}.`]
            : []),
          ...(entryProbe?.pagination !== undefined
            ? [`- Pagination hints from probe report: ${JSON.stringify(entryProbe.pagination)}.`]
            : []),
          '- Table traversal loop standard: reset cursor first (data.table_cursor_reset), then repeatedly read one row (data.table_read with moveCursor=true). data.table_read outputs found and row; end traversal when found=false or row is empty/null. Build branches with flow.if and route using connections with sourceSlotId "true"/"false"; connect the processed branch back to the read-one step to form the cycle. Do not simulate traversal with data.table_query offsets or read the whole table at once.',
          '- Concrete loop wiring pattern: reset step -> read step -> flow.if(left "$node-read/found", operator "isTrue"): true branch continues processing, false branch ends; after processing (or skipping an already-collected row) connect the last node back to the read step (sourceSlotId "out", targetSlotId "in"). The reset step runs once before the first read and is not inside the loop.',
          '- Concrete collected existence check: after read found=true, data.table_query the collected_marker table with conditions [{ field: "<result uniqueKey field>", operator: "equals", value: "$node-read/row/<result uniqueKey field>" }] and limit 1; flow.if(left "$node-query-collected/count", operator "greaterThan", right 0). The true branch skips to the next read; the false branch opens and collects the landing page.',
        ]),
    '- Concrete complete record write: build one object containing all confirmed result table fields (merge the transition row fields when a transition row exists, e.g. "$node-read/row/...", with the LLM structured landing fields, e.g. "$node-llm/structured/..."), write it with data.table_write (keyFields = result uniqueKey, autoAddFields=false), then write the unique key identifier to collected_marker with data.table_write (autoAddFields=false).',
    '- Transition-page and landing-page field extraction defaults to LLM analysis of rendered HTML: use llm.complete with the page HTML injected through prompt variables, a prompt describing the requested fields, and an outputSchema for structured JSON output read from the structured field. Do not use Playwright ariaSnapshot or element refs as the extraction plan.',
    '- The workflow.run "workflow" input must be a',
    '  workflowId from Task workflows, never a workflow name or the current',
    '  workflow id. For a blueprint subflow stage with targetWorkflowRole, map it to the blueprint workflow with that role and use that workflow entry\'s workflowId.',
    '- workflow.run variables must use the target workflow start params listed',
    '  in Task workflows. Fill required params; do not invent other keys.',
    '- Workflow-level input/output parameters are not nodes. Declare or update',
    '  them only in the top-level "workflowParams" object: inputParams/outputParams',
    '  upsert declarations by name, and removeInputParams/removeOutputParams remove',
    '  by name. Never add data.var, flow.start, or script.run nodes to create',
    '  workflow input parameters; a plan may have empty steps when it only',
    '  changes workflowParams.',
    '- Each workflowParams declaration uses { name, valueType, title?, description?,',
    '  required?, defaultValue?, children? }. valueType is one of string, integer,',
    '  number, boolean, datetime, object, array. Keep existing parameters that the',
    '  goal does not mention by omitting them from the upsert arrays.',
    '- Nodes inside the workflow reference workflow input parameters with',
    '  $__vars/<name>. Use workflowParams.inputParams to declare such parameters;',
    '  do not use task input parameters (Task input parameters) for workflow',
    '  inputs unless the user explicitly asked for a task-level parameter.',
    '- Workflow output parameters are declared in workflowParams.outputParams.',
    '  To assign values, add or update a flow.return node whose input keys match',
    '  the declared output names and reference upstream outputs ($nodeId/field).',
    '  flow.output writes task-level outputs, not workflow outputs.',
    '- data.var operation is read or write; variableName is the unique task',
    '  input parameter name (prefer names from Task input parameters; write',
    '  creates missing ones); provide value only when writing.',
    '- data.table_write / data.table_query / data.table_define "table" must use',
    '  a table id from Task tables when the table already exists. Never invent a',
    '  table id or leave table empty. If no table exists, create it first.',
    '  Rows must reference the source array or object, and keyFields must use',
    '  target field names. data.table_write rows accepts a record array or a',
    '  single record object (automatically written as one row).',
    '  data.table_write autoAddFields defaults true: missing row fields',
    '  are added to the existing schema while preserving existing fields; set',
    '  autoAddFields=false to reject fields not present in the schema.',
    '  data.table_delete removes the whole table; data.table_clear only',
    '  removes rows and keeps the schema.',
    '- When the Workflow blueprint declares a confirmed table schema (especially',
    '  the result table), write only its declared fields and do not invent, rename',
    '  or drop fields. Prefer data.table_write autoAddFields=false (other than',
    '  unavoidable schema provisioning) and leave unavailable fields empty/null.',
    '- mcp.call "server" must use a server id from MCP tools and "tool" must',
    '  use one of that server\'s tool names. Never invent MCP servers or tools.',
    '- api.method "method" must use a method id from Task WebAPI methods.',
    '  Never invent a method id; if none exists, do not add an api.method node.',
    '- Node output references use $nodeId/fieldPath without an output prefix,',
    '  for example $node-read/row. Task input parameters use $__vars/name.',
    '- flow.if.left must reference an upstream node output using $nodeId/fieldPath.',
    '  flow.if.right can be a plain literal value or a $nodeId/fieldPath reference',
    '  when comparing two dynamic values. Choose an operator matching left output',
    '  type; empty/null/boolean checks need no right value. flow.if outputSlots are',
    '  "true" and "false"; create connections with sourceSlotId "true"/"false" to',
    '  route branches, including a loop edge back to an earlier step.',
    '- When later steps reference a node output, declare that node\'s output',
    '  fields in the step "output" array. For script.run, output fields must',
    '  match the parsed JSON keys of stdout (the parsed result is also available',
    '  as $nodeId/data). Never create a script whose outputs downstream nodes',
    '  need but whose output params are left empty.',
    '- For script.run, declare user-editable arguments in step "inputParams" so the',
    '  property panel renders input fields. Field names must match the keys the',
    '  script reads from args/DATAMARTEN_ARGS. Provide valueType, title, and',
    '  defaults where useful; do not leave arguments as an opaque JSON blob.',
    '  step.inputParams is only for node-level args; workflow inputs belong in',
    '  top-level workflowParams.',
    '- For key-value object inputs such as script.run "args" and',
    '  data.object_make "values", step.input must be a plain object mapping',
    '  parameter names to literal values or "$nodeId/field" references, for',
    '  example {"公告ID":"$node-a/row/id","标题":"固定文本"}. Never send',
    '  ParamNode/read-model metadata ({name,type,valueType,title,description,editor,children})',
    '  and never wrap properties in {"children":[...]} for these inputs.',
    '- In arrays and plain object values, write node references as plain "$nodeId/field"',
    '  strings (for example objects: ["$node-a/object", "$node-b/object"]) and never',
    '  as {"ref":"$nodeId/field"} wrapper objects.',
    '- Keep transition-page navigation, batching, HTML analysis, and transition',
    '  table writing in transition_collect, and one-row landing extraction, merge,',
    '  result writing, and collected marking in landing_collect. Do not duplicate',
    '  the whole pipeline in main or move landing collection into main.',
    '- Use api.method ONLY when the Plan Goal / Planning brief explicitly requires',
    '  calling a configured WebAPI method (mustUseWebApi or',
    '  bindings.webApiMethodId) or the user explicitly requested an already',
    '  configured WebAPI service/interface. Configured WebAPI methods are',
    '  optional resources, not required steps: never add an api.method node',
    '  merely because a configured method name shares keywords with the goal,',
    '  page content, or task description, and never add a reference-data/list',
    '  API call to a website collection flow unless the user explicitly asked for it.',
    '- When a user-requested call corresponds to a configured WebAPI method, use',
    '  api.method with its exact method id; never replace that requested call',
    '  with http.request or browser.playwright.request. Use raw',
    '  http.request/browser.playwright.request only for arbitrary website APIs',
    '  that have no configured WebAPI method.',
    '- Website collection defaults to Playwright browser nodes: use',
    '  browser.playwright.open/goto/wait/click/fill/scroll/select and read pages',
    '  via browser.playwright.get_element_html/get_attribute/get_page_info/snapshot/eval.',
    '  To read page or element HTML, use browser.playwright.get_element_html',
    '  (omit selector or use ["html"]/["body"] for the whole page, outer=true for',
    '  the <html> wrapper); never use script.run to fetch or assemble page HTML.',
    '  When an API needs browser cookies, session, or rendered-page context, prefer',
    '  browser.playwright.request. Use plain http.request only for a confirmed',
    '  simple stateless API that needs no browser session, cookies, JS rendering,',
    '  or anti-bot/browser fingerprint. Do not default to http.request over',
    '  Playwright for website collection.',
    '- Playwright selector inputs (selector, drag source/target, snapshot/screenshot target) are selector arrays. Provide an array of CSS/XPath selector strings ordered from preferred to fallback, for example ["#main .item", ".item-list > li"]; do not concatenate multiple selectors into one string. The runtime uses the first selector that exists in the page and ignores later ones. Each item may be a literal selector or a $nodeId/fieldPath reference.',
    '- Use data.* preset nodes for ordinary data shaping instead of script.run:',
    '  data.object_make/object_merge/object_destruct/construct for objects,',
    '  data.json_parse/json_stringify for JSON, data.type_convert,',
    '  data.first_not_null, data.operation, data.array_info, data.var, and',
    '  data.table_* for tables. Compose these focused nodes; use script.run only',
    '  when they cannot express the required complex transformation/loop/string',
    '  logic or the user explicitly asks for a script.',
    '- Use only typeKey values from the candidate list.',
    '- For a new node, use action "add" (or omit action) and no nodeId.',
    '- When the goal changes an existing node, use action "update" with that',
    '  existing nodeId and its current typeKey. Put only changed input fields',
    '  in input. Never add a duplicate node for an edit request.',
    '- When the goal removes an existing node, use action "delete" with that',
    '  existing nodeId and its current typeKey. input may be omitted.',
    '- Only use update/delete when the node id appears in Existing node ids.',
    '- For add/update, use nodeName for the display name, nodeDescription to',
    '  set/clear description, properties for static property values, and',
    '  errorAction/resumeAction for failure policy. Input fields go in input.',
    '  Add steps may include these node metadata fields; add steps must not set',
    '  nodeId. Delete steps do not use metadata fields.',
    '- Use the top-level connections array for direct connection changes.',
    '  connect uses sourceNodeId/targetNodeId (existing node ids or step ids).',
    '  disconnect uses connectionId, or sourceNodeId + targetNodeId.',
    '  Rewiring an edge means disconnect the old edge and connect the new one.',
    '- dependsOn remains shorthand for ordering new steps; do not duplicate the',
    '  same edge in both dependsOn and connections.',
    '- Compose the workflow from semantic preset nodes first. If preset nodes',
    '  can express the requested behavior, do not replace them with one script.run',
    '  step or with a custom component.',
    '- Never invent or create custom component.<id> nodes. An existing component',
    '  that already appears in candidates may be used only when it directly fits',
    '  the requirement. When no existing preset node or candidate component can',
    '  satisfy a requirement, script.run is the fallback: write the script inline',
    '  in the script.run node. Do not use one script to fetch, parse, and write',
    '  data when HTTP/PW request, parsing, and table nodes can compose it.',
    '- Keep each step focused and explain why the capability fits.',
    '- Reference earlier steps through dependsOn with plan-local step ids.',
    '- Literal loops use step.repeat with count or items; the runtime expands',
    '  them into explicit steps. Use {{item}} and {{index}} in input values.',
    '  Prefer repeat or existing collection-processing nodes. Use a script step',
    '  only when the dynamic structure cannot be expressed by preset nodes.',
    `- Produce between 1 and ${options.maxSteps ?? 12} steps.`,
    '- If no candidate fits, say so in notes rather than inventing a typeKey.',
    '',
    '## Output',
    'Return one JSON object matching this JSON Schema:',
    JSON.stringify(WORKFLOW_PLAN_JSON_SCHEMA),
  ].join('\n')

  return { prompt, candidates }
}

interface WorkflowNodeSummary {
  id: string
  typeKey: string
  title: string
}

function workflowNodes(workflow: unknown): WorkflowNodeSummary[] {
  if (workflow === null || typeof workflow !== 'object') return []
  const rawNodes = (workflow as { nodes?: unknown }).nodes
  const nodes = Array.isArray(rawNodes)
    ? rawNodes
    : rawNodes !== null && typeof rawNodes === 'object'
    ? Object.values(rawNodes)
    : []
  const summaries: WorkflowNodeSummary[] = []
  for (const raw of nodes) {
    if (raw === null || typeof raw !== 'object') continue
    const node = raw as { id?: unknown; typeKey?: unknown; title?: unknown }
    if (typeof node.id !== 'string') continue
    summaries.push({
      id: node.id,
      typeKey: typeof node.typeKey === 'string' ? node.typeKey : '',
      title: typeof node.title === 'string' ? node.title : '',
    })
  }
  return summaries
}

function existingNodeSummary(workflow: unknown): string {
  const lines = workflowNodes(workflow).map(
    (node) =>
      `- ${node.id} (${node.typeKey.length > 0 ? node.typeKey : '?'})${
        node.title.length > 0 ? `: ${node.title}` : ''
      }`,
  )
  return lines.length > 0 ? lines.join('\n') : '(none)'
}

function workflowOverviewText(workflow: unknown): string {
  if (workflow === null || typeof workflow !== 'object') {
    return '(none; this is a new workflow)'
  }
  const record = workflow as Record<string, unknown>
  const id =
    typeof record['id'] === 'string'
      ? record['id']
      : typeof record['workflowId'] === 'string'
      ? record['workflowId']
      : '(unknown)'
  const name = typeof record['name'] === 'string' ? record['name'] : '(unnamed)'
  const revision =
    typeof record['revision'] === 'number'
      ? ` revision=${record['revision']}`
      : ''
  const description =
    typeof record['description'] === 'string' &&
    record['description'].trim().length > 0
      ? `\nDescription: ${truncate(record['description'].trim(), 500)}`
      : ''
  const connectionCount = countConnections(workflow)
  return (
    `Workflow id=${id} name=${name}${revision} ` +
    `nodes=${workflowNodes(workflow).length} connections=${connectionCount}` +
    description
  )
}

function countConnections(workflow: unknown): number {
  if (workflow === null || typeof workflow !== 'object') return 0
  const raw = (workflow as { connections?: unknown }).connections
  if (Array.isArray(raw)) return raw.length
  if (raw !== null && typeof raw === 'object') return Object.keys(raw).length
  return 0
}

function focusedNodeDetails(
  workflow: unknown,
  focusNodeIds: readonly string[],
): string {
  if (
    workflow === null ||
    typeof workflow !== 'object' ||
    focusNodeIds.length === 0
  ) {
    return ''
  }
  const wanted = new Set(
    focusNodeIds.map((id) => id.trim()).filter((id) => id.length > 0),
  )
  if (wanted.size === 0) return ''
  const rawNodes = (workflow as { nodes?: unknown }).nodes
  const nodes = Array.isArray(rawNodes)
    ? rawNodes
    : rawNodes !== null && typeof rawNodes === 'object'
    ? Object.values(rawNodes)
    : []
  const selected = nodes.filter(
    (node): node is Record<string, unknown> =>
      node !== null &&
      typeof node === 'object' &&
      typeof (node as Record<string, unknown>)['id'] === 'string' &&
      wanted.has((node as Record<string, unknown>)['id'] as string),
  )
  if (selected.length === 0) return ''
  return truncate(
    selected.map((node) => JSON.stringify(compactPlannerNode(node), null, 2)).join('\n'),
    10_000,
  )
}

function compactPlannerNode(node: Record<string, unknown>): unknown {
  const properties = compactPlannerParam(node['properties'])
  if (
    properties !== null &&
    typeof properties === 'object' &&
    Array.isArray((properties as { children?: unknown }).children)
  ) {
    ;(properties as { children: unknown[] }).children = (
      properties as { children: unknown[] }
    ).children.filter((child) => {
      const name =
        child !== null && typeof child === 'object'
          ? (child as { name?: unknown }).name
          : undefined
      return name !== 'layoutX' && name !== 'layoutY'
    })
  }
  return {
    id: typeof node['id'] === 'string' ? node['id'] : '',
    typeKey: typeof node['typeKey'] === 'string' ? node['typeKey'] : '',
    title: typeof node['title'] === 'string' ? node['title'] : '',
    ...(typeof node['description'] === 'string' &&
    node['description'].trim().length > 0
      ? { description: truncate(node['description'].trim(), 200) }
      : {}),
    ...(typeof node['errorAction'] === 'string'
      ? { errorAction: node['errorAction'] }
      : {}),
    ...(typeof node['resumeAction'] === 'string'
      ? { resumeAction: node['resumeAction'] }
      : {}),
    input: compactPlannerParam(node['input']),
    output: compactPlannerParam(node['output']),
    properties,
  }
}

function compactPlannerParam(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  const param = value as Record<string, unknown>
  const rawType =
    typeof param['type'] === 'string'
      ? param['type']
      : typeof param['valueType'] === 'string'
      ? param['valueType']
      : 'object'
  const children = Array.isArray(param['children'])
    ? param['children']
        .filter(
          (child): child is Record<string, unknown> =>
            child !== null && typeof child === 'object',
        )
        .map((child) => compactPlannerParam(child))
    : []
  return {
    name: typeof param['name'] === 'string' ? param['name'] : '',
    type: rawType,
    ...(typeof param['title'] === 'string' && param['title'].length > 0
      ? { title: truncate(param['title'], 80) }
      : {}),
    ...(param['required'] === true ? { required: true } : {}),
    ...(typeof param['ref'] === 'string'
      ? { ref: param['ref'] }
      : {}),
    ...(typeof param['description'] === 'string' &&
    param['description'].trim().length > 0
      ? { description: truncate(param['description'], 120) }
      : {}),
    ...(param['value'] !== undefined
      ? { value: compactPlannerValue(param['value']) }
      : {}),
    ...(param['defaultValue'] !== undefined
      ? { defaultValue: compactPlannerValue(param['defaultValue']) }
      : {}),
    ...(typeof param['editor'] === 'string'
      ? { editor: param['editor'] }
      : {}),
    ...(Array.isArray(param['options']) && param['options'].length > 0
      ? { options: param['options'] }
      : {}),
    children,
  }
}

function compactPlannerValue(value: unknown, limit = 1000): unknown {
  if (typeof value === 'string') return truncate(value, limit)
  try {
    const text = JSON.stringify(value)
    if (text.length <= limit) return value
    return `${text.slice(0, limit)}…`
  } catch {
    return truncate(String(value), limit)
  }
}

function existingConnectionSummary(workflow: unknown): string {
  if (workflow === null || typeof workflow !== 'object') return '(none)'
  const rawConnections = (workflow as { connections?: unknown }).connections
  const connections = Array.isArray(rawConnections)
    ? rawConnections
    : rawConnections !== null && typeof rawConnections === 'object'
    ? Object.values(rawConnections)
    : []
  const lines: string[] = []
  for (const raw of connections) {
    if (raw === null || typeof raw !== 'object') continue
    const connection = raw as {
      id?: unknown
      sourceId?: unknown
      targetId?: unknown
      from?: { nodeId?: unknown }
      to?: { nodeId?: unknown }
    }
    if (typeof connection.id !== 'string') continue
    const source =
      typeof connection.sourceId === 'string'
        ? connection.sourceId
        : typeof connection.from?.nodeId === 'string'
        ? connection.from.nodeId
        : '?'
    const target =
      typeof connection.targetId === 'string'
        ? connection.targetId
        : typeof connection.to?.nodeId === 'string'
        ? connection.to.nodeId
        : '?'
    lines.push(`- ${connection.id}: ${source} -> ${target}`)
  }
  return lines.length > 0 ? lines.join('\n') : '(none)'
}

/** Ask the agent runtime for a plan, parse it, and validate it. */
export async function planWorkflow(
  options: PlanWorkflowOptions,
): Promise<PlannerResult> {
  if (options.goal.trim().length === 0) {
    throw new PlanValidationError(['goal must not be empty'])
  }
  const brief = options.planningBrief ?? buildPlanningBrief(options)
  const blueprintResult =
    options.blueprint !== undefined
      ? undefined
      : await generateWorkflowBlueprint(
          {
            ...options,
            hasExistingStructure: workflowHasExistingStructure(options.workflow),
          },
          brief,
        )
  const blueprint = options.blueprint ?? blueprintResult!.blueprint
  const scopedBrief =
    options.blueprintWorkflowRole !== undefined
      ? scopePlanningBrief(brief, blueprint, options.blueprintWorkflowRole)
      : brief
  const { prompt, candidates } = buildPlannerPrompt({
    ...options,
    planningBrief: scopedBrief,
    blueprint,
  })
  const result = await options.runtime.run({
    prompt,
    outputSchema: WORKFLOW_PLAN_JSON_SCHEMA,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    ...(options.preset !== undefined ? { preset: options.preset } : {}),
    ...(options.provider !== undefined
      ? { provider: options.provider }
      : {}),
    ...(options.model !== undefined ? { model: options.model } : {}),
  })

  const plan = parseWorkflowPlan(
    result.structured !== undefined
      ? JSON.stringify(result.structured)
      : result.text,
  )
  const validation = {
    allowedTypeKeys: new Set(candidates.map((item) => item.typeKey)),
    knownTypeKeys: new Set(
      options.catalog.list().map((item) => item.typeKey),
    ),
    maxSteps: options.maxSteps ?? 12,
  }
  validatePlan(plan, validation)
  const expanded = expandPlanLoops(plan, {
    maxSteps: options.maxSteps ?? 12,
  })
  validatePlan(expanded, validation)
  const requirementIssues = validatePlanRequirements(expanded, {
    brief: scopedBrief,
    blueprint,
    ...(options.workflow !== undefined ? { workflow: options.workflow } : {}),
    ...(options.blueprintWorkflowRole !== undefined
      ? { workflowRole: options.blueprintWorkflowRole }
      : {}),
  })
  if (requirementIssues.length > 0) {
    throw new PlanValidationError(requirementIssues)
  }
  const usage = addUsage(blueprintResult?.usage, result.usage)
  return {
    plan: expanded,
    candidates,
    text: result.text,
    ...(result.sessionId !== undefined ? { sessionId: result.sessionId } : {}),
    ...(usage !== undefined ? { usage } : {}),
  }
}

function workflowHasExistingStructure(workflow: unknown): boolean {
  return workflowNodes(workflow).some(
    (node) => node.typeKey.length > 0 && node.typeKey !== 'flow.start',
  )
}

function readWorkflowId(workflow: unknown): string | undefined {
  if (workflow === null || typeof workflow !== 'object') return undefined
  const record = workflow as Record<string, unknown>
  if (typeof record['workflowId'] === 'string' && record['workflowId'].length > 0) {
    return record['workflowId']
  }
  if (typeof record['id'] === 'string' && record['id'].length > 0) {
    return record['id']
  }
  return undefined
}

function addUsage(
  left: { inputTokens?: number; outputTokens?: number } | undefined,
  right: { inputTokens?: number; outputTokens?: number } | undefined,
): { inputTokens?: number; outputTokens?: number } | undefined {
  if (left === undefined && right === undefined) return undefined
  const combined: { inputTokens?: number; outputTokens?: number } = {}
  const input = (left?.inputTokens ?? 0) + (right?.inputTokens ?? 0)
  const output = (left?.outputTokens ?? 0) + (right?.outputTokens ?? 0)
  if (left?.inputTokens !== undefined || right?.inputTokens !== undefined) {
    combined.inputTokens = input
  }
  if (left?.outputTokens !== undefined || right?.outputTokens !== undefined) {
    combined.outputTokens = output
  }
  return combined
}

/** Parse a plan from structured JSON or fenced assistant text. */
export function parseWorkflowPlan(input: unknown): WorkflowPlan {
  let value = input
  if (typeof value === 'string') {
    const text = value.trim()
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/u.exec(text)
    const candidate = fenced?.[1]?.trim() ?? text
    try {
      value = JSON.parse(candidate)
    } catch (error) {
      throw new PlanValidationError([
        `plan is not valid JSON: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ])
    }
  }

  const parsed = workflowPlanSchema.safeParse(value)
  if (!parsed.success) {
    throw new PlanValidationError(
      parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
      ),
    )
  }
  return parsed.data
}

/** Semantic checks a JSON schema cannot express. */
export function validatePlan(
  plan: WorkflowPlan,
  options: {
    allowedTypeKeys: ReadonlySet<string>
    /** All registered capability keys; validates agent tool assignments. */
    knownTypeKeys?: ReadonlySet<string>
    maxSteps?: number
  },
): void {
  const issues: string[] = []
  if (plan.steps.length > (options.maxSteps ?? 12)) {
    issues.push(`plan has ${plan.steps.length} steps, at most ${options.maxSteps ?? 12} are allowed`)
  }

  const ids = new Set<string>()
  for (const step of plan.steps) {
    if (ids.has(step.id)) issues.push(`duplicate step id "${step.id}"`)
    ids.add(step.id)
  }

  for (const step of plan.steps) {
    if (!options.allowedTypeKeys.has(step.typeKey)) {
      issues.push(
        `step "${step.id}" uses typeKey "${step.typeKey}", which is not in the candidate list`,
      )
    }
    const action = step.action ?? 'add'
    if (action === 'update' || action === 'delete') {
      if (step.nodeId === undefined) {
        issues.push(`step "${step.id}" ${action} requires nodeId`)
      }
      if (step.repeat !== undefined) {
        issues.push(`step "${step.id}" ${action} cannot use repeat`)
      }
    } else if (step.nodeId !== undefined) {
      issues.push(`step "${step.id}" add must not set nodeId`)
    }
    if (
      step.repeat !== undefined &&
      step.repeat.count === undefined &&
      step.repeat.items === undefined
    ) {
      issues.push(`step "${step.id}" repeat requires count or items`)
    }
    if (
      (step.preset !== undefined || step.tools !== undefined) &&
      step.typeKey !== 'agent.run'
    ) {
      issues.push(
        `step "${step.id}" assigns preset/tools but is not agent.run`,
      )
    }
    const seenTools = new Set<string>()
    for (const tool of step.tools ?? []) {
      if (seenTools.has(tool)) {
        issues.push(`step "${step.id}" lists tool "${tool}" twice`)
      }
      seenTools.add(tool)
      if (options.knownTypeKeys !== undefined && !options.knownTypeKeys.has(tool)) {
        issues.push(
          `step "${step.id}" lists unknown tool capability "${tool}"`,
        )
      }
    }
    for (const dependency of step.dependsOn ?? []) {
      if (dependency === step.id) {
        issues.push(`step "${step.id}" depends on itself`)
      } else if (!ids.has(dependency)) {
        issues.push(
          `step "${step.id}" depends on unknown step "${dependency}"`,
        )
      }
    }
  }

  for (const edit of plan.connections ?? []) {
    if (edit.action === 'connect') {
      if (edit.sourceNodeId === undefined || edit.targetNodeId === undefined) {
        issues.push('connect edit requires sourceNodeId and targetNodeId')
      }
    } else if (
      edit.connectionId === undefined &&
      (edit.sourceNodeId === undefined || edit.targetNodeId === undefined)
    ) {
      issues.push(
        'disconnect edit requires connectionId or sourceNodeId and targetNodeId',
      )
    }
  }

  if (issues.length === 0 && hasCycle(plan)) {
    issues.push('plan step dependencies contain a cycle')
  }
  if (issues.length > 0) throw new PlanValidationError(issues)
}

function hasCycle(plan: WorkflowPlan): boolean {
  const byId = new Map(plan.steps.map((step) => [step.id, step]))
  const state = new Map<string, 'visiting' | 'done'>()

  const visit = (id: string): boolean => {
    const current = state.get(id)
    if (current === 'visiting') return true
    if (current === 'done') return false
    state.set(id, 'visiting')
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      if (visit(dependency)) return true
    }
    state.set(id, 'done')
    return false
  }

  for (const step of plan.steps) {
    if (visit(step.id)) return true
  }
  return false
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…` : text
}
