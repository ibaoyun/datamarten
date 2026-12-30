import {
  CapabilityDefinition,
  ForbiddenCapability,
  ParameterShapeConstraint,
  RequiresPrecedingCapability,
  type NodeType,
} from '@datamarten/core'
import { CapabilitySnapshot } from '@datamarten/catalog'
import type { WorkflowPlan } from './schema.ts'

export interface CapabilityConstraintValidationOptions {
  readonly plan: WorkflowPlan
  readonly workflow?: unknown
  readonly snapshot: CapabilitySnapshot
}

/**
 * Deterministic validator for node-local capability constraints.
 *
 * The same constraint objects are rendered into planner cards, so prompt
 * guidance and validation stay aligned.
 */
export class CapabilityConstraintValidator {
  validate(options: CapabilityConstraintValidationOptions): string[] {
    const { plan, snapshot } = options
    const issues: string[] = []
    const activeSteps = plan.steps.filter(
      (step) => (step.action ?? 'add') !== 'delete',
    )
    const graph = this.buildGraph(plan, options.workflow)

    for (const step of activeSteps) {
      const definition = snapshot.definition(step.typeKey)
      if (definition === undefined) continue
      for (const constraint of definition.constraints) {
        if (constraint instanceof RequiresPrecedingCapability) {
          const nodeId = graph.stepNodeId.get(step.id) ?? step.id
          if (!this.hasUpstreamType(graph, nodeId, constraint.requiredTypeKey)) {
            issues.push(
              `step "${step.id}" uses ${step.typeKey} without a preceding ${constraint.requiredTypeKey} node in the same workflow; ${constraint.description}`,
            )
          }
        } else if (constraint instanceof ForbiddenCapability) {
          const exists = activeSteps.some(
            (candidate) =>
              candidate.id !== step.id &&
              candidate.typeKey === constraint.forbiddenTypeKey,
          ) || graph.existingTypes.includes(constraint.forbiddenTypeKey)
          if (exists) {
            issues.push(
              `step "${step.id}" uses ${step.typeKey}, which forbids ${constraint.forbiddenTypeKey} in the same workflow; ${constraint.description}`,
            )
          }
        } else if (constraint instanceof ParameterShapeConstraint) {
          const value = readStepInput(step.input, constraint.parameterPath)
          if (value === undefined) continue
          if (constraint.expectedShape === 'array') {
            // Single selector strings and $node refs are normalized to arrays
            // by plan_commands; reject only structurally impossible values here.
            if (!Array.isArray(value) && typeof value !== 'string') {
              issues.push(
                `step "${step.id}" parameter "${constraint.parameterPath}" must be an array for ${step.typeKey}; ${constraint.description}`,
              )
            }
          } else if (constraint.expectedShape === 'string') {
            if (typeof value !== 'string') {
              issues.push(
                `step "${step.id}" parameter "${constraint.parameterPath}" must be a string for ${step.typeKey}; ${constraint.description}`,
              )
            }
          } else if (constraint.expectedShape === 'object') {
            if (
              value === null ||
              typeof value !== 'object' ||
              Array.isArray(value)
            ) {
              issues.push(
                `step "${step.id}" parameter "${constraint.parameterPath}" must be an object for ${step.typeKey}; ${constraint.description}`,
              )
            }
          }
        }
      }
    }
    return issues
  }

