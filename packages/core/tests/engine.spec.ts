import { describe, expect, it } from 'vitest'
import {
  createNodeInstance,
  runWorkflow,
  WorkflowRunSession,
  workflowSchema,
  type NodeExecutor,
  type NodeInstance,
  type NodeRunState,
  type NodeType,
  type RunWorkflowOptions,
  type Workflow,
} from '../src/index.ts'

const openType: NodeType = {
  typeKey: 'test.open',
  title: 'Open',
  description: 'Open',
  version: 1,
  input: { fields: [{ name: 'url', valueType: 'string', required: true }] },
  output: { fields: [{ name: 'page', valueType: 'object' }] },
  properties: { fields: [] },
}

const extractType: NodeType = {
  typeKey: 'test.extract',
  title: 'Extract',
  description: 'Extract',
  version: 1,
  input: {
    fields: [
      { name: 'selector', valueType: 'string', required: true },
      { name: 'source', valueType: 'object' },
    ],
  },
  output: { fields: [{ name: 'items', valueType: 'array' }] },
  properties: { fields: [] },
}

const writeType: NodeType = {
  typeKey: 'test.write',
  title: 'Write',
  description: 'Write',
  version: 1,
  input: {
    fields: [
      { name: 'table', valueType: 'string', required: true },
      { name: 'rows', valueType: 'array', required: true },
    ],
  },
  output: { fields: [{ name: 'written', valueType: 'integer' }] },
  properties: { fields: [] },
}

function node(type: NodeType, id: string): NodeInstance {
  return createNodeInstance(type, { id })
}

function setParam(node: NodeInstance, name: string, value: unknown): void {
  node.input.children.find((child) => child.name === name)!.value = value
}

function setRef(node: NodeInstance, name: string, ref: string): void {
  node.input.children.find((child) => child.name === name)!.ref = ref
}

function makeWorkflow(): Workflow {
  const open = node(openType, 'open')
  setParam(open, 'url', 'https://example.com')
  const extract = node(extractType, 'extract')
  setParam(extract, 'selector', '#list')
  setRef(extract, 'source', '#open/page')
  const write = node(writeType, 'write')
  setParam(write, 'table', '公告')
  setRef(write, 'rows', '#extract/items')

  return workflowSchema.parse({
    id: 'wf',
    name: '流程',
    schemaVersion: 1,
    nodes: { write, extract, open },
    connections: {
      c1: {
        id: 'c1',
        sourceId: 'open',
        sourceSlotId: 'out',
        targetId: 'extract',
        targetSlotId: 'in',
      },
      c2: {
        id: 'c2',
        sourceId: 'extract',
        sourceSlotId: 'out',
        targetId: 'write',
        targetSlotId: 'in',
      },
    },
  })
}

function executors(
  calls: string[],
  overrides: Record<string, NodeExecutor> = {},
): Record<string, NodeExecutor> {
  return {
    'test.open': {
      async execute() {
        calls.push('open')
        return { page: { html: '<h1>A</h1>' } }
      },
    },
    'test.extract': {
      async execute({ input }) {
        calls.push('extract')
        const data = input as Record<string, unknown>
        expect(data.source).toEqual({ html: '<h1>A</h1>' })
        return { items: [{ title: 'A' }] }
      },
    },
    'test.write': {
      async execute({ input }) {
        calls.push('write')
        const data = input as Record<string, unknown>
        expect(data.rows).toEqual([{ title: 'A' }])
        return { written: 1 }
      },
    },
    ...overrides,
  }
}

function options(
  calls: string[],
  overrides: Record<string, NodeExecutor> = {},
  extra: Partial<RunWorkflowOptions> = {},
): RunWorkflowOptions {
  const map = executors(calls, overrides)
  return {
    taskId: 'task-1',
    runId: 'run-1',
    resolveExecutor: (node) => map[node.typeKey],
    now: () => new Date('2026-12-04T00:00:00Z'),
    ...extra,
  }
}

