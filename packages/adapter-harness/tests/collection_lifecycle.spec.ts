import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  workflowSchema,
  type RunRecord,
  type TaskDocumentStore,
  type Workflow,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { TaskTableProvider } from '@datamarten/dataset'
import { createBuiltinExecutorRegistry } from '@datamarten/executors'
import { planToCommandBatch, type WorkflowPlan } from '@datamarten/planner'
import { WorkflowService } from '@datamarten/service'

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

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
})

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-collection-'))
  const types = new CapabilityRegistry()
  registerBuiltinNodes(types)
  const provider = new TaskTableProvider(dir)
  const executors = createBuiltinExecutorRegistry({ dataDir: dir })
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities: types,
    executors: (node) => executors.resolve(node),
    tables: provider,
    dataDir: dir,
  })
  cleanups.push(async () => {
    provider.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const task = await service.createTask({ name: 'collection lifecycle' })
  const workflowId = task.activeWorkflowId!
  const applyPlan = async (
    plan: WorkflowPlan,
    targetWorkflowId: string = workflowId,
  ): Promise<void> => {
    const current = await service.getWorkflow(task.id, targetWorkflowId)
    const domain: Workflow = workflowSchema.parse({
      id: targetWorkflowId,
      name: '主流程',
      schemaVersion: 1,
      nodes: {},
      connections: {},
    })
    const batch = planToCommandBatch(plan, {
      nodeTypes: types,
      workflow: domain,
    })
    expect(batch.issues).toEqual([])
    await service.applyWorkflow(
      task.id,
      targetWorkflowId,
      current.revision,
      batch.commands,
    )
  }
  return { service, task, workflowId, applyPlan, types }
}

async function waitForRun(
  service: WorkflowService,
  runId: string,
): Promise<RunRecord> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const run = await service.getRun(runId)
    if (['completed', 'failed', 'stopped', 'paused'].includes(run.status)) {
      return run
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`run ${runId} did not finish`)
}

async function readRows(
  service: WorkflowService,
  taskId: string,
  tableId: string,
): Promise<Array<Record<string, unknown>>> {
  const page = await service.readTaskTableRecords(taskId, tableId, {
    limit: 1000,
  })
  return page.rows
}

function landingLoopPlan(): WorkflowPlan {
  return {
      goal: '游标遍历过渡表并采集落地页',
      summary: '重置游标、逐条读取、查已采集、合并写入结果并登记已采集。',
      steps: [
        {
          id: 'start',
          title: '开始',
          typeKey: 'flow.start',
          reason: '入口。',
        },
        {
          id: 'reset',
          title: '重置过渡表游标',
          typeKey: 'data.table_cursor_reset',
          reason: '每次遍历先重置游标。',
          input: { table: '过渡表' },
        },
        {
          id: 'read',
          title: '读取一条过渡记录',
          typeKey: 'data.table_read',
          reason: '游标读取单条。',
          input: { table: '过渡表', moveCursor: true },
        },
        {
          id: 'if-found',
          title: '是否读到记录',
          typeKey: 'flow.if',
          reason: '读到空值/无记录则结束。',
          input: { left: '$read/found', operator: 'isTrue' },
        },
        {
          id: 'query-collected',
          title: '查询已采集表',
          typeKey: 'data.table_query',
          reason: '存在记录即已采集。',
          input: {
            table: '已采集表',
            conditions: [
              {
                field: '公告ID',
                operator: 'equals',
                value: '$read/row/公告ID',
              },
            ],
            limit: 1,
          },
        },
        {
          id: 'if-collected',
          title: '是否已采集',
          typeKey: 'flow.if',
          reason: '已采集则跳过。',
          input: {
            left: '$query-collected/count',
            operator: 'greaterThan',
            right: 0,
          },
        },
        {
          id: 'make-result',
          title: '合并过渡字段与落地字段',
          typeKey: 'data.object_make',
          reason: '模拟落地页解析后合并完整目标内容。',
          input: {
            values: {
              公告ID: '$read/row/公告ID',
              公告标题: '$read/row/公告标题',
              正文: '$read/row/落地页地址',
            },
          },
        },
        {
          id: 'write-result',
          title: '写入结果表',
          typeKey: 'data.table_write',
          reason: '按结果表结构写入完整目标记录。',
          input: {
            table: '公告结果',
            rows: '$make-result/object',
            keyFields: ['公告ID'],
            autoAddFields: false,
          },
        },
        {
          id: 'write-collected',
          title: '登记已采集',
          typeKey: 'data.table_write',
          reason: '结果写入成功后登记唯一标识。',
          input: {
            table: '已采集表',
            rows: [{ 公告ID: '$read/row/公告ID' }],
            keyFields: ['公告ID'],
            autoAddFields: false,
          },
        },
        {
          id: 'done',
          title: '本批遍历完成',
          typeKey: 'flow.return',
          reason: '结束。',
        },
      ],
      connections: [
        {
          action: 'connect',
          sourceNodeId: 'start',
          targetNodeId: 'reset',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'reset',
          targetNodeId: 'read',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'read',
          targetNodeId: 'if-found',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'if-found',
          sourceSlotId: 'true',
          targetNodeId: 'query-collected',
          reason: '读到记录继续处理',
        },
        {
          action: 'connect',
          sourceNodeId: 'if-found',
          sourceSlotId: 'false',
          targetNodeId: 'done',
          reason: '读到空值/无记录结束',
        },
        {
          action: 'connect',
          sourceNodeId: 'query-collected',
          targetNodeId: 'if-collected',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'if-collected',
          sourceSlotId: 'true',
          targetNodeId: 'read',
          reason: '已采集则跳过并读取下一条',
        },
        {
          action: 'connect',
          sourceNodeId: 'if-collected',
          sourceSlotId: 'false',
          targetNodeId: 'make-result',
          reason: '未采集则采集落地页',
        },
        {
          action: 'connect',
          sourceNodeId: 'make-result',
          targetNodeId: 'write-result',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'write-result',
          targetNodeId: 'write-collected',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'write-collected',
          targetNodeId: 'read',
          reason: '回到读取下一条',
        },
      ],
  }
}

