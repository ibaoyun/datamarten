import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CapabilityRegistry,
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

const openType: NodeType = {
  typeKey: 'browser.open',
  title: 'Open',
  description: 'Open a URL.',
  version: 1,
  input: {
    fields: [{ name: 'url', valueType: 'string', required: true }],
  },
  output: { fields: [{ name: 'content', valueType: 'string' }] },
  properties: { fields: [] },
  tags: ['browser'],
}

class FakeChatBridge {
  readonly sent: string[] = []
  readonly closed: string[] = []
  private seq = 0
  private readonly listeners = new Map<
    string,
    Set<(event: { seq: number; type: string; [key: string]: unknown }) => void>
  >()

  async create(taskId: string, workflowId: string) {
    return { sessionId: 'chat-1', taskId, workflowId }
  }

  private readonly events: {
    seq: number
    type: string
    [key: string]: unknown
  }[] = []

  async send(sessionId: string, text: string) {
    this.sent.push(text)
    this.seq += 1
    const event = {
      seq: this.seq,
      type: 'message',
      role: 'assistant',
      text,
    }
    this.events.push(event)
    for (const listener of this.listeners.get(sessionId) ?? []) {
      listener(event)
    }
  }

  poll(_sessionId: string, afterSeq: number) {
    return this.events.filter((event) => event.seq > afterSeq)
  }

  subscribe(
    sessionId: string,
    listener: (event: { seq: number; type: string; [key: string]: unknown }) => void,
  ) {
    const set = this.listeners.get(sessionId) ?? new Set()
    set.add(listener)
    this.listeners.set(sessionId, set)
    return () => set.delete(listener)
  }

  async close(sessionId: string) {
    this.closed.push(sessionId)
  }

  async model(_sessionId: string) {
    return undefined
  }

  async selectModel(
    _sessionId: string,
    selection: { provider: string; model: string; reasoningEffort?: string },
  ) {
    return selection
  }

  private fileAccessValue: { mode: 'read' } | { mode: 'full' } = {
    mode: 'read',
  }

  async fileAccess() {
    return this.fileAccessValue
  }

  async setFileAccess(
    _sessionId: string,
    access: { mode: 'read' } | { mode: 'full' },
  ) {
    this.fileAccessValue = access
    return access
  }
}

let server: StandaloneServerHandle
const chat = new FakeChatBridge()