describe('workflow engine v0', () => {
  it('runs nodes in topological order and stores outputs', async () => {
    const calls: string[] = []
    const result = await runWorkflow(makeWorkflow(), options(calls))

    expect(result.status).toBe('completed')
    expect(calls).toEqual(['open', 'extract', 'write'])
    expect(result.context.nodeStates.open).toMatchObject({
      status: 'completed',
      output: { page: { html: '<h1>A</h1>' } },
    })
    expect(result.context.nodeStates.extract).toMatchObject({
      status: 'completed',
      output: { items: [{ title: 'A' }] },
    })
    expect(result.context.nodeStates.write).toMatchObject({
      status: 'completed',
      output: { written: 1 },
    })
    expect(result.context.status).toBe('completed')
    expect(result.context.startedAt).toBe('2026-12-04T00:00:00.000Z')
  })

  it('pauses on failure and leaves later nodes pending', async () => {
    const calls: string[] = []
    const result = await runWorkflow(
      makeWorkflow(),
      options(calls, {
        'test.extract': {
          async execute() {
            calls.push('extract')
            throw new Error('boom')
          },
        },
      }),
    )

    expect(result.status).toBe('paused')
    expect(result.error).toBe('boom')
    expect(result.pausedNodeId).toBe('extract')
    expect(result.failedNodeId).toBe('extract')
    expect(calls).toEqual(['open', 'extract'])
    expect(result.context.status).toBe('paused')
    expect(result.context.nodeStates.extract).toMatchObject({
      status: 'failed',
      error: 'boom',
    })
    expect(result.context.nodeStates.write?.status).toBe('pending')
  })

  it('reruns the failed node after resume rerunCurrent', async () => {
    const calls: string[] = []
    let attempts = 0
    const session = new WorkflowRunSession(
      makeWorkflow(),
      options(calls, {
        'test.extract': {
          async execute() {
            calls.push('extract')
            attempts += 1
            if (attempts === 1) throw new Error('transient')
            return { items: [{ title: 'A' }] }
          },
        },
      }),
    )

    const paused = await session.run()
    expect(paused.status).toBe('paused')
    expect(calls).toEqual(['open', 'extract'])

    const resumed = await session.resume('rerunCurrent')
    expect(resumed.status).toBe('completed')
    expect(calls).toEqual(['open', 'extract', 'extract', 'write'])
    expect(resumed.context.nodeStates.extract?.status).toBe('completed')
    expect(resumed.context.nodeStates.write?.status).toBe('completed')
  })

  it('skips the failed node after resume runNext', async () => {
    const workflow = makeWorkflow()
    const rows = workflow.nodes.write!.input.children.find(
      (child) => child.name === 'rows',
    )!
    delete rows.ref
    rows.value = []

    const calls: string[] = []
    const session = new WorkflowRunSession(
      workflow,
      options(calls, {
        'test.extract': {
          async execute() {
            calls.push('extract')
            throw new Error('boom')
          },
        },
        'test.write': {
          async execute() {
            calls.push('write')
            return { written: 0 }
          },
        },
      }),
    )

    expect((await session.run()).status).toBe('paused')
    const resumed = await session.resume('runNext')
    expect(resumed.status).toBe('completed')
    expect(calls).toEqual(['open', 'extract', 'write'])
    expect(resumed.context.nodeStates.extract?.status).toBe('failed')
    expect(resumed.context.nodeStates.write?.status).toBe('completed')
  })

  it('jumps to the resume target after a pause', async () => {
    const workflow = makeWorkflow()
    workflow.nodes.extract!.resumeAction = 'jumpToNode'
    workflow.nodes.extract!.resumeJumpNodeId = 'write'
    const rows = workflow.nodes.write!.input.children.find(
      (child) => child.name === 'rows',
    )!
    delete rows.ref
    rows.value = []

    const calls: string[] = []
    const session = new WorkflowRunSession(
      workflow,
      options(calls, {
        'test.extract': {
          async execute() {
            calls.push('extract')
            throw new Error('boom')
          },
        },
        'test.write': {
          async execute() {
            calls.push('write')
            return { written: 0 }
          },
        },
      }),
    )

    expect((await session.run()).status).toBe('paused')
    const resumed = await session.resume()
    expect(resumed.status).toBe('completed')
    expect(calls).toEqual(['open', 'extract', 'write'])
  })

  it('continues automatically with errorAction jump', async () => {
    const workflow = makeWorkflow()
    workflow.nodes.extract!.errorAction = 'jump'
    workflow.nodes.extract!.errorJumpNodeId = 'write'
    const rows = workflow.nodes.write!.input.children.find(
      (child) => child.name === 'rows',
    )!
    delete rows.ref
    rows.value = []

    const calls: string[] = []
    const result = await runWorkflow(
      workflow,
      options(calls, {
        'test.extract': {
          async execute() {
            calls.push('extract')
            throw new Error('boom')
          },
        },
        'test.write': {
          async execute() {
            calls.push('write')
            return { written: 0 }
          },
        },
      }),
    )

    expect(result.status).toBe('completed')
    expect(calls).toEqual(['open', 'extract', 'write'])
    expect(result.context.nodeStates.extract?.status).toBe('failed')
  })

  it('pauses at the next node boundary and resumes', async () => {
    const calls: string[] = []
    let release!: () => void
    let markEntered!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve
    })

    const session = new WorkflowRunSession(
      makeWorkflow(),
      options(calls, {
        'test.open': {
          async execute() {
            calls.push('open')
            markEntered()
            await gate
            return { page: { html: '<h1>A</h1>' } }
          },
        },
      }),
    )

    const running = session.run()
    await entered
    session.requestPause()
    release()

    const paused = await running
    expect(paused.status).toBe('paused')
    expect(paused.pausedNodeId).toBe('extract')
    expect(calls).toEqual(['open'])
    expect(paused.context.nodeStates.open?.status).toBe('completed')

    const resumed = await session.resume()
    expect(resumed.status).toBe('completed')
    expect(calls).toEqual(['open', 'extract', 'write'])
  })

  it('refuses to resume when the run is not paused', async () => {
    const session = new WorkflowRunSession(makeWorkflow(), options([]))
    expect((await session.run()).status).toBe('completed')
    await expect(session.resume()).rejects.toThrow('not paused')
  })

  it('continues after a failure with errorAction ignore', async () => {
    const workflow = makeWorkflow()
    workflow.nodes.extract!.errorAction = 'ignore'
    const rows = workflow.nodes.write!.input.children.find(
      (child) => child.name === 'rows',
    )!
    delete rows.ref
    rows.value = []
    const calls: string[] = []
    const result = await runWorkflow(
      workflow,
      options(calls, {
        'test.extract': {
          async execute() {
            calls.push('extract')
            throw new Error('ignored')
          },
        },
        'test.write': {
          async execute({ input }) {
            calls.push('write')
            expect((input as Record<string, unknown>).rows).toEqual([])
            return { written: 0 }
          },
        },
      }),
    )

    expect(result.status).toBe('completed')
    expect(calls).toEqual(['open', 'extract', 'write'])
    expect(result.context.nodeStates.extract?.status).toBe('failed')
    expect(result.context.nodeStates.write?.status).toBe('completed')
  })

  it('stops when cancelled during a node', async () => {
    const controller = new AbortController()
    const calls: string[] = []
    const result = await runWorkflow(
      makeWorkflow(),
      options(
        calls,
        {
          'test.open': {
            async execute() {
              calls.push('open')
              controller.abort()
              return { page: {} }
            },
          },
        },
        { signal: controller.signal },
      ),
    )

    expect(result.status).toBe('stopped')
    expect(calls).toEqual(['open'])
    expect(result.context.nodeStates.extract?.status).toBe('pending')
  })

  it('does not start when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const calls: string[] = []
    const result = await runWorkflow(
      makeWorkflow(),
      options(calls, {}, { signal: controller.signal }),
    )
    expect(result.status).toBe('stopped')
    expect(calls).toEqual([])
  })

  it('fails when an executor is missing', async () => {
    const calls: string[] = []
    const map = executors(calls)
    delete map['test.extract']
    const result = await runWorkflow(makeWorkflow(), {
      taskId: 'task-1',
      resolveExecutor: (node) => map[node.typeKey],
    })
    expect(result.status).toBe('paused')
    expect(result.error).toContain('no executor')
  })

  it('fails on a cycle', async () => {
    const open = node(openType, 'a')
    const extract = node(extractType, 'b')
    const workflow = workflowSchema.parse({
      id: 'wf',
      name: 'cycle',
      schemaVersion: 1,
      nodes: { a: open, b: extract },
      connections: {
        ab: {
          id: 'ab',
          sourceId: 'a',
          sourceSlotId: 'out',
          targetId: 'b',
          targetSlotId: 'in',
        },
        ba: {
          id: 'ba',
          sourceId: 'b',
          sourceSlotId: 'out',
          targetId: 'a',
          targetSlotId: 'in',
        },
      },
    })
    const result = await runWorkflow(workflow, {
      taskId: 'task-1',
      resolveExecutor: () => ({ async execute() {} }),
    })
    expect(result.status).toBe('failed')
    expect(result.error).toContain('cycle')
  })

  it('runs a cycle up to the configured loop limit', async () => {
    const startType: NodeType = {
      typeKey: 'flow.start',
      title: 'Start',
      description: 'Start',
      version: 1,
      input: { fields: [] },
      output: { fields: [] },
      properties: { fields: [] },
    }
    const loopType: NodeType = {
      typeKey: 'test.loop',
      title: 'Loop',
      description: 'Loop',
      version: 1,
      input: { fields: [] },
      output: { fields: [] },
      properties: { fields: [] },
    }
    const start = node(startType, 'start')
    const a = node(loopType, 'a')
    const b = node(loopType, 'b')
    const workflow = workflowSchema.parse({
      id: 'wf-loop',
      name: 'loop',
      schemaVersion: 1,
      nodes: { start, a, b },
      connections: {
        sa: { id: 'sa', sourceId: 'start', sourceSlotId: 'out', targetId: 'a', targetSlotId: 'in' },
        ab: { id: 'ab', sourceId: 'a', sourceSlotId: 'out', targetId: 'b', targetSlotId: 'in' },
        ba: { id: 'ba', sourceId: 'b', sourceSlotId: 'out', targetId: 'a', targetSlotId: 'in' },
      },
    })
    const calls = new Map<string, number>()
    const result = await runWorkflow(workflow, {
      taskId: 'task-1',
      maxLoopIterations: 2,
      resolveExecutor: (item) => ({
        async execute() {
          calls.set(item.id, (calls.get(item.id) ?? 0) + 1)
          return { ok: true }
        },
      }),
    })
    expect(result.status).toBe('completed')
    expect(calls.get('a')).toBe(2)
    expect(calls.get('b')).toBe(2)
  })

  it('skips nodes on the inactive IF branch', async () => {
    const startType: NodeType = {
      typeKey: 'flow.start',
      title: 'Start',
      description: 'Start',
      version: 1,
      input: { fields: [] },
      output: { fields: [] },
      properties: { fields: [] },
    }
    const ifType: NodeType = {
      typeKey: 'flow.if',
      title: 'IF',
      description: 'IF',
      version: 1,
      input: { fields: [] },
      output: { fields: [{ name: 'result', valueType: 'boolean' }] },
      properties: { fields: [] },
    }
    const loopType: NodeType = {
      typeKey: 'test.branch',
      title: 'Branch',
      description: 'Branch',
      version: 1,
      input: { fields: [] },
      output: { fields: [] },
      properties: { fields: [] },
    }
    const workflow = workflowSchema.parse({
      id: 'wf-if',
      name: 'if',
      schemaVersion: 1,
      nodes: {
        start: node(startType, 'start'),
        cond: node(ifType, 'cond'),
        yes: node(loopType, 'yes'),
        no: node(loopType, 'no'),
      },
      connections: {
        sc: { id: 'sc', sourceId: 'start', sourceSlotId: 'out', targetId: 'cond', targetSlotId: 'in' },
        ct: { id: 'ct', sourceId: 'cond', sourceSlotId: 'true', targetId: 'yes', targetSlotId: 'in' },
        cf: { id: 'cf', sourceId: 'cond', sourceSlotId: 'false', targetId: 'no', targetSlotId: 'in' },
      },
    })
    const calls: string[] = []
    const result = await runWorkflow(workflow, {
      taskId: 'task-1',
      resolveExecutor: (item) => ({
        async execute() {
          calls.push(item.id)
          return item.typeKey === 'flow.if' ? { result: true } : {}
        },
      }),
    })
    expect(result.status).toBe('completed')
    expect(calls).toEqual(['start', 'cond', 'yes'])
    expect(result.context.nodeStates['no']?.status).toBe('skipped')
  })

  it('re-evaluates branches on each loop iteration', async () => {
    const branchType = (typeKey: string): NodeType => ({
      typeKey,
      title: typeKey,
      description: typeKey,
      version: 1,
      input: { fields: [] },
      output: { fields: [] },
      properties: { fields: [] },
    })
    const workflow = workflowSchema.parse({
      id: 'wf-loop-branch',
      name: 'loop-branch',
      schemaVersion: 1,
      nodes: {
        start: node(branchType('flow.start'), 'start'),
        read: node(branchType('test.read'), 'read'),
        cond: node(branchType('flow.if'), 'cond'),
        work: node(branchType('test.work'), 'work'),
        done: node(branchType('test.done'), 'done'),
      },
      connections: {
        sr: { id: 'sr', sourceId: 'start', sourceSlotId: 'out', targetId: 'read', targetSlotId: 'in' },
        rc: { id: 'rc', sourceId: 'read', sourceSlotId: 'out', targetId: 'cond', targetSlotId: 'in' },
        ct: { id: 'ct', sourceId: 'cond', sourceSlotId: 'true', targetId: 'work', targetSlotId: 'in' },
        cf: { id: 'cf', sourceId: 'cond', sourceSlotId: 'false', targetId: 'done', targetSlotId: 'in' },
        wr: { id: 'wr', sourceId: 'work', sourceSlotId: 'out', targetId: 'read', targetSlotId: 'in' },
      },
    })
    const calls: string[] = []
    let conditions = 0
    const result = await runWorkflow(workflow, {
      taskId: 'task-1',
      maxLoopIterations: 4,
      resolveExecutor: (item) => ({
        async execute() {
          calls.push(item.id)
          if (item.typeKey === 'flow.if') {
            conditions += 1
            return { result: conditions <= 2 }
          }
          return {}
        },
      }),
    })
    expect(result.status).toBe('completed')
    expect(calls.filter((id) => id === 'work')).toHaveLength(2)
    expect(calls.filter((id) => id === 'done')).toHaveLength(1)
    expect(calls.filter((id) => id === 'read')).toHaveLength(3)
  })

  it('reports node state changes', async () => {
    const states: NodeRunState[] = []
    const calls: string[] = []
    const result = await runWorkflow(
      makeWorkflow(),
      options(calls, {}, {
        onNodeStateChanged: (state) => states.push(state),
      }),
    )
    expect(result.status).toBe('completed')
    expect(states.map((state) => `${state.nodeId}:${state.status}`)).toEqual([
      'open:running',
      'open:completed',
      'extract:running',
      'extract:completed',
      'write:running',
      'write:completed',
    ])
  })

  it('records node session ids for traceability', async () => {
    const calls: string[] = []
    const result = await runWorkflow(
      makeWorkflow(),
      options(calls, {
        'test.open': {
          async execute({ recordSession }) {
            calls.push('open')
            recordSession?.('session-open')
            return { page: {} }
          },
        },
        'test.extract': {
          async execute({ recordSession }) {
            calls.push('extract')
            recordSession?.('session-extract')
            return { items: [] }
          },
        },
        'test.write': {
          async execute() {
            calls.push('write')
            return { written: 0 }
          },
        },
      }),
    )

    expect(result.status).toBe('completed')
    expect(result.context.nodeSessionIds).toEqual({
      open: 'session-open',
      extract: 'session-extract',
    })
  })

  it('starts from flow.start and skips unreachable nodes', async () => {
    const startType: NodeType = {
      typeKey: 'flow.start',
      title: 'Start',
      description: 'Start',
      version: 1,
      input: { fields: [] },
      output: { fields: [] },
      properties: { fields: [] },
    }
    const start = node(startType, 'start')
    const open = node(openType, 'open')
    setParam(open, 'url', 'https://example.com')
    const stray = node(openType, 'stray')
    setParam(stray, 'url', 'https://example.com/stray')
    const workflow = workflowSchema.parse({
      id: 'start',
      name: 'start',
      schemaVersion: 1,
      nodes: { start, open, stray },
      connections: {
        c1: {
          id: 'c1',
          sourceId: 'start',
          sourceSlotId: 'out',
          targetId: 'open',
          targetSlotId: 'in',
        },
      },
    })
    const calls: string[] = []
    const result = await runWorkflow(workflow, {
      taskId: 'task-1',
      resolveExecutor: (current) => ({
        async execute() {
          calls.push(current.id)
          return {}
        },
      }),
    })
    expect(result.status).toBe('completed')
    expect(calls).toEqual(['start', 'open'])
  })

  it('completes an empty workflow', async () => {
    const workflow = workflowSchema.parse({
      id: 'empty',
      name: 'empty',
      schemaVersion: 1,
      nodes: {},
      connections: {},
    })
    const result = await runWorkflow(workflow, {
      taskId: 'task-1',
      resolveExecutor: () => undefined,
    })
    expect(result.status).toBe('completed')
  })
  it('treats missing first_not_null references as empty candidates', async () => {
    const type: NodeType = {
      typeKey: 'data.first_not_null',
      title: 'First not null',
      description: 'First not null',
      version: 1,
      input: {
        fields: [
          { name: 'values', valueType: 'array', required: true },
        ],
      },
      output: { fields: [{ name: 'value', valueType: 'object' }] },
      properties: { fields: [] },
    }
    const first = node(type, 'first')
    const values = first.input.children.find(
      (child) => child.name === 'values',
    )!
    values.children = [
      {
        id: 'v0',
        name: '0',
        valueType: 'string',
        children: [],
        ref: '#missing/value',
      },
      {
        id: 'v1',
        name: '1',
        valueType: 'string',
        children: [],
        value: 'fallback',
      },
    ]
    const workflow = workflowSchema.parse({
      id: 'wf-first',
      name: '首个非空值',
      schemaVersion: 1,
      nodes: { first },
      connections: {},
    })
    let received: unknown
    const result = await runWorkflow(
      workflow,
      options([], {
        'data.first_not_null': {
          async execute({ input }) {
            received = (input as Record<string, unknown>).values
            return { value: 'fallback' }
          },
        },
      }),
    )
    expect(result.status).toBe('completed')
    expect(received).toEqual([undefined, 'fallback'])
  })

})
