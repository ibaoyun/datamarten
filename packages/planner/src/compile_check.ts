/**
 * Static compile-style checks for a workflow.
 *
 * These checks mirror what a code compiler reports after an edit: structural
 * node issues, missing reference targets/fields, and invalid connections. The
 * issues carry stable symbol locations (`nodeId`, `paramPath`,
 * `connectionId`) so an AI editor can repair the exact spot.
 */

import {
  nodeInputSlots,
  nodeOutputSlots,
  validateNodeInstance,
  type NodeType,
  type ParamNode,
  type Workflow,
} from '@datamarten/core'

export interface WorkflowCompileIssue {
  severity: 'error' | 'warning'
  code: string
  message: string
  nodeId?: string
  paramPath?: string
  connectionId?: string
}

const PARAM_REF_PATTERN =
  /^[$#]([^/\s]+)(?:\/([^\s/]+(?:\/[^\s/]+)*))?$/u

function outputPathState(
  tree: ParamNode,
  segments: readonly string[],
): 'found' | 'missing' | 'unknown' {
  let current = tree
  for (const segment of segments) {
    if (current.children.length === 0) return 'unknown'
    const index = /^\[(\d+)\]$/u.exec(segment)?.[1] ?? /^(\d+)$/u.exec(segment)?.[1]
    const child =
      current.children.find((item) => item.name === segment) ??
      (index !== undefined
        ? current.children.find(
            (item) =>
              item.name === `[${index}]` || item.name === String(index),
          )
        : undefined)
    if (child === undefined) return 'missing'
    current = child
  }
  return 'found'
}

function referencePathExists(
  target: Workflow['nodes'][string],
  rawPath: string,
): boolean {
  const candidates = new Set<string>([rawPath])
  if (rawPath.startsWith('output/')) {
    candidates.add(rawPath.slice('output/'.length))
  }
  if (rawPath === 'json') candidates.add('data')
  else if (rawPath.startsWith('json/')) {
    candidates.add(`data/${rawPath.slice('json/'.length)}`)
  }
  let sawMissing = false
  for (const candidate of candidates) {
    const state = outputPathState(
      target.output,
      candidate.split('/').filter((part) => part.length > 0),
    )
    if (state !== 'missing') return true
    sawMissing = true
  }
  return !sawMissing
}

function visitParam(
  nodeId: string,
  basePath: string,
  param: ParamNode,
  workflow: Workflow,
  issues: WorkflowCompileIssue[],
): void {
  const refs: Array<{ path: string; ref: string }> = []
  if (param.ref !== undefined) {
    refs.push({ path: basePath, ref: param.ref })
  }
  if (param.defaultValueRef !== undefined) {
    refs.push({ path: `${basePath}/defaultValueRef`, ref: param.defaultValueRef })
  }
  for (const item of refs) {
    const match = PARAM_REF_PATTERN.exec(item.ref)
    if (match === null) {
      issues.push({
        severity: 'error',
        code: 'invalid-reference',
        nodeId,
        paramPath: item.path,
        message: `invalid parameter reference "${item.ref}"`,
      })
      continue
    }
    const targetNodeId = match[1]!
    const targetPath = match[2] ?? ''
    if (targetNodeId === '__vars') continue
    const target = workflow.nodes[targetNodeId]
    if (target === undefined) {
      issues.push({
        severity: 'error',
        code: 'reference-node-missing',
        nodeId,
        paramPath: item.path,
        message: `reference "${item.ref}" points at missing node "${targetNodeId}"`,
      })
      continue
    }
    if (targetPath.length > 0 && !referencePathExists(target, targetPath)) {
      issues.push({
        severity: 'error',
        code: 'reference-field-missing',
        nodeId,
        paramPath: item.path,
        message: `reference "${item.ref}" path "${targetPath}" does not exist on node "${targetNodeId}"`,
      })
    }
  }
  for (const child of param.children) {
    visitParam(nodeId, `${basePath}/${child.name}`, child, workflow, issues)
  }
}

/**
 * Validate one workflow without mutating it.
 *
 * @param workflow - Domain workflow to check.
 * @param nodeTypes - Optional capability registry for node and slot checks.
 * @returns Structured compile-style issues with symbol locations.
 */
export function validateWorkflowCompile(
  workflow: Workflow,
  nodeTypes?: { get(typeKey: string): NodeType | undefined },
): WorkflowCompileIssue[] {
  const issues: WorkflowCompileIssue[] = []
  for (const node of Object.values(workflow.nodes)) {
    if (nodeTypes !== undefined) {
      const type = nodeTypes.get(node.typeKey)
      if (type === undefined) {
        issues.push({
          severity: 'error',
          code: 'unknown-type',
          nodeId: node.id,
          message: `node "${node.id}" uses unknown capability "${node.typeKey}"`,
        })
      } else {
        for (const issue of validateNodeInstance(node, type)) {
          issues.push({
            severity: 'error',
            code: `node-${issue.code}`,
            nodeId: node.id,
            paramPath: issue.path,
            message: `node "${node.id}" ${issue.message}`,
          })
        }
      }
    }
    visitParam(node.id, 'input', node.input, workflow, issues)
    visitParam(node.id, 'properties', node.properties, workflow, issues)
    visitParam(node.id, 'output', node.output, workflow, issues)
  }

  for (const connection of Object.values(workflow.connections)) {
    const source = workflow.nodes[connection.sourceId]
    const target = workflow.nodes[connection.targetId]
    if (source === undefined) {
      issues.push({
        severity: 'error',
        code: 'connection-source-missing',
        connectionId: connection.id,
        message: `connection "${connection.id}" source node "${connection.sourceId}" does not exist`,
      })
    }
    if (target === undefined) {
      issues.push({
        severity: 'error',
        code: 'connection-target-missing',
        connectionId: connection.id,
        message: `connection "${connection.id}" target node "${connection.targetId}" does not exist`,
      })
    }
    if (connection.sourceId === connection.targetId) {
      issues.push({
        severity: 'error',
        code: 'connection-self-loop',
        connectionId: connection.id,
        nodeId: connection.sourceId,
        message: `connection "${connection.id}" targets its own source node`,
      })
    }
    if (nodeTypes !== undefined && source !== undefined && target !== undefined) {
      const sourceType = nodeTypes.get(source.typeKey)
      if (
        sourceType !== undefined &&
        !nodeOutputSlots(sourceType).some(
          (slot) => slot.id === connection.sourceSlotId,
        )
      ) {
        issues.push({
          severity: 'error',
          code: 'connection-source-slot-invalid',
          connectionId: connection.id,
          nodeId: source.id,
          message: `connection "${connection.id}" uses unknown output slot "${connection.sourceSlotId}" on node "${source.id}"`,
        })
      }
      const targetType = nodeTypes.get(target.typeKey)
      if (
        targetType !== undefined &&
        !nodeInputSlots(targetType).some(
          (slot) => slot.id === connection.targetSlotId,
        )
      ) {
        issues.push({
          severity: 'error',
          code: 'connection-target-slot-invalid',
          connectionId: connection.id,
          nodeId: target.id,
          message: `connection "${connection.id}" uses unknown input slot "${connection.targetSlotId}" on node "${target.id}"`,
        })
      }
    }
  }
  return dedupeIssues(issues)
}

/** Stable identity for comparing compile issues before and after an edit. */
export function compileIssueKey(issue: WorkflowCompileIssue): string {
  return [
    issue.severity,
    issue.code,
    issue.nodeId ?? '',
    issue.paramPath ?? '',
    issue.connectionId ?? '',
    issue.message,
  ].join('\u0000')
}

/** Return only issues introduced or changed by an edit. */
export function newCompileIssues(
  before: readonly WorkflowCompileIssue[],
  after: readonly WorkflowCompileIssue[],
): WorkflowCompileIssue[] {
  const known = new Set(before.map(compileIssueKey))
  return after.filter((issue) => !known.has(compileIssueKey(issue)))
}

function dedupeIssues(
  issues: readonly WorkflowCompileIssue[],
): WorkflowCompileIssue[] {
  const seen = new Set<string>()
  const result: WorkflowCompileIssue[] = []
  for (const issue of issues) {
    const key = compileIssueKey(issue)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(issue)
  }
  return result
}
