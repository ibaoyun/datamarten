import type {
  NodeErrorAction,
  NodeInstance,
  NodeResumeAction,
} from '../domain/node.ts'
import type {
  ParamNode,
  ParamRef,
  ParamValueType,
} from '../domain/param.ts'
import type { Workflow } from '../domain/workflow.ts'

/** Compact parameter projection for AI readers. */
export interface ParamReadModel {
  name: string
  type: ParamValueType
  required?: boolean
  sensitive?: boolean
  /** True when a sensitive value was omitted. */
  masked?: boolean
  value?: unknown
  ref?: ParamRef
  defaultValue?: unknown
  description?: string
  title?: string
  order?: number
  visible?: boolean
  editor?: string
  options?: string[]
  children: ParamReadModel[]
}

/** Compact node projection. */
export interface NodeReadModel {
  id: string
  typeKey: string
  title: string
  version: number
  description?: string
  input: ParamReadModel
  output: ParamReadModel
  properties: ParamReadModel
  errorAction: NodeErrorAction
  resumeAction: NodeResumeAction
  errorJumpNodeId?: string
  resumeJumpNodeId?: string
}

/** Compact connection projection, using semantic from/to names. */
export interface ConnectionReadModel {
  id: string
  from: { nodeId: string; slotId: string }
  to: { nodeId: string; slotId: string }
}

/** Workflow projection consumed by the AI planner and transactional editor. */
export interface WorkflowReadModel {
  workflowId: string
  name: string
  description?: string
  schemaVersion: number
  /** Document revision used for optimistic concurrency. */
  revision: number
  nodes: NodeReadModel[]
  connections: ConnectionReadModel[]
  inputParams: ParamReadModel[]
  outputParams: ParamReadModel[]
}

/** Options for building a workflow read model. */
export interface BuildWorkflowReadModelOptions {
  /** Current document revision; must be a non-negative integer. */
  revision: number
  /** Include literal values of parameters marked sensitive. Defaults to false. */
  includeSensitiveValues?: boolean
}

/**
 * Project a workflow into the compact read model used by AI planning and
 * transactional edits. UI state and persistence-only fields are omitted.
 */
export function buildWorkflowReadModel(
  workflow: Workflow,
  options: BuildWorkflowReadModelOptions,
): WorkflowReadModel {
  if (
    !Number.isInteger(options.revision) ||
    options.revision < 0
  ) {
    throw new RangeError('workflow revision must be a non-negative integer')
  }

  const includeSensitiveValues = options.includeSensitiveValues ?? false
  const nodes = Object.values(workflow.nodes)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((node) => toNodeReadModel(node, includeSensitiveValues))
  const connections = Object.values(workflow.connections)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((connection) => ({
      id: connection.id,
      from: {
        nodeId: connection.sourceId,
        slotId: connection.sourceSlotId,
      },
      to: {
        nodeId: connection.targetId,
        slotId: connection.targetSlotId,
      },
    }))

  return {
    workflowId: workflow.id,
    name: workflow.name,
    schemaVersion: workflow.schemaVersion,
    revision: options.revision,
    nodes,
    connections,
    inputParams: (workflow.inputParams ?? []).map((param) =>
      toParamReadModel(param, includeSensitiveValues),
    ),
    outputParams: (workflow.outputParams ?? []).map((param) =>
      toParamReadModel(param, includeSensitiveValues),
    ),
    ...(workflow.description !== undefined
      ? { description: workflow.description }
      : {}),
  }
}

/**
 * Render a workflow read model as plain text for prompts.
 * Sensitive values appear as `<masked>` unless they were included explicitly.
 */
