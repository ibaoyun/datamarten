/**
 * Best-effort conversion from dataC `.tsk` task JSON to a DataMarten task.
 *
 * Legacy graph node types and parameter trees are mapped where a reasonable
 * DataMarten capability exists. Nodes without a mapping are skipped together
 * with their connections. Data table contents live in the companion SQLite
 * file and are not handled here.
 */

import { randomUUID } from 'node:crypto'
import {
  TASK_SCHEMA_VERSION,
  WORKFLOW_SCHEMA_VERSION,
  type NodeType,
  type ParamFieldSpec,
  type ParamNode,
  type ParamValueType,
  type Task,
  type TaskVariable,
  type Workflow,
} from '@datamarten/core'
import type { TaskExport } from './index.ts'

interface LegacyNode {
  id?: unknown
  typeKey?: unknown
  name?: unknown
  title?: unknown
  description?: unknown
  version?: unknown
  inputParam?: unknown
  outputParam?: unknown
  errorAction?: unknown
  resumeAction?: unknown
  resumeJumpNodeId?: unknown
  tableId?: unknown
  operator?: unknown
}

interface LegacyConnection {
  id?: unknown
  sourceId?: unknown
  sourceSlotId?: unknown
  targetId?: unknown
  targetSlotId?: unknown
}

interface LegacyWorkflow {
  id?: unknown
  name?: unknown
  title?: unknown
  nodes?: unknown
  connections?: unknown
}

/** One legacy node without a DataMarten mapping. */
export interface LegacySkippedNode {
  workflowId: string
  workflowName: string
  nodeId: string
  nodeName: string
  typeKey: string
  details?: string
}

export interface LegacyConversionOptions {
  nodeType?: (typeKey: string) => NodeType | undefined
}

/** Conversion result with enough detail for an import preview. */
export interface LegacyConversionReport {
  document: TaskExport
  sourceName: string
  workflowCount: number
  nodeCount: number
  skippedNodes: LegacySkippedNode[]
  warnings: string[]
  tableDefinitions: Array<{
    id: string
    name: string
    fields: Array<{
      name: string
      dataType?: string
      isPrimaryKey?: boolean
    }>
  }>
}

const NODE_TYPE_MAP: Record<string, string> = {
  'a1b2c3d4-e5f6-7890-abcd-ef1234567892': 'browser.open',
  'a9c8b7d6-e5f4-4c21-8a2b-c1d0e9f8a7b6': 'browser.get_content',
  'b1c2d3e4-f5a6-7890-abcd-ef0100000001': 'browser.click',
  'b1c2d3e4-f5a6-7890-abcd-ef0300000001': 'browser.fill',
  'b7d5e1a3-9c2f-4e8a-b6d4-f0a2e6c8d1e3': 'workflow.run',
  'f47ac10b-58cc-4372-a567-0e02b2c3d479': 'browser.open',
  'd4e5f6a7-b8c9-0123-defg-456789012345': 'browser.click',
  'e5f6a7b8-c9d0-1234-efgh-567890123456': 'browser.fill',
  'b2c3d4e5-f6a7-8901-bcde-f23456789012': 'browser.get_content',
  'c3d4e5f6-a7b8-9012-cdef-345678901234': 'browser.screenshot',
  'a7b8c9d0-e1f2-3456-ghij-789012345678': 'browser.wait',
  '9e1ebe77-2f68-4f3d-93df-9a74ec63ccb8': 'flow.if',
  '17fbd1a4-75b8-4f58-9bca-5ffd0d1cfeec': 'llm.complete',
  'd9e0f1a2-4b8c-5d3e-0f6a-2c4d7e9f1b3a': 'http.request',
  '4ef15d8b-67b8-4302-9ba0-60439bee1903': 'data.table_write',
  'a8c3d5e7-9f2b-4a1c-8d6e-3b7f9c2e5a8d': 'data.table_query',
}

