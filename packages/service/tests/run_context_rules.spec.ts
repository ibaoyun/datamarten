import { describe, expect, it } from 'vitest'
import {
  MemoryTaskRunStateStore,
  CapabilityRegistry,
  type NodeType,
  type RunRecord,
  type RunRecordStore,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService, WorkflowServiceError } from '../src/index.ts'

class MemoryStore implements TaskDocumentStore {
  readonly documents = new Map<string, string>()
  async read(taskId: string): Promise<string | undefined> {
    return this.documents.get(taskId)
  }
  async write(taskId: string, content: string): Promise<void> {
    this.documents.set(taskId, content)
  }
  async delete(taskId: string): Promise<boolean> {
    return this.documents.delete(taskId)
  }
  async list(): Promise<string[]> {
    return [...this.documents.keys()].sort()
  }
}

class MemoryRunStore implements RunRecordStore {
  readonly records = new Map<string, RunRecord>()
  async read(runId: string): Promise<RunRecord | undefined> {
    return this.records.get(runId)
  }
  async write(runId: string, record: RunRecord): Promise<void> {
    this.records.set(runId, structuredClone(record))
  }
  async delete(runId: string): Promise<boolean> {
    return this.records.delete(runId)
  }
  async list(): Promise<string[]> {
    return [...this.records.keys()].sort()
  }
}

const okType: NodeType = {
  typeKey: 'test.ok',
  title: 'OK',
  description: 'Returns a value.',
  version: 1,
  input: {
    fields: [{ name: 'value', valueType: 'string' }],
  },
  output: { fields: [{ name: 'value', valueType: 'string' }] },
  properties: { fields: [] },
}

const failType: NodeType = {
  typeKey: 'test.fail',
  title: 'Fail',
  description: 'Always fails.',
  version: 1,
  input: { fields: [] },
  output: { fields: [] },
  properties: { fields: [] },
}

const workflowRunType: NodeType = {
  typeKey: 'workflow.run',
  title: 'Run workflow',
  description: 'Runs another workflow.',
  version: 1,
  input: {
    fields: [
      { name: 'workflow', valueType: 'string' },
      { name: 'variables', valueType: 'object' },
    ],
  },
  output: { fields: [] },
  properties: { fields: [] },
}

function createService(executors?: ConstructorParameters<typeof WorkflowService>[0]['executors']) {
  const registry = new CapabilityRegistry()
  registry.register(okType)
  registry.register(failType)
  registry.register(workflowRunType)
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities: registry,
    idFactory: (() => {
      let sequence = 0
      return () => `id-${++sequence}`
    })(),
    executors:
      executors ??
      ((node) => {
        if (node.typeKey === 'test.fail') {
          return {
            async execute() {
              throw new Error('boom')
            },
          }
        }
        if (node.typeKey === 'test.ok') {
          return {
            async execute({ input }) {
              const value = (input as Record<string, unknown>).value ?? 'ok'
              return { value }
            },
          }
        }
        return undefined
      }),
  })
  return service
}

async function waitForRun(
  service: WorkflowService,
  runId: string,
  statuses: readonly string[] = ['completed', 'failed', 'stopped'],
): Promise<RunRecord> {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const run = await service.getRun(runId)
    if (statuses.includes(run.status)) return run
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`run ${runId} did not reach ${statuses.join('/')}`)
}

async function createWorkflowWithNode(
  service: WorkflowService,
  taskId: string,
  name: string,
  inputValue = 'ok',
): Promise<{ workflowId: string; nodeId: string }> {
  const workflow = await service.createWorkflow(taskId, { name })
  const node = service.createNode('test.ok')
  node.name = `${name} node`
  node.input.children.find((child) => child.name === 'value')!.value =
    inputValue
  await service.applyWorkflow(taskId, workflow.workflowId, 0, [
    { op: 'add_node', node },
  ])
  return { workflowId: workflow.workflowId, nodeId: node.id }
}

