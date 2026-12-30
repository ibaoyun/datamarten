/**
 * Node-level workflow patch -> transactional command batch.
 *
 * Unlike a full WorkflowPlan, a patch addresses specific nodes, parameter
 * paths, and connections. Small edits stay small: the caller does not have to
 * re-describe the whole workflow.
 */

import {
  validateCommands,
  type EditCommand,
  type EditIssue,
  type NodeType,
  type Workflow,
} from '@datamarten/core'
import { planToCommandBatch } from './plan_commands.ts'
import type { PlanCommandBatch } from './plan_commands.ts'
import type {
  PlanConnectionEdit,
  PlanStep,
  WorkflowPlan,
  PlanWorkflowParams,
} from './schema.ts'

export interface WorkflowPatchIssue extends EditIssue {
  nodeId?: string
  paramPath?: string
  connectionId?: string
  commandOp?: string
  operationIndex?: number
}

export interface PatchCommandOptions {
  nodeTypes: { get(typeKey: string): NodeType | undefined }
  workflow: Workflow
  revision?: number
  nodeIdFactory?: (step: PlanStep) => string
  connectionIdFactory?: (
    sourceStep: PlanStep,
    targetStep: PlanStep,
  ) => string
}

export interface PatchCommandBatch extends PlanCommandBatch {
  issues: WorkflowPatchIssue[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined
}

function asRecordArray(value: unknown): Record<string, unknown>[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => isRecord(item))
    : undefined
}

function asStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined
}

function normalizeParamPath(raw: string): string[] {
  return raw
    .replaceAll('.', '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

function normalizeRef(ref: string): string {
  return ref.startsWith('#') ? `$${ref.slice(1)}` : ref
}

function refWrapperValue(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length !== 1 || keys[0] !== 'ref') return undefined
  const ref = value['ref']
  if (typeof ref !== 'string') return undefined
  const trimmed = ref.trim()
  return /^[$#][^/\s]+(?:\/[^\s/]+)*$/u.test(trimmed)
    ? normalizeRef(trimmed)
    : undefined
}

function setNested(
  target: Record<string, unknown>,
  parts: readonly string[],
  value: unknown,
): void {
  if (parts.length === 0) return
  let cursor = target
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index]!
    const next = cursor[part]
    if (!isRecord(next)) {
      cursor[part] = {}
    }
    cursor = cursor[part] as Record<string, unknown>
  }
  cursor[parts.at(-1)!] = value
}

/** Annotate command issues with the exact workflow symbol they refer to. */
export function enrichEditIssues(
  commands: readonly EditCommand[],
  issues: readonly EditIssue[],
  operationIndexes: ReadonlyMap<number, number> = new Map(),
): WorkflowPatchIssue[] {
  return issues.map((issue) => {
    const command = commands[issue.commandIndex]
    const operationIndex = operationIndexes.get(issue.commandIndex)
    const enriched: WorkflowPatchIssue = {
      ...issue,
      ...(command?.op !== undefined ? { commandOp: command.op } : {}),
      ...(operationIndex !== undefined ? { operationIndex } : {}),
    }
    if (command === undefined) return enriched
    switch (command.op) {
      case 'add_node':
        enriched.nodeId = command.node.id
        break
      case 'update_node':
      case 'delete_node':
        enriched.nodeId = command.nodeId
        break
      case 'set_param_value':
      case 'clear_param_value':
      case 'set_param_ref':
      case 'clear_param_ref':
      case 'set_param_children':
      case 'set_param_flags':
        enriched.nodeId = command.nodeId
        enriched.paramPath = command.path
        break
      case 'connect':
        enriched.connectionId = command.connection.id
        enriched.nodeId = command.connection.sourceId
        break
      case 'disconnect':
        enriched.connectionId = command.connectionId
        break
      case 'set_workflow_params':
        break
    }
    if (enriched.path === undefined && enriched.paramPath !== undefined) {
      enriched.path = enriched.paramPath
    }
    return enriched
  })
}

interface AddStepMeta {
  stepId: string
  requestedId?: string
  name?: string
  description?: string
  errorAction?: string
  resumeAction?: string
  errorJumpNodeId?: string | null
  resumeJumpNodeId?: string | null
}

