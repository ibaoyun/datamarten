import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  workflowSchema,
  type TaskDocumentStore,
  type Workflow,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { createBuiltinExecutorRegistry } from '@datamarten/executors'
import { WorkflowService } from '@datamarten/service'
import {
  checkRunRecord,
  planToCommandBatch,
  previewCommandBatch,
  runWorkflowCheck,
  type WorkflowPlan,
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

function setup() {
  const capabilities = new CapabilityRegistry()
  registerBuiltinNodes(capabilities)
  const executors = createBuiltinExecutorRegistry()
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities,
    executors: (node) => executors.resolve(node),
  })
  return { service, capabilities }
}

function workflow(id: string): Workflow {
  return workflowSchema.parse({
    id,
    name: 'run-check',
    schemaVersion: 1,
    nodes: {},
    connections: {},
  })
}

describe('dry-run and run check', () => {
  it('previews a valid batch without writing', async () => {
    const { service, capabilities } = setup()
    const task = await service.createTask({ name: 'preview' })
    const workflowId = task.activeWorkflowId!
    const plan: WorkflowPlan = {
      goal: 'run a script',
      summary: 'one script',
      steps: [
        {
          id: 'script',
          title: 'Script',
          typeKey: 'script.run',
          reason: 'test',
          input: { script: 'console.log("ok")' },
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: capabilities,
      workflow: workflow(workflowId),
    })

    expect(
      await previewCommandBatch({
        service,
        taskId: task.id,
        workflowId,
        batch,
      }),
    ).toEqual([])
    expect((await service.getWorkflow(task.id, workflowId)).revision).toBe(0)
  })

  it('returns batch issues from preview', async () => {
    const { service } = setup()
    const task = await service.createTask({ name: 'preview-bad' })
    const workflowId = task.activeWorkflowId!
    const issues = await previewCommandBatch({
      service,
      taskId: task.id,
      workflowId,
      batch: {
        commands: [],
        nodeIds: {},
        connectionIds: [],
        issues: [
          {
            commandIndex: 0,
            code: 'unknown-type',
            message: 'unknown capability',
          },
        ],
      },
    })
    expect(issues[0]?.code).toBe('unknown-type')
  })

  it('checks a successful run', async () => {
    const { service } = setup()
    const task = await service.createTask({ name: 'run-ok' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('script.run')
    node.input.children.find((child) => child.name === 'script')!.value =
      'console.log(JSON.stringify({ok:true}))'
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])

    const result = await runWorkflowCheck({
      service,
      taskId: task.id,
      workflowId,
    })
    expect(result.ok).toBe(true)
    expect(result.run.status).toBe('completed')
    expect(result.issues).toEqual([])
  })

  it('turns a completed node with ok=false into a structured issue', async () => {
    const { service } = setup()
    const task = await service.createTask({ name: 'run-output-fail' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('script.run')
    node.input.children.find((child) => child.name === 'script')!.value =
      'throw new Error("script boom")'
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])

    const result = await runWorkflowCheck({
      service,
      taskId: task.id,
      workflowId,
    })
    expect(result.ok).toBe(false)
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'node-output',
          nodeId: node.id,
          message: expect.stringContaining('script boom'),
        }),
      ]),
    )
  })

  it('turns a failed node into structured issues', async () => {
    const { service } = setup()
    const task = await service.createTask({ name: 'run-fail' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('script.run')
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])

    const result = await runWorkflowCheck({
      service,
      taskId: task.id,
      workflowId,
    })
    expect(result.ok).toBe(false)
    expect(result.run.status).toBe('paused')
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'node-failed',
          nodeId: node.id,
        }),
        expect.objectContaining({ code: 'run-status' }),
      ]),
    )
    expect(checkRunRecord(result.run).ok).toBe(false)
  })
})
