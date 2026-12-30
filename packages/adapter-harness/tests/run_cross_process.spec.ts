import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type NodeType,
  type RunRecord,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService } from '@datamarten/service'
import {
  FileRunRecordStore,
  FileTaskRunStateStore,
} from '@datamarten/storage'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-cross-process-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

class MemoryTaskStore implements TaskDocumentStore {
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

const okType: NodeType = {
  typeKey: 'test.ok',
  title: 'OK',
  description: 'Returns a value.',
  version: 1,
  input: { fields: [{ name: 'value', valueType: 'string' }] },
  output: { fields: [{ name: 'value', valueType: 'string' }] },
  properties: { fields: [] },
}

function registry(): CapabilityRegistry {
  const value = new CapabilityRegistry()
  value.register(okType)
  return value
}

async function waitForStatus(
  service: WorkflowService,
  runId: string,
  statuses: readonly string[],
): Promise<RunRecord> {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const run = await service.getRun(runId)
    if (statuses.includes(run.status)) return run
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`run ${runId} did not reach ${statuses.join('/')}`)
}

describe('cross-process run coordination', () => {
  it('returns running state for duplicate resume and rejects foreign starts', async () => {
    const root = await tempDir()
    const runDir = join(root, 'runs')
    const stateDir = join(root, 'task-run-states')
    const taskStore = new MemoryTaskStore()
    const capabilities = registry()
    const taskId = 'task-cross'
    const setupCalls: string[] = []
    const serviceSetup = new WorkflowService({
      store: taskStore,
      capabilities,
      runs: new FileRunRecordStore(runDir),
      taskRunStates: new FileTaskRunStateStore(stateDir),
      executors: (node) => ({
        async execute() {
          setupCalls.push(node.id)
          if (node.id === 'node-b') throw new Error('boom')
          return { value: 'ok' }
        },
      }),
    })
    const task = await serviceSetup.createTask({
      id: taskId,
      name: 'cross-process',
      workflowName: '主流程',
    })
    const workflowId = task.activeWorkflowId!
    const first = serviceSetup.createNode('test.ok', 'node-a')
    first.name = 'a'
    const second = serviceSetup.createNode('test.ok', 'node-b')
    second.name = 'b'
    second.errorAction = 'pause'
    await serviceSetup.applyWorkflow(taskId, workflowId, 0, [
      { op: 'add_node', node: first },
      { op: 'add_node', node: second },
    ])
    await serviceSetup.startRun(taskId, workflowId, { runId: 'run-cross' })
    await waitForStatus(serviceSetup, 'run-cross', ['paused'])

    let entered!: () => void
    let release!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const resumeCalls: string[] = []
    const serviceResume = new WorkflowService({
      store: taskStore,
      capabilities,
      runs: new FileRunRecordStore(runDir),
      taskRunStates: new FileTaskRunStateStore(stateDir),
      executors: (node) => ({
        async execute() {
          resumeCalls.push(node.id)
          if (node.id === 'node-b') {
            entered()
            await gate
          }
          return { value: 'ok' }
        },
      }),
    })
    const duplicateCalls: string[] = []
    const serviceDuplicate = new WorkflowService({
      store: taskStore,
      capabilities,
      runs: new FileRunRecordStore(runDir),
      taskRunStates: new FileTaskRunStateStore(stateDir),
      executors: (node) => ({
        async execute() {
          duplicateCalls.push(node.id)
          return { value: 'ok' }
        },
      }),
    })

    const pending = serviceResume.resumeRun('run-cross', 'rerunCurrent')
    await enteredPromise

    // Second process observes the persisted running claim instead of
    // executing the resume again.
    const duplicate = await serviceDuplicate.resumeRun(
      'run-cross',
      'rerunCurrent',
    )
    expect(duplicate.status).toBe('running')
    expect(duplicateCalls).toEqual([])

    // A fresh start/reset from another process must not clear/replace the
    // active run.
    await expect(
      serviceDuplicate.startRun(taskId, workflowId, { runId: 'run-other' }),
    ).rejects.toMatchObject({ code: 'workflow-running' })
    await expect(
      serviceDuplicate.startRun(taskId, workflowId, {
        runId: 'run-reset',
        trigger: 'task-card',
      }),
    ).rejects.toMatchObject({ code: 'workflow-running' })
    await expect(
      serviceDuplicate.cancelRun('run-cross'),
    ).rejects.toMatchObject({ code: 'run-active' })

    release()
    const completed = await pending
    expect(completed.status).toBe('completed')
    expect(resumeCalls).toEqual(['node-b'])
    expect(duplicateCalls).toEqual([])

    // Cross-process duplicate node run is rejected while the first node run
    // is in progress.
    let nodeEntered!: () => void
    let nodeRelease!: () => void
    const nodeEnteredPromise = new Promise<void>((resolve) => {
      nodeEntered = resolve
    })
    const nodeGate = new Promise<void>((resolve) => {
      nodeRelease = resolve
    })
    const nodeService = new WorkflowService({
      store: taskStore,
      capabilities,
      runs: new FileRunRecordStore(runDir),
      taskRunStates: new FileTaskRunStateStore(stateDir),
      executors: (node) => ({
        async execute() {
          if (node.id === 'node-a') {
            nodeEntered()
            await nodeGate
          }
          return { value: 'ok' }
        },
      }),
    })
    const pendingNode = nodeService.runNode(taskId, workflowId, 'node-a')
    await nodeEnteredPromise
    await expect(
      serviceDuplicate.runNode(taskId, workflowId, 'node-a'),
    ).rejects.toMatchObject({ code: 'node-running' })
    nodeRelease()
    const nodeRun = await pendingNode
    expect(nodeRun.nodeStates['node-a']?.status).toBe('completed')
  })
  it('enforces one active execution per task across different workflows and processes', async () => {
    const root = await tempDir()
    const runDir = join(root, 'runs')
    const stateDir = join(root, 'task-run-states')
    const taskStore = new MemoryTaskStore()
    const capabilities = registry()
    let release!: () => void
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const serviceA = new WorkflowService({
      store: taskStore,
      capabilities,
      runs: new FileRunRecordStore(runDir),
      taskRunStates: new FileTaskRunStateStore(stateDir),
      executors: (node) => ({
        async execute() {
          if (node.id === 'node-a-slow') {
            entered()
            await gate
          }
          return { value: 'ok' }
        },
      }),
    })
    const task = await serviceA.createTask({
      id: 'task-global',
      name: 'global-state',
      workflowName: '流程A',
    })
    const workflowA = task.activeWorkflowId!
    const nodeA = serviceA.createNode('test.ok', 'node-a-slow')
    nodeA.name = 'a'
    await serviceA.applyWorkflow(task.id, workflowA, 0, [
      { op: 'add_node', node: nodeA },
    ])
    const workflowBRecord = await serviceA.createWorkflow(task.id, {
      name: '流程B',
    })
    const workflowB = workflowBRecord.workflowId
    const nodeB = serviceA.createNode('test.ok', 'node-b')
    nodeB.name = 'b'
    await serviceA.applyWorkflow(task.id, workflowB, 0, [
      { op: 'add_node', node: nodeB },
    ])

    await serviceA.startRun(task.id, workflowA, {
      runId: 'run-workflow-a',
    })
    await enteredPromise

    const serviceB = new WorkflowService({
      store: taskStore,
      capabilities,
      runs: new FileRunRecordStore(runDir),
      taskRunStates: new FileTaskRunStateStore(stateDir),
      executors: () => ({
        async execute() {
          return { value: 'ok' }
        },
      }),
    })
    // Process B sees the same global task running state.
    let taskViewInB = await serviceB.getTask(task.id)
    const deadline = Date.now() + 2000
    while (
      Date.now() < deadline &&
      taskViewInB.lastNode?.status !== 'running'
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      taskViewInB = await serviceB.getTask(task.id)
    }
    expect(taskViewInB.lastRunStatus).toBe('running')
    expect(taskViewInB.lastRunId).toBe('run-workflow-a')
    expect(taskViewInB.lastNode?.status).toBe('running')

    // Process B cannot start another workflow of the same task.
    await expect(
      serviceB.startRun(task.id, workflowB, { runId: 'run-workflow-b' }),
    ).rejects.toMatchObject({ code: 'workflow-running' })
    // Process B cannot run a node of another workflow while the task runs.
    await expect(
      serviceB.runNode(task.id, workflowB, nodeB.id),
    ).rejects.toMatchObject({ code: 'workflow-running' })

    release()
    const completed = await waitForStatus(serviceA, 'run-workflow-a', [
      'completed',
    ])
    expect(completed.status).toBe('completed')
    const taskAfter = await serviceB.getTask(task.id)
    expect(taskAfter.lastRunStatus).toBe('completed')
    expect(taskAfter.lastRunId).toBe('run-workflow-a')

    // Once the task is idle, process B can run workflow B.
    const runB = await serviceB.startRun(task.id, workflowB, {
      runId: 'run-workflow-b',
    })
    const completedB = await waitForStatus(serviceB, runB.runId, ['completed'])
    expect(completedB.status).toBe('completed')
    const finalView = await serviceA.getTask(task.id)
    expect(finalView.lastRunStatus).toBe('completed')
    expect(finalView.lastRunId).toBe('run-workflow-b')
  })

})