/** Legacy structural nodes that DataMarten does not need. */
const IGNORED_NODE_TYPES = new Set([
  '480a41ad-e6e7-4706-8a8f-47593935095a',
  '7c4acab4-ad0f-42fb-812f-d0191f964518',
  'b20c6dab-5e80-4988-b4ab-c0c5abfe59d0',
])

const GENERIC_TABLE_TYPE = '719fd4d4-35fc-4078-b25b-bcd4f5e1184f'

const VALUE_TYPES = new Set<ParamValueType>([
  'string',
  'integer',
  'number',
  'boolean',
  'datetime',
  'object',
  'array',
])

function record(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function convertRef(value: unknown): string | undefined {
  const ref = text(value)
  if (
    ref === undefined ||
    !(ref.startsWith('$') || ref.startsWith('#'))
  ) {
    return undefined
  }
  return `$${ref
    .slice(1)
    .replace(/^([^/]+)\/output(?=\/|$)/, '$1')}`
}

function convertParam(
  raw: unknown,
  fallbackName: string,
  forceObject = false,
): ParamNode {
  const source = record(raw) ?? {}
  const valueType = forceObject
    ? 'object'
    : VALUE_TYPES.has(source['valueType'] as ParamValueType)
      ? (source['valueType'] as ParamValueType)
      : 'string'
  const children = Array.isArray(source['subNodes'])
    ? source['subNodes'].map((child, index) => {
        const childName =
          valueType === 'array'
            ? `[${index}]`
            : `item${index + 1}`
        return convertParam(child, childName)
      })
    : []
  const param: ParamNode = {
    id: text(source['id']) ?? randomUUID(),
    name: text(source['name']) ?? fallbackName,
    valueType,
    children,
  }
  if (source['dataValue'] !== undefined && source['dataValue'] !== null) {
    param.value = structuredClone(source['dataValue'])
  }
  if (source['defaultValue'] !== undefined && source['defaultValue'] !== null) {
    param.defaultValue = structuredClone(source['defaultValue'])
  }
  const ref = convertRef(source['valueRef'])
  if (ref !== undefined) param.ref = ref
  const defaultValueRef = convertRef(source['defaultValueRef'])
  if (defaultValueRef !== undefined) param.defaultValueRef = defaultValueRef
  if (typeof source['description'] === 'string') {
    param.description = source['description']
  }
  if (typeof source['required'] === 'boolean') param.required = source['required']
  if (typeof source['sensitive'] === 'boolean') {
    param.sensitive = source['sensitive']
  }
  return param
}

function renameChild(
  param: ParamNode,
  from: string,
  to: string,
): void {
  const child = param.children.find((item) => item.name === from)
  if (child != null && !param.children.some((item) => item.name === to)) {
    child.name = to
  }
}

function addStringChild(
  param: ParamNode,
  name: string,
  value: string | undefined,
): void {
  if (value === undefined || param.children.some((item) => item.name === name)) {
    return
  }
  param.children.push({
    id: randomUUID(),
    name,
    valueType: 'string',
    value,
    children: [],
  })
}

function defaultValueForType(valueType: ParamValueType): unknown {
  if (valueType === 'string' || valueType === 'datetime') return ''
  if (valueType === 'integer' || valueType === 'number') return 0
  if (valueType === 'boolean') return false
  if (valueType === 'array') return []
  return undefined
}

function alignParamTree(
  root: ParamNode,
  fieldsSpec: ParamFieldSpec[],
): void {
  const fields = new Map(fieldsSpec.map((field) => [field.name, field]))
  root.children = root.children
    .filter((child) => fields.has(child.name))
    .map((child) => {
      const field = fields.get(child.name)!
      child.valueType = field.valueType
      if (field.children !== undefined) {
        alignParamTree(child, field.children)
      } else {
        child.children = []
      }
      return child
    })
  for (const field of fieldsSpec) {
    if (field.required !== true) continue
    if (root.children.some((child) => child.name === field.name)) continue
    const child: ParamNode = {
      id: randomUUID(),
      name: field.name,
      valueType: field.valueType,
      children: [],
    }
    const defaultValue =
      field.defaultValue ?? defaultValueForType(field.valueType)
    if (defaultValue !== undefined) child.value = defaultValue
    root.children.push(child)
  }
}

function convertNode(
  raw: LegacyNode,
  options: LegacyConversionOptions = {},
): Record<string, unknown> | undefined {
  const id = text(raw.id)
  const legacyType = text(raw.typeKey)
  if (id === undefined || legacyType === undefined) return undefined
  const typeKey =
    legacyType === GENERIC_TABLE_TYPE
      ? raw.operator === 0
        ? 'data.table_query'
        : undefined
      : NODE_TYPE_MAP[legacyType]
  if (typeKey === undefined) return undefined

  const input = convertParam(raw.inputParam, 'input', true)
  const output = convertParam(raw.outputParam, 'output', true)
  const properties: ParamNode = {
    id: randomUUID(),
    name: 'properties',
    valueType: 'object',
    children: [],
  }
  if (typeKey === 'browser.open') renameChild(input, 'open', 'url')
  if (typeKey === 'browser.get_content') renameChild(input, 'get', 'selector')
  if (
    typeKey === 'flow.if' &&
    legacyType === '9e1ebe77-2f68-4f3d-93df-9a74ec63ccb8'
  ) {
    const first = input.children[0]
    if (
      first !== undefined &&
      !input.children.some((child) => child.name === 'left')
    ) {
      first.name = 'left'
    }
    const operator = input.children.find((child) => child.name === 'operator')
    if (operator != null) {
      operator.value = 'isTrue'
    } else {
      input.children.push({
        id: randomUUID(),
        name: 'operator',
        valueType: 'string',
        value: 'isTrue',
        children: [],
      })
    }
  }
  if (typeKey === 'http.request') {
    renameChild(input, 'httpMethod', 'method')
    renameChild(input, 'queryParams', 'query')
    const body = input.children.find((child) => child.name === 'body')
    if (
      body?.valueType === 'object' &&
      !input.children.some((child) => child.name === 'json')
    ) {
      body.name = 'json'
    }
  }
  if (typeKey === 'workflow.run') {
    renameChild(input, 'targetWorkflowId', 'workflow')
    renameChild(input, 'targetInputParams', 'variables')
  }
  if (typeKey === 'data.table_write' || typeKey === 'data.table_query') {
    addStringChild(input, 'table', text(raw.tableId))
  }
  const nodeType = options.nodeType?.(typeKey)
  if (nodeType !== undefined) {
    alignParamTree(input, nodeType.input.fields)
    alignParamTree(output, nodeType.output.fields)
    alignParamTree(properties, nodeType.properties?.fields ?? [])
  }
  const errorAction =
    raw.errorAction === 'ignore' || raw.errorAction === 'jump'
      ? raw.errorAction
      : 'pause'
  const resumeAction =
    raw.resumeAction === 'runNext' || raw.resumeAction === 'jumpToNode'
      ? raw.resumeAction
      : 'rerunCurrent'
  const node: Record<string, unknown> = {
    id,
    typeKey,
    name: text(raw.title) ?? text(raw.name) ?? typeKey,
    version:
      nodeType?.version ??
      (typeof raw.version === 'number' && raw.version >= 0 ? raw.version : 1),
    input,
    output,
    properties,
    errorAction: errorAction === 'jump' ? 'pause' : errorAction,
    resumeAction:
      resumeAction === 'jumpToNode' ? 'rerunCurrent' : resumeAction,
  }
  const description = text(raw.description)
  if (description !== undefined) node['description'] = description
  return node
}

function legacyScriptDetails(raw: LegacyNode): string | undefined {
  if (text(raw.typeKey) !== 's1c2r3i4-p5t6e-7x8e-9c0u-t1e0r2u3n4e5') {
    return undefined
  }
  const input = record(raw.inputParam)
  const children = Array.isArray(input?.['subNodes'])
    ? input['subNodes']
    : []
  const values = new Map<string, unknown>()
  for (const child of children) {
    const source = record(child)
    const name = text(source?.['name'])
    if (name !== undefined) values.set(name, source?.['dataValue'])
  }
  const lines = ['旧版脚本节点（需要重写为 DataMarten Node ESM）']
  const scriptType = text(values.get('scriptType'))
  if (scriptType !== undefined) lines.push(`脚本类型: ${scriptType}`)
  const mode = text(values.get('scriptSourceMode'))
  if (mode !== undefined) lines.push(`来源模式: ${mode}`)
  const path = text(values.get('scriptFilePath'))
  if (path !== undefined) lines.push(`脚本路径: ${path}`)
  const content = text(values.get('scriptContent'))
  if (content !== undefined && content.trim().length > 0) {
    lines.push('脚本内容:')
    lines.push(content.trim().slice(0, 2000))
  }
  const inputs = values.get('scriptInputs')
  if (inputs !== undefined && inputs !== null) {
    lines.push(`脚本输入: ${JSON.stringify(inputs).slice(0, 1000)}`)
  }
  return lines.join('\n')
}

function convertWorkflow(
  raw: LegacyWorkflow,
  index: number,
  options: LegacyConversionOptions,
): { workflow: Workflow; skipped: LegacySkippedNode[]; droppedConnections: number } {
  const id = text(raw.id) ?? randomUUID()
  const name = text(raw.title) ?? text(raw.name) ?? `流程 ${index + 1}`
  const rawNodes = record(raw.nodes) ?? {}
  const nodes: Record<string, Record<string, unknown>> = {}
  const skipped: LegacySkippedNode[] = []
  for (const value of Object.values(rawNodes)) {
    const source = record(value) as LegacyNode | undefined
    if (source === undefined) continue
    const node = convertNode(source, options)
    if (node !== undefined) {
      nodes[node['id'] as string] = node
      continue
    }
    if (IGNORED_NODE_TYPES.has(text(source.typeKey) ?? '')) continue
    skipped.push({
      workflowId: id,
      workflowName: name,
      nodeId: text(source.id) ?? '',
      nodeName:
        text(source.title) ?? text(source.name) ?? text(source.typeKey) ?? '未命名节点',
      typeKey: text(source.typeKey) ?? '',
      ...(legacyScriptDetails(source) !== undefined
        ? { details: legacyScriptDetails(source)! }
        : {}),
    })
  }
  const rawConnections = record(raw.connections) ?? {}
  const connections: Record<string, Record<string, unknown>> = {}
  const conditionOutputs = new Map<string, number>()
  let droppedConnections = 0
  for (const value of Object.values(rawConnections)) {
    const source = record(value) as LegacyConnection | undefined
    if (source === undefined) continue
    const connectionId = text(source.id)
    const sourceId = text(source.sourceId)
    const targetId = text(source.targetId)
    if (
      connectionId === undefined ||
      sourceId === undefined ||
      targetId === undefined ||
      nodes[sourceId] === undefined ||
      nodes[targetId] === undefined
    ) {
      droppedConnections += 1
      continue
    }
    const sourceType = nodes[sourceId]!['typeKey']
    let sourceSlotId = 'out'
    if (sourceType === 'flow.if') {
      const index = conditionOutputs.get(sourceId) ?? 0
      conditionOutputs.set(sourceId, index + 1)
      sourceSlotId = index === 0 ? 'true' : 'false'
    }
    connections[connectionId] = {
      id: connectionId,
      sourceId,
      sourceSlotId,
      targetId,
      targetSlotId: 'in',
    }
  }
  return {
    workflow: {
      id,
      name,
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      nodes,
      connections,
    } as Workflow,
    skipped,
    droppedConnections,
  }
}

function convertVariables(raw: unknown): TaskVariable[] {
  const container = record(raw)
  const list = Array.isArray(container?.['variables'])
    ? container['variables']
    : []
  const variables: TaskVariable[] = []
  for (const item of list) {
    const source = record(item)
    if (source === undefined) continue
    const name = text(source['name'])
    if (name === undefined) continue
    const valueType = VALUE_TYPES.has(source['valueType'] as ParamValueType)
      ? (source['valueType'] as ParamValueType)
      : 'string'
    variables.push({
      name,
      valueType,
      ...(source['dataValue'] !== undefined && source['dataValue'] !== null
        ? { value: structuredClone(source['dataValue']) }
        : {}),
      ...(typeof source['description'] === 'string'
        ? { description: source['description'] }
        : {}),
    })
  }
  return variables
}

/** Convert a dataC task document and keep a preview report. */
export function convertLegacyTaskReport(
  document: unknown,
  options: LegacyConversionOptions = {},
): LegacyConversionReport {
  const raw = record(document)
  if (raw === undefined || !Array.isArray(raw['workflows'])) {
    throw new Error('file is neither a DataMarten export nor a dataC task')
  }
  const conversions = raw['workflows'].map((item, index) =>
    convertWorkflow(record(item) as LegacyWorkflow ?? {}, index, options),
  )
  if (conversions.length === 0) {
    throw new Error('legacy task has no workflows')
  }
  const workflows = conversions.map((item) => item.workflow)
  const skippedNodes = conversions.flatMap((item) => item.skipped)
  const droppedConnections = conversions.reduce(
    (total, item) => total + item.droppedConnections,
    0,
  )
  const nodeCount = workflows.reduce(
    (total, workflow) =>
      total + Object.keys(workflow.nodes).length,
    0,
  )
  const variables = convertVariables(raw['variables'])
  const sourceName =
    text(raw['title']) ?? text(raw['name']) ?? '导入任务'
  const task = {
    id: text(raw['id']) ?? randomUUID(),
    name: sourceName,
    ...(text(raw['description']) !== undefined
      ? { description: text(raw['description'])! }
      : {}),
    ...(variables.length > 0 ? { variables } : {}),
    schemaVersion: TASK_SCHEMA_VERSION,
    workflows,
    activeWorkflowId: workflows[0]!.id,
  } as Task
  const tableDefinitions = Array.isArray(raw['tables'])
    ? raw['tables']
        .map((item) => record(item))
        .filter((item): item is Record<string, unknown> => item !== undefined)
        .map((item) => ({
          id: text(item['id']) ?? '',
          name: text(item['name']) ?? text(item['id']) ?? '',
          fields: Array.isArray(item['fields'])
            ? item['fields']
                .map((field) => record(field))
                .filter(
                  (field): field is Record<string, unknown> =>
                    field !== undefined,
                )
                .map((field) => ({
                  name: text(field['name']) ?? '',
                  ...(text(field['dataType']) !== undefined
                    ? { dataType: text(field['dataType'])! }
                    : {}),
                  ...(field['isPrimaryKey'] === true
                    ? { isPrimaryKey: true }
                    : {}),
                }))
                .filter((field) => field.name.length > 0)
            : [],
        }))
        .filter((table) => table.id.length > 0)
    : []
  const warnings: string[] = []
  if (skippedNodes.length > 0) {
    warnings.push(`${skippedNodes.length} 个节点没有对应能力，将被跳过`)
  }
  if (droppedConnections > 0) {
    warnings.push(`${droppedConnections} 条连接因端点缺失被跳过`)
  }
  warnings.push('数据表内容（.db）不会导入')
  return {
    document: {
      format: 'datamarten-task',
      version: 1,
      exportedAt: new Date().toISOString(),
      task,
      workflowRevisions: Object.fromEntries(
        workflows.map((workflow) => [workflow.id, 0]),
      ),
    },
    sourceName,
    workflowCount: workflows.length,
    nodeCount,
    skippedNodes,
    warnings,
    tableDefinitions,
  }
}

/** Convert a dataC task document into the DataMarten export shape. */
export function convertLegacyTask(document: unknown): TaskExport {
  return convertLegacyTaskReport(document).document
}
