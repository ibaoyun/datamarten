/**
 * Graph draft -> transactional command batch.
 *
 * Pure projection: creates node instances, parameter values, references and
 * connections, then dry-runs the batch. Callers still apply it through the
 * WorkflowService with the current revision.
 */

import {
  buildParamChildrenFromArrayValues,
  buildParamChildrenFromObjectValues,
  containsEmbeddedParamReference,
  createNodeInstance,
  extractEmbeddedParamReference,
  isEmbeddedParamReference,
  validateCommands,
  type EditCommand,
  type EditIssue,
  type NodeInstance,
  type NodeType,
  type ParamFieldSpec,
  type ParamNode,
  type Workflow,
} from '@datamarten/core'
import type { PlanStep, WorkflowPlan } from './schema.ts'

/** Object inputs rendered as key-value rows in the property panel. */
const KEY_VALUE_OBJECT_FIELDS = new Map<string, readonly string[]>([
  ['data.object_make', ['values']],
  ['text.construct', ['params']],
  ['script.run', ['args']],
  ['llm.complete', ['variables']],
  ['http.request', ['headers', 'query']],
  ['browser.playwright.request', ['params', 'headers', 'data']],
])

function isKeyValueObjectField(typeKey: string, field: string): boolean {
  return KEY_VALUE_OBJECT_FIELDS.get(typeKey)?.includes(field) ?? false
}

/** Array inputs edited as object rows whose fields are child params. */
function isObjectRowArrayField(typeKey: string, field: string): boolean {
  return (
    (typeKey === 'data.table_write' && field === 'rows') ||
    (typeKey === 'data.table_query' && field === 'conditions')
  )
}