function mergeWorkflowParams(
  left: PlanWorkflowParams | undefined,
  right: PlanWorkflowParams,
): PlanWorkflowParams {
  return {
    ...(left?.inputParams !== undefined || right.inputParams !== undefined
      ? {
          inputParams: [
            ...(left?.inputParams ?? []),
            ...(right.inputParams ?? []),
          ],
        }
      : {}),
    ...(left?.outputParams !== undefined || right.outputParams !== undefined
      ? {
          outputParams: [
            ...(left?.outputParams ?? []),
            ...(right.outputParams ?? []),
          ],
        }
      : {}),
    ...(left?.removeInputParams !== undefined ||
    right.removeInputParams !== undefined
      ? {
          removeInputParams: [
            ...(left?.removeInputParams ?? []),
            ...(right.removeInputParams ?? []),
          ],
        }
      : {}),
    ...(left?.removeOutputParams !== undefined ||
    right.removeOutputParams !== undefined
      ? {
          removeOutputParams: [
            ...(left?.removeOutputParams ?? []),
            ...(right.removeOutputParams ?? []),
          ],
        }
      : {}),
  }
}

/**
 * Convert a node-level patch into one atomic command batch.
 *
 * Operations are validated into structured issues; callers should not apply a
 * batch whose `issues` array is non-empty.
 */
