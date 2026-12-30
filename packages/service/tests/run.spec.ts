import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type NodeExecutor,
  type NodeType,
  type RunRecord,
  type RunRecordStore,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService, WorkflowServiceError } from '../src/index.ts'

class MemoryStore implements TaskDocumentStore {
  private readonly documents = new Map<string, string>()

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
  output: { fields: [{ name: 'result', valueType: 'object' }] },
  properties: { fields: [] },
}

const registry = new CapabilityRegistry()
registry.register(okType)

const failType: NodeType = {
  typeKey: 'test.fail',
  title: 'Fail',
  description: 'Always throws.',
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
  input: { fields: [{ name: 'workflow', valueType: 'string' }] },
  output: { fields: [] },
  properties: { fields: [] },
}
registry.register(failType)
registry.register(workflowRunType)

async function setup(executor?: NodeExecutor, pwProfilesDir?: string) {
  const store = new MemoryStore()
  let sequence = 0
  const service = new WorkflowService({
    store,
    capabilities: registry,
    idFactory: () => `id-${++sequence}`,
    ...(pwProfilesDir !== undefined ? { pwProfilesDir } : {}),
    executors: (node) =>
      node.typeKey === 'test.ok'
        ? (executor ?? {
            async execute({ input }) {
              return {
                result: (input as Record<string, unknown>).value ?? 'ok',
              }
            },
          })
        : undefined,
  })
  const task = await service.createTask({ id: 'task-1', name: '任务' })
  const workflowId = task.activeWorkflowId!
  const node = service.createNode('test.ok')
  node.input.children[0]!.value = 'hello'
  await service.applyWorkflow('task-1', workflowId, 0, [
    { op: 'add_node', node },
  ])
  return { service, taskId: 'task-1', workflowId }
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

describe('WorkflowService runs', () => {
  it('starts a run, persists the result and exposes it', async () => {
    const { service, taskId, workflowId } = await setup()
    const workflow = await service.getWorkflow(taskId, workflowId)
    const nodeId = workflow.nodes[0]!.id
    const started = await service.startRun(taskId, workflowId, {
      runId: 'run-1',
      variables: { source: 'test' },
    })
    expect(started.status).toBe('running')
    expect(started.nodeStates[nodeId]?.status).toBe('pending')

    const final = await waitForStatus(service, 'run-1', [
      'completed',
      'failed',
      'stopped',
    ])
    expect(final.status).toBe('completed')
    expect(final.variables).toMatchObject({ source: 'test' })
    expect(final.nodeStates[nodeId]?.status).toBe('completed')
    expect(final.nodeStates[nodeId]?.output).toEqual({
      result: 'hello',
    })

    const runs = await service.listRuns({ taskId, workflowId })
    expect(runs.map((run) => run.runId)).toEqual(['run-1'])

    const view = await service.getTask(taskId)
    expect(view).toMatchObject({
      runCount: 1,
      lastRunStatus: 'completed',
    })
  })

  it('keeps runtime variable writes local to a run', async () => {
    const { service, taskId, workflowId } = await setup({
      async execute({ runContext }) {
        runContext.variables['count'] = 42
        runContext.variables['created'] = 'hello'
        return { result: 42 }
      },
    })
    await service.setTaskVariables(taskId, [
      { name: 'count', valueType: 'integer', value: 1 },
    ])
    const workflow = await service.getWorkflow(taskId, workflowId)
    const nodeRun = await service.runNode(
      taskId,
      workflowId,
      workflow.nodes[0]!.id,
    )
    expect(nodeRun.variables['count']).toBe(42)
    expect(nodeRun.variables['created']).toBe('hello')
    const afterNodeTask = await service.getTask(taskId)
    expect(
      afterNodeTask.inputParams?.find((item) => item.name === 'count')?.value,
    ).toBe(1)
    expect(
      afterNodeTask.inputParams?.some((item) => item.name === 'created'),
    ).toBe(false)

    await service.setTaskInputParams(taskId, [
      {
        id: 'task/input/count',
        name: 'count',
        valueType: 'integer',
        defaultValue: 5,
        children: [],
      },
      {
        id: 'task/input/other',
        name: 'other',
        valueType: 'string',
        defaultValue: 'keep',
        children: [],
      },
    ])
    const run = await service.startRun(taskId, workflowId, {
      runId: 'run-var',
    })
    expect(run.variables['count']).toBe(5)
    await waitForStatus(service, 'run-var', ['completed', 'failed', 'stopped'])
    const finalRun = await service.getRun('run-var')
    expect(finalRun.variables['count']).toBe(42)
    expect(finalRun.variables['other']).toBe('keep')
    expect(finalRun.variables['created']).toBe('hello')
    const afterTask = await service.getTask(taskId)
    expect(
      afterTask.inputParams?.find((item) => item.name === 'count')
        ?.defaultValue,
    ).toBe(5)
    expect(
      afterTask.inputParams?.some((item) => item.name === 'created'),
    ).toBe(false)
  })

  it('deletes a finished run record', async () => {
    const { service, taskId, workflowId } = await setup()
    await service.startRun(taskId, workflowId, { runId: 'run-delete' })
    await waitForStatus(service, 'run-delete', [
      'completed',
      'failed',
      'stopped',
    ])
    expect(await service.deleteRun('run-delete')).toBe(true)
    await expect(service.getRun('run-delete')).rejects.toMatchObject({
      code: 'run-not-found',
    })
    expect(await service.listRuns({ taskId, workflowId })).toEqual([])
  })

  it('keeps only the latest finished run for a workflow', async () => {
    const { service, taskId, workflowId } = await setup()
    await service.startRun(taskId, workflowId, { runId: 'run-clear-1' })
    await waitForStatus(service, 'run-clear-1', ['completed', 'failed'])
    await service.startRun(taskId, workflowId, { runId: 'run-clear-2' })
    await waitForStatus(service, 'run-clear-2', ['completed', 'failed'])
    const runs = await service.listRuns({ taskId, workflowId })
    expect(runs.map((run) => run.runId)).toEqual(['run-clear-2'])
    expect(
      await service.deleteRuns({ taskId, workflowId }),
    ).toBe(1)
    expect(await service.listRuns({ taskId, workflowId })).toEqual([])
  })

  it('persists node state while the run is still active', async () => {
    let release!: () => void
    let entered!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const { service, taskId, workflowId } = await setup({
      async execute({ input }) {
        entered()
        await gate
        return { result: (input as Record<string, unknown>).value ?? 'ok' }
      },
    })
    const workflow = await service.getWorkflow(taskId, workflowId)
    const nodeId = workflow.nodes[0]!.id
    await service.startRun(taskId, workflowId, { runId: 'run-live' })
    await started

    const deadline = Date.now() + 2000
    let live = await service.getRun('run-live')
    while (
      Date.now() < deadline &&
      live.nodeStates[nodeId]?.status === 'pending'
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      live = await service.getRun('run-live')
    }
    expect(live.status).toBe('running')
    expect(live.nodeStates[nodeId]?.status).toBe('running')
    const taskView = await service.getTask(taskId)
    expect(taskView.lastRunStatus).toBe('running')
    expect(taskView.lastRunNodeId).toBe(nodeId)
    expect(taskView.lastRunNodeName).toBeTruthy()

    release()
    const final = await waitForStatus(service, 'run-live', [
      'completed',
      'failed',
      'stopped',
    ])
    expect(final.nodeStates[nodeId]?.status).toBe('completed')
  })

  it('persists nested workflow runs for the target workflow', async () => {
    const { service, taskId, workflowId } = await setup()
    const target = await service.createWorkflow(taskId, {
      id: 'wf-target',
      name: '目标流程',
    })
    const nestedNode = service.createNode('test.ok')
    nestedNode.input.children[0]!.value = 'nested'
    await service.applyWorkflow(taskId, target.workflowId, 0, [
      { op: 'add_node', node: nestedNode },
    ])

    const parent = await service.getWorkflow(taskId, workflowId)
    const runNode = service.createNode('workflow.run')
    runNode.input.children.find((param) => param.name === 'workflow')!.value =
      target.workflowId
    await service.applyWorkflow(taskId, workflowId, parent.revision, [
      { op: 'add_node', node: runNode },
    ])

    const nestedEvents: Array<Record<string, unknown>> = []
    service.events.subscribe(0, (event) => {
      if (event.type === 'run.node.changed' && event.payload != null) {
        const payload = event.payload as Record<string, unknown>
        if (payload['parentRunId'] != null) nestedEvents.push(payload)
      }
    })
    await service.startRun(taskId, workflowId, { runId: 'run-parent' })
    const parentRun = await waitForStatus(service, 'run-parent', [
      'completed',
      'failed',
      'stopped',
    ])
    expect(parentRun.status).toBe('completed')

    const targetRuns = await service.listRuns({
      taskId,
      workflowId: target.workflowId,
    })
    expect(targetRuns).toHaveLength(1)
    expect(targetRuns[0]).toMatchObject({
      status: 'completed',
      parentRunId: 'run-parent',
      parentNodeId: runNode.id,
      runKind: 'workflow',
    })
    expect(
      targetRuns[0]!.nodeStates[nestedNode.id]?.status,
    ).toBe('completed')
    const rootRuns = await service.listRuns({ taskId, rootOnly: true })
    expect(rootRuns.map((run) => run.runId)).toEqual(['run-parent'])
    const nestedRunning = nestedEvents.find(
      (event) => event['status'] === 'running',
    )
    expect(nestedRunning).toMatchObject({
      parentRunId: 'run-parent',
      parentNodeId: runNode.id,
      nodeId: nestedNode.id,
      workflowName: '目标流程',
    })
    expect(nestedRunning?.['path']).toEqual(
      expect.arrayContaining(['目标流程']),
    )
  })

  it('keeps the final failed child state when nested writes overlap', async () => {
    class DelayedRunStore implements RunRecordStore {
      readonly records = new Map<string, RunRecord>()

      async read(runId: string): Promise<RunRecord | undefined> {
        return this.records.get(runId)
      }

      async write(runId: string, record: RunRecord): Promise<void> {
        if (
          Object.values(record.nodeStates).some(
            (state) => state.status === 'running',
          )
        ) {
          await new Promise((resolve) => setTimeout(resolve, 30))
        }
        this.records.set(runId, record)
      }

      async delete(runId: string): Promise<boolean> {
        return this.records.delete(runId)
      }

      async list(): Promise<string[]> {
        return [...this.records.keys()].sort()
      }
    }

    const runs = new DelayedRunStore()
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
      runs,
      executors: (node) => {
        if (node.typeKey === 'test.fail') {
          return {
            async execute() {
              throw new Error('boom')
            },
          }
        }
        return undefined
      },
    })
    const task = await service.createTask({ id: 'task-fail', name: '失败嵌套' })
    const parentWorkflowId = task.activeWorkflowId!
    const target = await service.createWorkflow(task.id, {
      id: 'wf-fail-target',
      name: '失败目标流程',
    })
    const failingNode = service.createNode('test.fail')
    await service.applyWorkflow(task.id, target.workflowId, 0, [
      { op: 'add_node', node: failingNode },
    ])
    const parent = await service.getWorkflow(task.id, parentWorkflowId)
    const runNode = service.createNode('workflow.run')
    runNode.input.children.find((child) => child.name === 'workflow')!.value =
      target.workflowId
    await service.applyWorkflow(task.id, parentWorkflowId, parent.revision, [
      { op: 'add_node', node: runNode },
    ])

    await service.startRun(task.id, parentWorkflowId, {
      runId: 'run-nested-fail',
    })
    await waitForStatus(service, 'run-nested-fail', [
      'paused',
      'failed',
      'completed',
      'stopped',
    ])
    // Give any stale asynchronous write time to land before asserting.
    await new Promise((resolve) => setTimeout(resolve, 80))

    const childRuns = await service.listRuns({
      taskId: task.id,
      workflowId: target.workflowId,
    })
    expect(childRuns).toHaveLength(1)
    expect(childRuns[0]).toMatchObject({
      status: 'paused',
      parentRunId: 'run-nested-fail',
      parentNodeId: runNode.id,
      failedNodeId: failingNode.id,
      error: 'boom',
    })
    expect(childRuns[0]!.nodeStates[failingNode.id]?.status).toBe('failed')
    expect(childRuns[0]!.nodeStates[failingNode.id]?.error).toBe('boom')
  })

  it('publishes run lifecycle and node events', async () => {
    const { service, taskId, workflowId } = await setup()
    const events: Array<{ type: string; payload: Record<string, unknown> }> = []
    service.events.subscribe(0, (event) => {
      if (event.type.startsWith('run.')) {
        events.push({
          type: event.type,
          payload: event.payload as Record<string, unknown>,
        })
      }
    })
    const workflow = await service.getWorkflow(taskId, workflowId)
    const nodeId = workflow.nodes[0]!.id
    await service.startRun(taskId, workflowId, { runId: 'run-events' })
    const final = await waitForStatus(service, 'run-events', [
      'completed',
      'failed',
      'stopped',
    ])
    expect(final.status).toBe('completed')
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        'run.started',
        'run.node.changed',
        'run.finished',
      ]),
    )
    const running = events.find(
      (event) =>
        event.type === 'run.node.changed' &&
        event.payload['status'] === 'running',
    )
    expect(running?.payload).toMatchObject({
      runId: 'run-events',
      nodeId,
      status: 'running',
    })
  })

  it('duplicates a task with fresh workflow ids', async () => {
    const { service, taskId, workflowId } = await setup()
    const original = await service.getWorkflow(taskId, workflowId)
    const copy = await service.duplicateTask(taskId, {
      id: 'copy-1',
      name: '任务副本',
    })

    expect(copy.id).toBe('copy-1')
    expect(copy.name).toBe('任务副本')
    expect(copy.workflows).toHaveLength(1)
    expect(copy.workflows[0]?.id).not.toBe(workflowId)
    expect(copy.activeWorkflowId).toBe(copy.workflows[0]?.id)
    const copied = await service.getWorkflow(
      'copy-1',
      copy.workflows[0]!.id,
    )
    expect(copied.revision).toBe(0)
    expect(copied.nodes.map((node) => node.typeKey)).toEqual(
      original.nodes.map((node) => node.typeKey),
    )
  })

  it('records executor failures', async () => {
    const { service, taskId, workflowId } = await setup({
      async execute() {
        throw new Error('executor boom')
      },
    })
    await service.startRun(taskId, workflowId, { runId: 'run-2' })
    const final = await waitForStatus(service, 'run-2', [
      'completed',
      'paused',
      'failed',
      'stopped',
    ])
    expect(final.status).toBe('paused')
    expect(final.error).toBe('executor boom')
  })

  it('cancels an active run', async () => {
    const { service, taskId, workflowId } = await setup({
      async execute({ signal }) {
        await new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          })
        })
      },
    })
    await service.startRun(taskId, workflowId, { runId: 'run-3' })
    expect(await service.cancelRun('run-3')).toBe(true)
    const final = await waitForStatus(service, 'run-3', ['stopped'])
    expect(final.status).toBe('stopped')
    expect(await service.cancelRun('run-3')).toBe(false)
  })

  it('rejects a second active run for the same workflow', async () => {
    const { service, taskId, workflowId } = await setup({
      async execute({ signal }) {
        await new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          })
        })
      },
    })
    await service.startRun(taskId, workflowId, { runId: 'run-4' })
    await expect(
      service.startRun(taskId, workflowId, { runId: 'run-5' }),
    ).rejects.toMatchObject({ code: 'workflow-running' })
    await service.cancelRun('run-4')
    await waitForStatus(service, 'run-4', ['stopped'])
  })

  it('requires configured executors', async () => {
    const store = new MemoryStore()
    const service = new WorkflowService({
      store,
      capabilities: registry,
    })
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    await expect(
      service.startRun('task-1', task.activeWorkflowId!),
    ).rejects.toBeInstanceOf(WorkflowServiceError)
  })

  it('reports missing runs', async () => {
    const { service } = await setup()
    await expect(service.getRun('missing')).rejects.toMatchObject({
      code: 'run-not-found',
    })
    await expect(service.pauseRun('missing')).rejects.toMatchObject({
      code: 'run-not-found',
    })
    await expect(service.resumeRun('missing')).rejects.toMatchObject({
      code: 'run-not-found',
    })
  })

  it('pauses at the next node boundary and resumes', async () => {
    let release!: () => void
    let markEntered!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve
    })

    let calls = 0
    const { service, taskId, workflowId } = await setup({
      async execute() {
        calls += 1
        if (calls === 1) {
          markEntered()
          await gate
        }
        return { result: 'ok' }
      },
    })
    const second = service.createNode('test.ok')
    await service.applyWorkflow(taskId, workflowId, 1, [
      { op: 'add_node', node: second },
    ])

    await service.startRun(taskId, workflowId, { runId: 'run-6' })
    await entered
    expect(await service.pauseRun('run-6')).toBe(true)
    release()

    const paused = await waitForStatus(service, 'run-6', ['paused'])
    expect(paused.status).toBe('paused')

    const resumed = await service.resumeRun('run-6')
    expect(resumed.status).toBe('completed')
    expect(
      Object.values(resumed.nodeStates).every(
        (state) => state.status === 'completed',
      ),
    ).toBe(true)
  })

  it('pauses on a failed node and resumes with rerunCurrent', async () => {
    let attempts = 0
    const { service, taskId, workflowId } = await setup({
      async execute() {
        attempts += 1
        if (attempts === 1) throw new Error('transient')
        return { result: 'recovered' }
      },
    })

    await service.startRun(taskId, workflowId, { runId: 'run-7' })
    const paused = await waitForStatus(service, 'run-7', ['paused'])
    expect(paused.status).toBe('paused')
    expect(paused.error).toBe('transient')
    expect(typeof paused.failedNodeId).toBe('string')

    const resumed = await service.resumeRun('run-7')
    expect(resumed.status).toBe('completed')
    expect(resumed.failedNodeId).toBeUndefined()
    expect(Object.values(resumed.nodeStates)[0]?.status).toBe('completed')
    expect(Object.values(resumed.nodeStates)[0]?.output).toEqual({
      result: 'recovered',
    })
  })

  it('cancels a paused run', async () => {
    const { service, taskId, workflowId } = await setup({
      async execute() {
        throw new Error('boom')
      },
    })

    await service.startRun(taskId, workflowId, { runId: 'run-8' })
    await waitForStatus(service, 'run-8', ['paused'])
    expect(await service.cancelRun('run-8')).toBe(true)
    const stopped = await service.getRun('run-8')
    expect(stopped.status).toBe('stopped')
    expect(stopped.error).toBe('cancelled')
  })

  it('enables isolated browser by default', async () => {
    const { service, taskId, workflowId } = await setup()
    await service.startRun(taskId, workflowId, { runId: 'run-pw-default' })
    const final = await waitForStatus(service, 'run-pw-default', ['completed'])
    expect(final.variables.__pw_isolated_browser).toBe(true)
    expect(String(final.variables.__pw_user_data_dir)).toMatch(
      /pwprofiles[\\/]task-1$/,
    )
  })

  it('uses the configured unified-root Playwright profiles directory', async () => {
    const { service, taskId, workflowId } = await setup(
      undefined,
      '/custom/datamarten/pwprofiles',
    )
    await service.startRun(taskId, workflowId, { runId: 'run-pw-root' })
    const final = await waitForStatus(service, 'run-pw-root', ['completed'])
    expect(String(final.variables.__pw_user_data_dir)).toMatch(
      /custom[\\/]datamarten[\\/]pwprofiles[\\/]task-1$/,
    )
  })

  it('injects task-wide Playwright settings into every run', async () => {
    const { service, taskId, workflowId } = await setup()
    const updated = await service.updateBrowserSettings(taskId, {
      showBrowserWindow: false,
      isolatedBrowser: true,
    })
    expect(updated.browserSettings).toEqual({
      showBrowserWindow: false,
      isolatedBrowser: true,
    })
    await service.startRun(taskId, workflowId, { runId: 'run-pw' })
    const final = await waitForStatus(service, 'run-pw', ['completed'])
    expect(final.variables.__pw_show_browser_window).toBe(false)
    expect(final.variables.__pw_isolated_browser).toBe(true)
    expect(String(final.variables.__pw_user_data_dir)).toMatch(
      /pwprofiles[\\/]task-1$/,
    )
  })

  it('applies global browser settings over task settings', async () => {
    const { service, taskId, workflowId } = await setup()
    expect(await service.getGlobalTaskSettings()).toEqual({
      browserOverrideEnabled: false,
      showBrowserWindow: false,
      isolatedBrowser: true,
    })
    await service.updateBrowserSettings(taskId, {
      showBrowserWindow: true,
      isolatedBrowser: false,
    })
    const settings = await service.updateGlobalTaskSettings({
      browserOverrideEnabled: true,
      showBrowserWindow: false,
      isolatedBrowser: true,
    })
    expect(settings).toEqual({
      browserOverrideEnabled: true,
      showBrowserWindow: false,
      isolatedBrowser: true,
    })
    expect(await service.getGlobalTaskSettings()).toEqual(settings)
    await service.startRun(taskId, workflowId, { runId: 'run-global-pw' })
    const final = await waitForStatus(service, 'run-global-pw', ['completed'])
    expect(final.variables.__pw_show_browser_window).toBe(false)
    expect(final.variables.__pw_isolated_browser).toBe(true)

    // A cached node-run context must not preserve the old browser switches.
    await service.updateGlobalTaskSettings({ showBrowserWindow: true })
    const workflow = await service.getWorkflow(taskId, workflowId)
    const nodeRun = await service.runNode(
      taskId,
      workflowId,
      workflow.nodes[0]!.id,
    )
    expect(nodeRun.variables.__pw_show_browser_window).toBe(true)
  })

  it('persists the running state of a slow single-node run', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { service, taskId, workflowId } = await setup({
      async execute() {
        await gate
        return { result: 'slow' }
      },
    })
    const workflow = await service.getWorkflow(taskId, workflowId)
    const nodeId = workflow.nodes[0]!.id
    const pending = service.runNode(taskId, workflowId, nodeId)
    let running: RunRecord | undefined
    const deadline = Date.now() + 1000
    while (Date.now() < deadline) {
      const runs = await service.listRuns({ taskId, workflowId })
      running = runs[0]
      if (running?.status === 'running') break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(running).toMatchObject({ runKind: 'node', status: 'running' })
    expect(running?.nodeStates[nodeId]?.status).toBe('running')
    await expect(
      service.runNode(taskId, workflowId, nodeId),
    ).rejects.toMatchObject({ code: 'node-running' })
    release()
    const result = await pending
    expect(result.status).toBe('completed')
    expect(result.nodeStates[nodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'slow' },
    })
  })

  it('runs one node independently without changing revision', async () => {
    const { service, taskId, workflowId } = await setup()
    const before = await service.getWorkflow(taskId, workflowId)
    const nodeId = before.nodes[0]!.id
    const run = await service.runNode(taskId, workflowId, nodeId)
    expect(run.status).toBe('completed')
    expect(run.nodeStates[nodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'hello' },
    })
    const after = await service.getWorkflow(taskId, workflowId)
    expect(after.revision).toBe(before.revision)
    expect(await service.getRun(run.runId)).toMatchObject({
      runId: run.runId,
      runKind: 'node',
      status: 'completed',
    })

    const again = await service.runNode(taskId, workflowId, nodeId)
    expect(again.runId).toBe(run.runId)
    expect(Object.keys(again.nodeStates)).toEqual([nodeId])
    expect(again.nodeStates[nodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'hello' },
    })
  })

  it('preserves other node states across independent node runs', async () => {
    const { service, taskId, workflowId } = await setup()
    const first = await service.getWorkflow(taskId, workflowId)
    const firstNodeId = first.nodes[0]!.id
    const secondNode = service.createNode('test.ok')
    secondNode.input.children[0]!.value = 'world'
    await service.applyWorkflow(taskId, workflowId, first.revision, [
      { op: 'add_node', node: secondNode },
    ])

    const runFirst = await service.runNode(taskId, workflowId, firstNodeId)
    expect(runFirst.nodeStates[firstNodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'hello' },
    })

    const runSecond = await service.runNode(
      taskId,
      workflowId,
      secondNode.id,
    )
    expect(runSecond.runId).toBe(runFirst.runId)
    expect(runSecond.nodeStates[firstNodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'hello' },
    })
    expect(runSecond.nodeStates[secondNode.id]).toMatchObject({
      status: 'completed',
      output: { result: 'world' },
    })
  })

  it('runs a node independently while the workflow run is paused', async () => {
    const { service, taskId, workflowId } = await setup()
    const failNode = service.createNode('test.fail')
    await service.applyWorkflow(taskId, workflowId, 1, [
      { op: 'add_node', node: failNode },
    ])
    await service.startRun(taskId, workflowId, { runId: 'run-paused-node' })
    const paused = await waitForStatus(service, 'run-paused-node', ['paused'])
    expect(paused.pausedNodeId).toBe(failNode.id)
    const okNodeId = Object.keys(paused.nodeStates).find(
      (id) => id !== failNode.id,
    )!
    await service.applyWorkflow(taskId, workflowId, 2, [
      {
        op: 'set_param_value',
        nodeId: okNodeId,
        path: 'input/value',
        value: 'updated',
      },
    ])

    const nodeRun = await service.runNode(taskId, workflowId, okNodeId)
    expect(nodeRun.runId).toBe(paused.runId)
    expect(nodeRun.status).toBe('paused')
    expect(nodeRun.pausedNodeId).toBe(failNode.id)
    expect(nodeRun.nodeStates[okNodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'updated' },
    })
    const persisted = await service.getRun(paused.runId)
    expect(persisted.status).toBe('paused')
    expect(persisted.pausedNodeId).toBe(failNode.id)
    expect(persisted.nodeStates[okNodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'updated' },
    })
  })

  it('restores fixed output fields removed from a node', async () => {
    const { service, taskId, workflowId } = await setup()
    const workflow = await service.getWorkflow(taskId, workflowId)
    const nodeId = workflow.nodes[0]!.id
    await service.applyWorkflow(taskId, workflowId, workflow.revision, [
      {
        op: 'set_param_children',
        nodeId,
        path: 'output',
        children: [],
      },
    ])
    const after = await service.getWorkflow(taskId, workflowId)
    expect(
      after.nodes.find((node) => node.id === nodeId)?.output.children.map(
        (child) => child.name,
      ),
    ).toEqual(['result'])
    const run = await service.runNode(taskId, workflowId, nodeId)
    expect(run.nodeStates[nodeId]).toMatchObject({
      status: 'completed',
      output: { result: 'hello' },
    })
  })

  it('rejects resume for a finished run', async () => {
    const { service, taskId, workflowId } = await setup()
    await service.startRun(taskId, workflowId, { runId: 'run-9' })
    await waitForStatus(service, 'run-9', ['completed'])
    expect(await service.pauseRun('run-9')).toBe(false)
    await expect(service.resumeRun('run-9')).rejects.toMatchObject({
      code: 'run-not-paused',
    })
  })
})
