/**
 * Workflow symbol index and bounded query helpers.
 *
 * The AI editor should retrieve a focused slice of a workflow (outline, one
 * node, its references, or a neighborhood) instead of receiving the whole
 * graph in every prompt.
 */

import type {
  ParamReadModel,
  WorkflowReadModel,
} from '@datamarten/core'

const MAX_DESCRIPTION_CHARS = 500
const MAX_VALUE_CHARS = 1_000

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function compactValue(value: unknown): unknown {
  if (typeof value === 'string') return truncate(value, MAX_VALUE_CHARS)
  if (value === null || value === undefined) return value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  try {
    const text = JSON.stringify(value)
    return text.length > MAX_VALUE_CHARS
      ? `${text.slice(0, MAX_VALUE_CHARS)}…`
      : value
  } catch {
    return truncate(String(value), MAX_VALUE_CHARS)
  }
}

function compactParam(
  param: ParamReadModel,
  depth = 0,
): Record<string, unknown> {
  return {
    name: param.name,
    type: param.type,
    ...(param.title !== undefined && param.title.length > 0
      ? { title: truncate(param.title, 100) }
      : {}),
    ...(param.required === true ? { required: true } : {}),
    ...(param.ref !== undefined ? { ref: param.ref } : {}),
    ...(param.description !== undefined &&
    param.description.trim().length > 0
      ? { description: truncate(param.description, 120) }
      : {}),
    ...(param.value !== undefined ? { value: compactValue(param.value) } : {}),
    ...(param.defaultValue !== undefined
      ? { defaultValue: compactValue(param.defaultValue) }
      : {}),
    ...(param.editor !== undefined ? { editor: param.editor } : {}),
    ...(param.options !== undefined && param.options.length > 0
      ? { options: param.options }
      : {}),
    ...(param.children.length > 0
      ? depth < 3
        ? {
            children: param.children.map((child) =>
              compactParam(child, depth + 1),
            ),
          }
        : { childrenOmitted: param.children.length }
      : {}),
  }
}

function paramNames(param: ParamReadModel): string[] {
  return param.children.map((child) => child.name)
}

/** Compact workflow outline: node summaries without full parameter trees. */
export function workflowOutline(model: WorkflowReadModel): unknown {
  return {
    workflowId: model.workflowId,
    name: model.name,
    ...(model.description !== undefined
      ? { description: truncate(model.description, MAX_DESCRIPTION_CHARS) }
      : {}),
    revision: model.revision,
    schemaVersion: model.schemaVersion,
    nodeCount: model.nodes.length,
    connectionCount: model.connections.length,
    inputParams: model.inputParams.map((param) => ({
      name: param.name,
      type: param.type,
      ...(param.title !== undefined ? { title: param.title } : {}),
      ...(param.required === true ? { required: true } : {}),
    })),
    outputParams: model.outputParams.map((param) => ({
      name: param.name,
      type: param.type,
      ...(param.title !== undefined ? { title: param.title } : {}),
    })),
    nodes: model.nodes.map((node) => ({
      id: node.id,
      typeKey: node.typeKey,
      title: node.title,
      ...(node.description !== undefined && node.description.trim().length > 0
        ? { description: truncate(node.description, 180) }
        : {}),
      errorAction: node.errorAction,
      resumeAction: node.resumeAction,
      inputFields: paramNames(node.input),
      outputFields: paramNames(node.output),
      propertyFields: paramNames(node.properties),
    })),
  }
}

interface SearchableNode {
  node: WorkflowReadModel['nodes'][number]
  fields: Array<{ label: string; text: string }>
}

function flattenSearchableParams(
  param: ParamReadModel,
  path: string,
  out: Array<{ label: string; text: string }>,
): void {
  if (param.ref !== undefined) {
    out.push({ label: `${path}:ref`, text: param.ref })
  }
  if (param.value !== undefined) {
    const valueText =
      typeof param.value === 'string'
        ? param.value
        : JSON.stringify(param.value)
    if (valueText !== undefined) {
      out.push({ label: path, text: valueText })
    }
  }
  for (const child of param.children) {
    flattenSearchableParams(child, `${path}/${child.name}`, out)
  }
}

function searchableNode(node: WorkflowReadModel['nodes'][number]): SearchableNode {
  const fields: Array<{ label: string; text: string }> = [
    { label: 'id', text: node.id },
    { label: 'typeKey', text: node.typeKey },
    { label: 'title', text: node.title },
    ...(node.description !== undefined
      ? [{ label: 'description', text: node.description }]
      : []),
  ]
  flattenSearchableParams(node.input, 'input', fields)
  flattenSearchableParams(node.properties, 'properties', fields)
  flattenSearchableParams(node.output, 'output', fields)
  return { node, fields }
}

