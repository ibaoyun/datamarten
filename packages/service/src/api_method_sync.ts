/**
 * Keep `api.method` node parameter trees consistent with managed WebAPI
 * method definitions while preserving user-entered values and references.
 */

import type {
  EditCommand,
  NodeInstance,
  ParamNode,
  WebApiMethod,
  WebApiParam,
} from '@datamarten/core'

function sameJson(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right)
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}

function collectIds(param: ParamNode, ids: Set<string>): void {
  ids.add(param.id)
  for (const child of param.children) collectIds(child, ids)
}

function cloneValue<T>(value: T): T {
  return value === undefined ? value : structuredClone(value)
}

function fixedResponseChildren(): WebApiParam[] {
  const make = (
    id: string,
    name: string,
    valueType: WebApiParam['valueType'],
    title: string,
  ): WebApiParam => ({
    id,
    name,
    valueType,
    title,
    children: [],
  })
  return [
    make('status', 'status', 'integer', '状态码'),
    make('ok', 'ok', 'boolean', '是否成功'),
    make('body', 'body', 'string', '响应原文'),
    make('headers', 'headers', 'object', '响应头'),
  ]
}

interface SyncContext {
  nodeId: string
  existingIds: Set<string>
  claimedIds: Set<string>
}

function claimId(
  context: SyncContext,
  existingId: string | undefined,
  fallback: string,
): string {
  if (
    existingId !== undefined &&
    context.existingIds.has(existingId) &&
    !context.claimedIds.has(existingId)
  ) {
    context.claimedIds.add(existingId)
    return existingId
  }
  let candidate = fallback
  let suffix = 2
  while (
    context.claimedIds.has(candidate) ||
    (context.existingIds.has(candidate) && candidate !== existingId)
  ) {
    candidate = `${fallback}-${suffix}`
    suffix += 1
  }
  context.claimedIds.add(candidate)
  return candidate
}

function syncParamNode(
  context: SyncContext,
  next: WebApiParam,
  existing: ParamNode | undefined,
  previous: WebApiParam | undefined,
  path: string,
  preserveValues: boolean,
): ParamNode {
  const existingChildren = new Map(
    (existing?.children ?? []).map((child) => [child.name, child]),
  )
  const previousChildren = new Map(
    (previous?.children ?? []).map((child) => [child.name, child]),
  )
  const children = next.children.map((child) =>
    syncParamNode(
      context,
      child,
      existingChildren.get(child.name),
      previousChildren.get(child.name),
      `${path}/${child.name}`,
      preserveValues,
    ),
  )
  const node: ParamNode = {
    id: claimId(context, existing?.id, `${context.nodeId}/${path}`),
    name: next.name,
    valueType: next.valueType,
    children,
    ...(next.title !== undefined && next.title.length > 0
      ? { title: next.title }
      : {}),
    ...(next.description !== undefined && next.description.length > 0
      ? { description: next.description }
      : {}),
    ...(next.required === true ? { required: true } : {}),
    ...(next.defaultValue !== undefined
      ? { defaultValue: cloneValue(next.defaultValue) }
      : {}),
  }
  if (preserveValues && existing !== undefined && children.length === 0) {
    if (existing.ref !== undefined) {
      node.ref = existing.ref
    } else if (existing.value !== undefined) {
      const oldDefault = previous?.defaultValue
      const defaultChanged =
        previous !== undefined && !sameJson(oldDefault, next.defaultValue)
      if (defaultChanged && sameJson(existing.value, oldDefault)) {
        if (next.defaultValue !== undefined) {
          node.value = cloneValue(next.defaultValue)
        }
      } else {
        node.value = cloneValue(existing.value)
      }
    } else if (next.defaultValue !== undefined) {
      node.value = cloneValue(next.defaultValue)
    }
  }
  return node
}

/**
 * Build commands to synchronize one `api.method` node with a changed method.
 *
 * Method defaults that still match the previous method update to the new
 * default; customized node values and references are preserved.
 */
