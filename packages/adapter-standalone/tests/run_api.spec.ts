import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type NodeExecutor,
  type NodeType,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService } from '@datamarten/service'
import {
  startStandaloneServer,
  type StandaloneServerHandle,
} from '../src/index.ts'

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

let server: StandaloneServerHandle
let gate:
  | {
      promise: Promise<void>
      release: () => void
      entered: Promise<void>
      markEntered: () => void
    }
  | undefined
let executorCalls = 0

beforeEach(async () => {
  gate = undefined
  executorCalls = 0
  const registry = new CapabilityRegistry()
  registry.register(okType)
  const executor: NodeExecutor = {
    async execute({ input }) {
      if (gate != null && executorCalls++ === 0) {
        gate.markEntered()
        await gate.promise
      }
      return { result: (input as Record<string, unknown>).value ?? 'ok' }
    },
  }
  const workflowService = new WorkflowService({
    store: new MemoryStore(),
    capabilities: registry,
    executors: (node) => (node.typeKey === 'test.ok' ? executor : undefined),
  })
  server = await startStandaloneServer({ workflowService })
})

afterEach(async () => {
  await server.close()
})

async function api(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${server.token}`,
  }
  if (init.body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${server.url}${path}`, { ...init, headers })
  return { status: response.status, body: await response.json() }
}

async function prepareWorkflow(): Promise<{
  taskId: string
  workflowId: string
}> {
  const created = await api('/v1/tasks', {
    method: 'POST',
    body: JSON.stringify({ name: '运行任务' }),
  })
  const taskId = created.body.task.id
  const workflowId = created.body.task.activeWorkflowId

  const instance = await api('/v1/catalog/test.ok/instances', {
    method: 'POST',
    body: '{}',
  })
  const applied = await api(
    `/v1/tasks/${taskId}/workflows/${workflowId}/apply`,
    {
      method: 'POST',
      body: JSON.stringify({
        expectedRevision: 0,
        commands: [{ op: 'add_node', node: instance.body.node }],
      }),
    },
  )
  expect(applied.status).toBe(200)
  return { taskId, workflowId }
}

async function waitForRun(runId: string): Promise<any> {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const response = await api(`/v1/runs/${runId}`)
    if (response.body.run.status !== 'running') return response.body.run
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`run ${runId} did not finish`)
}

async function addNode(
  taskId: string,
  workflowId: string,
  expectedRevision: number,
): Promise<void> {
  const instance = await api('/v1/catalog/test.ok/instances', {
    method: 'POST',
    body: '{}',
  })
  const applied = await api(
    `/v1/tasks/${taskId}/workflows/${workflowId}/apply`,
    {
      method: 'POST',
      body: JSON.stringify({
        expectedRevision,
        commands: [{ op: 'add_node', node: instance.body.node }],
      }),
    },
  )
  expect(applied.status).toBe(200)
}

function makeGate(): NonNullable<typeof gate> {
  let release!: () => void
  let markEntered!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  const entered = new Promise<void>((resolve) => {
    markEntered = resolve
  })
  return { promise, release, entered, markEntered }
}

