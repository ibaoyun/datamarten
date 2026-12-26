import { connectionSchema } from '../domain/connection.ts'
import type { Connection } from '../domain/connection.ts'
import type { NodeInstance } from '../domain/node.ts'
import type { NodeType } from '../domain/node_type.ts'
import {
  nodeInputSlots,
  nodeOutputSlots,
  validateNodeInstance,
} from '../domain/node_type.ts'
import type { ParamNode, ParamRef } from '../domain/param.ts'
import { workflowSchema } from '../domain/workflow.ts'
import type { Workflow } from '../domain/workflow.ts'
import {
  EditConflictError,
  EditError,
  editCommandSchema,
  type EditCommand,
  type EditIssue,
} from './commands.ts'

/** Capability lookup used to validate added or updated nodes. */
export interface NodeTypeSource {
  get(typeKey: string): NodeType | undefined
}

/** Options for applying edits. */
export interface ApplyCommandsOptions {
  /** Revision the caller read. */
  revision: number
  /** Revision the caller expects; a mismatch is a conflict. */
  expectedRevision?: number
  /** When present, nodes are validated against their capabilities. */
  nodeTypes?: NodeTypeSource
}

/** Result of a successful edit. */
export interface ApplyCommandsResult {
  workflow: Workflow
  /** Revision to use for the next edit. */
  revision: number
  /** Commands that restore the previous workflow when applied in order. */
  inverse: EditCommand[]
}

/**
 * Apply a batch of commands atomically.
 *
 * The input workflow is not mutated. On any validation error nothing is
 * committed and an `EditError` is thrown. The inverse commands are ordered so
 * that applying them in sequence restores the previous workflow.
 */
export function applyCommands(
  workflow: Workflow,
  commands: readonly unknown[],
  options: ApplyCommandsOptions,
): ApplyCommandsResult {
  if (!Number.isInteger(options.revision) || options.revision < 0) {
    throw new RangeError('workflow revision must be a non-negative integer')
  }
  if (
    options.expectedRevision != null &&
    options.expectedRevision !== options.revision
  ) {
    throw new EditConflictError(
      options.revision,
      options.expectedRevision,
    )
  }

  const draft = structuredClone(workflow)
  const inverseGroups: EditCommand[][] = []

  commands.forEach((raw, index) => {
    const parsed = editCommandSchema.safeParse(raw)
    if (!parsed.success) {
      throw new EditError([
        {
          commandIndex: index,
          code: 'invalid-command',
          message: parsed.error.issues
            .map((issue) => issue.message)
            .join('; '),
        },
      ])
    }
    const command = parsed.data
    const inverse = applyCommand(draft, command, index, options.nodeTypes)
    if (inverse.length > 0) inverseGroups.push(inverse)
  })

  validateFinalWorkflow(draft, options.nodeTypes)

  return {
    workflow: draft,
    revision: options.revision + 1,
    inverse: inverseGroups.reverse().flat(),
  }
}

/**
 * Dry-run a command batch. Returns validation issues without committing.
 */
export function validateCommands(
  workflow: Workflow,
  commands: readonly unknown[],
  options: { revision?: number; nodeTypes?: NodeTypeSource } = {},
): EditIssue[] {
  try {
    applyCommands(workflow, commands, {
      revision: options.revision ?? 0,
      ...(options.nodeTypes !== undefined
        ? { nodeTypes: options.nodeTypes }
        : {}),
    })
    return []
  } catch (error) {
    if (error instanceof EditError) return error.issues
    throw error
  }
}

function applyCommand(
  workflow: Workflow,
  command: EditCommand,
  index: number,
  nodeTypes: NodeTypeSource | undefined,
): EditCommand[] {
  switch (command.op) {
    case 'add_node':
      return addNode(workflow, command.node, index, nodeTypes)
    case 'update_node':
      return updateNode(workflow, command, index, nodeTypes)
    case 'delete_node':
      return deleteNode(workflow, command.nodeId, index)
    case 'connect':
      return connect(workflow, command.connection, index, nodeTypes)
    case 'disconnect':
      return disconnect(workflow, command.connectionId, index)
    case 'set_param_children':
      return setParamChildren(
        workflow,
        command.nodeId,
        command.path,
        command.children,
        index,
      )
    case 'set_param_value':
      return setParamValue(
        workflow,
        command.nodeId,
        command.path,
        command.value,
        index,
      )
    case 'clear_param_value':
      return clearParamValue(
        workflow,
        command.nodeId,
        command.path,
        index,
      )
    case 'set_param_ref':
      return setParamRef(
        workflow,
        command.nodeId,
        command.path,
        command.ref,
        index,
      )
    case 'clear_param_ref':
      return clearParamRef(
        workflow,
        command.nodeId,
        command.path,
        index,
      )
    case 'set_param_flags':
      return setParamFlags(workflow, command, index)
    case 'set_workflow_params':
      return setWorkflowParams(workflow, command)
  }
}