export function apiMethodSyncCommands(
  node: NodeInstance,
  previous: WebApiMethod | undefined,
  next: WebApiMethod,
): EditCommand[] {
  if (node.typeKey !== 'api.method') return []
  const methodChild = node.input.children.find(
    (child) => child.name === 'method',
  )
  if (methodChild?.value !== next.id) return []

  const existingIds = new Set<string>()
  collectIds(node.input, existingIds)
  collectIds(node.output, existingIds)
  const context: SyncContext = {
    nodeId: node.id,
    existingIds,
    claimedIds: new Set(),
  }
  const existingInput = new Map(
    node.input.children.map((child) => [child.name, child]),
  )
  const previousInput = new Map(
    (previous?.inputParams ?? []).map((param) => [param.name, param]),
  )
  const reservedNames = new Set(['method', 'timeoutSeconds'])

  const methodParam = existingInput.get('method')
  const timeoutParam = existingInput.get('timeoutSeconds')
  const inputChildren: ParamNode[] = [
    {
      id: claimId(context, methodParam?.id, `${node.id}/input/method`),
      name: 'method',
      valueType: 'string',
      value: next.id,
      required: true,
      ...(methodParam?.title !== undefined
        ? { title: methodParam.title }
        : {}),
      ...(methodParam?.description !== undefined
        ? { description: methodParam.description }
        : {}),
      children: [],
    },
    {
      id: claimId(
        context,
        timeoutParam?.id,
        `${node.id}/input/timeoutSeconds`,
      ),
      name: 'timeoutSeconds',
      valueType: 'integer',
      value: timeoutParam?.value ?? 30,
      ...(timeoutParam?.title !== undefined
        ? { title: timeoutParam.title }
        : { title: '超时（秒）' }),
      children: [],
    },
    ...next.inputParams
      .filter((param) => !reservedNames.has(param.name))
      .map((param) =>
        syncParamNode(
          context,
          param,
          existingInput.get(param.name),
          previousInput.get(param.name),
          `input/${param.name}`,
          true,
        ),
      ),
  ]

  const existingOutput = new Map(
    node.output.children.map((child) => [child.name, child]),
  )
  const previousOutput = new Map(
    (previous?.outputParams ?? []).map((param) => [param.name, param]),
  )
  const existingResponse = existingOutput.get('response')
  const existingResponseChildren = new Map(
    (existingResponse?.children ?? []).map((child) => [child.name, child]),
  )
  const responseChildren = fixedResponseChildren().map((spec) => {
    const existingChild = existingResponseChildren.get(spec.name)
    return {
      id: claimId(
        context,
        existingChild?.id,
        `${node.id}/output/response/${spec.name}`,
      ),
      name: spec.name,
      valueType: spec.valueType,
      ...(spec.title !== undefined ? { title: spec.title } : {}),
      ...(existingChild?.description !== undefined
        ? { description: existingChild.description }
        : {}),
      children: [],
    }
  })
  const outputChildren: ParamNode[] = [
    {
      id: claimId(
        context,
        existingResponse?.id,
        `${node.id}/output/response`,
      ),
      name: 'response',
      valueType: 'object',
      ...(existingResponse?.title !== undefined
        ? { title: existingResponse.title }
        : { title: 'HTTP 响应' }),
      children: responseChildren,
    },
    ...next.outputParams.map((param) =>
      syncParamNode(
        context,
        param,
        existingOutput.get(param.name),
        previousOutput.get(param.name),
        `output/${param.name}`,
        false,
      ),
    ),
  ]

  const commands: EditCommand[] = []
  if (!sameJson(node.input.children, inputChildren)) {
    commands.push({
      op: 'set_param_children',
      nodeId: node.id,
      path: 'input',
      children: inputChildren,
    })
  }
  if (!sameJson(node.output.children, outputChildren)) {
    commands.push({
      op: 'set_param_children',
      nodeId: node.id,
      path: 'output',
      children: outputChildren,
    })
  }
  return commands
}