describe('run API', () => {
  it('previews a legacy task over the API', async () => {
    const preview = await api('/v1/tasks/import/preview', {
      method: 'POST',
      body: JSON.stringify({
        document: {
          name: 'legacy',
          workflows: [{ id: 'wf', name: 'main', nodes: {}, connections: {} }],
        },
      }),
    })
    expect(preview.status).toBe(200)
    expect(preview.body.preview.kind).toBe('legacy')
    expect(preview.body.preview.workflowCount).toBe(1)
  })

  it('imports a task over the API', async () => {
    const created = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'source' }),
    })
    const exported = await api(`/v1/tasks/${created.body.task.id}/export`)
    const imported = await api('/v1/tasks/import', {
      method: 'POST',
      body: JSON.stringify({ document: exported.body.document }),
    })
    expect(imported.status).toBe(201)
    expect(imported.body.task.id).not.toBe(created.body.task.id)
    expect(imported.body.task.name).toBe('source 导入')
  })

  it('exports a task over the API', async () => {
    const created = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'exported' }),
    })
    const exported = await api(`/v1/tasks/${created.body.task.id}/export`)
    expect(exported.status).toBe(200)
    expect(exported.body.document.format).toBe('datamarten-task')
    expect(exported.body.document.task.name).toBe('exported')
  })

  it('updates a task over the API', async () => {
    const created = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'before' }),
    })
    const updated = await api(`/v1/tasks/${created.body.task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'after', description: 'desc' }),
    })
    expect(updated.status).toBe(200)
    expect(updated.body.task.name).toBe('after')
    expect(updated.body.task.description).toBe('desc')
  })

  it('reorders tasks over the API', async () => {
    const first = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'first' }),
    })
    const second = await api('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ name: 'second' }),
    })
    const reordered = await api('/v1/tasks/order', {
      method: 'POST',
      body: JSON.stringify({
        taskIds: [second.body.task.id, first.body.task.id],
      }),
    })
    expect(reordered.status).toBe(200)
    expect(reordered.body.tasks.map((task: { name: string }) => task.name)).toEqual([
      'second',
      'first',
    ])
  })

  it('stores task variables over the API', async () => {
    const { taskId } = await prepareWorkflow()
    const updated = await api(`/v1/tasks/${taskId}/variables`, {
      method: 'PUT',
      body: JSON.stringify({
        variables: [
          { name: 'region', valueType: 'string', value: 'cn' },
        ],
      }),
    })
    expect(updated.status).toBe(200)
    expect(updated.body.task.variables).toHaveLength(1)

    const listed = await api(`/v1/tasks/${taskId}/variables`)
    expect(listed.body.variables).toEqual([
      expect.objectContaining({
        name: 'region',
        valueType: 'string',
        value: 'cn',
      }),
    ])
    expect(listed.body.inputParams).toEqual([
      expect.objectContaining({
        name: 'region',
        valueType: 'string',
        value: 'cn',
      }),
    ])

    const updatedInputs = await api(`/v1/tasks/${taskId}/input-params`, {
      method: 'PUT',
      body: JSON.stringify({
        inputParams: [
          {
            id: 'task/input/region',
            name: 'region',
            valueType: 'string',
            value: 'us',
            children: [],
          },
        ],
      }),
    })
    expect(updatedInputs.status).toBe(200)
    expect(updatedInputs.body.task.inputParams).toEqual([
      expect.objectContaining({ name: 'region', value: 'us' }),
    ])
    const listedInputs = await api(`/v1/tasks/${taskId}/input-params`)
    expect(listedInputs.body.inputParams).toEqual([
      expect.objectContaining({ name: 'region', value: 'us' }),
    ])
  })

  it('creates a partition and moves a task over the API', async () => {
    const { taskId } = await prepareWorkflow()
    const created = await api('/v1/partitions', {
      method: 'POST',
      body: JSON.stringify({ id: 'partition-api', name: '工作' }),
    })
    expect(created.status).toBe(201)

    const listed = await api('/v1/partitions')
    expect(listed.body.partitions.map((item: any) => item.id)).toEqual([
      'default',
      'partition-api',
    ])

    const moved = await api(`/v1/tasks/${taskId}/move`, {
      method: 'POST',
      body: JSON.stringify({ partitionId: 'partition-api' }),
    })
    expect(moved.status).toBe(200)
    expect(moved.body.task.partitionId).toBe('partition-api')

    const deleted = await api('/v1/partitions/partition-api', {
      method: 'DELETE',
    })
    expect(deleted.body.deleted).toBe(true)
    const task = await api(`/v1/tasks/${taskId}`)
    expect(task.body.task.partitionId).toBeUndefined()
  })

  it('duplicates a task over the API', async () => {
    const { taskId, workflowId } = await prepareWorkflow()
    const copy = await api(`/v1/tasks/${taskId}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ id: 'copy-api', name: 'API 副本' }),
    })
    expect(copy.status).toBe(201)
    expect(copy.body.task).toMatchObject({
      id: 'copy-api',
      name: 'API 副本',
    })
    expect(copy.body.task.workflows[0].id).not.toBe(workflowId)
    expect(copy.body.task.activeWorkflowId).toBe(
      copy.body.task.workflows[0].id,
    )
  })

  it('starts a run and exposes status and outputs', async () => {
    const { taskId, workflowId } = await prepareWorkflow()
    const started = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/run`,
      { method: 'POST', body: '{}' },
    )
    expect(started.status).toBe(201)
    expect(started.body.run.status).toBe('running')
    const runId = started.body.run.runId

    const run = await waitForRun(runId)
    expect(run.status).toBe('completed')
    expect(Object.values(run.nodeStates)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: 'completed',
          output: { result: 'ok' },
        }),
      ]),
    )
  })

  it('lists workflow runs and reports missing runs', async () => {
    const { taskId, workflowId } = await prepareWorkflow()
    const started = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/run`,
      { method: 'POST', body: '{}' },
    )
    const runId = started.body.run.runId
    await waitForRun(runId)

    const list = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/runs`,
    )
    expect(list.status).toBe(200)
    expect(list.body.runs.map((run: any) => run.runId)).toContain(runId)

    const sessions = await api(`/v1/runs/${runId}/sessions`)
    expect(sessions.status).toBe(200)
    expect(sessions.body.sessions).toEqual({})

    const missingSessions = await api('/v1/runs/missing/sessions')
    expect(missingSessions.status).toBe(404)

    const missing = await api('/v1/runs/missing')
    expect(missing.status).toBe(404)
    expect(missing.body.error.code).toBe('run-not-found')
  })

  it('pauses and resumes a run over the API', async () => {
    gate = makeGate()
    const { taskId, workflowId } = await prepareWorkflow()
    await addNode(taskId, workflowId, 1)

    const started = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/run`,
      { method: 'POST', body: '{}' },
    )
    const runId = started.body.run.runId

    await gate.entered
    const pause = await api(`/v1/runs/${runId}/pause`, { method: 'POST' })
    expect(pause.status).toBe(200)
    expect(pause.body.paused).toBe(true)
    gate.release()

    const paused = await waitForRun(runId)
    expect(paused.status).toBe('paused')
    expect(typeof paused.pausedNodeId).toBe('string')

    const resumed = await api(`/v1/runs/${runId}/resume`, {
      method: 'POST',
      body: '{}',
    })
    expect(resumed.status).toBe(200)
    expect(resumed.body.run.status).toBe('completed')
    expect(
      Object.values(resumed.body.run.nodeStates).every(
        (state: any) => state.status === 'completed',
      ),
    ).toBe(true)

    const pauseFinished = await api(`/v1/runs/${runId}/pause`, {
      method: 'POST',
    })
    expect(pauseFinished.body.paused).toBe(false)
  })

  it('rejects resume of a finished run', async () => {
    const { taskId, workflowId } = await prepareWorkflow()
    const started = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/run`,
      { method: 'POST', body: '{}' },
    )
    const runId = started.body.run.runId
    await waitForRun(runId)

    const resumed = await api(`/v1/runs/${runId}/resume`, {
      method: 'POST',
      body: '{}',
    })
    expect(resumed.status).toBe(409)
    expect(resumed.body.error.code).toBe('run-not-paused')
  })

  it('rejects an invalid resume action', async () => {
    const { taskId, workflowId } = await prepareWorkflow()
    const started = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/run`,
      { method: 'POST', body: '{}' },
    )
    const runId = started.body.run.runId
    await waitForRun(runId)

    const resumed = await api(`/v1/runs/${runId}/resume`, {
      method: 'POST',
      body: JSON.stringify({ action: 'bogus' }),
    })
    expect(resumed.status).toBe(400)
  })
})