function setWorkflowParams(
  workflow: Workflow,
  command: Extract<EditCommand, { op: 'set_workflow_params' }>,
): EditCommand[] {
  const previous: EditCommand = {
    op: 'set_workflow_params',
    ...(workflow.inputParams !== undefined
      ? { inputParams: workflow.inputParams }
      : {}),
    ...(workflow.outputParams !== undefined
      ? { outputParams: workflow.outputParams }
      : {}),
  }
  if (command.inputParams !== undefined) {
    workflow.inputParams = command.inputParams
  }
  if (command.outputParams !== undefined) {
    workflow.outputParams = command.outputParams
  }
  return [previous]
}

function addNode(
  workflow: Workflow,
  node: NodeInstance,
  index: number,
  nodeTypes: NodeTypeSource | undefined,
): EditCommand[] {
  if (workflow.nodes[node.id] != null) {
    fail(index, 'duplicate-node', `node "${node.id}" already exists`)
  }
  validateNodeAgainstType(node, nodeTypes, index)
  workflow.nodes[node.id] = node
  return [{ op: 'delete_node', nodeId: node.id }]
}

function updateNode(
  workflow: Workflow,
  command: Extract<EditCommand, { op: 'update_node' }>,
  index: number,
  nodeTypes: NodeTypeSource | undefined,
): EditCommand[] {
  const node = requireNode(workflow, command.nodeId, index)
  const previous: EditCommand = {
    op: 'update_node',
    nodeId: command.nodeId,
    name: node.name,
    description: node.description ?? null,
    errorAction: node.errorAction,
    resumeAction: node.resumeAction,
    errorJumpNodeId: node.errorJumpNodeId ?? null,
    resumeJumpNodeId: node.resumeJumpNodeId ?? null,
  }

  if (command.name !== undefined) node.name = command.name
  if (command.description !== undefined) {
    if (command.description === null) delete node.description
    else node.description = command.description
  }
  if (command.errorAction !== undefined) node.errorAction = command.errorAction
  if (command.resumeAction !== undefined) {
    node.resumeAction = command.resumeAction
  }
  if (command.errorJumpNodeId !== undefined) {
    if (command.errorJumpNodeId === null) delete node.errorJumpNodeId
    else node.errorJumpNodeId = command.errorJumpNodeId
  }
  if (command.resumeJumpNodeId !== undefined) {
    if (command.resumeJumpNodeId === null) delete node.resumeJumpNodeId
    else node.resumeJumpNodeId = command.resumeJumpNodeId
  }

  validateNodeAgainstType(node, nodeTypes, index)
  return [previous]
}

function deleteNode(
  workflow: Workflow,
  nodeId: string,
  index: number,
): EditCommand[] {
  const node = requireNode(workflow, nodeId, index)
  const removedConnections = Object.values(workflow.connections).filter(
    (connection) =>
      connection.sourceId === nodeId || connection.targetId === nodeId,
  )
  delete workflow.nodes[nodeId]
  for (const connection of removedConnections) {
    delete workflow.connections[connection.id]
  }
  return [
    { op: 'add_node', node },
    ...removedConnections.map(
      (connection): EditCommand => ({ op: 'connect', connection }),
    ),
  ]
}

function connect(
  workflow: Workflow,
  connection: Connection,
  index: number,
  nodeTypes: NodeTypeSource | undefined,
): EditCommand[] {
  if (workflow.connections[connection.id] != null) {
    fail(
      index,
      'duplicate-connection',
      `connection "${connection.id}" already exists`,
    )
  }
  const sourceNode = requireNode(workflow, connection.sourceId, index)
  const targetNode = requireNode(workflow, connection.targetId, index)
  if (connection.sourceId === connection.targetId) {
    fail(index, 'invalid-connection', 'a connection cannot target its source')
  }

  if (nodeTypes != null) {
    const sourceType = requireNodeType(nodeTypes, sourceNode.typeKey, index)
    if (
      !nodeOutputSlots(sourceType).some(
        (slot) => slot.id === connection.sourceSlotId,
      )
    ) {
      fail(
        index,
        'invalid-slot',
        `node "${sourceNode.id}" has no output slot "${connection.sourceSlotId}"`,
      )
    }
    const targetType = requireNodeType(nodeTypes, targetNode.typeKey, index)
    if (
      !nodeInputSlots(targetType).some(
        (slot) => slot.id === connection.targetSlotId,
      )
    ) {
      fail(
        index,
        'invalid-slot',
        `node "${targetNode.id}" has no input slot "${connection.targetSlotId}"`,
      )
    }
  }

  workflow.connections[connection.id] = connection
  return [{ op: 'disconnect', connectionId: connection.id }]
}