describe('collection table lifecycle runtime', () => {
  it('clears only the target table rows while preserving schema', async () => {
    const { service, task, workflowId, applyPlan } = await setup()
    const resultTable = await service.createTaskTable(task.id, '公告结果', [
      { name: '公告ID', valueType: 'string', isPrimaryKey: true },
      { name: '公告标题', valueType: 'string' },
      { name: '正文', valueType: 'string' },
    ])
    const collectedTable = await service.createTaskTable(task.id, '已采集表', [
      { name: '公告ID', valueType: 'string', isPrimaryKey: true },
    ])
    await service.writeTaskTableRecords(task.id, resultTable.id, [
      { 公告ID: 'OLD', 公告标题: '旧数据', 正文: '旧正文' },
    ])
    await service.writeTaskTableRecords(task.id, collectedTable.id, [
      { 公告ID: 'KEEP' },
    ])
    await applyPlan({
      goal: '新采集开始清空结果表',
      summary: '清空结果表并保留结构。',
      steps: [
        {
          id: 'start',
          title: '开始',
          typeKey: 'flow.start',
          reason: '入口。',
        },
        {
          id: 'clear-result',
          title: '清空结果表',
          typeKey: 'data.table_clear',
          reason: '新采集运行清空本轮结果。',
          input: { table: '公告结果' },
        },
        {
          id: 'done',
          title: '完成',
          typeKey: 'flow.return',
          reason: '结束。',
        },
      ],
      connections: [
        {
          action: 'connect',
          sourceNodeId: 'start',
          targetNodeId: 'clear-result',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'clear-result',
          targetNodeId: 'done',
          reason: '顺序',
        },
      ],
    })
    await service.startRun(task.id, workflowId, { runId: 'run-clear-result' })
    const run = await waitForRun(service, 'run-clear-result')
    expect(run.status).toBe('completed')

    expect(await readRows(service, task.id, resultTable.id)).toEqual([])
    const after = await service.listTaskTables(task.id)
    const schema = after.find((table) => table.id === resultTable.id)
    expect(schema?.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '公告标题',
      '正文',
    ])
    expect(await readRows(service, task.id, collectedTable.id)).toEqual([
      { 公告ID: 'KEEP' },
    ])
  })

  it('loops through transition rows with cursor reads, collected existence checks, result merge and cleanup boundaries', async () => {
    const { service, task, workflowId, applyPlan } = await setup()
    const transitionTable = await service.createTaskTable(
      task.id,
      '过渡表',
      [
        { name: '公告ID', valueType: 'string', isPrimaryKey: true },
        { name: '公告标题', valueType: 'string' },
        { name: '落地页地址', valueType: 'string' },
      ],
    )
    const resultTable = await service.createTaskTable(task.id, '公告结果', [
      { name: '公告ID', valueType: 'string', isPrimaryKey: true },
      { name: '公告标题', valueType: 'string' },
      { name: '正文', valueType: 'string' },
    ])
    const collectedTable = await service.createTaskTable(task.id, '已采集表', [
      { name: '公告ID', valueType: 'string', isPrimaryKey: true },
    ])
    await service.writeTaskTableRecords(task.id, transitionTable.id, [
      {
        公告ID: 'A',
        公告标题: '标题A',
        落地页地址: 'https://example.com/landing/A',
      },
      {
        公告ID: 'B',
        公告标题: '标题B',
        落地页地址: 'https://example.com/landing/B',
      },
      {
        公告ID: 'C',
        公告标题: '标题C',
        落地页地址: 'https://example.com/landing/C',
      },
    ])
    await service.writeTaskTableRecords(task.id, collectedTable.id, [
      { 公告ID: 'B' },
    ])

    await applyPlan(landingLoopPlan())
    await service.startRun(task.id, workflowId, { runId: 'run-landing-loop' })
    const run = await waitForRun(service, 'run-landing-loop')
    expect(run.status).toBe('completed')

    const resultRows = await readRows(service, task.id, resultTable.id)
    expect(resultRows).toEqual([
      {
        公告ID: 'A',
        公告标题: '标题A',
        正文: 'https://example.com/landing/A',
      },
      {
        公告ID: 'C',
        公告标题: '标题C',
        正文: 'https://example.com/landing/C',
      },
    ])
    const collectedRows = await readRows(service, task.id, collectedTable.id)
    expect(collectedRows.map((row) => row['公告ID'])).toEqual([
      'B',
      'A',
      'C',
    ])
    // Landing collection does not clear the transition table; the transition
    // workflow clears it after the batch returns to the transition workflow.
    expect(await readRows(service, task.id, transitionTable.id)).toHaveLength(3)
  })

  it('runs main -> transition -> landing, clears transition per batch, and keeps collected markers across runs', async () => {
    const { service, task, workflowId: mainWorkflowId, applyPlan } =
      await setup()
    const transitionTable = await service.createTaskTable(
      task.id,
      '过渡表',
      [
        { name: '公告ID', valueType: 'string', isPrimaryKey: true },
        { name: '公告标题', valueType: 'string' },
        { name: '落地页地址', valueType: 'string' },
      ],
    )
    const resultTable = await service.createTaskTable(task.id, '公告结果', [
      { name: '公告ID', valueType: 'string', isPrimaryKey: true },
      { name: '公告标题', valueType: 'string' },
      { name: '正文', valueType: 'string' },
    ])
    const collectedTable = await service.createTaskTable(task.id, '已采集表', [
      { name: '公告ID', valueType: 'string', isPrimaryKey: true },
    ])
    await service.writeTaskTableRecords(task.id, resultTable.id, [
      { 公告ID: 'OLD', 公告标题: '旧数据', 正文: '旧正文' },
    ])
    await service.writeTaskTableRecords(task.id, collectedTable.id, [
      { 公告ID: 'B' },
    ])

    const landing = await service.createWorkflow(task.id, {
      name: '落地页采集',
    })
    const transition = await service.createWorkflow(task.id, {
      name: '过渡页采集',
    })
    await applyPlan(landingLoopPlan(), landing.workflowId)
    await applyPlan(
      {
        goal: '过渡页写入批次后调用落地页并清空过渡表',
        summary: '写入过渡表批次、调用落地页流程、清空过渡表。',
        steps: [
          {
            id: 'start',
            title: '开始',
            typeKey: 'flow.start',
            reason: '入口。',
          },
          {
            id: 'write-batch',
            title: '写入过渡表当前批次',
            typeKey: 'data.table_write',
            reason: '模拟过渡页分析得到本批记录。',
            input: {
              table: '过渡表',
              rows: [
                {
                  公告ID: 'A',
                  公告标题: '标题A',
                  落地页地址: 'https://example.com/landing/A',
                },
                {
                  公告ID: 'B',
                  公告标题: '标题B',
                  落地页地址: 'https://example.com/landing/B',
                },
                {
                  公告ID: 'C',
                  公告标题: '标题C',
                  落地页地址: 'https://example.com/landing/C',
                },
              ],
              keyFields: ['公告ID'],
              autoAddFields: false,
            },
          },
          {
            id: 'run-landing',
            title: '立即调用落地页采集流程',
            typeKey: 'workflow.run',
            reason: '本批次立即遍历采集落地页。',
            input: { workflow: landing.workflowId },
          },
          {
            id: 'clear-transition',
            title: '本批完成后清空过渡表',
            typeKey: 'data.table_clear',
            reason: '过渡表仅保留当前待处理批次。',
            input: { table: '过渡表' },
          },
          {
            id: 'done',
            title: '完成',
            typeKey: 'flow.return',
            reason: '结束。',
          },
        ],
        connections: [
          {
            action: 'connect',
            sourceNodeId: 'start',
            targetNodeId: 'write-batch',
            reason: '顺序',
          },
          {
            action: 'connect',
            sourceNodeId: 'write-batch',
            targetNodeId: 'run-landing',
            reason: '顺序',
          },
          {
            action: 'connect',
            sourceNodeId: 'run-landing',
            targetNodeId: 'clear-transition',
            reason: '顺序',
          },
          {
            action: 'connect',
            sourceNodeId: 'clear-transition',
            targetNodeId: 'done',
            reason: '顺序',
          },
        ],
      },
      transition.workflowId,
    )
    await applyPlan({
      goal: '主流程清空结果表并调用过渡页采集',
      summary: '清空结果表、调用过渡页采集流程。',
      steps: [
        {
          id: 'start',
          title: '开始',
          typeKey: 'flow.start',
          reason: '入口。',
        },
        {
          id: 'clear-result',
          title: '新采集运行开始：清空结果表',
          typeKey: 'data.table_clear',
          reason: '本轮结果只保留本次采集数据。',
          input: { table: '公告结果' },
        },
        {
          id: 'run-transition',
          title: '调用过渡页采集流程',
          typeKey: 'workflow.run',
          reason: '固定调用链：主流程 -> 过渡页采集 -> 落地页采集。',
          input: { workflow: transition.workflowId },
        },
        {
          id: 'done',
          title: '完成',
          typeKey: 'flow.return',
          reason: '结束。',
        },
      ],
      connections: [
        {
          action: 'connect',
          sourceNodeId: 'start',
          targetNodeId: 'clear-result',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'clear-result',
          targetNodeId: 'run-transition',
          reason: '顺序',
        },
        {
          action: 'connect',
          sourceNodeId: 'run-transition',
          targetNodeId: 'done',
          reason: '顺序',
        },
      ],
    }, mainWorkflowId)

    await service.startRun(task.id, mainWorkflowId, { runId: 'run-main-1' })
    const firstRun = await waitForRun(service, 'run-main-1')
    expect(firstRun.status).toBe('completed')
    expect(await readRows(service, task.id, resultTable.id)).toEqual([
      {
        公告ID: 'A',
        公告标题: '标题A',
        正文: 'https://example.com/landing/A',
      },
      {
        公告ID: 'C',
        公告标题: '标题C',
        正文: 'https://example.com/landing/C',
      },
    ])
    expect(
      (await readRows(service, task.id, collectedTable.id)).map(
        (row) => row['公告ID'],
      ),
    ).toEqual(['B', 'A', 'C'])
    expect(await readRows(service, task.id, transitionTable.id)).toEqual([])
    const tablesAfterFirstRun = await service.listTaskTables(task.id)
    expect(
      tablesAfterFirstRun
        .find((table) => table.id === transitionTable.id)
        ?.fields.map((field) => field.name),
    ).toEqual(['公告ID', '公告标题', '落地页地址'])
    expect(
      tablesAfterFirstRun
        .find((table) => table.id === resultTable.id)
        ?.fields.map((field) => field.name),
    ).toEqual(['公告ID', '公告标题', '正文'])

    // A second full run clears the result table again while collected markers
    // persist, so every row is skipped and the result table stays empty.
    await service.startRun(task.id, mainWorkflowId, { runId: 'run-main-2' })
    const secondRun = await waitForRun(service, 'run-main-2')
    expect(secondRun.status).toBe('completed')
    expect(await readRows(service, task.id, resultTable.id)).toEqual([])
    expect(await readRows(service, task.id, transitionTable.id)).toEqual([])
    expect(
      (await readRows(service, task.id, collectedTable.id)).map(
        (row) => row['公告ID'],
      ),
    ).toEqual(['B', 'A', 'C'])
  })
})