describe('run context rules', () => {
  it('resets all task run contexts when run from the task card or CLI', async () => {
    const service = createService()
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const first = await createWorkflowWithNode(service, task.id, '流程A', 'a')
    const second = await createWorkflowWithNode(service, task.id, '流程B', 'b')

    const runA = await service.startRun(task.id, first.workflowId, {
      runId: 'run-a',
    })
    await waitForRun(service, runA.runId)
    const runB = await service.startRun(task.id, second.workflowId, {
      runId: 'run-b',
    })
    await waitForRun(service, runB.runId)
    expect(
      (await service.listRuns({ taskId: task.id })).map((run) => run.runId).sort(),
    ).toEqual(['run-a', 'run-b'])

    const fresh = await service.startRun(task.id, second.workflowId, {
      runId: 'run-b-new',
      trigger: 'task-card',
    })
    await waitForRun(service, fresh.runId)
    expect(fresh.workflowId).toBe(task.activeWorkflowId)
    const runs = await service.listRuns({ taskId: task.id })
    expect(runs.map((run) => run.runId)).toEqual(['run-b-new'])
    await expect(service.getRun('run-a')).rejects.toMatchObject({
      code: 'run-not-found',
    })
    const taskView = await service.getTask(task.id)
    expect(taskView.lastRunId).toBe('run-b-new')
    expect(taskView.lastRunStatus).toBe('completed')
  })

  it('cancels active task runs when a task-card/CLI run starts fresh', async () => {
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    let aborted = false
    let slowNodeId = ''
    const service = createService((node) => {
      if (node.typeKey !== 'test.ok') return undefined
      return {
        async execute({ signal }) {
          if (node.id === slowNodeId && !aborted) {
            entered()
            await new Promise((_, reject) => {
              signal.addEventListener(
                'abort',
                () => {
                  aborted = true
                  reject(new Error('aborted'))
                },
                { once: true },
              )
            })
          }
          return { value: 'ok' }
        },
      }
    })
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const first = await createWorkflowWithNode(service, task.id, '流程A', 'a')
    slowNodeId = first.nodeId
    const second = await createWorkflowWithNode(service, task.id, '流程B', 'b')
    const running = await service.startRun(task.id, first.workflowId, {
      runId: 'run-slow',
    })
    await started
    const fresh = await service.startRun(task.id, second.workflowId, {
      runId: 'run-fresh',
      trigger: 'task-card',
    })
    expect(fresh.runId).toBe('run-fresh')
    expect(fresh.workflowId).toBe(task.activeWorkflowId)
    await waitForRun(service, fresh.runId)
    expect(aborted).toBe(true)
    const runs = await service.listRuns({ taskId: task.id })
    expect(runs.map((run) => run.runId)).toEqual(['run-fresh'])
    await expect(service.getRun(running.runId)).rejects.toMatchObject({
      code: 'run-not-found',
    })
  })

  it('resets only the current workflow context when run from the editor', async () => {
    const service = createService()
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const first = await createWorkflowWithNode(service, task.id, '流程A', 'a')
    const second = await createWorkflowWithNode(service, task.id, '流程B', 'b')

    const runA = await service.startRun(task.id, first.workflowId, {
      runId: 'run-a',
    })
    await waitForRun(service, runA.runId)
    const runB = await service.startRun(task.id, second.workflowId, {
      runId: 'run-b',
    })
    const completedB = await waitForRun(service, runB.runId)

    const fresh = await service.startRun(task.id, first.workflowId, {
      runId: 'run-a-new',
    })
    await waitForRun(service, fresh.runId)

    expect(
      (await service.listRuns({ taskId: task.id, workflowId: first.workflowId })).map(
        (run) => run.runId,
      ),
    ).toEqual(['run-a-new'])
    const persistedB = await service.getRun('run-b')
    expect(persistedB.nodeStates).toEqual(completedB.nodeStates)
    expect(persistedB.lastNode).toEqual(completedB.lastNode)
    await expect(service.getRun('run-a')).rejects.toMatchObject({
      code: 'run-not-found',
    })
  })

  it('clears only the target node state and preserves the rest of the context', async () => {
    const service = createService()
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const workflow = await service.getWorkflow(task.id, workflowId)
    const first = service.createNode('test.ok')
    first.name = '节点A'
    first.input.children.find((child) => child.name === 'value')!.value = 'a'
    const second = service.createNode('test.ok')
    second.name = '节点B'
    second.input.children.find((child) => child.name === 'value')!.value = 'b'
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: first },
      { op: 'add_node', node: second },
    ])

    const workflowRun = await service.startRun(task.id, workflowId, {
      runId: 'run-wf',
    })
    const completed = await waitForRun(service, workflowRun.runId)
    const secondStateBefore = structuredClone(completed.nodeStates[second.id])

    const nodeRun = await service.runNode(task.id, workflowId, first.id)
    expect(nodeRun.runId).toBe('run-wf')
    expect(nodeRun.rootRunId).toBe('run-wf')
    expect(nodeRun.status).toBe('completed')
    expect(nodeRun.nodeStates[second.id]).toEqual(secondStateBefore)
    expect(nodeRun.nodeStates[first.id]?.status).toBe('completed')
    expect(nodeRun.lastNode).toMatchObject({
      workflowId,
      nodeId: first.id,
      nodeName: '节点A',
      status: 'completed',
      path: [workflow.name, '节点A'],
    })
    expect(nodeRun.variables).toEqual(completed.variables)
    expect((await service.listRuns({ taskId: task.id })).length).toBe(1)
  })

  it('rejects a standalone node run while the workflow is actively running', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createService((node) => {
      if (node.typeKey !== 'test.ok') return undefined
      return {
        async execute() {
          await gate
          return { value: 'ok' }
        },
      }
    })
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('test.ok')
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])
    const run = await service.startRun(task.id, workflowId, {
      runId: 'run-active',
    })
    await expect(
      service.runNode(task.id, workflowId, node.id),
    ).rejects.toBeInstanceOf(WorkflowServiceError)
    release()
    await waitForRun(service, run.runId)
  })

  it('rebuilds the target workflow context whenever workflow.run executes', async () => {
    const service = createService()
    const task = await service.createTask({
      id: 'task-1',
      name: 'task',
      workflowName: '主流程',
    })
    const parentWorkflowId = task.activeWorkflowId!
    const target = await createWorkflowWithNode(service, task.id, '目标流程', 'target')

    // Seed an old standalone target context that must be replaced.
    const oldTarget = await service.startRun(task.id, target.workflowId, {
      runId: 'target-old',
    })
    await waitForRun(service, oldTarget.runId)

    const parent = await service.getWorkflow(task.id, parentWorkflowId)
    const runNode = service.createNode('workflow.run')
    runNode.name = '调用目标'
    runNode.input.children.find((child) => child.name === 'workflow')!.value =
      target.workflowId
    await service.applyWorkflow(task.id, parentWorkflowId, parent.revision, [
      { op: 'add_node', node: runNode },
    ])

    const firstParent = await service.startRun(task.id, parentWorkflowId, {
      runId: 'parent-1',
    })
    await waitForRun(service, firstParent.runId)
    await expect(service.getRun('target-old')).rejects.toMatchObject({
      code: 'run-not-found',
    })
    const targetAfterFirst = await service.listRuns({
      taskId: task.id,
      workflowId: target.workflowId,
    })
    expect(targetAfterFirst).toHaveLength(1)
    const firstChildId = targetAfterFirst[0]!.runId
    expect(targetAfterFirst[0]).toMatchObject({
      rootRunId: 'parent-1',
      parentRunId: 'parent-1',
      parentNodeId: runNode.id,
      status: 'completed',
      runKind: 'workflow',
    })
    expect(targetAfterFirst[0]!.lastNode).toMatchObject({
      nodeId: target.nodeId,
      path: ['主流程', '调用目标', '目标流程', '目标流程 node'],
      status: 'completed',
    })

    const secondParent = await service.startRun(task.id, parentWorkflowId, {
      runId: 'parent-2',
    })
    await waitForRun(service, secondParent.runId)
    const targetAfterSecond = await service.listRuns({
      taskId: task.id,
      workflowId: target.workflowId,
    })
    expect(targetAfterSecond).toHaveLength(1)
    expect(targetAfterSecond[0]!.runId).not.toBe(firstChildId)
    expect(targetAfterSecond[0]).toMatchObject({
      parentRunId: 'parent-2',
      status: 'completed',
    })
    await expect(service.getRun(firstChildId)).rejects.toMatchObject({
      code: 'run-not-found',
    })
  })

  it('keeps the last node status on the task card after workflow completion and pause', async () => {
    const service = createService()
    const task = await service.createTask({
      id: 'task-1',
      name: 'task',
      workflowName: '任务流程',
    })
    const workflowId = task.activeWorkflowId!
    const ok = service.createNode('test.ok')
    ok.name = '成功节点'
    ok.input.children.find((child) => child.name === 'value')!.value = 'done'
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: ok },
    ])
    const completed = await service.startRun(task.id, workflowId, {
      runId: 'run-ok',
    })
    await waitForRun(service, completed.runId)
    const completedTask = await service.getTask(task.id)
    expect(completedTask.lastRunStatus).toBe('completed')
    expect(completedTask.lastNode).toMatchObject({
      workflowName: '任务流程',
      nodeId: ok.id,
      nodeName: '成功节点',
      status: 'completed',
      path: ['任务流程', '成功节点'],
    })
    expect(completedTask.lastRunPath).toBe('任务流程 / 成功节点')
    expect(completedTask.lastRunNodeName).toBe('成功节点')

    const failing = await service.createWorkflow(task.id, { name: '失败流程' })
    const failNode = service.createNode('test.fail')
    failNode.name = '失败节点'
    await service.applyWorkflow(task.id, failing.workflowId, 0, [
      { op: 'add_node', node: failNode },
    ])
    const paused = await service.startRun(task.id, failing.workflowId, {
      runId: 'run-fail',
    })
    await waitForRun(service, paused.runId, ['paused'])
    const pausedTask = await service.getTask(task.id)
    expect(pausedTask.lastRunStatus).toBe('paused')
    expect(pausedTask.lastNode).toMatchObject({
      workflowName: '失败流程',
      nodeId: failNode.id,
      nodeName: '失败节点',
      status: 'failed',
      error: 'boom',
      path: ['失败流程', '失败节点'],
    })
  })
  it('resumes a failed paused run from its checkpoint after a service restart', async () => {
    const taskStore = new MemoryStore()
    const runStore = new MemoryRunStore()
    const registry = new CapabilityRegistry()
    registry.register(okType)
    registry.register(failType)
    registry.register(workflowRunType)
    const calls: string[] = []
    const executorsFor = (failSecond: boolean) => (node: { name?: string }) => ({
      async execute() {
        const name = node.name ?? 'node'
        calls.push(name)
        if (failSecond && name === 'fail-node') throw new Error('boom')
        return { value: 'ok' }
      },
    })
    const idFactory = (() => {
      let sequence = 0
      return () => `id-${++sequence}`
    })()
    const service1 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: executorsFor(true),
    })
    const task = await service1.createTask({ id: 'task-restart', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const first = service1.createNode('test.ok', 'node-a')
    first.name = 'ok-node'
    const second = service1.createNode('test.ok', 'node-b')
    second.name = 'fail-node'
    second.errorAction = 'pause'
    await service1.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: first },
      { op: 'add_node', node: second },
    ])

    await service1.startRun(task.id, workflowId, { runId: 'run-restart-fail' })
    const paused = await waitForRun(service1, 'run-restart-fail', ['paused'])
    expect(paused.checkpoint).toMatchObject({
      failedNodeId: 'node-b',
    })
    expect(calls).toEqual(['ok-node', 'fail-node'])

    calls.length = 0
    const service2 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: executorsFor(false),
    })
    const resumed = await service2.resumeRun(
      'run-restart-fail',
      'rerunCurrent',
    )
    expect(resumed.status).toBe('completed')
    expect(calls).toEqual(['fail-node'])
    expect(resumed.nodeStates['node-a']?.status).toBe('completed')
    expect(resumed.nodeStates['node-b']?.status).toBe('completed')
    expect(resumed.checkpoint).toBeUndefined()
  })

  it('resumes a user-paused run from its checkpoint after a service restart', async () => {
    const taskStore = new MemoryStore()
    const runStore = new MemoryRunStore()
    const registry = new CapabilityRegistry()
    registry.register(okType)
    registry.register(failType)
    registry.register(workflowRunType)
    let entered!: () => void
    let release!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls: string[] = []
    const idFactory = (() => {
      let sequence = 0
      return () => `id-${++sequence}`
    })()
    const service1 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: (node) => ({
        async execute() {
          calls.push(node.name ?? node.id)
          if (node.id === 'node-b') {
            entered()
            await gate
          }
          return { value: 'ok' }
        },
      }),
    })
    const task = await service1.createTask({ id: 'task-pause', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const nodes = ['node-a', 'node-b', 'node-c'].map((id, index) => {
      const node = service1.createNode('test.ok', id)
      node.name = `n${index + 1}`
      return node
    })
    await service1.applyWorkflow(
      task.id,
      workflowId,
      0,
      nodes.map((node) => ({ op: 'add_node' as const, node })),
    )

    await service1.startRun(task.id, workflowId, { runId: 'run-restart-user' })
    await enteredPromise
    expect(await service1.pauseRun('run-restart-user')).toBe(true)
    release()
    const paused = await waitForRun(service1, 'run-restart-user', ['paused'])
    expect(paused.pausedNodeId).toBe('node-c')
    expect(paused.checkpoint).toMatchObject({ nextNodeId: 'node-c' })
    expect(calls).toEqual(['n1', 'n2'])

    calls.length = 0
    const service2 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: (node) => ({
        async execute() {
          calls.push(node.name ?? node.id)
          return { value: 'ok' }
        },
      }),
    })
    const resumed = await service2.resumeRun('run-restart-user')
    expect(resumed.status).toBe('completed')
    expect(calls).toEqual(['n3'])
    expect(resumed.nodeStates['node-a']?.status).toBe('completed')
    expect(resumed.nodeStates['node-b']?.status).toBe('completed')
    expect(resumed.nodeStates['node-c']?.status).toBe('completed')
    expect(resumed.checkpoint).toBeUndefined()
  })

  it('resumes a paused nested workflow from its checkpoint after a service restart', async () => {
    const taskStore = new MemoryStore()
    const runStore = new MemoryRunStore()
    const registry = new CapabilityRegistry()
    registry.register(okType)
    registry.register(failType)
    registry.register(workflowRunType)
    const calls: string[] = []
    const idFactory = (() => {
      let sequence = 0
      return () => `id-${++sequence}`
    })()
    const executorsFor = (failSecond: boolean) => (node: { name?: string; id: string }) => ({
      async execute() {
        const name = node.name ?? node.id
        calls.push(name)
        if (failSecond && name === 'target-b') throw new Error('boom')
        return { value: 'ok' }
      },
    })
    const service1 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: executorsFor(true),
    })
    const task = await service1.createTask({
      id: 'task-nested-restart',
      name: '任务',
      workflowName: '主流程',
    })
    const parentWorkflowId = task.activeWorkflowId!
    const target = await service1.createWorkflow(task.id, {
      name: '目标流程',
    })
    const targetA = service1.createNode('test.ok', 'target-a')
    targetA.name = 'target-a'
    const targetB = service1.createNode('test.ok', 'target-b')
    targetB.name = 'target-b'
    targetB.errorAction = 'pause'
    await service1.applyWorkflow(task.id, target.workflowId, 0, [
      { op: 'add_node', node: targetA },
      { op: 'add_node', node: targetB },
    ])
    const parent = await service1.getWorkflow(task.id, parentWorkflowId)
    const runNode = service1.createNode('workflow.run', 'call-target')
    runNode.name = '调用目标'
    runNode.errorAction = 'pause'
    runNode.resumeAction = 'rerunCurrent'
    runNode.input.children.find((child) => child.name === 'workflow')!.value =
      target.workflowId
    await service1.applyWorkflow(task.id, parentWorkflowId, parent.revision, [
      { op: 'add_node', node: runNode },
    ])

    await service1.startRun(task.id, parentWorkflowId, {
      runId: 'run-nested-restart',
    })
    const pausedParent = await waitForRun(service1, 'run-nested-restart', [
      'paused',
    ])
    expect(pausedParent.checkpoint).toMatchObject({
      failedNodeId: runNode.id,
    })
    const targetBefore = await service1.listRuns({
      taskId: task.id,
      workflowId: target.workflowId,
    })
    expect(targetBefore).toHaveLength(1)
    expect(targetBefore[0]).toMatchObject({
      status: 'paused',
      parentRunId: 'run-nested-restart',
      parentNodeId: runNode.id,
      checkpoint: { failedNodeId: 'target-b' },
    })
    expect(calls).toEqual(['target-a', 'target-b'])

    calls.length = 0
    const service2 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: executorsFor(false),
    })
    const resumed = await service2.resumeRun(
      'run-nested-restart',
      'rerunCurrent',
    )
    expect(resumed.status).toBe('completed')
    expect(calls).toEqual(['target-b'])
    const targetAfter = await service2.listRuns({
      taskId: task.id,
      workflowId: target.workflowId,
    })
    expect(targetAfter).toHaveLength(1)
    expect(targetAfter[0]).toMatchObject({
      runId: targetBefore[0]!.runId,
      status: 'completed',
    })
    expect(targetAfter[0]!.nodeStates['target-a']?.status).toBe('completed')
    expect(targetAfter[0]!.nodeStates['target-b']?.status).toBe('completed')
    expect(targetAfter[0]!.checkpoint).toBeUndefined()
  })

  it('guards concurrent resume and allows cancelling a resumed run', async () => {
    const taskStore = new MemoryStore()
    const runStore = new MemoryRunStore()
    const registry = new CapabilityRegistry()
    registry.register(okType)
    registry.register(failType)
    registry.register(workflowRunType)
    const idFactory = (() => {
      let sequence = 0
      return () => `id-${++sequence}`
    })()
    const service1 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: (node) => ({
        async execute() {
          if (node.id === 'node-b') throw new Error('boom')
          return { value: 'ok' }
        },
      }),
    })
    const task = await service1.createTask({ id: 'task-concurrent', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const first = service1.createNode('test.ok', 'node-a')
    first.name = 'a'
    const second = service1.createNode('test.ok', 'node-b')
    second.name = 'b'
    second.errorAction = 'pause'
    await service1.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: first },
      { op: 'add_node', node: second },
    ])
    await service1.startRun(task.id, workflowId, {
      runId: 'run-concurrent-resume',
    })
    await waitForRun(service1, 'run-concurrent-resume', ['paused'])

    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const service2 = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      idFactory,
      executors: (node) => ({
        async execute({ signal }) {
          if (node.id !== 'node-b') return { value: 'ok' }
          entered()
          await new Promise((_, reject) => {
            if (signal.aborted) {
              reject(new Error('aborted'))
              return
            }
            signal.addEventListener('abort', () => reject(new Error('aborted')), {
              once: true,
            })
          })
          return { value: 'ok' }
        },
      }),
    })
    const pending = service2.resumeRun('run-concurrent-resume', 'rerunCurrent')
    await enteredPromise
    const duplicate = await service2.resumeRun(
      'run-concurrent-resume',
      'rerunCurrent',
    )
    expect(duplicate.status).toBe('running')
    expect(await service2.cancelRun('run-concurrent-resume')).toBe(true)
    const stopped = await pending
    expect(stopped.status).toBe('stopped')
    expect(stopped.error).toBe('cancelled')
    expect(stopped.checkpoint).toBeUndefined()
  })

  it('repairs stale node-running state and allows the visible run button to start', async () => {
    const taskStore = new MemoryStore()
    const runStore = new MemoryRunStore()
    const taskStateStore = new MemoryTaskRunStateStore()
    const registry = new CapabilityRegistry()
    registry.register(okType)
    registry.register(failType)
    registry.register(workflowRunType)
    const idFactory = (() => {
      let sequence = 0
      return () => `id-${++sequence}`
    })()
    const service = new WorkflowService({
      store: taskStore,
      capabilities: registry,
      runs: runStore,
      taskRunStates: taskStateStore,
      idFactory,
      executors: (node) => ({
        async execute() {
          return { value: node.id }
        },
      }),
    })
    const task = await service.createTask({
      id: 'task-stale',
      name: 'stale',
      workflowName: '主流程',
    })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('test.ok', 'node-stale')
    node.name = '节点'
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])
    await service.startRun(task.id, workflowId, { runId: 'run-stale' })
    await waitForRun(service, 'run-stale', ['completed'])

    const staleAt = new Date().toISOString()
    const record = (await runStore.read('run-stale'))!
    record.status = 'completed'
    record.nodeStates[node.id] = {
      nodeId: node.id,
      status: 'running',
      startedAt: staleAt,
    }
    record.lastNode = {
      workflowId,
      workflowName: '主流程',
      nodeId: node.id,
      nodeName: '节点',
      path: ['主流程', '节点'],
      status: 'running',
      startedAt: staleAt,
      updatedAt: staleAt,
    }
    await runStore.write('run-stale', record)

    const state = (await taskStateStore.read(task.id))!
    state.execution = {
      executionId: 'node-dead',
      rootRunId: 'run-stale',
      workflowId,
      kind: 'node',
      nodeId: node.id,
      ownerId: 'dead-process',
      startedAt: staleAt,
      leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }
    state.contexts = {
      [workflowId]: {
        workflowId,
        runId: 'run-stale',
        status: 'completed',
        lastNode: record.lastNode,
        updatedAt: staleAt,
      },
    }
    state.lastNode = record.lastNode
    state.status = 'completed'
    await taskStateStore.write(task.id, state)

    const view = await service.getTask(task.id)
    expect(view.lastRunStatus).toBe('completed')
    expect(view.lastNode).toMatchObject({
      status: 'failed',
      error: 'interrupted',
    })

    const started = await service.startRun(task.id, workflowId, {
      runId: 'run-after-stale',
      trigger: 'task-card',
    })
    const completed = await waitForRun(service, started.runId, ['completed'])
    expect(completed.status).toBe('completed')
  })

})