  private buildGraph(plan: WorkflowPlan, workflow: unknown): PlanGraph {
    const existingNodes = collectWorkflowNodes(workflow)
    const deletedNodeIds = new Set(
      plan.steps
        .filter((step) => step.action === 'delete' && step.nodeId !== undefined)
        .map((step) => step.nodeId!),
    )
    const stepNodeId = new Map<string, string>()
    const typeByNodeId = new Map<string, string>()
    const existingTypes: string[] = []
    for (const node of existingNodes) {
      if (deletedNodeIds.has(node.id)) continue
      typeByNodeId.set(node.id, node.typeKey)
      existingTypes.push(node.typeKey)
    }
    for (const step of plan.steps) {
      const action = step.action ?? 'add'
      if (action === 'delete') continue
      const nodeId =
        action === 'update' && step.nodeId !== undefined ? step.nodeId : step.id
      stepNodeId.set(step.id, nodeId)
      typeByNodeId.set(nodeId, step.typeKey)
      existingTypes.push(step.typeKey)
    }

    const upstream = new Map<string, Set<string>>()
    const addEdge = (source: string, target: string): void => {
      let sources = upstream.get(target)
      if (sources === undefined) {
        sources = new Set()
        upstream.set(target, sources)
      }
      sources.add(source)
    }
    const removedConnectionIds = new Set(
      (plan.connections ?? [])
        .filter(
          (edit) =>
            edit.action === 'disconnect' &&
            typeof edit.connectionId === 'string',
        )
        .map((edit) => edit.connectionId as string),
    )
    const removedEdges = new Set(
      (plan.connections ?? [])
        .filter(
          (edit) =>
            edit.action === 'disconnect' &&
            edit.sourceNodeId !== undefined &&
            edit.targetNodeId !== undefined,
        )
        .map((edit) => `${edit.sourceNodeId}->${edit.targetNodeId}`),
    )
    for (const connection of collectWorkflowConnections(workflow)) {
      if (
        connection.id !== undefined &&
        removedConnectionIds.has(connection.id)
      ) {
        continue
      }
      if (removedEdges.has(`${connection.sourceId}->${connection.targetId}`)) {
        continue
      }
      addEdge(connection.sourceId, connection.targetId)
    }
    for (const edit of plan.connections ?? []) {
      if (edit.action !== 'connect') continue
      if (
        edit.sourceNodeId === undefined ||
        edit.targetNodeId === undefined
      ) {
        continue
      }
      addEdge(
        stepNodeId.get(edit.sourceNodeId) ?? edit.sourceNodeId,
        stepNodeId.get(edit.targetNodeId) ?? edit.targetNodeId,
      )
    }
    for (const step of plan.steps) {
      if ((step.action ?? 'add') === 'delete') continue
      const targetNodeId = stepNodeId.get(step.id) ?? step.id
      for (const dependency of step.dependsOn ?? []) {
        addEdge(stepNodeId.get(dependency) ?? dependency, targetNodeId)
      }
    }
    return { stepNodeId, typeByNodeId, upstream, existingTypes }
  }

  private hasUpstreamType(
    graph: PlanGraph,
    nodeId: string,
    requiredTypeKey: string,
  ): boolean {
    const visited = new Set<string>()
    const stack = [...(graph.upstream.get(nodeId) ?? [])]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (visited.has(current)) continue
      visited.add(current)
      if (graph.typeByNodeId.get(current) === requiredTypeKey) return true
      for (const parent of graph.upstream.get(current) ?? []) {
        stack.push(parent)
      }
    }
    return false
  }
}

interface PlanGraph {
  readonly stepNodeId: ReadonlyMap<string, string>
  readonly typeByNodeId: ReadonlyMap<string, string>
  readonly upstream: ReadonlyMap<string, ReadonlySet<string>>
  readonly existingTypes: readonly string[]
}