const WORKFLOW_PARAM_VALUE_TYPES = new Set([
  'string',
  'integer',
  'number',
  'boolean',
  'datetime',
  'object',
  'array',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function buildWorkflowParamNode(
  raw: Record<string, unknown>,
  existing: ParamNode | undefined,
  id: string,
): ParamNode | undefined {
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (name.length === 0) return undefined
  const node: ParamNode = existing
    ? structuredClone(existing)
    : { id, name, valueType: 'string', children: [] }
  node.id = existing?.id ?? id
  node.name = name
  if (
    typeof raw.valueType === 'string' &&
    WORKFLOW_PARAM_VALUE_TYPES.has(raw.valueType)
  ) {
    node.valueType = raw.valueType as ParamNode['valueType']
  }
  if (typeof raw.title === 'string') {
    const title = raw.title.trim()
    if (title.length > 0) node.title = title
    else delete node.title
  }
  if (typeof raw.description === 'string') {
    const description = raw.description.trim()
    if (description.length > 0) node.description = description
    else delete node.description
  }
  if (raw.required === true) node.required = true
  else if (raw.required === false) delete node.required
  if (raw.defaultValue !== undefined) {
    node.defaultValue = structuredClone(raw.defaultValue)
  }
  if (Array.isArray(raw.children)) {
    const existingByName = new Map(
      (existing?.children ?? []).map((child) => [child.name, child]),
    )
    node.children = raw.children
      .filter(isRecord)
      .map((child, index) => {
        const childName =
          typeof child.name === 'string' ? child.name.trim() : ''
        return buildWorkflowParamNode(
          child,
          existingByName.get(childName),
          `${node.id}/${childName || index}`,
        )
      })
      .filter((child): child is ParamNode => child !== undefined)
  } else if (!existing) {
    node.children = []
  }
  return node
}

function mergeWorkflowParamList(
  existing: readonly ParamNode[] | undefined,
  upserts: readonly unknown[],
  removeNames: readonly string[] | undefined,
  idPrefix: string,
): ParamNode[] {
  const removed = new Set(
    (removeNames ?? []).map((name) => name.trim()).filter(Boolean),
  )
  const list = structuredClone(
    (existing ?? []).filter((param) => !removed.has(param.name)),
  )
  for (const raw of upserts) {
    if (!isRecord(raw)) continue
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (name.length === 0) continue
    const index = list.findIndex((param) => param.name === name)
    const node = buildWorkflowParamNode(
      raw,
      index >= 0 ? list[index] : undefined,
      `${idPrefix}/${name}`,
    )
    if (node === undefined) continue
    if (index >= 0) list[index] = node
    else list.push(node)
  }
  return list
}

function mergeParamChildrenByName(
  existing: readonly ParamNode[],
  incoming: readonly ParamNode[],
): ParamNode[] {
  const incomingByName = new Map(incoming.map((child) => [child.name, child]))
  const existingNames = new Set(existing.map((child) => child.name))
  const usedIds = new Set(existing.map((child) => child.id))
  const merged = existing.map((child) => {
    const next = incomingByName.get(child.name)
    if (next === undefined) return structuredClone(child)
    const clone = structuredClone(next)
    clone.id = child.id
    return clone
  })
  for (const child of incoming) {
    if (existingNames.has(child.name)) continue
    const clone = structuredClone(child)
    let id = clone.id
    let suffix = 1
    while (usedIds.has(id)) {
      id = `${clone.id}-${suffix}`
      suffix += 1
    }
    clone.id = id
    usedIds.add(id)
    merged.push(clone)
  }
  return merged
}

function inferWorkflowParamType(value: unknown): ParamNode['valueType'] {
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
  if (Array.isArray(value)) return 'array'
  if (isRecord(value)) return 'object'
  return 'string'
}

export interface PlanCommandOptions {
  /** Capability source used to create node instances. */
  nodeTypes: { get(typeKey: string): NodeType | undefined }
  /** Existing workflow the batch will apply to (empty graph for new). */
  workflow: Workflow
  /** Workflow revision used for dry-run diagnostics. */
  revision?: number
  /** Generated node id for a plan step. */
  nodeIdFactory?: (step: PlanStep) => string
  /** Generated connection id. */
  connectionIdFactory?: (
    sourceStep: PlanStep,
    targetStep: PlanStep,
  ) => string
}

export interface PlanCommandBatch {
  commands: EditCommand[]
  /** Plan step id -> generated node id. */
  nodeIds: Record<string, string>
  /** Generated connection ids. */
  connectionIds: string[]
  /** Pre-flight and dry-run issues; empty means the batch is valid. */
  issues: EditIssue[]
}

/** Convert a validated plan into one atomic command batch. */
export function planToCommandBatch(
  plan: WorkflowPlan,
  options: PlanCommandOptions,
): PlanCommandBatch {
  const issues: EditIssue[] = []
  const commands: EditCommand[] = []
  const nodeIds: Record<string, string> = {}
  const connectionIds: string[] = []
  const addedNodesById = new Map<string, NodeInstance>()
  const usedNodeIds = new Set(Object.keys(options.workflow.nodes))
  const existingConnectionIds = Object.keys(options.workflow.connections)

  const stepById = new Map(plan.steps.map((step) => [step.id, step]))
  for (const step of plan.steps) {
    const action = step.action ?? 'add'
    const type = options.nodeTypes.get(step.typeKey)
    if (type == null) {
      issues.push({
        commandIndex: commands.length,
        code: 'unknown-type',
        message: `step "${step.id}" names unknown capability "${step.typeKey}"`,
      })
      continue
    }
    if (action === 'update' || action === 'delete') {
      const nodeId = step.nodeId
      const existing =
        nodeId === undefined ? undefined : options.workflow.nodes[nodeId]
      if (nodeId === undefined || existing === undefined) {
        issues.push({
          commandIndex: commands.length,
          code: 'node-not-found',
          message: `step "${step.id}" ${
            action === 'update' ? 'updates' : 'deletes'
          } unknown workflow node "${nodeId ?? ''}"`,
        })
        continue
      }
      if (existing.typeKey !== step.typeKey) {
        issues.push({
          commandIndex: commands.length,
          code: 'type-mismatch',
          message: `step "${step.id}" targets ${existing.typeKey} as "${step.typeKey}"`,
        })
        continue
      }
      nodeIds[step.id] = nodeId
      if (action === 'delete') {
        commands.push({ op: 'delete_node', nodeId })
      } else if (
        step.nodeName !== undefined ||
        step.nodeDescription !== undefined ||
        step.errorAction !== undefined ||
        step.resumeAction !== undefined ||
        step.errorJumpNodeId !== undefined ||
        step.resumeJumpNodeId !== undefined
      ) {
        commands.push({
          op: 'update_node',
          nodeId,
          ...(step.nodeName !== undefined ? { name: step.nodeName } : {}),
          ...(step.nodeDescription !== undefined
            ? { description: step.nodeDescription }
            : {}),
          ...(step.errorAction !== undefined
            ? { errorAction: step.errorAction }
            : {}),
          ...(step.resumeAction !== undefined
            ? { resumeAction: step.resumeAction }
            : {}),
          ...(step.errorJumpNodeId !== undefined
            ? { errorJumpNodeId: step.errorJumpNodeId }
            : {}),
          ...(step.resumeJumpNodeId !== undefined
            ? { resumeJumpNodeId: step.resumeJumpNodeId }
            : {}),
        })
      }
      continue
    }
    const nodeId = uniqueId(
      options.nodeIdFactory?.(step) ?? defaultNodeId(step),
      usedNodeIds,
    )
    usedNodeIds.add(nodeId)
    nodeIds[step.id] = nodeId
    const node = createNodeInstance(type, {
      id: nodeId,
      idFactory: (path) => path,
      ...(step.nodeName !== undefined ? { name: step.nodeName } : {}),
    })
    if (step.nodeDescription !== undefined && step.nodeDescription !== null) {
      node.description = step.nodeDescription
    }
    if (step.errorAction !== undefined) node.errorAction = step.errorAction
    if (step.resumeAction !== undefined) node.resumeAction = step.resumeAction
    addedNodesById.set(nodeId, node)
    commands.push({ op: 'add_node', node })
  }

  // Resolve jump targets declared with plan-local step ids on add steps.
  for (const step of plan.steps) {
    if ((step.action ?? 'add') !== 'add') continue
    const nodeId = nodeIds[step.id]
    const node = nodeId !== undefined ? addedNodesById.get(nodeId) : undefined
    if (node === undefined) continue
    if (step.errorJumpNodeId !== undefined && step.errorJumpNodeId !== null) {
      node.errorJumpNodeId =
        nodeIds[step.errorJumpNodeId] ?? step.errorJumpNodeId
    }
    if (step.resumeJumpNodeId !== undefined && step.resumeJumpNodeId !== null) {
      node.resumeJumpNodeId =
        nodeIds[step.resumeJumpNodeId] ?? step.resumeJumpNodeId
    }
  }

  const knownNodeIds = new Set<string>([
    ...Object.keys(options.workflow.nodes),
    ...Object.values(nodeIds),
    '__vars',
  ])

  const workflowParams = plan.workflowParams
  const flowStartInputUpserts = plan.steps
    .filter(
      (step) => step.typeKey === 'flow.start' && Array.isArray(step.inputParams),
    )
    .flatMap((step) => step.inputParams ?? [])
  const workflowInputChanged =
    workflowParams?.inputParams !== undefined ||
    workflowParams?.removeInputParams !== undefined ||
    flowStartInputUpserts.length > 0
  const workflowOutputChanged =
    workflowParams?.outputParams !== undefined ||
    workflowParams?.removeOutputParams !== undefined
  const nextWorkflowInputParams = workflowInputChanged
    ? mergeWorkflowParamList(
        options.workflow.inputParams,
        [...(workflowParams?.inputParams ?? []), ...flowStartInputUpserts],
        workflowParams?.removeInputParams,
        `${options.workflow.id}/inputParams`,
      )
    : options.workflow.inputParams
  const nextWorkflowOutputParams = workflowOutputChanged
    ? mergeWorkflowParamList(
        options.workflow.outputParams,
        workflowParams?.outputParams ?? [],
        workflowParams?.removeOutputParams,
        `${options.workflow.id}/outputParams`,
      )
    : options.workflow.outputParams

  for (const step of plan.steps) {
    if (step.action === 'delete') continue
    const nodeId = nodeIds[step.id]
    if (nodeId == null) continue
    const input: Record<string, unknown> = { ...(step.input ?? {}) }
    if (
      step.typeKey.startsWith('data.table_') &&
      (typeof input['table'] !== 'string' || input['table'].trim() === '')
    ) {
      issues.push({
        commandIndex: commands.length,
        code: 'missing-table',
        message: `step "${step.id}" (${step.typeKey}) must set input.table from Task tables; rows alone do not select a data table`,
      })
    }
    if (step.typeKey === 'agent.run') {
      if (step.preset !== undefined) input.preset = step.preset
      if (step.tools !== undefined && step.tools.length > 0) {
        input.tools = step.tools
      }
    }
    const stepType = options.nodeTypes.get(step.typeKey)
    if (step.typeKey === 'flow.return') {
      const existingNode = options.workflow.nodes[nodeId]
      const existingByName = new Map(
        (existingNode?.input.children ?? []).map((child) => [
          child.name,
          child,
        ]),
      )
      const baseChildren = (
        nextWorkflowOutputParams ?? existingNode?.input.children ?? []
      ).map((param) => {
        const clone = structuredClone(param)
        const old = existingByName.get(param.name)
        if (old?.id !== undefined) clone.id = old.id
        if (old?.value !== undefined) clone.value = structuredClone(old.value)
        if (old?.ref !== undefined) clone.ref = old.ref
        return clone
      })
      for (const [field, rawValue] of Object.entries(input)) {
        const value = unwrapReferenceWrapperValue(remapRefs(rawValue, nodeIds))
        let child = baseChildren.find((item) => item.name === field)
        if (child === undefined) {
          child = {
            id: `${nodeId}/input/${field}`,
            name: field,
            valueType: inferWorkflowParamType(value),
            children: [],
          }
          baseChildren.push(child)
        }
        delete child.value
        delete child.ref
        if (isPlanReference(value, undefined)) {
          const normalizedRef = value.startsWith('#')
            ? `$${value.slice(1)}`
            : value
          child.ref = normalizedRef as never
        } else {
          child.value = value
        }
      }
      if (baseChildren.length > 0) {
        commands.push({
          op: 'set_param_children',
          nodeId,
          path: 'input',
          children: baseChildren,
        })
      }
    } else {
      const argsFieldSpec = stepType?.input.fields.find(
        (item) => item.name === 'args',
      )
      const hasArgsInput =
        step.inputParams !== undefined &&
        argsFieldSpec !== undefined &&
        step.typeKey !== 'flow.start' &&
        Object.prototype.hasOwnProperty.call(input, 'args')
      const remappedArgsInput = hasArgsInput
        ? remapRefs(input['args'], nodeIds)
        : undefined
      const deferArgsForInputParams =
        hasArgsInput &&
        !isPlanReference(remappedArgsInput, argsFieldSpec) &&
        (isRecord(remappedArgsInput) || Array.isArray(remappedArgsInput))
      for (const [field, rawValue] of Object.entries(input)) {
        if (field === 'args' && deferArgsForInputParams) continue
        const fieldSpec = stepType?.input.fields.find(
          (item) => item.name === field,
        )
        const isPlaywrightSelector =
          fieldSpec?.valueType === 'array' &&
          isPlaywrightSelectorField(step.typeKey, field)
        const resolvedValue = remapRefs(
          rawValue,
          nodeIds,
          isPlaywrightSelector ? { preserveHashSelectors: true } : undefined,
        )
        const isKeyValueField = isKeyValueObjectField(step.typeKey, field)
        let value = isKeyValueField
          ? resolvedValue
          : unwrapReferenceWrapperValue(resolvedValue)
        if (isPlaywrightSelector && typeof resolvedValue === 'string') {
          const selectorText: string = resolvedValue
          const looksLikeReference =
            /^[$#][^/\s]+\/[^\s/]+(?:\/[^\s/]+)*$/u.test(selectorText)
          if (!looksLikeReference) {
            let selectorValues: string[] | undefined
            if (selectorText.trimStart().startsWith('[')) {
              try {
                const parsed: unknown = JSON.parse(selectorText)
                if (
                  Array.isArray(parsed) &&
                  parsed.every((item) => typeof item === 'string')
                ) {
                  selectorValues = parsed
                    .map((item) => item.trim())
                    .filter((item) => item.length > 0)
                }
              } catch {
                // Not a JSON string array; treat it as a regular selector.
              }
            }
            value =
              selectorValues ??
              selectorText
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter((line) => line.length > 0)
          }
        }
        const isKeyValueObject = isKeyValueField && isRecord(value)
        const keyValueParamTree =
          isKeyValueField && (isRecord(value) || Array.isArray(value))
            ? extractParamTreeChildren(value)
            : undefined
        if (isPlanReference(value, fieldSpec)) {
          const normalizedRef = value.startsWith('#')
            ? `$${value.slice(1)}`
            : value
          commands.push({
            op: 'clear_param_value',
            nodeId,
            path: `input/${field}`,
          })
          commands.push({
            op: 'set_param_ref',
            nodeId,
            path: `input/${field}`,
            ref: normalizedRef as never,
          })
        } else if (keyValueParamTree !== undefined) {
          const existing = options.workflow.nodes[nodeId]?.input.children.find(
            (child) => child.name === field,
          )
          const existingChildren: ParamNode[] =
            existing !== undefined && existing.children.length > 0
              ? structuredClone(existing.children)
              : isRecord(existing?.value)
              ? buildParamChildrenFromObjectValues(existing.value, {
                  idPrefix: `${nodeId}/input/${field}`,
                  knownNodeIds,
                })
              : []
          const incoming = buildParamTreeNodes(
            keyValueParamTree,
            `${nodeId}/input/${field}`,
            knownNodeIds,
          )
          commands.push({
            op: 'clear_param_value',
            nodeId,
            path: `input/${field}`,
          })
          commands.push({
            op: 'set_param_children',
            nodeId,
            path: `input/${field}`,
            children: mergeParamTreeDefinition(existingChildren, incoming),
          })
        } else if (isKeyValueObject) {
          const objectValue = value as Record<string, unknown>
          const existing = options.workflow.nodes[nodeId]?.input.children.find(
            (child) => child.name === field,
          )
          if (containsEmbeddedParamReference(objectValue, knownNodeIds)) {
            const existingChildren: ParamNode[] =
              existing !== undefined && existing.children.length > 0
                ? structuredClone(existing.children)
                : isRecord(existing?.value)
                ? buildParamChildrenFromObjectValues(existing.value, {
                    idPrefix: `${nodeId}/input/${field}`,
                    knownNodeIds,
                  })
                : []
            const incoming = buildParamChildrenFromObjectValues(objectValue, {
              idPrefix: `${nodeId}/input/${field}`,
              knownNodeIds,
            })
            const mergedChildren = mergeParamChildrenByName(
              existingChildren,
              incoming,
            )
            commands.push({
              op: 'clear_param_value',
              nodeId,
              path: `input/${field}`,
            })
            commands.push({
              op: 'set_param_children',
              nodeId,
              path: `input/${field}`,
              children: mergedChildren,
            })
          } else {
            if (existing?.ref !== undefined) {
              commands.push({
                op: 'clear_param_ref',
                nodeId,
                path: `input/${field}`,
              })
            }
            if (existing !== undefined && existing.children.length > 0) {
              commands.push({
                op: 'set_param_children',
                nodeId,
                path: `input/${field}`,
                children: [],
              })
            }
            commands.push({
              op: 'set_param_value',
              nodeId,
              path: `input/${field}`,
              value: objectValue,
            })
          }
        } else if (
          Array.isArray(value) &&
          value.length > 0 &&
          isObjectRowArrayField(step.typeKey, field)
        ) {
          commands.push({
            op: 'clear_param_value',
            nodeId,
            path: `input/${field}`,
          })
          commands.push({
            op: 'set_param_children',
            nodeId,
            path: `input/${field}`,
            children: buildParamChildrenFromArrayValues(value, {
              idPrefix: `${nodeId}/input/${field}`,
              knownNodeIds,
              decomposeObjects: true,
            }),
          })
        } else if (
          Array.isArray(value) &&
          value.length > 0 &&
          (isPlaywrightSelector
            ? value.some((item) =>
                isPlaywrightSelectorReference(item, knownNodeIds),
              )
            : value.some(
                (item) =>
                  extractEmbeddedParamReference(item, knownNodeIds) !==
                  undefined,
              ))
        ) {
          commands.push({
            op: 'clear_param_value',
            nodeId,
            path: `input/${field}`,
          })
          commands.push({
            op: 'set_param_children',
            nodeId,
            path: `input/${field}`,
            children: isPlaywrightSelector
              ? buildPlaywrightSelectorChildren(
                  value,
                  nodeId,
                  field,
                  knownNodeIds,
                )
              : buildParamChildrenFromArrayValues(value, {
                  idPrefix: `${nodeId}/input/${field}`,
                  knownNodeIds,
                }),
          })
        } else {
          commands.push({
            op: 'set_param_value',
            nodeId,
            path: `input/${field}`,
            value,
          })
        }
      }
    }
    for (const [field, rawValue] of Object.entries(step.properties ?? {})) {
      commands.push({
        op: 'set_param_value',
        nodeId,
        path: `properties/${field}`,
        value: remapRefs(rawValue, nodeIds),
      })
    }
    if (step.output !== undefined) {
      const children = buildParamNodes(step.output, nodeId, '')
      if (children.length > 0) {
        commands.push({
          op: 'set_param_children',
          nodeId,
          path: 'output',
          children,
        })
      }
    }
    if (step.inputParams !== undefined) {
      const argsFieldSpec = stepType?.input.fields.find(
        (field) => field.name === 'args',
      )
      if (step.typeKey !== 'flow.start' && argsFieldSpec !== undefined) {
        const declared = buildParamNodes(
          step.inputParams,
          nodeId,
          '',
          'input/args',
        )
        let children = declared
        let appliedArgsInput = false
        if (Object.prototype.hasOwnProperty.call(input, 'args')) {
          const rawArgs = remapRefs(input['args'], nodeIds)
          if (isPlanReference(rawArgs, argsFieldSpec)) {
            appliedArgsInput = true
          } else if (isRecord(rawArgs) || Array.isArray(rawArgs)) {
            const assignments = buildKeyValueAssignments(
              rawArgs,
              `${nodeId}/input/args`,
              knownNodeIds,
            )
            children = overlayParamAssignments(declared, assignments)
            appliedArgsInput = true
          }
        }
        if (!appliedArgsInput) {
          const existingArgs = options.workflow.nodes[nodeId]?.input.children.find(
            (child) => child.name === 'args',
          )
          if (existingArgs !== undefined && existingArgs.children.length > 0) {
            children = overlayParamAssignments(declared, existingArgs.children)
          }
        }
        if (children.length > 0) {
          commands.push({
            op: 'clear_param_value',
            nodeId,
            path: 'input/args',
          })
          commands.push({
            op: 'set_param_children',
            nodeId,
            path: 'input/args',
            children,
          })
        }
      }
    }
  }

  if (workflowInputChanged || workflowOutputChanged) {
    const command: Record<string, unknown> = { op: 'set_workflow_params' }
    if (workflowInputChanged) {
      command.inputParams = nextWorkflowInputParams ?? []
    }
    if (workflowOutputChanged) {
      command.outputParams = nextWorkflowOutputParams ?? []
    }
    commands.push(command as never)
  }

  for (const step of plan.steps) {
    if ((step.action ?? 'add') !== 'add') continue
    const targetId = nodeIds[step.id]
    if (targetId == null) continue
    const targetType = options.nodeTypes.get(step.typeKey)
    for (const dependency of step.dependsOn ?? []) {
      const sourceStep = stepById.get(dependency)
      const sourceId = nodeIds[dependency]
      if (sourceStep == null || sourceId == null) continue
      const sourceType = options.nodeTypes.get(sourceStep.typeKey)
      const connectionId = uniqueConnectionId(
        options.connectionIdFactory?.(sourceStep, step) ??
          `c-${sanitize(dependency)}-${sanitize(step.id)}`,
        [...existingConnectionIds, ...connectionIds],
      )
      connectionIds.push(connectionId)
      commands.push({
        op: 'connect',
        connection: {
          id: connectionId,
          sourceId,
          sourceSlotId: sourceType?.outputSlots?.[0]?.id ?? 'out',
          targetId,
          targetSlotId: targetType?.inputSlots?.[0]?.id ?? 'in',
        },
      })
    }
  }

  const resolveNode = (
    reference: string | undefined,
  ): { id: string; typeKey: string } | undefined => {
    if (reference === undefined) return undefined
    const id = nodeIds[reference] ?? reference
    const existing = options.workflow.nodes[id]
    if (existing !== undefined) {
      return { id, typeKey: existing.typeKey }
    }
    const step = stepById.get(reference)
    return step === undefined ? undefined : { id, typeKey: step.typeKey }
  }

  for (const edit of plan.connections ?? []) {
    if (edit.action === 'disconnect') {
      if (edit.connectionId !== undefined) {
        if (options.workflow.connections[edit.connectionId] === undefined) {
          issues.push({
            commandIndex: commands.length,
            code: 'connection-not-found',
            message: `disconnect names unknown connection "${edit.connectionId}"`,
          })
          continue
        }
        commands.push({
          op: 'disconnect',
          connectionId: edit.connectionId,
        })
        continue
      }
      const source = resolveNode(edit.sourceNodeId)
      const target = resolveNode(edit.targetNodeId)
      if (source === undefined || target === undefined) {
        issues.push({
          commandIndex: commands.length,
          code: 'node-not-found',
          message: 'disconnect requires connectionId or existing source/target',
        })
        continue
      }
      const matches = Object.values(options.workflow.connections).filter(
        (connection) =>
          connection.sourceId === source.id &&
          connection.targetId === target.id,
      )
      if (matches.length === 0) {
        issues.push({
          commandIndex: commands.length,
          code: 'connection-not-found',
          message: `no connection ${source.id} -> ${target.id}`,
        })
        continue
      }
      for (const match of matches) {
        commands.push({ op: 'disconnect', connectionId: match.id })
      }
      continue
    }

    const source = resolveNode(edit.sourceNodeId)
    const target = resolveNode(edit.targetNodeId)
    if (source === undefined || target === undefined) {
      issues.push({
        commandIndex: commands.length,
        code: 'node-not-found',
        message: `connect requires existing source/target nodes`,
      })
      continue
    }
    const sourceType = options.nodeTypes.get(source.typeKey)
    const targetType = options.nodeTypes.get(target.typeKey)
    const connectionId = uniqueConnectionId(
      `c-${sanitize(source.id)}-${sanitize(target.id)}`,
      [...existingConnectionIds, ...connectionIds],
    )
    connectionIds.push(connectionId)
    commands.push({
      op: 'connect',
      connection: {
        id: connectionId,
        sourceId: source.id,
        sourceSlotId:
          edit.sourceSlotId ?? sourceType?.outputSlots?.[0]?.id ?? 'out',
        targetId: target.id,
        targetSlotId:
          edit.targetSlotId ?? targetType?.inputSlots?.[0]?.id ?? 'in',
      },
    })
  }

  normalizeAndAutoConnect(plan, options, commands, connectionIds)

  issues.push(
    ...validateCommands(options.workflow, commands, {
      revision: options.revision ?? 0,
      nodeTypes: options.nodeTypes,
    }),
  )
  return { commands, nodeIds, connectionIds, issues }
}

function connectionEdgeKey(connection: {
  sourceId: string
  sourceSlotId?: string
  targetId: string
  targetSlotId?: string
}): string {
  return [
    connection.sourceId,
    connection.sourceSlotId ?? 'out',
    connection.targetId,
    connection.targetSlotId ?? 'in',
  ].join('\u0000')
}

/**
 * Deduplicate connection commands and ensure a non-empty workflow's existing
 * flow.start node is connected to its root executable node(s).
 */
function normalizeAndAutoConnect(
  plan: WorkflowPlan,
  options: PlanCommandOptions,
  commands: EditCommand[],
  connectionIds: string[],
): void {
  const existingConnections = new Map(
    Object.values(options.workflow.connections).map((connection) => [
      connection.id,
      connection,
    ]),
  )
  const edgeSet = new Set(
    [...existingConnections.values()].map((connection) =>
      connectionEdgeKey(connection),
    ),
  )
  const filtered: EditCommand[] = []
  const emittedConnectionIds = new Set<string>()
  for (const command of commands) {
    if (command.op === 'disconnect') {
      const existing = existingConnections.get(command.connectionId)
      if (existing !== undefined) {
        edgeSet.delete(connectionEdgeKey(existing))
      }
      filtered.push(command)
      continue
    }
    if (command.op === 'connect') {
      const key = connectionEdgeKey(command.connection)
      if (edgeSet.has(key)) continue
      edgeSet.add(key)
      emittedConnectionIds.add(command.connection.id)
      filtered.push(command)
      continue
    }
    filtered.push(command)
  }
  commands.length = 0
  commands.push(...filtered)
  connectionIds.length = 0
  connectionIds.push(...[...emittedConnectionIds])

  const hasNodeChange = plan.steps.some(
    (step) => (step.action ?? 'add') !== 'delete',
  )
  if (!hasNodeChange) return

  const finalNodes = new Map<string, string>(
    Object.entries(options.workflow.nodes).map(([id, node]) => [
      id,
      node.typeKey,
    ]),
  )
  const finalConnections = new Map(
    Object.values(options.workflow.connections).map((connection) => [
      connection.id,
      connection,
    ]),
  )
  for (const command of commands) {
    if (command.op === 'add_node') {
      finalNodes.set(command.node.id, command.node.typeKey)
    } else if (command.op === 'delete_node') {
      finalNodes.delete(command.nodeId)
    } else if (command.op === 'connect') {
      finalConnections.set(command.connection.id, command.connection)
    } else if (command.op === 'disconnect') {
      finalConnections.delete(command.connectionId)
    }
  }
  const startNodes = [...finalNodes.entries()].filter(
    ([, typeKey]) => typeKey === 'flow.start',
  )
  if (startNodes.length !== 1 || finalNodes.size <= 1) return
  const startId = startNodes[0]![0]
  const outgoing = [...finalConnections.values()].some(
    (connection) =>
      connection.sourceId === startId && connection.targetId !== startId,
  )
  if (outgoing) return
  const touchesStart = (plan.connections ?? []).some((edit) => {
    if (edit.action !== 'disconnect') return false
    if (edit.sourceNodeId === startId) return true
    if (edit.connectionId === undefined) return false
    return (
      options.workflow.connections[edit.connectionId]?.sourceId === startId
    )
  })
  if (touchesStart) return
  const incoming = new Set(
    [...finalConnections.values()].map((connection) => connection.targetId),
  )
  const roots = [...finalNodes.keys()].filter(
    (id) => id !== startId && !incoming.has(id),
  )
  const startType = options.nodeTypes.get('flow.start')
  for (const rootId of roots) {
    const rootTypeKey = finalNodes.get(rootId)
    if (rootTypeKey === undefined) continue
    const rootType = options.nodeTypes.get(rootTypeKey)
    const id = uniqueConnectionId(
      `c-${sanitize(startId)}-${sanitize(rootId)}`,
      [
        ...Object.keys(options.workflow.connections),
        ...connectionIds,
        ...commands
          .filter((command) => command.op === 'connect')
          .map((command) => command.connection.id),
      ],
    )
    commands.push({
      op: 'connect',
      connection: {
        id,
        sourceId: startId,
        sourceSlotId: startType?.outputSlots?.[0]?.id ?? 'out',
        targetId: rootId,
        targetSlotId: rootType?.inputSlots?.[0]?.id ?? 'in',
      },
    })
    connectionIds.push(id)
  }
}

function defaultNodeId(step: PlanStep): string {
  return `node-${sanitize(step.id)}`
}

function sanitize(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '') ||
    'step'
}

function uniqueId(base: string, used: Set<string>): string {
  let candidate = base
  let index = 2
  while (used.has(candidate)) {
    candidate = `${base}-${index}`
    index += 1
  }
  return candidate
}

function uniqueConnectionId(base: string, used: readonly string[]): string {
  let candidate = base
  let index = 2
  while (used.includes(candidate)) {
    candidate = `${base}-${index}`
    index += 1
  }
  return candidate
}

function unwrapReferenceWrapperValue(value: unknown): unknown {
  if (!isRecord(value)) return value
  const keys = Object.keys(value)
  if (keys.length !== 1 || keys[0] !== 'ref') return value
  const ref = value['ref']
  if (typeof ref !== 'string') return value
  const trimmed = ref.trim()
  return /^[$#][^/\s]+(?:\/[^\s/]+)*$/u.test(trimmed) ? trimmed : value
}

function isPlanReference(
  value: unknown,
  field: ParamFieldSpec | undefined,
): value is string {
  if (
    typeof value !== 'string' ||
    !(value.startsWith('$') || value.startsWith('#'))
  ) {
    return false
  }
  if (
    field?.editor === 'if-left' ||
    field?.editor === 'if-right' ||
    field?.editor === 'table-condition-value'
  ) {
    return /^[$#][^/\s]+(?:\/[^\s/]+)*$/u.test(value)
  }
  // Require a field path for generic string/array fields so CSS selectors
  // such as `#main` are not mistaken for references.
  return /^[$#][^/\s]+\/[^\s/]+(?:\/[^\s/]+)*$/u.test(value)
}

function isPlaywrightSelectorField(typeKey: string, field: string): boolean {
  if (!typeKey.startsWith('browser.playwright.')) return false
  if (field === 'selector') return true
  if (
    typeKey === 'browser.playwright.drag' &&
    (field === 'source' || field === 'target')
  ) {
    return true
  }
  return (
    (typeKey === 'browser.playwright.snapshot' ||
      typeKey === 'browser.playwright.screenshot') &&
    field === 'target'
  )
}

function isPlaywrightSelectorReference(
  value: unknown,
  knownNodeIds: ReadonlySet<string>,
): value is string {
  if (typeof value !== 'string') return false
  if (value.startsWith('$')) return isEmbeddedParamReference(value, knownNodeIds)
  // Selectors commonly start with "#id". Treat hash-prefixed values as node
  // references only when they carry an explicit path segment.
  return /^#[A-Za-z0-9_-]+\/[^\s]+$/u.test(value)
}

function buildPlaywrightSelectorChildren(
  values: readonly unknown[],
  nodeId: string,
  field: string,
  knownNodeIds: ReadonlySet<string>,
): ParamNode[] {
  return values.map((item, index) => {
    const id = `${nodeId}/input/${field}.${index}`
    if (isPlaywrightSelectorReference(item, knownNodeIds)) {
      const normalized = item.startsWith('#') ? `$${item.slice(1)}` : item
      return {
        id,
        name: `[${index}]`,
        valueType: 'string',
        editor: 'value-input',
        ref: normalized as never,
        children: [],
      }
    }
    return {
      id,
      name: `[${index}]`,
      valueType: 'string',
      value: item,
      children: [],
    }
  })
}

interface RemapRefsOptions {
  preserveHashSelectors?: boolean
}

function remapRefs(
  value: unknown,
  nodeIds: Record<string, string>,
  options: RemapRefsOptions = {},
): unknown {
  if (typeof value === 'string') {
    if (
      options.preserveHashSelectors === true &&
      value.startsWith('#') &&
      !/^#[A-Za-z0-9_-]+\/[^\s]+$/u.test(value)
    ) {
      return value
    }
    const match = /^[$#]([^/\s]+)(\/.*)?$/u.exec(value)
    if (match == null) return value
    const mapped = nodeIds[match[1]!] ?? match[1]!
    return `$${mapped}${match[2] ?? ''}`
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapRefs(item, nodeIds, options))
  }
  if (value != null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        remapRefs(item, nodeIds, options),
      ]),
    )
  }
  return value
}

const OUTPUT_VALUE_TYPES = new Set([
  'string',
  'integer',
  'number',
  'boolean',
  'datetime',
  'object',
  'array',
])

function looksLikeParamNodeDeclaration(
  value: unknown,
): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  const name = value['name']
  if (typeof name !== 'string' || name.trim().length === 0) return false
  const type = value['valueType'] ?? value['type']
  if (typeof type !== 'string' || !OUTPUT_VALUE_TYPES.has(type)) return false
  if (!Array.isArray(value['children'])) return false
  return (
    value['children'].length === 0 ||
    value['children'].every(looksLikeParamNodeDeclaration)
  )
}

function looksLikeKeyValueEntryDeclaration(
  value: unknown,
): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  const name = value['name']
  if (typeof name !== 'string' || name.trim().length === 0) return false
  const isParamNodeDeclaration = looksLikeParamNodeDeclaration as (
    input: unknown,
  ) => boolean
  if (isParamNodeDeclaration(value)) return true
  const ref = value['ref']
  if (
    typeof ref === 'string' &&
    (ref.trim().startsWith('$') || ref.trim().startsWith('#'))
  ) {
    return true
  }
  if (Object.prototype.hasOwnProperty.call(value, 'value')) return true
  const type = value['valueType'] ?? value['type']
  if (typeof type === 'string' && OUTPUT_VALUE_TYPES.has(type)) return true
  return Array.isArray(value['children']) && value['children'].every(isRecord)
}