export function workflowPatchToCommandBatch(
  patch: { goal?: string; operations: readonly unknown[] },
  options: PatchCommandOptions,
): PatchCommandBatch {
  const issues: WorkflowPatchIssue[] = []
  const steps: PlanStep[] = []
  const connections: PlanConnectionEdit[] = []
  const directCommands: Array<{ operationIndex: number; command: EditCommand }> = []
  let workflowParams: PlanWorkflowParams | undefined
  const addMetaByRequestedId = new Map<string, AddStepMeta>()
  const addMetaByStepId = new Map<string, AddStepMeta>()
  const requestedNodeIds = new Set<string>()
  const addOperations = new Map<
    string,
    { input: Record<string, unknown>; properties: Record<string, unknown> }
  >()

  const addIssue = (
    operationIndex: number,
    code: string,
    message: string,
    extra: Partial<WorkflowPatchIssue> = {},
  ): void => {
    issues.push({
      commandIndex: -1,
      operationIndex,
      code,
      message,
      ...extra,
    })
  }

  // First pass: materialize add_node operations so later operations in the same
  // patch can target them by their requested node id.
  for (let index = 0; index < patch.operations.length; index += 1) {
    const raw = asRecord(patch.operations[index])
    const op = asString(raw['op']) ?? asString(raw['operation'])
    if (op !== 'add_node') continue
    const typeKey = asString(raw['typeKey']) ?? asString(raw['nodeType'])
    if (typeKey === undefined) {
      addIssue(index, 'invalid-operation', 'add_node requires typeKey', {
        commandOp: 'add_node',
      })
      continue
    }
    const type = options.nodeTypes.get(typeKey)
    if (type === undefined) {
      addIssue(
        index,
        'unknown-type',
        `add_node names unknown capability "${typeKey}"`,
        { commandOp: 'add_node' },
      )
      continue
    }
    const requestedId = asString(raw['nodeId'])
    if (requestedId !== undefined) {
      if (
        options.workflow.nodes[requestedId] !== undefined ||
        requestedNodeIds.has(requestedId)
      ) {
        addIssue(
          index,
          'duplicate-node',
          `node "${requestedId}" already exists`,
          { commandOp: 'add_node', nodeId: requestedId },
        )
        continue
      }
      requestedNodeIds.add(requestedId)
    }
    const stepId = `patch-${index}`
    const name =
      asString(raw['name']) ?? asString(raw['title']) ?? type.title
    const input = isRecord(raw['input'])
      ? structuredClone(raw['input'] as Record<string, unknown>)
      : {}
    const properties = isRecord(raw['properties'])
      ? structuredClone(raw['properties'] as Record<string, unknown>)
      : {}
    const inputParams = asRecordArray(raw['inputParams'])
    const output = asRecordArray(raw['output'])
    const preset = asString(raw['preset'])
    const tools = asStringArray(raw['tools'])
    const step: PlanStep = {
      id: stepId,
      title: name,
      typeKey,
      action: 'add',
      reason: asString(raw['reason']) ?? 'node patch',
      ...(Object.keys(input).length > 0 ? { input } : {}),
      ...(Object.keys(properties).length > 0 ? { properties } : {}),
      ...(inputParams !== undefined ? { inputParams } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(preset !== undefined ? { preset } : {}),
      ...(tools !== undefined ? { tools } : {}),
    }
    const meta: AddStepMeta = {
      stepId,
      ...(requestedId !== undefined ? { requestedId } : {}),
      name,
      ...(typeof raw['description'] === 'string'
        ? { description: raw['description'] }
        : {}),
      ...(typeof raw['errorAction'] === 'string'
        ? { errorAction: raw['errorAction'] }
        : {}),
      ...(typeof raw['resumeAction'] === 'string'
        ? { resumeAction: raw['resumeAction'] }
        : {}),
      ...(raw['errorJumpNodeId'] === null ||
      typeof raw['errorJumpNodeId'] === 'string'
        ? { errorJumpNodeId: raw['errorJumpNodeId'] as string | null }
        : {}),
      ...(raw['resumeJumpNodeId'] === null ||
      typeof raw['resumeJumpNodeId'] === 'string'
        ? { resumeJumpNodeId: raw['resumeJumpNodeId'] as string | null }
        : {}),
    }
    steps.push(step)
    addMetaByStepId.set(stepId, meta)
    if (requestedId !== undefined) {
      addMetaByRequestedId.set(requestedId, meta)
      addOperations.set(stepId, { input, properties })
    }
  }

  const resolveNodeRef = (rawId: string): string => {
    const meta = addMetaByRequestedId.get(rawId)
    return meta?.stepId ?? rawId
  }

  // Second pass: everything that edits existing nodes, connections, or workflow
  // parameters. set_param against a node added in this patch folds into that
  // add_node operation.
  for (let index = 0; index < patch.operations.length; index += 1) {
    const raw = asRecord(patch.operations[index])
    const op = asString(raw['op']) ?? asString(raw['operation'])
    if (op === 'add_node') continue
    if (op === undefined) {
      addIssue(
        index,
        'invalid-operation',
        'operation requires string op (key "op", not "operation")',
      )
      continue
    }
    if (op === 'set_param') {
      const nodeId = asString(raw['nodeId'])
      const rawPath = asString(raw['path'])
      if (nodeId === undefined || rawPath === undefined) {
        addIssue(index, 'invalid-operation', 'set_param requires nodeId and path', {
          commandOp: 'set_param',
          ...(nodeId !== undefined ? { nodeId } : {}),
        })
        continue
      }
      const parts = normalizeParamPath(rawPath)
      const root = parts[0]
      if (
        root !== 'input' &&
        root !== 'output' &&
        root !== 'properties'
      ) {
        addIssue(
          index,
          'invalid-path',
          `set_param path must start with input, output or properties: "${rawPath}"`,
          { commandOp: 'set_param', nodeId, paramPath: rawPath },
        )
        continue
      }
      if (parts.length < 2) {
        addIssue(
          index,
          'invalid-path',
          `set_param path must include a field name: "${rawPath}"`,
          { commandOp: 'set_param', nodeId, paramPath: rawPath },
        )
        continue
      }
      const clear = raw['clear'] === true
      const children = raw['children']
      const ref =
        asString(raw['ref']) ?? refWrapperValue(raw['value'])
      const hasChildren = Array.isArray(children)
      const path = parts.join('/')
      const pushDirect = (command: EditCommand): void => {
        directCommands.push({ operationIndex: index, command })
      }
      const pushDirectParam = (targetNodeId: string): void => {
        if (clear) {
          pushDirect({
            op: 'clear_param_value',
            nodeId: targetNodeId,
            path,
          })
          pushDirect({
            op: 'clear_param_ref',
            nodeId: targetNodeId,
            path,
          })
          return
        }
        if (hasChildren) {
          pushDirect({
            op: 'clear_param_value',
            nodeId: targetNodeId,
            path,
          })
          pushDirect({
            op: 'set_param_children',
            nodeId: targetNodeId,
            path,
            children: children as never,
          })
          return
        }
        if (ref !== undefined) {
          pushDirect({
            op: 'clear_param_value',
            nodeId: targetNodeId,
            path,
          })
          pushDirect({
            op: 'set_param_ref',
            nodeId: targetNodeId,
            path,
            ref: normalizeRef(ref) as never,
          })
          return
        }
        pushDirect({
          op: 'clear_param_ref',
          nodeId: targetNodeId,
          path,
        })
        pushDirect({
          op: 'set_param_value',
          nodeId: targetNodeId,
          path,
          value: raw['value'],
        })
      }

      const added = addMetaByRequestedId.get(nodeId)
      if (added !== undefined) {
        const operation = addOperations.get(added.stepId)
        if (operation === undefined) {
          addIssue(
            index,
            'invalid-operation',
            `set_param targets invalid added node "${nodeId}"`,
            { commandOp: 'set_param', nodeId, paramPath: rawPath },
          )
          continue
        }
        const foldable =
          (root === 'input' || root === 'properties') &&
          !clear &&
          !hasChildren &&
          (ref !== undefined || raw['value'] !== undefined)
        if (foldable) {
          const value =
            ref !== undefined ? normalizeRef(ref) : raw['value']
          setNested(
            root === 'input' ? operation.input : operation.properties,
            parts.slice(1),
            value,
          )
          continue
        }
        if (
          !clear &&
          !hasChildren &&
          ref === undefined &&
          raw['value'] === undefined
        ) {
          addIssue(
            index,
            'invalid-operation',
            'set_param requires value, ref, children, or clear=true',
            { commandOp: 'set_param', nodeId, paramPath: rawPath },
          )
          continue
        }
        pushDirectParam(nodeId)
        continue
      }
      const existing = options.workflow.nodes[nodeId]
      if (existing === undefined) {
        addIssue(
          index,
          'node-not-found',
          `set_param targets unknown workflow node "${nodeId}"`,
          { commandOp: 'set_param', nodeId, paramPath: rawPath },
        )
        continue
      }
      const needsDirect =
        clear ||
        hasChildren ||
        ref !== undefined ||
        parts.length > 2 ||
        root === 'output' ||
        raw['value'] === undefined
      if (!needsDirect && parts.length === 2) {
        const value = raw['value']
        const step: PlanStep = {
          id: `patch-${index}`,
          title: `Update ${existing.name}`,
          typeKey: existing.typeKey,
          action: 'update',
          nodeId,
          reason: asString(raw['reason']) ?? 'parameter patch',
          ...(root === 'input'
            ? { input: { [parts[1]!]: value } }
            : { properties: { [parts[1]!]: value } }),
        }
        steps.push(step)
        continue
      }
      if (raw['value'] === undefined && !clear && !hasChildren && ref === undefined) {
        addIssue(
          index,
          'invalid-operation',
          'set_param requires value, ref, children, or clear=true',
          { commandOp: 'set_param', nodeId, paramPath: path },
        )
        continue
      }
      pushDirectParam(nodeId)
      continue
    }
    if (op === 'update_node' || op === 'delete_node') {
      const nodeId = asString(raw['nodeId'])
      if (nodeId === undefined) {
        addIssue(index, 'invalid-operation', `${op} requires nodeId`, {
          commandOp: op,
        })
        continue
      }
      const existing = options.workflow.nodes[nodeId]
      if (existing === undefined) {
        addIssue(
          index,
          'node-not-found',
          `${op} targets unknown workflow node "${nodeId}"`,
          { commandOp: op, nodeId },
        )
        continue
      }
      if (op === 'delete_node') {
        steps.push({
          id: `patch-${index}`,
          title: `Delete ${existing.name}`,
          typeKey: existing.typeKey,
          action: 'delete',
          nodeId,
          reason: asString(raw['reason']) ?? 'node patch',
        })
        continue
      }
      const input = isRecord(raw['input'])
        ? structuredClone(raw['input'] as Record<string, unknown>)
        : undefined
      const properties = isRecord(raw['properties'])
        ? structuredClone(raw['properties'] as Record<string, unknown>)
        : undefined
      const inputParams = asRecordArray(raw['inputParams'])
      const output = asRecordArray(raw['output'])
      const name = asString(raw['name']) ?? asString(raw['nodeName'])
      const description =
        raw['description'] === null
          ? null
          : typeof raw['description'] === 'string'
            ? raw['description']
            : raw['nodeDescription'] === null
              ? null
              : typeof raw['nodeDescription'] === 'string'
                ? raw['nodeDescription']
                : undefined
      const step: PlanStep = {
        id: `patch-${index}`,
        title: `Update ${existing.name}`,
        typeKey: existing.typeKey,
        action: 'update',
        nodeId,
        reason: asString(raw['reason']) ?? 'node patch',
        ...(name !== undefined ? { nodeName: name } : {}),
        ...(description !== undefined ? { nodeDescription: description } : {}),
        ...(typeof raw['errorAction'] === 'string'
          ? { errorAction: raw['errorAction'] as never }
          : {}),
        ...(typeof raw['resumeAction'] === 'string'
          ? { resumeAction: raw['resumeAction'] as never }
          : {}),
        ...(raw['errorJumpNodeId'] === null ||
        typeof raw['errorJumpNodeId'] === 'string'
          ? { errorJumpNodeId: raw['errorJumpNodeId'] as string | null }
          : {}),
        ...(raw['resumeJumpNodeId'] === null ||
        typeof raw['resumeJumpNodeId'] === 'string'
          ? { resumeJumpNodeId: raw['resumeJumpNodeId'] as string | null }
          : {}),
        ...(input !== undefined ? { input } : {}),
        ...(properties !== undefined ? { properties } : {}),
        ...(inputParams !== undefined ? { inputParams } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(typeof raw['preset'] === 'string'
          ? { preset: raw['preset'] }
          : {}),
        ...(asStringArray(raw['tools']) !== undefined
          ? { tools: asStringArray(raw['tools']) }
          : {}),
      }
      steps.push(step)
      continue
    }
    if (op === 'set_workflow_params' || op === 'workflow_params') {
      const inputParams = asRecordArray(raw['inputParams'])
      const outputParams = asRecordArray(raw['outputParams'])
      const removeInputParams = asStringArray(raw['removeInputParams'])
      const removeOutputParams = asStringArray(raw['removeOutputParams'])
      workflowParams = mergeWorkflowParams(workflowParams, {
        ...(inputParams !== undefined ? { inputParams: inputParams as never } : {}),
        ...(outputParams !== undefined
          ? { outputParams: outputParams as never }
          : {}),
        ...(removeInputParams !== undefined ? { removeInputParams } : {}),
        ...(removeOutputParams !== undefined ? { removeOutputParams } : {}),
      })
      continue
    }
    if (op === 'connect') {
      const sourceNodeId =
        asString(raw['sourceNodeId']) ?? asString(raw['from'])
      const targetNodeId =
        asString(raw['targetNodeId']) ?? asString(raw['to'])
      if (sourceNodeId === undefined || targetNodeId === undefined) {
        addIssue(index, 'invalid-operation', 'connect requires sourceNodeId and targetNodeId', {
          commandOp: 'connect',
        })
        continue
      }
      const knownNode = (id: string): boolean =>
        options.workflow.nodes[id] !== undefined ||
        addMetaByRequestedId.has(id) ||
        steps.some((step) => step.id === id)
      const missingNode = !knownNode(sourceNodeId)
        ? sourceNodeId
        : !knownNode(targetNodeId)
          ? targetNodeId
          : undefined
      if (missingNode !== undefined) {
        addIssue(
          index,
          'node-not-found',
          `connect names unknown node "${missingNode}"`,
          { commandOp: 'connect', nodeId: missingNode },
        )
        continue
      }
      connections.push({
        action: 'connect',
        sourceNodeId: resolveNodeRef(sourceNodeId),
        targetNodeId: resolveNodeRef(targetNodeId),
        ...(asString(raw['sourceSlotId']) !== undefined
          ? { sourceSlotId: asString(raw['sourceSlotId']) }
          : {}),
        ...(asString(raw['targetSlotId']) !== undefined
          ? { targetSlotId: asString(raw['targetSlotId']) }
          : {}),
        reason: asString(raw['reason']) ?? 'connection patch',
      })
      continue
    }
    if (op === 'disconnect') {
      const connectionId = asString(raw['connectionId'])
      const sourceNodeId =
        asString(raw['sourceNodeId']) ?? asString(raw['from'])
      const targetNodeId =
        asString(raw['targetNodeId']) ?? asString(raw['to'])
      if (
        connectionId === undefined &&
        (sourceNodeId === undefined || targetNodeId === undefined)
      ) {
        addIssue(
          index,
          'invalid-operation',
          'disconnect requires connectionId or sourceNodeId/targetNodeId',
          { commandOp: 'disconnect' },
        )
        continue
      }
      if (
        connectionId !== undefined &&
        options.workflow.connections[connectionId] === undefined
      ) {
        addIssue(
          index,
          'connection-not-found',
          `disconnect names unknown connection "${connectionId}"`,
          { commandOp: 'disconnect', connectionId },
        )
        continue
      }
      connections.push({
        action: 'disconnect',
        ...(connectionId !== undefined ? { connectionId } : {}),
        ...(sourceNodeId !== undefined
          ? { sourceNodeId: resolveNodeRef(sourceNodeId) }
          : {}),
        ...(targetNodeId !== undefined
          ? { targetNodeId: resolveNodeRef(targetNodeId) }
          : {}),
        reason: asString(raw['reason']) ?? 'connection patch',
      })
      continue
    }
    addIssue(index, 'invalid-operation', `unsupported patch operation "${op}"`)
  }

  const plan: WorkflowPlan = {
    goal: patch.goal ?? 'workflow patch',
    summary: patch.goal ?? 'workflow patch',
    steps,
    ...(connections.length > 0 ? { connections } : {}),
    ...(workflowParams !== undefined ? { workflowParams } : {}),
  }
  const batch = planToCommandBatch(plan, {
    nodeTypes: options.nodeTypes,
    workflow: options.workflow,
    ...(options.revision !== undefined ? { revision: options.revision } : {}),
    nodeIdFactory:
      options.nodeIdFactory ??
      ((step: PlanStep) =>
        addMetaByStepId.get(step.id)?.requestedId ?? `node-${step.id}`),
    ...(options.connectionIdFactory !== undefined
      ? { connectionIdFactory: options.connectionIdFactory }
      : {}),
  })

  // Apply requested add_node display names before validation so a malformed
  // patch fails atomically with clear symbol context.
  for (const command of batch.commands) {
    if (command.op !== 'add_node') continue
    const meta = [...addMetaByStepId.values()].find(
      (item) => batch.nodeIds[item.stepId] === command.node.id,
    )
    if (meta === undefined) continue
    if (meta.name !== undefined && meta.name.trim().length > 0) {
      command.node.name = meta.name
    }
    if (meta.description !== undefined) {
      if (meta.description.trim().length > 0) {
        command.node.description = meta.description
      } else {
        delete command.node.description
      }
    }
    if (meta.errorAction !== undefined) {
      command.node.errorAction = meta.errorAction as never
    }
    if (meta.resumeAction !== undefined) {
      command.node.resumeAction = meta.resumeAction as never
    }
    if (meta.errorJumpNodeId !== undefined) {
      if (meta.errorJumpNodeId === null) delete command.node.errorJumpNodeId
      else command.node.errorJumpNodeId = meta.errorJumpNodeId
    }
    if (meta.resumeJumpNodeId !== undefined) {
      if (meta.resumeJumpNodeId === null) delete command.node.resumeJumpNodeId
      else command.node.resumeJumpNodeId = meta.resumeJumpNodeId
    }
  }

  const commands: EditCommand[] = [
    ...batch.commands,
    ...directCommands.map((item) => item.command),
  ]
  const operationIndexByCommand = new Map<number, number>()
  for (const item of directCommands) {
    operationIndexByCommand.set(
      batch.commands.length + directCommands.indexOf(item),
      item.operationIndex,
    )
  }
  const validationIssues = validateCommands(options.workflow, commands, {
    revision: options.revision ?? 0,
    nodeTypes: options.nodeTypes,
  })
  const combinedIssues: EditIssue[] = [...batch.issues]
  for (const issue of validationIssues) {
    if (
      !combinedIssues.some(
        (existing) =>
          existing.code === issue.code &&
          existing.message === issue.message &&
          existing.commandIndex === issue.commandIndex,
      )
    ) {
      combinedIssues.push(issue)
    }
  }
  const enriched = enrichEditIssues(commands, combinedIssues)
  const enrichedWithOperation: WorkflowPatchIssue[] = enriched.map((issue) => {
    let next = issue
    const stepMatch = /step "(patch-\d+)"/u.exec(issue.message)
    if (stepMatch !== null) {
      const stepId = stepMatch[1]!
      const parsedOperation = Number(stepId.slice('patch-'.length))
      const stepNodeId =
        batch.nodeIds[stepId] ?? addMetaByStepId.get(stepId)?.requestedId
      if (
        next.operationIndex === undefined &&
        Number.isInteger(parsedOperation)
      ) {
        next = { ...next, operationIndex: parsedOperation }
      }
      if (next.nodeId === undefined && stepNodeId !== undefined) {
        next = { ...next, nodeId: stepNodeId }
      }
    }
    const operationIndex = operationIndexByCommand.get(issue.commandIndex)
    if (next.operationIndex === undefined && operationIndex !== undefined) {
      next = { ...next, operationIndex }
    }
    return next
  })

  return {
    commands,
    nodeIds: batch.nodeIds,
    connectionIds: batch.connectionIds,
    issues: [...issues, ...enrichedWithOperation],
  }
}