/** Search node id/type/title/description/params with bounded results. */
export function searchNodes(
  model: WorkflowReadModel,
  query: string,
  options: {
    typeKey?: string
    limit?: number
    includeParams?: boolean
  } = {},
): unknown {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter((term) => term.length > 0)
  const limit = Math.min(50, Math.max(1, Math.trunc(options.limit ?? 20)))
  const includeParams = options.includeParams !== false
  const matches: Array<{
    node: { id: string; typeKey: string; title: string; description?: string }
    score: number
    matchedIn: string[]
  }> = []
  for (const node of model.nodes) {
    if (
      options.typeKey !== undefined &&
      node.typeKey !== options.typeKey
    ) {
      continue
    }
    const indexed = searchableNode(node)
    const fields = includeParams
      ? indexed.fields
      : indexed.fields.filter((field) =>
          ['id', 'typeKey', 'title', 'description'].includes(field.label),
        )
    let score = 0
    const matchedIn = new Set<string>()
    let allMatched = true
    for (const term of terms) {
      let termMatched = false
      for (const field of fields) {
        const text = field.text.toLowerCase()
        if (!text.includes(term)) continue
        termMatched = true
        matchedIn.add(field.label)
        if (field.label === 'title') score += 5
        else if (field.label === 'id') score += 2
        else if (field.label === 'typeKey') score += 3
        else score += 1
      }
      if (!termMatched) allMatched = false
    }
    if (terms.length > 0 && !allMatched) continue
    if (terms.length === 0) score = 1
    matches.push({
      node: {
        id: node.id,
        typeKey: node.typeKey,
        title: node.title,
        ...(node.description !== undefined
          ? { description: truncate(node.description, 200) }
          : {}),
      },
      score,
      matchedIn: [...matchedIn],
    })
  }
  matches.sort((left, right) => right.score - left.score)
  return {
    ok: true,
    workflowId: model.workflowId,
    revision: model.revision,
    query,
    ...(options.typeKey !== undefined ? { typeKey: options.typeKey } : {}),
    total: matches.length,
    truncated: matches.length > limit,
    matches: matches.slice(0, limit),
  }
}

/** Resolve a node by exact id first, then by unique title or name. */
export function resolveNode(
  model: WorkflowReadModel,
  ref: string,
): WorkflowReadModel['nodes'][number] | undefined {
  const lookup = ref.trim()
  if (lookup.length === 0) return undefined
  const byId = model.nodes.find((node) => node.id === lookup)
  if (byId !== undefined) return byId
  const normalized = lookup.toLowerCase()
  const byTitle = model.nodes.filter(
    (node) =>
      node.title.toLowerCase() === normalized ||
      node.id.toLowerCase() === normalized,
  )
  if (byTitle.length === 1) return byTitle[0]
  const partial = model.nodes.filter(
    (node) => node.title.toLowerCase() === normalized,
  )
  return partial.length === 1 ? partial[0] : undefined
}

/** Read one node in full detail (bounded parameter values). */
export function getNodeDetail(
  model: WorkflowReadModel,
  nodeRef: string,
): unknown {
  const node = resolveNode(model, nodeRef)
  if (node === undefined) {
    return {
      ok: false,
      error: `node "${nodeRef}" does not exist or its title is not unique`,
      workflowId: model.workflowId,
      revision: model.revision,
    }
  }
  return {
    ok: true,
    workflowId: model.workflowId,
    revision: model.revision,
    node: {
      id: node.id,
      typeKey: node.typeKey,
      title: node.title,
      ...(node.description !== undefined
        ? { description: truncate(node.description, 1_000) }
        : {}),
      version: node.version,
      errorAction: node.errorAction,
      resumeAction: node.resumeAction,
      ...(node.errorJumpNodeId !== undefined
        ? { errorJumpNodeId: node.errorJumpNodeId }
        : {}),
      ...(node.resumeJumpNodeId !== undefined
        ? { resumeJumpNodeId: node.resumeJumpNodeId }
        : {}),
      input: compactParam(node.input),
      output: compactParam(node.output),
      properties: (() => {
        const properties = compactParam(node.properties) as Record<
          string,
          unknown
        >
        if (!Array.isArray(properties.children)) return properties
        return {
          ...properties,
          children: (properties.children as Array<Record<string, unknown>>)
            .filter(
              (child) =>
                child.name !== 'layoutX' && child.name !== 'layoutY',
            ),
        }
      })(),
    },
    incomingConnections: model.connections
      .filter((connection) => connection.to.nodeId === node.id)
      .map((connection) => ({
        id: connection.id,
        from: `${connection.from.nodeId}.${connection.from.slotId}`,
        toSlot: connection.to.slotId,
      })),
    outgoingConnections: model.connections
      .filter((connection) => connection.from.nodeId === node.id)
      .map((connection) => ({
        id: connection.id,
        to: `${connection.to.nodeId}.${connection.to.slotId}`,
        fromSlot: connection.from.slotId,
      })),
  }
}