beforeEach(async () => {
  const registry = new CapabilityRegistry()
  registry.register(openType)
  const workflowService = new WorkflowService({
    store: new MemoryStore(),
    capabilities: registry,
  })
  server = await startStandaloneServer({
    workflowService,
    authoringChat: chat,
  })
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
  const response = await fetch(`${server.url}${path}`, {
    ...init,
    headers,
  })
  return { status: response.status, body: await response.json() }
}

async function createTask(): Promise<{
  taskId: string
  workflowId: string
}> {
  const created = await api('/v1/tasks', {
    method: 'POST',
    body: JSON.stringify({ name: '任务' }),
  })
  expect(created.status).toBe(201)
  return {
    taskId: created.body.task.id,
    workflowId: created.body.task.activeWorkflowId,
  }
}

describe('workflow API', () => {
  it('requires the launch token', async () => {
    const response = await fetch(`${server.url}/v1/tasks`)
    expect(response.status).toBe(401)
  })

  it('reorders, duplicates and deletes workflows', async () => {
    const { taskId, workflowId } = await createTask()
    const second = await api(`/v1/tasks/${taskId}/workflows`, {
      method: 'POST',
      body: JSON.stringify({ name: '第二个流程' }),
    })
    const secondId = second.body.workflow.workflowId as string

    const duplicated = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/duplicate`,
      {
        method: 'POST',
        body: JSON.stringify({ name: '副本' }),
      },
    )
    expect(duplicated.status).toBe(201)
    const duplicateId = duplicated.body.workflow.workflowId as string

    const reordered = await api(
      `/v1/tasks/${taskId}/workflows/reorder`,
      {
        method: 'POST',
        body: JSON.stringify({
          workflowIds: [duplicateId, secondId, workflowId],
        }),
      },
    )
    expect(reordered.status).toBe(200)
    expect(
      reordered.body.workflows.map((workflow: { id: string }) => workflow.id),
    ).toEqual([duplicateId, secondId, workflowId])

    expect(
      (await api(`/v1/tasks/${taskId}/workflows/${duplicateId}`, {
        method: 'DELETE',
      })).status,
    ).toBe(200)
    await api(`/v1/tasks/${taskId}/workflows/${secondId}`, {
      method: 'DELETE',
    })
    const last = await api(`/v1/tasks/${taskId}/workflows/${workflowId}`, {
      method: 'DELETE',
    })
    expect(last.status).toBe(409)
    expect(last.body.error.code).toBe('last-workflow')
  })

  it('remembers and validates the active partition selection', async () => {
    const initial = await api('/v1/ui-state')
    expect(initial.status).toBe(200)
    expect(initial.body.activePartitionId).toBe('default')

    const created = await api('/v1/partitions', {
      method: 'POST',
      body: JSON.stringify({ name: '工作' }),
    })
    expect(created.status).toBe(201)
    const partitionId = created.body.partition.id as string

    const selected = await api('/v1/ui-state', {
      method: 'PUT',
      body: JSON.stringify({ activePartitionId: partitionId }),
    })
    expect(selected.status).toBe(200)
    expect(selected.body.activePartitionId).toBe(partitionId)
    expect((await api('/v1/ui-state')).body.activePartitionId).toBe(
      partitionId,
    )

    const missing = await api('/v1/ui-state', {
      method: 'PUT',
      body: JSON.stringify({ activePartitionId: 'missing' }),
    })
    expect(missing.status).toBe(404)
    expect(missing.body.error.code).toBe('partition-not-found')

    await api(`/v1/partitions/${partitionId}`, { method: 'DELETE' })
    expect((await api('/v1/ui-state')).body.activePartitionId).toBe('default')
  })

  it('streams authoring chat events over SSE', async () => {
    const { taskId, workflowId } = await createTask()
    const created = await api(`/v1/tasks/${taskId}/authoring/chat/sessions`, {
      method: 'POST',
      body: JSON.stringify({ workflowId }),
    })
    expect(created.status).toBe(201)
    const sessionId = created.body.sessionId as string

    const controller = new AbortController()
    const events = await fetch(
      `${server.url}/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}/events`,
      {
        headers: { authorization: `Bearer ${server.token}` },
        signal: controller.signal,
      },
    )
    expect(events.status).toBe(200)
    const reader = events.body!.getReader()
    const decoder = new TextDecoder()
    await reader.read()

    const sent = await api(
      `/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({ text: '加一个脚本节点' }),
      },
    )
    expect(sent.status).toBe(202)
    const chunk = await reader.read()
    expect(decoder.decode(chunk.value)).toContain('加一个脚本节点')
    controller.abort()

    expect(
      (await api(
        `/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}`,
        { method: 'DELETE' },
      )).status,
    ).toBe(200)
    expect(chat.closed).toContain(sessionId)
  })

  it('reads and updates the authoring chat local file permission', async () => {
    const { taskId, workflowId } = await createTask()
    const created = await api(`/v1/tasks/${taskId}/authoring/chat/sessions`, {
      method: 'POST',
      body: JSON.stringify({ workflowId }),
    })
    const sessionId = created.body.sessionId as string

    const initial = await api(
      `/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}/file-access`,
    )
    expect(initial.status).toBe(200)
    expect(initial.body.fileAccess).toEqual({ mode: 'read' })

    const full = await api(
      `/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}/file-access`,
      {
        method: 'POST',
        body: JSON.stringify({ mode: 'full' }),
      },
    )
    expect(full.status).toBe(200)
    expect(full.body.fileAccess).toEqual({ mode: 'full' })
    expect(
      (
        await api(
          `/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}/file-access`,
        )
      ).body.fileAccess,
    ).toEqual({ mode: 'full' })

    const read = await api(
      `/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}/file-access`,
      {
        method: 'POST',
        body: JSON.stringify({ mode: 'read' }),
      },
    )
    expect(read.status).toBe(200)
    expect(read.body.fileAccess).toEqual({ mode: 'read' })

    const invalid = await api(
      `/v1/tasks/${taskId}/authoring/chat/sessions/${sessionId}/file-access`,
      {
        method: 'POST',
        body: JSON.stringify({ mode: 'scoped' }),
      },
    )
    expect(invalid.status).toBe(400)
  })

  it('creates, lists and reads tasks and workflows', async () => {
    const { taskId, workflowId } = await createTask()

    const tasks = await api('/v1/tasks')
    expect(tasks.status).toBe(200)
    expect(tasks.body.tasks).toHaveLength(1)

    const task = await api(`/v1/tasks/${taskId}`)
    expect(task.body.task.workflows[0]).toMatchObject({
      id: workflowId,
      revision: 0,
    })

    const workflow = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}`,
    )
    expect(workflow.status).toBe(200)
    expect(workflow.body.workflow).toMatchObject({
      workflowId,
      revision: 0,
      nodes: [],
    })
  })


  it('updates workflow name and description through PATCH', async () => {
    const { taskId, workflowId } = await createTask()
    const updated = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ name: '主流程', description: '流程说明' }),
      },
    )
    expect(updated.status).toBe(200)
    expect(updated.body.workflow).toMatchObject({
      workflowId,
      name: '主流程',
      description: '流程说明',
      revision: 1,
    })

    const cleared = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ name: '主流程', description: '' }),
      },
    )
    expect(cleared.body.workflow.description).toBeUndefined()
  })

  it('lists and creates nodes from the catalog', async () => {
    const list = await api('/v1/catalog?text=browser')
    expect(list.status).toBe(200)
    expect(list.body.capabilities[0].typeKey).toBe('browser.open')

    const detail = await api('/v1/catalog/browser.open')
    expect(detail.body.capability.title).toBe('Open')

    const instance = await api('/v1/catalog/browser.open/instances', {
      method: 'POST',
      body: '{}',
    })
    expect(instance.status).toBe(201)
    expect(instance.body.node).toMatchObject({
      typeKey: 'browser.open',
    })
  })

  it('applies edits with revisions and rejects stale ones', async () => {
    const { taskId, workflowId } = await createTask()
    const instance = await api('/v1/catalog/browser.open/instances', {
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
    expect(applied.body.revision).toBe(1)
    expect(applied.body.workflow.nodes).toHaveLength(1)

    const stale = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/apply`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedRevision: 0, commands: [] }),
      },
    )
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('revision-conflict')
  })

  it('returns structured validation errors', async () => {
    const { taskId, workflowId } = await createTask()
    const validated = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/validate`,
      {
        method: 'POST',
        body: JSON.stringify({
          commands: [{ op: 'delete_node', nodeId: 'missing' }],
        }),
      },
    )
    expect(validated.status).toBe(200)
    expect(validated.body.issues[0].code).toBe('node-not-found')

    const rejected = await api(
      `/v1/tasks/${taskId}/workflows/${workflowId}/apply`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedRevision: 0,
          commands: [{ op: 'delete_node', nodeId: 'missing' }],
        }),
      },
    )
    expect(rejected.status).toBe(400)
    expect(rejected.body.error.code).toBe('edit-rejected')
  })

  it('adds workflows and deletes tasks', async () => {
    const { taskId } = await createTask()
    const workflow = await api(`/v1/tasks/${taskId}/workflows`, {
      method: 'POST',
      body: JSON.stringify({ name: '第二个流程' }),
    })
    expect(workflow.status).toBe(201)
    expect(workflow.body.workflow.revision).toBe(0)

    const removed = await api(`/v1/tasks/${taskId}`, { method: 'DELETE' })
    expect(removed.status).toBe(200)
    expect(removed.body.deleted).toBe(true)
    expect((await api('/v1/tasks')).body.tasks).toEqual([])
  })

  it('quick-creates a task from a page title', async () => {
    const registry = new CapabilityRegistry()
    registry.register(openType)
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
    })
    const own = await startStandaloneServer({
      workflowService: service,
      pageTitleFetcher: async (url) => ({
        title: url.endsWith('/empty') ? '' : '云南招标公告',
        finalUrl: `${url}/detail`,
      }),
    })
    const request = async (body: Record<string, unknown>) => {
      const response = await fetch(`${own.url}/v1/tasks/quick-create`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${own.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })
      return { status: response.status, body: await response.json() }
    }
    try {
      const first = await request({ url: 'https://www.example.com/list' })
      expect(first.status).toBe(201)
      expect(first.body.task).toMatchObject({
        name: 'example-com',
        title: '云南招标公告',
        description: '目标地址：https://www.example.com/list/detail',
      })
      expect(first.body.page).toEqual({
        url: 'https://www.example.com/list',
        finalUrl: 'https://www.example.com/list/detail',
        title: '云南招标公告',
      })

      const second = await request({ url: 'https://www.example.com/other' })
      expect(second.status).toBe(201)
      expect(second.body.task.name).toBe('example-com-2')

      const fallback = await request({
        url: 'https://www.example.com/empty',
      })
      expect(fallback.status).toBe(201)
      expect(fallback.body.task).toMatchObject({
        name: 'example-com-3',
        title: 'example-com',
      })
    } finally {
      await own.close()
    }
  })

  it('returns errors when quick-create cannot open the page', async () => {
    const missingFetcher = await api('/v1/tasks/quick-create', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com' }),
    })
    expect(missingFetcher.status).toBe(503)
    expect(missingFetcher.body.error.code).toBe(
      'page-title-fetcher-not-configured',
    )

    const registry = new CapabilityRegistry()
    registry.register(openType)
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
    })
    const own = await startStandaloneServer({
      workflowService: service,
      pageTitleFetcher: async () => {
        throw new Error('\u001B[2mnavigation failed\u001B[22m')
      },
    })
    try {
      const response = await fetch(`${own.url}/v1/tasks/quick-create`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${own.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ url: 'https://example.com' }),
      })
      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body.error.code).toBe('quick-create-failed')
      expect(body.error.message).toContain('navigation failed')
      expect(body.error.message).not.toContain('\u001B[')
    } finally {
      await own.close()
    }
  })

  it('exposes the configured data directory', async () => {
    const unavailable = await api('/v1/system/data-directory')
    expect(unavailable.status).toBe(503)
    expect(unavailable.body.error.code).toBe('data-directory-unavailable')

    const root = await mkdtemp(join(tmpdir(), 'dm-data-root-'))
    const directory = join(root, 'tasks')
    const registry = new CapabilityRegistry()
    registry.register(openType)
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: registry,
      dataDir: directory,
    })
    const own = await startStandaloneServer({ workflowService: service })
    try {
      const response = await fetch(`${own.url}/v1/system/data-directory`, {
        headers: { authorization: `Bearer ${own.token}` },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true, path: root })
    } finally {
      await own.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