const PARAM_TREE_METADATA_KEYS = new Set([
  'id',
  'name',
  'type',
  'valueType',
  'title',
  'description',
  'editor',
  'required',
  'defaultValue',
  'options',
  'order',
  'visible',
  'sensitive',
  'masked',
  'children',
])

/**
 * Detect a raw ParamNode/read-model tree pasted into a key-value object input
 * (for example `args: { name: "args", type: "object", children: [...] }` or
 * `values: { children: [{ name: "id", ref: "$node/out" }] }`).
 */
function extractParamTreeChildren(
  value: unknown,
): Record<string, unknown>[] | undefined {
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (item) =>
        looksLikeParamNodeDeclaration(item) ||
        looksLikeKeyValueEntryDeclaration(item),
    )
  ) {
    return value.filter(isRecord)
  }
  if (!isRecord(value) || !Array.isArray(value['children'])) return undefined
  if (
    !Object.keys(value).every((key) => PARAM_TREE_METADATA_KEYS.has(key))
  ) {
    return undefined
  }
  const children = value['children']
  if (!children.every(isRecord)) return undefined
  if (
    children.length > 0 &&
    !children.every(
      (child) =>
        looksLikeParamNodeDeclaration(child) ||
        looksLikeKeyValueEntryDeclaration(child),
    )
  ) {
    return undefined
  }
  const metadataFieldCount = Object.keys(value).filter(
    (key) => key !== 'children',
  ).length
  if (children.length === 0 && metadataFieldCount === 0) return undefined
  return children
}