export interface ParamRefOccurrence {
  nodeId: string
  nodeTitle: string
  typeKey: string
  paramPath: string
  ref: string
  targetNodeId: string
  targetPath: string
}

const REF_PATTERN = /^[$#]([^/\s]+)(?:\/([^\s/]+(?:\/[^\s/]+)*))?$/u

function collectParamRefs(
  node: WorkflowReadModel['nodes'][number],
  param: ParamReadModel,
  path: string,
  output: ParamRefOccurrence[],
): void {
  if (param.ref !== undefined) {
    const match = REF_PATTERN.exec(param.ref)
    if (match !== null) {
      output.push({
        nodeId: node.id,
        nodeTitle: node.title,
        typeKey: node.typeKey,
        paramPath: path,
        ref: param.ref,
        targetNodeId: match[1]!,
        targetPath: match[2] ?? '',
      })
    }
  }
  for (const child of param.children) {
    collectParamRefs(node, child, `${path}/${child.name}`, output)
  }
}

/** Flatten every parameter reference in a workflow. */
export function collectWorkflowParamRefs(
  model: WorkflowReadModel,
): ParamRefOccurrence[] {
  const occurrences: ParamRefOccurrence[] = []
  for (const node of model.nodes) {
    collectParamRefs(node, node.input, 'input', occurrences)
    collectParamRefs(node, node.properties, 'properties', occurrences)
  }
  return occurrences
}

/** Read connections and parameter references for one node. */
export function getNodeReferences(
  model: WorkflowReadModel,
  nodeRef: string,
): unknown {
  const node = resolveNode(model, nodeRef)
  if (node === undefined) {
    return {
      ok: false,
      error: `node "${nodeRef}" does not exist or its title is not unique`,
      workflowId: model.workflowId,
      revision: model.revision,
    }
  }
  const occurrences = collectWorkflowParamRefs(model)
  const outgoingConnections = model.connections
    .filter((connection) => connection.from.nodeId === node.id)
    .map((connection) => ({
      id: connection.id,
      fromSlot: connection.from.slotId,
      targetNodeId: connection.to.nodeId,
      targetSlot: connection.to.slotId,
    }))
  const incomingConnections = model.connections
    .filter((connection) => connection.to.nodeId === node.id)
    .map((connection) => ({
      id: connection.id,
      sourceNodeId: connection.from.nodeId,
      sourceSlot: connection.from.slotId,
      toSlot: connection.to.slotId,
    }))
  return {
    ok: true,
    workflowId: model.workflowId,
    revision: model.revision,
    node: { id: node.id, typeKey: node.typeKey, title: node.title },
    outgoing: {
      connections: outgoingConnections,
      references: occurrences.filter(
        (occurrence) => occurrence.nodeId === node.id,
      ),
    },
    incoming: {
      connections: incomingConnections,
      references: occurrences.filter(
        (occurrence) => occurrence.targetNodeId === node.id,
      ),
    },
  }
}

/** Find parameter references pointing to a node or matching ref/path text. */
export function findNodesByParamRef(
  model: WorkflowReadModel,
  query: {
    targetNodeId?: string
    nodeId?: string
    refContains?: string
    pathContains?: string
    limit?: number
  } = {},
): unknown {
  const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50)))
  const refContains = query.refContains?.trim().toLowerCase()
  const pathContains = query.pathContains?.trim().toLowerCase()
  const matches = collectWorkflowParamRefs(model).filter((occurrence) => {
    if (
      query.targetNodeId !== undefined &&
      occurrence.targetNodeId !== query.targetNodeId
    ) {
      return false
    }
    if (query.nodeId !== undefined && occurrence.nodeId !== query.nodeId) {
      return false
    }
    if (
      refContains !== undefined &&
      refContains.length > 0 &&
      !occurrence.ref.toLowerCase().includes(refContains)
    ) {
      return false
    }
    if (
      pathContains !== undefined &&
      pathContains.length > 0 &&
      !occurrence.paramPath.toLowerCase().includes(pathContains)
    ) {
      return false
    }
    return true
  })
  return {
    ok: true,
    workflowId: model.workflowId,
    revision: model.revision,
    query,
    total: matches.length,
    truncated: matches.length > limit,
    matches: matches.slice(0, limit),
  }
}
