import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type NodeType,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService } from '@datamarten/service'
import { startStandaloneServer } from '@datamarten/adapter-standalone'
import { CoreEndpointStore } from '@datamarten/storage'
import { connectToCore } from '../../mcp-server/src/remote_core.ts'

const dirs: string[] = []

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
  input: { fields: [] },
  output: { fields: [{ name: 'value', valueType: 'string' }] },
  properties: { fields: [] },
}

describe('singleton service core', () => {
  it('routes CLI/MCP operations to the advertised core endpoint', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'datamarten-singleton-'))
    dirs.push(dir)
    const registry = new CapabilityRegistry()
    registry.register(okType)
    const calls: string[] = []
    const service = new WorkflowService({
      store: new MemoryTaskStore(),
      capabilities: registry,
      executors: (node) => ({
        async execute() {
          calls.push(node.id)
          return { value: 'ok' }
        },
      }),
    })
    const task = await service.createTask({
      id: 'task-1',
      name: 'task',
      workflowName: '主流程',
    })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('test.ok', 'node-a')
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])
    const server = await startStandaloneServer({
      token: 'core-test-token',
      workflowService: service,
    })
    const token = server.token
    const endpointStore = new CoreEndpointStore(dir)
    await endpointStore.write({
      url: server.url,
      token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      authoring: false,
    })
    try {
      const remote = await connectToCore(dir)
      expect(remote).toBeDefined()
      expect(remote!.authoringService).toBeUndefined()
      const tasks = await remote!.service.listTasks()
      expect(tasks.map((item) => item.id)).toContain('task-1')
      expect(
        (await remote!.service.listPartitions()).map((item) => item.id),
      ).toContain('default')
      const output = await remote!.service.getTaskOutput('task-1')
      expect(output.taskId).toBe('task-1')
      expect(output.found).toBe(false)

      await remote!.service.startRun(task.id, workflowId, {
        runId: 'run-remote',
      })
      const deadline = Date.now() + 2000
      let status = 'running'
      while (Date.now() < deadline) {
        const run = await service.getRun('run-remote')
        status = run.status
        if (status === 'completed' || status === 'failed' || status === 'stopped') {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(status).toBe('completed')
      expect(calls).toEqual(['node-a'])
      const runState = await remote!.service.getTaskRunState('task-1')
      expect(runState?.status).toBe('completed')
    } finally {
      await server.close()
      await endpointStore.delete()
    }
  })
})