function buildParamTreeNodes(
  raw: readonly Record<string, unknown>[],
  idPrefix: string,
  knownNodeIds: ReadonlySet<string>,
): ParamNode[] {
  const result: ParamNode[] = []
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]!
    const name = typeof item['name'] === 'string' ? item['name'].trim() : ''
    if (name.length === 0) continue
    const rawType =
      typeof item['valueType'] === 'string'
        ? item['valueType']
        : typeof item['type'] === 'string'
        ? item['type']
        : undefined
    const explicitType =
      rawType !== undefined && OUTPUT_VALUE_TYPES.has(rawType)
        ? (rawType as ParamNode['valueType'])
        : undefined
    const rawRef = typeof item['ref'] === 'string' ? item['ref'].trim() : ''
    let ref: string | undefined =
      rawRef.startsWith('$') || rawRef.startsWith('#')
        ? rawRef.startsWith('#')
          ? `$${rawRef.slice(1)}`
          : rawRef
        : undefined
    const rawValue = item['value']
    if (ref === undefined) {
      const embedded = extractEmbeddedParamReference(rawValue, knownNodeIds)
      if (embedded !== undefined) {
        ref = embedded.startsWith('#') ? `$${embedded.slice(1)}` : embedded
      }
    }
    const childrenRaw = Array.isArray(item['children'])
      ? item['children'].filter(isRecord)
      : []
    const children = buildParamTreeNodes(
      childrenRaw,
      `${idPrefix}.${index}`,
      knownNodeIds,
    )
    const valueType = explicitType ?? 'object'
    const node: ParamNode = {
      id: `${idPrefix}.${index}`,
      name,
      valueType,
      children,
      ...(typeof item['title'] === 'string' && item['title'].trim().length > 0
        ? { title: item['title'].trim() }
        : {}),
      ...(typeof item['description'] === 'string' &&
      item['description'].trim().length > 0
        ? { description: item['description'].trim() }
        : {}),
      ...(item['required'] === true ? { required: true } : {}),
      ...(item['sensitive'] === true ? { sensitive: true } : {}),
      ...(item['defaultValue'] !== undefined
        ? { defaultValue: structuredClone(item['defaultValue']) }
        : {}),
      editor:
        typeof item['editor'] === 'string' && item['editor'].trim().length > 0
          ? item['editor'].trim()
          : 'value-input',
      ...(Array.isArray(item['options'])
        ? {
            options: item['options'].filter(
              (option): option is string => typeof option === 'string',
            ),
          }
        : {}),
      ...(typeof item['order'] === 'number' ? { order: item['order'] } : {}),
      ...(typeof item['visible'] === 'boolean'
        ? { visible: item['visible'] }
        : {}),
    }
    if (ref !== undefined) {
      node.ref = ref as NonNullable<ParamNode['ref']>
    } else if (rawValue !== undefined && children.length === 0) {
      node.value = structuredClone(rawValue)
    }
    result.push(node)
  }
  return result
}

