/** Human-readable workflow diff between two read models. */

import type {
  NodeReadModel,
  ParamReadModel,
  WorkflowReadModel,
} from '@datamarten/core'

export interface NodeChange {
  id: string
  typeKey: string
  title: string
}

export interface ConnectionChange {
  id: string
  from: string
  to: string
}

export interface ParamChange {
  nodeId: string
  path: string
  before?: unknown
  after?: unknown
}

export interface WorkflowDiff {
  workflowId: string
  revisionBefore: number
  revisionAfter: number
  nodesAdded: NodeChange[]
  nodesRemoved: NodeChange[]
  connectionsAdded: ConnectionChange[]
  connectionsRemoved: ConnectionChange[]
  paramsChanged: ParamChange[]
}

/** Compare two read models. */
export function diffWorkflow(
  before: WorkflowReadModel,
  after: WorkflowReadModel,
): WorkflowDiff {
  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]))
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]))
  const nodesAdded = after.nodes
    .filter((node) => !beforeNodes.has(node.id))
    .map(toNodeChange)
  const nodesRemoved = before.nodes
    .filter((node) => !afterNodes.has(node.id))
    .map(toNodeChange)

  const beforeConnections = new Map(
    before.connections.map((connection) => [connection.id, connection]),
  )
  const afterConnections = new Map(
    after.connections.map((connection) => [connection.id, connection]),
  )
  const connectionsAdded = after.connections
    .filter((connection) => !beforeConnections.has(connection.id))
    .map(toConnectionChange)
  const connectionsRemoved = before.connections
    .filter((connection) => !afterConnections.has(connection.id))
    .map(toConnectionChange)

  const paramsChanged: ParamChange[] = []
  for (const node of after.nodes) {
    const previous = beforeNodes.get(node.id)
    if (previous === undefined) continue
    const previousParams = flattenParams(previous)
    const nextParams = flattenParams(node)
    for (const [path, next] of nextParams) {
      const prior = previousParams.get(path)
      if (JSON.stringify(prior) !== JSON.stringify(next)) {
        paramsChanged.push({
          nodeId: node.id,
          path,
          ...(prior !== undefined ? { before: displayParam(prior) } : {}),
          after: displayParam(next),
        })
      }
    }
    for (const [path, prior] of previousParams) {
      if (!nextParams.has(path)) {
        paramsChanged.push({
          nodeId: node.id,
          path,
          before: displayParam(prior),
        })
      }
    }
  }

  return {
    workflowId: after.workflowId,
    revisionBefore: before.revision,
    revisionAfter: after.revision,
    nodesAdded,
    nodesRemoved,
    connectionsAdded,
    connectionsRemoved,
    paramsChanged,
  }
}

/** Render a diff for logs, chat, or review UI. */
export function renderWorkflowDiff(diff: WorkflowDiff): string {
  const lines = [
    `Workflow ${diff.workflowId}: revision ${diff.revisionBefore} -> ${diff.revisionAfter}`,
  ]
  for (const node of diff.nodesAdded) {
    lines.push(`+ node ${node.id} [${node.typeKey}] ${node.title}`)
  }
  for (const node of diff.nodesRemoved) {
    lines.push(`- node ${node.id} [${node.typeKey}] ${node.title}`)
  }
  for (const connection of diff.connectionsAdded) {
    lines.push(`+ connection ${connection.from} -> ${connection.to}`)
  }
  for (const connection of diff.connectionsRemoved) {
    lines.push(`- connection ${connection.from} -> ${connection.to}`)
  }
  for (const change of diff.paramsChanged) {
    lines.push(
      `~ ${change.nodeId}.${change.path}: ${format(change.before)} -> ${format(change.after)}`,
    )
  }
  if (lines.length === 1) lines.push('(no changes)')
  return lines.join('\n')
}

function toNodeChange(node: NodeReadModel): NodeChange {
  return { id: node.id, typeKey: node.typeKey, title: node.title }
}

function toConnectionChange(connection: {
  id: string
  from: { nodeId: string; slotId: string }
  to: { nodeId: string; slotId: string }
}): ConnectionChange {
  return {
    id: connection.id,
    from: `${connection.from.nodeId}.${connection.from.slotId}`,
    to: `${connection.to.nodeId}.${connection.to.slotId}`,
  }
}

interface ParamSnapshot {
  value?: unknown
  ref?: string
  defaultValue?: unknown
  masked?: boolean
}

function flattenParams(node: NodeReadModel): Map<string, ParamSnapshot> {
  const result = new Map<string, ParamSnapshot>()
  for (const [root, tree] of [
    ['input', node.input],
    ['output', node.output],
    ['properties', node.properties],
  ] as const) {
    walk(`${root}`, tree, result)
  }
  return result
}

function walk(
  path: string,
  param: ParamReadModel,
  result: Map<string, ParamSnapshot>,
): void {
  if (param.children.length === 0) {
    result.set(path, {
      ...(param.value !== undefined ? { value: param.value } : {}),
      ...(param.ref !== undefined ? { ref: param.ref } : {}),
      ...(param.defaultValue !== undefined
        ? { defaultValue: param.defaultValue }
        : {}),
      ...(param.masked === true ? { masked: true } : {}),
    })
    return
  }
  for (const child of param.children) {
    walk(`${path}/${child.name}`, child, result)
  }
}

function displayParam(snapshot: ParamSnapshot): unknown {
  if (snapshot.ref !== undefined) return snapshot.ref
  if (snapshot.masked === true) return '<masked>'
  if (snapshot.value !== undefined) return snapshot.value
  return snapshot.defaultValue
}

function format(value: unknown): string {
  if (value === undefined) return '(unset)'
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