export function renderWorkflowReadModel(model: WorkflowReadModel): string {
  const lines: string[] = [
    `Workflow "${model.name}" (${model.workflowId}, revision ${model.revision})`,
  ]

  lines.push('Nodes:')
  for (const node of model.nodes) {
    lines.push(`- ${node.id} [${node.typeKey}] ${node.title}`)
    renderParamTree(node.input, 'input', lines)
    renderParamTree(node.output, 'output', lines)
    renderParamTree(node.properties, 'properties', lines)
    lines.push(
      `  actions: error=${node.errorAction}, resume=${node.resumeAction}`,
    )
  }

  lines.push('Connections:')
  if (model.connections.length === 0) lines.push('- (none)')
  for (const connection of model.connections) {
    lines.push(
      `- ${connection.from.nodeId}.${connection.from.slotId} -> ` +
        `${connection.to.nodeId}.${connection.to.slotId}`,
    )
  }

  return lines.join('\n')
}

function toNodeReadModel(
  node: NodeInstance,
  includeSensitiveValues: boolean,
): NodeReadModel {
  const model: NodeReadModel = {
    id: node.id,
    typeKey: node.typeKey,
    title: node.name,
    version: node.version,
    input: toParamReadModel(node.input, includeSensitiveValues),
    output: toParamReadModel(node.output, includeSensitiveValues),
    properties: toParamReadModel(node.properties, includeSensitiveValues),
    errorAction: node.errorAction,
    resumeAction: node.resumeAction,
  }
  if (node.description !== undefined) model.description = node.description
  if (node.errorJumpNodeId !== undefined) {
    model.errorJumpNodeId = node.errorJumpNodeId
  }
  if (node.resumeJumpNodeId !== undefined) {
    model.resumeJumpNodeId = node.resumeJumpNodeId
  }
  return model
}

function toParamReadModel(
  param: ParamNode,
  includeSensitiveValues: boolean,
): ParamReadModel {
  const isSensitive = param.sensitive === true
  const hasLiteral =
    param.value !== undefined || param.defaultValue !== undefined
  const masked = isSensitive && hasLiteral && !includeSensitiveValues

  const model: ParamReadModel = {
    name: param.name,
    type: param.valueType,
    children: param.children.map((child) =>
      toParamReadModel(child, includeSensitiveValues),
    ),
  }
  if (param.required !== undefined) model.required = param.required
  if (param.sensitive !== undefined) model.sensitive = param.sensitive
  if (param.description !== undefined) model.description = param.description
  if (param.title !== undefined) model.title = param.title
  if (param.order !== undefined) model.order = param.order
  if (param.visible !== undefined) model.visible = param.visible
  if (param.editor !== undefined) model.editor = param.editor
  if (param.options !== undefined) model.options = param.options
  if (param.ref !== undefined) model.ref = param.ref
  if (masked) model.masked = true
  if (!masked) {
    if (param.value !== undefined) model.value = param.value
    if (param.defaultValue !== undefined) model.defaultValue = param.defaultValue
  }
  return model
}

function renderParamTree(
  root: ParamReadModel,
  label: string,
  lines: string[],
): void {
  if (root.children.length === 0) {
    lines.push(`  ${label}${renderParamValue(root)}`)
    return
  }
  for (const child of root.children) {
    renderParam(child, `${label}.${child.name}`, lines)
  }
}

function renderParam(
  param: ParamReadModel,
  path: string,
  lines: string[],
): void {
  if (param.children.length === 0) {
    lines.push(`  ${path}${renderParamValue(param)}`)
    return
  }
  for (const child of param.children) {
    renderParam(child, `${path}.${child.name}`, lines)
  }
}

function renderParamValue(param: ParamReadModel): string {
  if (param.masked === true) return ' = <masked>'
  if (param.ref != null) return ` = ${param.ref}`
  if (param.value !== undefined) return ` = ${formatValue(param.value)}`
  if (param.defaultValue !== undefined) {
    return ` = ${formatValue(param.defaultValue)} (default)`
  }
  return ' = (unset)'
}

function formatValue(value: unknown): string {
  const text = JSON.stringify(value)
  if (text === undefined) return String(value)
  return text.length > 120 ? `${text.slice(0, 117)}...` : text
}
