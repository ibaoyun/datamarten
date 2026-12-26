import type { NodeInstance } from './node.ts'
import type {
  NodeType,
  ParamFieldSpec,
} from './node_type.ts'
import { validateNodeInstance } from './node_type.ts'
import type { ParamNode } from './param.ts'
import type { Workflow } from './workflow.ts'

/** Rename an output field path reported by a node migration. */
export interface NodeRefRename {
  /** Old output path without `$nodeId/`, for example `result`. */
  from: string
  /** New output path without `$nodeId/`, for example `data.result`. */
  to: string
}

export interface NodeMigrationOutcome {
  /** Rewrite `$nodeId/<from>` references in all workflow nodes. */
  refRenames?: NodeRefRename[]
  warnings?: string[]
}

export interface NodeMigrationContext {
  typeKey: string
  capability: NodeType
}

export type NodeMigrationHandler = (
  node: NodeInstance,
  context: NodeMigrationContext,
) => NodeMigrationOutcome | void

export interface NodeMigrationStep {
  /** Version this step starts from. */
  from: number
  /** Version this step produces; must equal `from + 1`. */
  to: number
  description?: string
  migrate: NodeMigrationHandler
}

/** Ordered upgrade definition for one stored node type key. */
export interface NodeUpgradeDefinition {
  /** Stored node.typeKey this definition applies to. */
  typeKey: string
  /** Latest version after all steps. Must match the capability version. */
  latestVersion: number
  steps: NodeMigrationStep[]
  /** Remove retired nodes and their connections. */
  retired?: boolean
  /** Optional replacement type key for renamed capabilities. */
  replacementTypeKey?: string
  description?: string
}

export interface NodeUpgradeIssue {
  workflowId: string
  nodeId: string
  typeKey: string
  code:
    | 'migration-missing'
    | 'migration-failed'
    | 'version-too-new'
    | 'capability-missing'
    | 'validation-failed'
    | 'dangling-reference'
  message: string
  fromVersion?: number
  toVersion?: number
}

export interface NodeCapabilitySource {
  get(typeKey: string): NodeType | undefined
  list?(): NodeType[]
}

/** Registry of versioned node upgrades. */
export class NodeUpgradeRegistry {
  private readonly definitions = new Map<string, NodeUpgradeDefinition>()

  register(definition: NodeUpgradeDefinition): void {
    validateDefinition(definition)
    this.definitions.set(definition.typeKey, definition)
  }

  get(typeKey: string): NodeUpgradeDefinition | undefined {
    return this.definitions.get(typeKey)
  }

  unregister(typeKey: string): boolean {
    return this.definitions.delete(typeKey)
  }

  list(): NodeUpgradeDefinition[] {
    return [...this.definitions.values()]
  }

  /**
   * Validate registry wiring against the live capability list. Returns human
   * readable errors suitable for startup checks and tests.
   */
  validate(capabilities: NodeCapabilitySource): string[] {
    const errors: string[] = []
    for (const definition of this.definitions.values()) {
      const capability = capabilities.get(definition.typeKey)
      if (capability === undefined) {
        if (
          definition.retired !== true &&
          definition.replacementTypeKey === undefined
        ) {
          errors.push(
            `upgrade definition "${definition.typeKey}" has no matching capability`,
          )
        }
        continue
      }
      if (definition.latestVersion !== capability.version) {
        errors.push(
          `capability "${definition.typeKey}" version ${capability.version} does not match upgrade latestVersion ${definition.latestVersion}`,
        )
      }
    }
    if (capabilities.list !== undefined) {
      for (const capability of capabilities.list()) {
        if (capability.version <= 1) continue
        if (this.definitions.get(capability.typeKey) === undefined) {
          errors.push(
            `capability "${capability.typeKey}" version ${capability.version} has no node upgrade definition`,
          )
        }
      }
    }
    return errors
  }
}

export interface UpgradeWorkflowResult {
  changed: boolean
  issues: NodeUpgradeIssue[]
}