function readStepInput(
  input: Record<string, unknown> | undefined,
  parameterPath: string,
): unknown {
  if (input === undefined) return undefined
  let path = parameterPath
  if (path.startsWith('input.')) path = path.slice('input.'.length)
  if (path.startsWith('input/')) path = path.slice('input/'.length)
  if (path.length === 0) return undefined
  let current: unknown = input
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function collectWorkflowNodes(workflow: unknown): Array<{
  id: string
  typeKey: string
}> {
  if (workflow === null || typeof workflow !== 'object') return []
  const rawNodes = (workflow as { nodes?: unknown }).nodes
  const nodes = Array.isArray(rawNodes)
    ? rawNodes
    : rawNodes !== null && typeof rawNodes === 'object'
      ? Object.values(rawNodes)
      : []
  const result: Array<{ id: string; typeKey: string }> = []
  for (const raw of nodes) {
    if (raw === null || typeof raw !== 'object') continue
    const node = raw as Record<string, unknown>
    if (typeof node['id'] !== 'string') continue
    result.push({
      id: node['id'],
      typeKey: typeof node['typeKey'] === 'string' ? node['typeKey'] : '',
    })
  }
  return result
}

/**
 * Drop dependencies that point to an existing flow.start node.
 *
 * flow.start is already wired automatically; models sometimes copy its real
 * node id into a first step's dependsOn, which used to cost a full repair
 * round. Other unknown dependencies remain validation errors.
 */
export function normalizePlanDependencies(
  plan: WorkflowPlan,
  workflow: unknown,
): WorkflowPlan {
  const startIds = new Set(
    collectWorkflowNodes(workflow)
      .filter((node) => node.typeKey === 'flow.start')
      .map((node) => node.id),
  )
  if (startIds.size === 0) return plan
  let changed = false
  const steps = plan.steps.map((step) => {
    if (step.dependsOn === undefined) return step
    const filtered = step.dependsOn.filter((id) => !startIds.has(id))
    if (filtered.length === step.dependsOn.length) return step
    changed = true
    const { dependsOn: _removed, ...rest } = step
    return filtered.length > 0 ? { ...rest, dependsOn: filtered } : rest
  })
  return changed ? { ...plan, steps } : plan
}

interface ExistingConnection {
  id?: string
  sourceId: string
  targetId: string
}

function collectWorkflowConnections(workflow: unknown): ExistingConnection[] {
  if (workflow === null || typeof workflow !== 'object') return []
  const raw = (workflow as { connections?: unknown }).connections
  const connections = Array.isArray(raw)
    ? raw
    : raw !== null && typeof raw === 'object'
      ? Object.values(raw)
      : []
  const result: ExistingConnection[] = []
  for (const item of connections) {
    if (item === null || typeof item !== 'object') continue
    const connection = item as Record<string, unknown>
    const source =
      typeof connection['sourceId'] === 'string'
        ? connection['sourceId']
        : connection['from'] !== null &&
            typeof connection['from'] === 'object' &&
            typeof (connection['from'] as { nodeId?: unknown }).nodeId ===
              'string'
          ? (connection['from'] as { nodeId: string }).nodeId
          : undefined
    const target =
      typeof connection['targetId'] === 'string'
        ? connection['targetId']
        : connection['to'] !== null &&
            typeof connection['to'] === 'object' &&
            typeof (connection['to'] as { nodeId?: unknown }).nodeId ===
              'string'
          ? (connection['to'] as { nodeId: string }).nodeId
          : undefined
    if (source === undefined || target === undefined) continue
    result.push({
      ...(typeof connection['id'] === 'string'
        ? { id: connection['id'] }
        : {}),
      sourceId: source,
      targetId: target,
    })
  }
  return result
}

/** Minimal capability snapshot used when callers do not pass a catalog. */
export function fallbackConstraintSnapshot(): CapabilitySnapshot {
  const base = (
    typeKey: string,
    title: string,
    description: string,
  ): NodeType => ({
    typeKey,
    title,
    description,
    version: 1,
    input: { fields: [] },
    output: { fields: [] },
  })
  const request = CapabilityDefinition.fromNodeType(
    base(
      'browser.playwright.request',
      'PW request',
      'Playwright HTTP request capability.',
    ),
    {
      constraints: [
        new RequiresPrecedingCapability(
          'browser.playwright.request.requires-open',
          'browser.playwright.open',
          '必须先在同一流程中通过 browser.playwright.open 建立浏览器会话；禁止把 browser.playwright.request 作为第一个 Playwright 节点。',
        ),
      ],
    },
  )
  return new CapabilitySnapshot([
    CapabilityDefinition.fromNodeType(
      base(
        'browser.playwright.open',
        'PW open',
        'Open a Playwright browser session.',
      ),
    ),
    request,
  ])
}