function buildKeyValueAssignments(
  value: unknown,
  idPrefix: string,
  knownNodeIds: ReadonlySet<string>,
): ParamNode[] {
  const tree = extractParamTreeChildren(value)
  if (tree !== undefined) {
    return buildParamTreeNodes(tree, idPrefix, knownNodeIds)
  }
  if (Array.isArray(value)) {
    return buildParamChildrenFromArrayValues(value, {
      idPrefix,
      knownNodeIds,
    })
  }
  if (isRecord(value)) {
    return buildParamChildrenFromObjectValues(value, {
      idPrefix,
      knownNodeIds,
    })
  }
  return []
}

function mergeParamTreeDefinition(
  existing: readonly ParamNode[],
  incoming: readonly ParamNode[],
): ParamNode[] {
  const existingByName = new Map(existing.map((child) => [child.name, child]))
  return incoming.map((child) => {
    const old = existingByName.get(child.name)
    if (old === undefined) return child
    const next = structuredClone(child)
    if (old.id.length > 0) next.id = old.id
    if (next.ref === undefined && next.value === undefined) {
      if (old.ref !== undefined) next.ref = old.ref
      else if (old.value !== undefined) next.value = structuredClone(old.value)
    }
    if (next.title === undefined && old.title !== undefined) {
      next.title = old.title
    }
    if (next.description === undefined && old.description !== undefined) {
      next.description = old.description
    }
    return next
  })
}