function disconnect(
  workflow: Workflow,
  connectionId: string,
  index: number,
): EditCommand[] {
  const connection = workflow.connections[connectionId]
  if (connection == null) {
    fail(
      index,
      'connection-not-found',
      `connection "${connectionId}" does not exist`,
    )
  }
  delete workflow.connections[connectionId]
  return [{ op: 'connect', connection }]
}

function setParamChildren(
  workflow: Workflow,
  nodeId: string,
  path: string,
  children: readonly ParamNode[],
  index: number,
): EditCommand[] {
  const param = resolveParam(workflow, nodeId, path, index)
  const names = new Set<string>()
  const ids = new Set<string>()
  for (const child of children) {
    if (names.has(child.name)) {
      fail(index, 'invalid-children', `duplicate child name "${child.name}"`)
    }
    if (ids.has(child.id)) {
      fail(index, 'invalid-children', `duplicate child id "${child.id}"`)
    }
    names.add(child.name)
    ids.add(child.id)
  }
  const previous = structuredClone(param.children)
  const previousRef = param.ref
  param.children = structuredClone([...children])
  // Object/array children are authoritative. A root reference cannot also
  // apply once the value is decomposed into child parameters.
  if (
    children.length > 0 &&
    (param.valueType === 'object' || param.valueType === 'array')
  ) {
    delete param.ref
  }
  return [
    {
      op: 'set_param_children',
      nodeId,
      path,
      children: previous,
    },
    ...(previousRef !== undefined
      ? [{ op: 'set_param_ref' as const, nodeId, path, ref: previousRef }]
      : []),
  ]
}

function setParamValue(
  workflow: Workflow,
  nodeId: string,
  path: string,
  value: unknown,
  index: number,
): EditCommand[] {
  const param = resolveParam(workflow, nodeId, path, index)
  const previous = param.value
  param.value = value
  return [
    previous === undefined
      ? { op: 'clear_param_value', nodeId, path }
      : { op: 'set_param_value', nodeId, path, value: previous },
  ]
}

function clearParamValue(
  workflow: Workflow,
  nodeId: string,
  path: string,
  index: number,
): EditCommand[] {
  const param = resolveParam(workflow, nodeId, path, index)
  const previous = param.value
  delete param.value
  return previous === undefined
    ? []
    : [{ op: 'set_param_value', nodeId, path, value: previous }]
}

function setParamRef(
  workflow: Workflow,
  nodeId: string,
  path: string,
  ref: ParamRef,
  index: number,
): EditCommand[] {
  const param = resolveParam(workflow, nodeId, path, index)
  if (
    (param.valueType === 'object' || param.valueType === 'array') &&
    param.children.length > 0
  ) {
    fail(
      index,
      'invalid-ref',
      `parameter "${path}" has child parameters; remove them before assigning a root reference`,
    )
  }
  const previous = param.ref
  param.ref = ref
  return [
    previous === undefined
      ? { op: 'clear_param_ref', nodeId, path }
      : { op: 'set_param_ref', nodeId, path, ref: previous },
  ]
}

function clearParamRef(
  workflow: Workflow,
  nodeId: string,
  path: string,
  index: number,
): EditCommand[] {
  const param = resolveParam(workflow, nodeId, path, index)
  const previous = param.ref
  delete param.ref
  return previous === undefined
    ? []
    : [{ op: 'set_param_ref', nodeId, path, ref: previous }]
}

function setParamFlags(
  workflow: Workflow,
  command: Extract<EditCommand, { op: 'set_param_flags' }>,
  index: number,
): EditCommand[] {
  const param = resolveParam(workflow, command.nodeId, command.path, index)
  const previous: EditCommand = {
    op: 'set_param_flags',
    nodeId: command.nodeId,
    path: command.path,
    required: param.required ?? null,
    sensitive: param.sensitive ?? null,
    description: param.description ?? null,
  }

  if (command.required !== undefined) {
    if (command.required === null) delete param.required
    else param.required = command.required
  }
  if (command.sensitive !== undefined) {
    if (command.sensitive === null) delete param.sensitive
    else param.sensitive = command.sensitive
  }
  if (command.description !== undefined) {
    if (command.description === null) delete param.description
    else param.description = command.description
  }
  return [previous]
}

