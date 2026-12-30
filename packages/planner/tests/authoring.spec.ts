import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  workflowSchema,
  type TaskDocumentStore,
  type Workflow,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { WorkflowService } from '@datamarten/service'
import {
  AuthoringConflictError,
  diffWorkflow,
  planToCommandBatch,
  WorkflowAuthoringSession,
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

function registry(): CapabilityRegistry {
  const types = new CapabilityRegistry()
  registerBuiltinNodes(types)
  return types
}

function workflow(id: string): Workflow {
  return workflowSchema.parse({
    id,
    name: 'authoring',
    schemaVersion: 1,
    nodes: {},
    connections: {},
  })
}

const plan: WorkflowPlan = {
  goal: '打开公告页面抓取正文并写入表格',
  summary: '打开、提取、写入。',
  steps: [
    {
      id: 'open',
      title: '打开公告页',
      typeKey: 'browser.playwright.open',
      reason: '加载页面',
      input: { url: 'https://example.com/notices' },
    },
    {
      id: 'extract',
      title: '提取公告',
      typeKey: 'browser.playwright.get_element_html',
      reason: '读取列表',
      input: { selector: '#list .item' },
      dependsOn: ['open'],
    },
    {
      id: 'write',
      title: '写入表格',
      typeKey: 'data.table_write',
      reason: '持久化',
      input: { table: '公告', rows: '#extract/items' },
      dependsOn: ['extract'],
    },
  ],
}

async function setup() {
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities: registry(),
  })
  const task = await service.createTask({ name: 'authoring' })
  const workflowId = task.activeWorkflowId!
  const nodeTypes = registry()
  const batch = planToCommandBatch(plan, {
    nodeTypes,
    workflow: workflow(workflowId),
  })
  let sequence = 0
  const session = new WorkflowAuthoringSession({
    service,
    taskId: task.id,
    workflowId,
    idFactory: () => `round-${++sequence}`,
  })
  return { service, taskId: task.id, workflowId, batch, session }
}

describe('WorkflowAuthoringSession', () => {
  it('applies a plan and records a readable diff and inverse', async () => {
    const { service, taskId, workflowId, batch, session } = await setup()
    const round = await session.applyPlan(plan, batch)

    expect(round.roundId).toBe('round-1')
    expect(round.revisionBefore).toBe(0)
    expect(round.revisionAfter).toBe(1)
    expect(round.inverse.length).toBeGreaterThan(0)
    expect(round.diff.nodesAdded.map((node) => node.typeKey)).toEqual(
      expect.arrayContaining([
        'browser.playwright.open',
        'browser.playwright.get_element_html',
        'data.table_write',
      ]),
    )
    expect(round.diff.connectionsAdded).toHaveLength(2)
    expect(round.diffText).toContain('+ node node-open')
    expect(session.history).toHaveLength(1)

    const workflow = await service.getWorkflow(taskId, workflowId)
    expect(workflow.nodes).toHaveLength(3)
    expect(workflow.connections).toHaveLength(2)
  })

  it('undoes the last AI round', async () => {
    const { service, taskId, workflowId, batch, session } = await setup()
    await session.applyPlan(plan, batch)
    const undone = await session.undoLastRound()

    expect(undone.revision).toBe(2)
    expect(undone.diff.nodesRemoved).toHaveLength(3)
    expect(session.history).toHaveLength(0)
    const workflow = await service.getWorkflow(taskId, workflowId)
    expect(workflow.nodes).toEqual([])
    expect(workflow.connections).toEqual([])
  })

  it('refuses to undo after an external edit', async () => {
    const { service, taskId, workflowId, batch, session } = await setup()
    await session.applyPlan(plan, batch)
    const current = await service.getWorkflow(taskId, workflowId)
    const open = current.nodes.find((node) => node.typeKey === 'browser.playwright.open')!
    await service.applyWorkflow(taskId, workflowId, current.revision, [
      {
        op: 'set_param_value',
        nodeId: open.id,
        path: 'input/url',
        value: 'https://example.com/other',
      },
    ])

    await expect(session.undoLastRound()).rejects.toBeInstanceOf(
      AuthoringConflictError,
    )
  })

  it('diffs parameter changes between read models', async () => {
    const { service, taskId, workflowId, batch, session } = await setup()
    await session.applyPlan(plan, batch)
    const before = await service.getWorkflow(taskId, workflowId)
    await service.applyWorkflow(taskId, workflowId, before.revision, [
      {
        op: 'set_param_value',
        nodeId: 'node-open',
        path: 'input/url',
        value: 'https://example.com/new',
      },
    ])
    const after = await service.getWorkflow(taskId, workflowId)
    const diff = diffWorkflow(before, after)
    expect(diff.paramsChanged).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'node-open',
          path: 'input/url',
          after: 'https://example.com/new',
        }),
      ]),
    )
  })
})