function overlayParamAssignments(
  base: readonly ParamNode[],
  assignments: readonly ParamNode[],
): ParamNode[] {
  const byName = new Map(assignments.map((child) => [child.name, child]))
  const baseNames = new Set(base.map((child) => child.name))
  const merged = base.map((child) => {
    const update = byName.get(child.name)
    if (update === undefined) return structuredClone(child)
    const next = structuredClone(child)
    delete next.ref
    delete next.value
    if (update.ref !== undefined) next.ref = update.ref
    else if (update.value !== undefined) {
      next.value = structuredClone(update.value)
    }
    if (next.children.length === 0 && update.children.length > 0) {
      next.children = structuredClone(update.children)
    }
    return next
  })
  for (const update of assignments) {
    if (!baseNames.has(update.name)) merged.push(structuredClone(update))
  }
  return merged
}

function buildParamNodes(
  raw: readonly Record<string, unknown>[],
  nodeId: string,
  prefix: string,
  path = 'output',
): ParamNode[] {
  const result: ParamNode[] = []
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]!
    const name = typeof item['name'] === 'string' ? item['name'].trim() : ''
    if (name.length === 0) continue
    const valueType =
      typeof item['valueType'] === 'string' &&
      OUTPUT_VALUE_TYPES.has(item['valueType'])
        ? (item['valueType'] as ParamNode['valueType'])
        : 'string'
    const children = Array.isArray(item['children'])
      ? buildParamNodes(
          item['children'] as Record<string, unknown>[],
          nodeId,
          `${prefix}${index}.`,
          path,
        )
      : []
    result.push({
      id: `${nodeId}/${path}/${prefix}${index}`,
      name,
      valueType,
      children,
      ...(typeof item['title'] === 'string' ? { title: item['title'] } : {}),
      ...(typeof item['description'] === 'string'
        ? { description: item['description'] }
        : {}),
      ...(item['required'] === true ? { required: true } : {}),
      ...(item['defaultValue'] !== undefined
        ? { defaultValue: item['defaultValue'] }
        : {}),
      ...(typeof item['editor'] === 'string'
        ? { editor: item['editor'] }
        : {}),
      ...(Array.isArray(item['options'])
        ? {
            options: item['options'].filter(
              (value): value is string => typeof value === 'string',
            ),
          }
        : {}),
    })
  }
  return result
}