function resolveParam(
  workflow: Workflow,
  nodeId: string,
  rawPath: string,
  index: number,
): ParamNode {
  const node = requireNode(workflow, nodeId, index)
  const parts = rawPath
    .replaceAll('.', '/')
    .split('/')
    .filter((part) => part.length > 0)
  const rootName = parts[0]
  if (
    rootName !== 'input' &&
    rootName !== 'output' &&
    rootName !== 'properties'
  ) {
    fail(
      index,
      'invalid-path',
      `parameter path must start with input, output or properties: "${rawPath}"`,
    )
  }

  let current = node[rootName]
  for (const segment of parts.slice(1)) {
    if (current.children.length === 0) {
      fail(
        index,
        'param-not-found',
        `parameter "${rawPath}" does not exist on node "${nodeId}"`,
      )
    }
    const arrayIndex = parseArrayIndex(segment)
    const child =
      arrayIndex != null
        ? current.children[arrayIndex]
        : current.children.find((item) => item.name === segment)
    if (child == null) {
      fail(
        index,
        'param-not-found',
        `parameter "${rawPath}" does not exist on node "${nodeId}"`,
      )
    }
    current = child
  }
  return current
}

function parseArrayIndex(segment: string): number | undefined {
  const match = /^\[(\d+)\]$/.exec(segment) ?? /^(\d+)$/.exec(segment)
  if (match == null) return undefined
  const index = Number(match[1])
  return Number.isSafeInteger(index) ? index : undefined
}

function requireNode(
  workflow: Workflow,
  nodeId: string,
  index: number,
): NodeInstance {
  const node = workflow.nodes[nodeId]
  if (node == null) {
    fail(index, 'node-not-found', `node "${nodeId}" does not exist`)
  }
  return node
}

function validateNodeAgainstType(
  node: NodeInstance,
  nodeTypes: NodeTypeSource | undefined,
  index: number,
): void {
  if (nodeTypes == null) return
  const type = requireNodeType(nodeTypes, node.typeKey, index)
  const issues = validateNodeInstance(node, type)
  if (issues.length > 0) {
    const first = issues[0]!
    fail(index, 'invalid-node', first.message, first.path)
  }
}

function requireNodeType(
  nodeTypes: NodeTypeSource,
  typeKey: string,
  index: number,
): NodeType {
  const type = nodeTypes.get(typeKey)
  if (type == null) {
    fail(
      index,
      'unknown-node-type',
      `node type "${typeKey}" is not registered`,
    )
  }
  return type
}

function validateFinalWorkflow(
  workflow: Workflow,
  nodeTypes: NodeTypeSource | undefined,
): void {
  for (const node of Object.values(workflow.nodes)) {
    validateNodeAgainstType(node, nodeTypes, -1)
    if (
      node.errorJumpNodeId != null &&
      workflow.nodes[node.errorJumpNodeId] == null
    ) {
      fail(
        -1,
        'jump-target-not-found',
        `node "${node.id}" jumps to missing node "${node.errorJumpNodeId}"`,
      )
    }
    if (
      node.resumeJumpNodeId != null &&
      workflow.nodes[node.resumeJumpNodeId] == null
    ) {
      fail(
        -1,
        'jump-target-not-found',
        `node "${node.id}" resumes at missing node "${node.resumeJumpNodeId}"`,
      )
    }
  }

  for (const connection of Object.values(workflow.connections)) {
    const parsed = connectionSchema.safeParse(connection)
    if (!parsed.success) {
      fail(
        -1,
        'invalid-connection',
        parsed.error.issues.map((issue) => issue.message).join('; '),
      )
    }

    if (nodeTypes != null) {
      const sourceNode = workflow.nodes[connection.sourceId]
      const targetNode = workflow.nodes[connection.targetId]
      if (sourceNode != null && targetNode != null) {
        const sourceType = requireNodeType(
          nodeTypes,
          sourceNode.typeKey,
          -1,
        )
        if (
          !nodeOutputSlots(sourceType).some(
            (slot) => slot.id === connection.sourceSlotId,
          )
        ) {
          fail(
            -1,
            'invalid-slot',
            `node "${sourceNode.id}" has no output slot "${connection.sourceSlotId}"`,
          )
        }
        const targetType = requireNodeType(
          nodeTypes,
          targetNode.typeKey,
          -1,
        )
        if (
          !nodeInputSlots(targetType).some(
            (slot) => slot.id === connection.targetSlotId,
          )
        ) {
          fail(
            -1,
            'invalid-slot',
            `node "${targetNode.id}" has no input slot "${connection.targetSlotId}"`,
          )
        }
      }
    }
  }

  const parsed = workflowSchema.safeParse(workflow)
  if (!parsed.success) {
    fail(
      -1,
      'invalid-workflow',
      parsed.error.issues.map((issue) => issue.message).join('; '),
    )
  }
}

function fail(
  commandIndex: number,
  code: string,
  message: string,
  path?: string,
): never {
  throw new EditError([
    { commandIndex, code, message, ...(path !== undefined ? { path } : {}) },
  ])
}