/** Upgrade every node in one workflow in place. */
export function upgradeWorkflowNodes(
  workflow: Workflow,
  capabilities: NodeCapabilitySource,
  registry: NodeUpgradeRegistry | undefined,
): UpgradeWorkflowResult {
  const issues: NodeUpgradeIssue[] = []
  let changed = false
  const refRenames = new Map<string, NodeRefRename[]>()
  const removedNodeIds = new Set<string>()

  for (const original of Object.values(workflow.nodes)) {
    const working = structuredClone(original)
    const nodeIssues: NodeUpgradeIssue[] = []
    let nodeRenames: NodeRefRename[] = []
    let nodeChanged = false
    let removeNode = false
    let failed = false

    let finished = false
    for (let guard = 0; guard < 100; guard += 1) {
      const capability = capabilities.get(working.typeKey)
      const definition = registry?.get(working.typeKey)

      if (capability === undefined) {
        if (definition?.retired === true) {
          removeNode = true
          break
        }
        if (
          definition?.replacementTypeKey !== undefined &&
          definition.replacementTypeKey !== working.typeKey
        ) {
          working.typeKey = definition.replacementTypeKey
          working.version = 1
          nodeChanged = true
          continue
        }
        // Unknown capabilities can be supplied by plugins that are not part
        // of the core registry yet; leave the node untouched for the executor
        // resolver to handle when it runs.
        finished = true
        break
      }

      if (working.version > capability.version) {
        nodeIssues.push({
          workflowId: workflow.id,
          nodeId: original.id,
          typeKey: working.typeKey,
          code: 'version-too-new',
          fromVersion: working.version,
          toVersion: capability.version,
          message: `node "${original.id}" uses ${working.typeKey} v${working.version}, but the runtime only supports v${capability.version}`,
        })
        failed = true
        finished = true
        break
      }

      if (working.version < capability.version) {
        const step = definition?.steps.find(
          (candidate) => candidate.from === working.version,
        )
        if (step === undefined || step.to !== working.version + 1) {
          nodeIssues.push({
            workflowId: workflow.id,
            nodeId: original.id,
            typeKey: working.typeKey,
            code: 'migration-missing',
            fromVersion: working.version,
            toVersion: capability.version,
            message: `no migration step from ${working.typeKey} v${working.version} to v${working.version + 1}`,
          })
          failed = true
          finished = true
          break
        }
        try {
          const outcome = step.migrate(working, {
            typeKey: working.typeKey,
            capability,
          })
          if (outcome?.refRenames !== undefined) {
            nodeRenames = [...nodeRenames, ...outcome.refRenames]
          }
          if (outcome?.warnings !== undefined) {
            for (const warning of outcome.warnings) {
              nodeIssues.push({
                workflowId: workflow.id,
                nodeId: original.id,
                typeKey: working.typeKey,
                code: 'migration-failed',
                fromVersion: step.from,
                toVersion: step.to,
                message: warning,
              })
            }
          }
          working.version = step.to
          nodeChanged = true
        } catch (error) {
          nodeIssues.push({
            workflowId: workflow.id,
            nodeId: original.id,
            typeKey: working.typeKey,
            code: 'migration-failed',
            fromVersion: step.from,
            toVersion: step.to,
            message: `migration ${working.typeKey} v${step.from}→v${step.to} failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          })
          failed = true
          finished = true
          break
        }
        continue
      }

      if (reconcileNodeParams(working, capability)) {
        nodeChanged = true
      }
      if (nodeChanged) {
        const validationIssues = validateNodeInstance(working, capability)
        if (validationIssues.length > 0) {
          for (const validationIssue of validationIssues) {
            nodeIssues.push({
              workflowId: workflow.id,
              nodeId: original.id,
              typeKey: working.typeKey,
              code: 'validation-failed',
              message: `node "${original.id}" validation failed at ${validationIssue.path}: ${validationIssue.message}`,
            })
          }
          failed = true
        }
      }
      finished = true
      break
    }

    if (!finished && !failed && !removeNode) {
      failed = true
      nodeIssues.push({
        workflowId: workflow.id,
        nodeId: original.id,
        typeKey: working.typeKey,
        code: 'migration-failed',
        message: `migration for node "${original.id}" exceeded maximum steps`,
      })
    }

    if (failed) {
      issues.push(...nodeIssues)
      continue
    }
    if (removeNode) {
      delete workflow.nodes[original.id]
      removeNodeConnections(workflow, original.id)
      removedNodeIds.add(original.id)
      changed = true
      continue
    }
    if (nodeChanged) {
      workflow.nodes[original.id] = working
      changed = true
      if (nodeRenames.length > 0) {
        refRenames.set(original.id, nodeRenames)
      }
    }
    if (nodeIssues.length > 0) issues.push(...nodeIssues)
  }

  if (refRenames.size > 0 || removedNodeIds.size > 0) {
    for (const node of Object.values(workflow.nodes)) {
      for (const tree of [node.input, node.output, node.properties]) {
        if (
          rewriteTreeRefs(
            tree,
            workflow.id,
            node.id,
            refRenames,
            removedNodeIds,
            issues,
          )
        ) {
          changed = true
        }
      }
    }
  }

  return { changed, issues }
}

function validateDefinition(definition: NodeUpgradeDefinition): void {
  if (!Number.isInteger(definition.latestVersion) || definition.latestVersion < 1) {
    throw new Error(`node upgrade "${definition.typeKey}" latestVersion must be a positive integer`)
  }
  if (definition.retired === true) return
  const steps = [...definition.steps].sort((left, right) => left.from - right.from)
  let expected = 1
  for (const step of steps) {
    if (!Number.isInteger(step.from) || !Number.isInteger(step.to)) {
      throw new Error(`node upgrade "${definition.typeKey}" has non-integer step versions`)
    }
    if (step.from !== expected || step.to !== step.from + 1) {
      throw new Error(
        `node upgrade "${definition.typeKey}" steps must be contiguous from v1; got ${step.from}→${step.to}, expected ${expected}→${expected + 1}`,
      )
    }
    expected = step.to
  }
  if (expected !== definition.latestVersion) {
    throw new Error(
      `node upgrade "${definition.typeKey}" latestVersion ${definition.latestVersion} does not match final step version ${expected}`,
    )
  }
}

/**
 * Synchronize parameter metadata (title, description, editor, options,
 * defaults, required flags) and missing declared fields from capability
 * definitions, while preserving user values, refs and extra fields.
 */
export function synchronizeWorkflowParameterMetadata(
  workflow: Workflow,
  capabilities: NodeCapabilitySource,
): boolean {
  let changed = false
  for (const node of Object.values(workflow.nodes)) {
    const capability = capabilities.get(node.typeKey)
    if (capability === undefined) continue
    if (reconcileNodeParams(node, capability)) changed = true
  }
  return changed
}

function reconcileNodeParams(node: NodeInstance, capability: NodeType): boolean {
  let changed = false
  changed =
    reconcileParamTree(node.input, capability.input, 'input') || changed
  changed =
    reconcileParamTree(node.output, capability.output, 'output') || changed
  changed =
    reconcileParamTree(
      node.properties,
      capability.properties ?? { fields: [] },
      'properties',
    ) || changed
  return changed
}

function reconcileParamTree(
  root: ParamNode,
  spec: { fields: readonly ParamFieldSpec[] },
  path: string,
): boolean {
  return reconcileChildren(root.children, spec.fields, `${root.id}/${path}`)
}

function reconcileChildren(
  existing: ParamNode[],
  specs: readonly ParamFieldSpec[],
  idPrefix: string,
): boolean {
  let changed = false
  const byName = new Map(existing.map((child) => [child.name, child]))
  for (const spec of specs) {
    let child = byName.get(spec.name)
    if (child === undefined) {
      child = paramNodeFromSpec(spec, `${idPrefix}/${spec.name}`)
      existing.push(child)
      byName.set(spec.name, child)
      changed = true
    } else {
      if (synchronizeFieldMetadata(child, spec)) changed = true
      if (spec.children !== undefined && spec.children.length > 0) {
        if (reconcileChildren(child.children, spec.children, `${child.id}`)) {
          changed = true
        }
      }
    }
  }
  return changed
}

function synchronizeFieldMetadata(
  child: ParamNode,
  spec: ParamFieldSpec,
): boolean {
  let changed = false
  if (spec.title !== undefined && child.title !== spec.title) {
    child.title = spec.title
    changed = true
  }
  if (spec.description !== undefined && child.description !== spec.description) {
    child.description = spec.description
    changed = true
  }
  if (spec.editor !== undefined && child.editor !== spec.editor) {
    child.editor = spec.editor
    changed = true
  }
  if (spec.options !== undefined) {
    const same =
      Array.isArray(child.options) &&
      child.options.length === spec.options.length &&
      child.options.every((value, index) => value === spec.options![index])
    if (!same) {
      child.options = [...spec.options]
      changed = true
    }
  }
  if (spec.defaultValue !== undefined) {
    if (JSON.stringify(child.defaultValue) !== JSON.stringify(spec.defaultValue)) {
      child.defaultValue = structuredClone(spec.defaultValue)
      changed = true
    }
  }
  if (spec.order !== undefined && child.order !== spec.order) {
    child.order = spec.order
    changed = true
  }
  if (spec.visible !== undefined && child.visible !== spec.visible) {
    child.visible = spec.visible
    changed = true
  }
  if (spec.required === true) {
    if (child.required !== true) {
      child.required = true
      changed = true
    }
  } else if (child.required !== undefined) {
    delete child.required
    changed = true
  }
  return changed
}

function paramNodeFromSpec(field: ParamFieldSpec, id: string): ParamNode {
  const node: ParamNode = {
    id,
    name: field.name,
    valueType: field.valueType,
    children:
      field.children !== undefined
        ? field.children.map((child) =>
            paramNodeFromSpec(child, `${id}/${child.name}`),
          )
        : [],
  }
  if (field.defaultValue !== undefined) {
    node.value = structuredClone(field.defaultValue)
    node.defaultValue = structuredClone(field.defaultValue)
  }
  if (field.required === true) node.required = true
  if (field.description !== undefined) node.description = field.description
  if (field.title !== undefined) node.title = field.title
  if (field.order !== undefined) node.order = field.order
  if (field.visible !== undefined) node.visible = field.visible
  if (field.editor !== undefined) node.editor = field.editor
  if (field.options !== undefined) node.options = [...field.options]
  return node
}

function removeNodeConnections(workflow: Workflow, nodeId: string): void {
  for (const [connectionId, connection] of Object.entries(workflow.connections)) {
    if (connection.sourceId === nodeId || connection.targetId === nodeId) {
      delete workflow.connections[connectionId]
    }
  }
}

function rewriteTreeRefs(
  root: ParamNode,
  workflowId: string,
  ownerNodeId: string,
  refRenames: Map<string, NodeRefRename[]>,
  removedNodeIds: Set<string>,
  issues: NodeUpgradeIssue[],
): boolean {
  let changed = false
  const visit = (node: ParamNode): void => {
    if (node.ref !== undefined) {
      const rewritten = rewriteRef(node.ref, refRenames, removedNodeIds)
      if (rewritten.removed) {
        delete node.ref
        issues.push({
          workflowId,
          nodeId: ownerNodeId,
          typeKey: 'reference',
          code: 'dangling-reference',
          message: `reference "${node.ref}" points to removed node`,
        })
        changed = true
      } else if (rewritten.ref !== undefined && rewritten.ref !== node.ref) {
        node.ref = rewritten.ref as never
        changed = true
      }
    }
    for (const child of node.children) visit(child)
  }
  visit(root)
  return changed
}

function rewriteRef(
  ref: string,
  refRenames: Map<string, NodeRefRename[]>,
  removedNodeIds: Set<string>,
): { ref?: string; removed: boolean } {
  const match = /^[$#]([^/]+)(?:\/(.*))?$/u.exec(ref)
  if (match === null) return { removed: false }
  const nodeId = match[1]!
  if (removedNodeIds.has(nodeId)) return { removed: true }
  const rest = match[2] ?? ''
  const renames = refRenames.get(nodeId)
  if (renames === undefined || renames.length === 0) {
    return { removed: false }
  }
  let nextRest = rest
  for (const rename of renames) {
    if (nextRest === rename.from) {
      nextRest = rename.to
      break
    }
    if (nextRest.startsWith(`${rename.from}/`)) {
      nextRest = `${rename.to}${nextRest.slice(rename.from.length)}`
      break
    }
  }
  if (nextRest === rest) return { removed: false }
  return {
    ref: nextRest.length > 0 ? `$${nodeId}/${nextRest}` : `$${nodeId}`,
    removed: false,
  }
}

/** Find a direct parameter child by name. */
export function findParamChild(
  tree: ParamNode,
  name: string,
): ParamNode | undefined {
  return tree.children.find((child) => child.name === name)
}

/** Rename a direct parameter child while keeping its id, value and refs. */
export function renameParamChild(
  tree: ParamNode,
  from: string,
  to: string,
): boolean {
  const child = findParamChild(tree, from)
  if (child === undefined) return false
  if (tree.children.some((item) => item.name === to)) return false
  child.name = to
  return true
}

/** Remove a direct parameter child by name. */
export function removeParamChild(tree: ParamNode, name: string): boolean {
  const index = tree.children.findIndex((child) => child.name === name)
  if (index < 0) return false
  tree.children.splice(index, 1)
  return true
}
