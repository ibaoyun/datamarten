import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import type { AgentRunResult } from '@datamarten/contracts'
import {
  EditConflictError,
  CapabilityRegistry,
  type TaskDocumentStore,
  type TaskMemoryEntry,
  type TaskMemoryStore,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  WorkflowService,
  type TaskTableInfo,
  type TaskTableProvider,
  type TaskTableReader,
} from '@datamarten/service'
import {
  AuthoringService,
  PlanValidationError,
  normalizeEntryProbeReport,
  type WorkflowBlueprint,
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

const validPlan: WorkflowPlan = {
  goal: '请求接口并写入结果表',
  summary: '请求、写入。',
  steps: [
    {
      id: 'request',
      title: '请求接口',
      typeKey: 'http.request',
      reason: '获取数据。',
      input: { url: 'https://example.com/api' },
    },
    {
      id: 'write',
      title: '写入结果',
      typeKey: 'data.table_write',
      reason: '保存结果。',
      input: { table: 'result', rows: '#request/body' },
      dependsOn: ['request'],
    },
  ],
}

const defaultBlueprint = {
  taskType: 'other',
  summary: '按用户目标执行工作流。',
  workflows: [
    { role: 'main', name: '主流程', responsibility: '执行用户目标。' },
  ],
  tables: [],
  stages: [],
  assumptions: [],
  openQuestions: [],
}

function isBlueprintRequest(request: unknown): boolean {
  if (request === null || typeof request !== 'object') return false
  const schema = (request as { outputSchema?: unknown }).outputSchema
  if (schema === null || typeof schema !== 'object') return false
  const required = (schema as { required?: unknown }).required
  return Array.isArray(required) && required.includes('taskType')
}

function fakeRuntime(replies: AgentRunResult[]): {
  requests: unknown[]
  allRequests: unknown[]
  run(request: unknown): Promise<AgentRunResult>
} {
  let index = 0
  const requests: unknown[] = []
  const allRequests: unknown[] = []
  return {
    requests,
    allRequests,
    async run(request) {
      allRequests.push(request)
      if (isBlueprintRequest(request)) {
        return { text: 'blueprint', structured: defaultBlueprint }
      }
      requests.push(request)
      const reply = replies[index]
      index += 1
      if (reply === undefined) throw new Error('fake runtime exhausted')
      return reply
    },
  }
}

class MemoryTableProvider implements TaskTableProvider {
  private readonly tables = new Map<string, TaskTableInfo[]>()
  private sequence = 0

  async open(taskId: string): Promise<TaskTableReader> {
    const state = this.tables.get(taskId) ?? []
    this.tables.set(taskId, state)
    const clone = (table: TaskTableInfo): TaskTableInfo => ({
      ...table,
      fields: table.fields.map((field) => ({ ...field })),
    })
    return {
      listTables: async () => state.map(clone),
      createNamedTable: async (name, fields) => {
        const existing = state.find((table) => table.name === name)
        if (existing !== undefined) {
          existing.fields = fields.map((field) => ({ ...field }))
          return { id: existing.id, name }
        }
        const id = `tbl-${++this.sequence}`
        state.push({
          id,
          name,
          count: 0,
          fields: fields.map((field) => ({ ...field })),
        })
        return { id, name }
      },
      deleteTable: async (tableId) => {
        const index = state.findIndex((table) => table.id === tableId)
        if (index >= 0) state.splice(index, 1)
      },
      updateFields: async (tableId, fields) => {
        const table = state.find((item) => item.id === tableId)
        if (table === undefined) throw new Error(`table "${tableId}" not found`)
        table.fields = fields.map((field) => ({ ...field }))
      },
      readRecords: async () => ({ rows: [], count: 0, total: 0 }),
      writeRecords: async () => 0,
      importLegacyTables: async () => ({ tables: [] }),
    }
  }
}

async function setup(
  replies: AgentRunResult[],
  options: {
    plansPath?: string
    tables?: TaskTableProvider
    taskMemoryStore?: TaskMemoryStore
  } = {},
) {
  const types = registry()
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities: types,
    ...(options.tables !== undefined ? { tables: options.tables } : {}),
    ...(options.taskMemoryStore !== undefined
      ? { taskMemories: options.taskMemoryStore }
      : {}),
  })
  const task = await service.createTask({ name: 'authoring-service' })
  const runtime = fakeRuntime(replies)
  const authoring = new AuthoringService({
    service,
    catalog: new CapabilityCatalog(types),
    nodeTypes: types,
    runtime,
    ...(options.taskMemoryStore !== undefined
      ? { taskMemoryStore: options.taskMemoryStore }
      : {}),
    ...(options.plansPath !== undefined
      ? { plansPath: options.plansPath }
      : {}),
    idFactory: (() => {
      let id = 0
      return () => `id-${++id}`
    })(),
  })
  return {
    service,
    types,
    authoring,
    runtime,
    taskId: task.id,
    workflowId: task.activeWorkflowId!,
  }
}

describe('AuthoringService', () => {
  it('plans without writing, applies one round, then undoes it', async () => {
    const { service, authoring, taskId, workflowId } = await setup([
      { text: 'plan', structured: validPlan },
    ])

    const plan = await authoring.plan({
      taskId,
      workflowId,
      goal: validPlan.goal,
    })
    expect(plan.plan.steps).toHaveLength(2)
    expect(plan.batch.issues).toEqual([])
    expect(plan.expectedRevision).toBe(0)
    expect(plan.previewDiff.nodesAdded).toHaveLength(2)
    expect(plan.previewDiffText).toContain('+ node')
    expect(plan.capabilityTrace?.snapshotRevision).toMatch(/^r/)
    expect(plan.capabilityTrace?.candidates.length).toBeGreaterThan(0)

    const before = await service.getWorkflow(taskId, workflowId)
    expect(before.nodes).toEqual([])

    const applied = await authoring.apply(plan.planId)
    expect(applied.revision).toBe(1)
    expect(applied.round.diff.nodesAdded).toHaveLength(2)
    expect(applied.round.diff.connectionsAdded).toHaveLength(1)

    const current = await service.getWorkflow(taskId, workflowId)
    expect(current.revision).toBe(1)
    expect(current.nodes).toHaveLength(2)

    const undone = await authoring.undoLast(taskId, workflowId)
    expect(undone.revision).toBe(2)
    expect(undone.diff.nodesRemoved).toHaveLength(2)
    const restored = await service.getWorkflow(taskId, workflowId)
    expect(restored.nodes).toEqual([])
  })

  it('repairs an invalid plan before returning it', async () => {
    const invalid = {
      ...validPlan,
      steps: [
        {
          ...validPlan.steps[0]!,
          typeKey: 'invented.node',
        },
      ],
    }
    const { authoring, taskId, workflowId } = await setup([
      { text: 'bad', structured: invalid },
      { text: 'good', structured: validPlan },
    ])

    const plan = await authoring.plan({
      taskId,
      workflowId,
      goal: validPlan.goal,
      maxRounds: 2,
    })
    expect(plan.attempts).toHaveLength(2)
    expect(plan.attempts[0]!.issues.join(' ')).toContain('invented.node')
    expect(plan.plan.steps).toHaveLength(2)
  })

  it('feeds previous run issues into the planner prompt', async () => {
    const { authoring, runtime, taskId, workflowId } = await setup([
      { text: 'plan', structured: validPlan },
    ])
    await authoring.plan({
      taskId,
      workflowId,
      goal: validPlan.goal,
      issues: ['node request failed: timeout'],
    })
    expect(runtime.requests[0]).toMatchObject({
      prompt: expect.stringContaining('node request failed: timeout'),
    })
  })

  it('persists pending plans across service restarts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'datamarten-plans-'))
    try {
      const plansPath = join(dir, 'authoring-plans.json')
      const first = await setup(
        [{ text: 'plan', structured: validPlan }],
        { plansPath },
      )
      const plan = await first.authoring.plan({
        taskId: first.taskId,
        workflowId: first.workflowId,
        goal: validPlan.goal,
      })

      const restored = new AuthoringService({
        service: first.service,
        catalog: new CapabilityCatalog(first.types),
        nodeTypes: first.types,
        runtime: fakeRuntime([]),
        plansPath,
      })
      const loaded = restored.getPlan(plan.planId)
      expect(loaded?.planId).toBe(plan.planId)
      expect(loaded?.plan.summary).toBe(plan.plan.summary)
      expect(loaded?.appliedAt).toBeUndefined()

      const applied = await restored.apply(plan.planId)
      expect(applied.revision).toBe(1)
      expect((await first.service.getWorkflow(first.taskId, first.workflowId)).nodes)
        .toHaveLength(2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('records direct command edits as undoable rounds', async () => {
    const { service, authoring, taskId, workflowId } = await setup([])
    const node = service.createNode('script.run', 'manual-node')
    const applied = await authoring.applyCommands(
      taskId,
      [{ op: 'add_node', node }],
      { workflowId },
    )
    expect(applied.revision).toBe(1)
    expect(applied.round.diff.nodesAdded.map((item) => item.id)).toEqual([
      'manual-node',
    ])

    const undone = await authoring.undoLast(taskId, workflowId)
    expect(undone.revision).toBe(2)
    const restored = await service.getWorkflow(taskId, workflowId)
    expect(restored.nodes).toEqual([])
  })

  it('rejects a stale plan after an external edit', async () => {
    const { service, authoring, taskId, workflowId } = await setup([
      { text: 'plan', structured: validPlan },
    ])
    const plan = await authoring.plan({
      taskId,
      workflowId,
      goal: validPlan.goal,
    })

    const node = service.createNode('script.run', 'external-node')
    await service.applyWorkflow(taskId, workflowId, 0, [
      { op: 'add_node', node },
    ])

    await expect(authoring.apply(plan.planId)).rejects.toBeInstanceOf(
      EditConflictError,
    )
    const workflow = await service.getWorkflow(taskId, workflowId)
    expect(workflow.revision).toBe(1)
    expect(workflow.nodes.map((item) => item.id)).toEqual(['external-node'])
  })

  it('loads task memory into blueprint and node planning prompts', async () => {
    const entry: TaskMemoryEntry = {
      id: 'memory-1',
      taskId: 'unused',
      scope: 'task',
      kind: 'convention',
      topic: 'tables',
      content: '标准表名必须是预采集表、结果表、已采集表',
      priority: 'high',
      status: 'active',
      source: 'user-explicit',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    const taskMemoryStore: TaskMemoryStore = {
      list: async () => [entry],
      remember: async () => {
        throw new Error('not used')
      },
      update: async () => {
        throw new Error('not used')
      },
      forget: async () => false,
      clear: async () => false,
    }
    const { authoring, runtime, taskId, workflowId } = await setup(
      [{ text: 'plan', structured: validPlan }],
      { taskMemoryStore },
    )
    await authoring.plan({
      taskId,
      workflowId,
      goal: validPlan.goal,
    })
    const prompts = runtime.allRequests
      .map((request) => JSON.stringify(request))
      .join('\n')
    expect(prompts).toContain('当前任务记忆')
    expect(prompts).toContain('标准表名必须是预采集表、结果表、已采集表')
    expect(runtime.allRequests).toHaveLength(2)
  })

  it('reuses existing blueprint tables and adds missing fields', async () => {
    const tables = new MemoryTableProvider()
    const scriptPlan: WorkflowPlan = {
      goal: '解析结果并写入结果表',
      summary: '运行解析脚本。',
      steps: [
        {
          id: 'parse',
          title: '解析结果',
          typeKey: 'script.run',
          reason: '解析输入数据。',
          input: { script: 'console.log(JSON.stringify({ ok: true }))' },
        },
      ],
    }
    const { service, authoring, taskId, workflowId } = await setup(
      [{ text: 'plan', structured: scriptPlan }],
      { tables },
    )
    const existing = await service.createTaskTable(taskId, '结果表', [
      { name: 'id', valueType: 'string', isPrimaryKey: true },
    ])
    const goal = '解析结果并写入结果表'
    const plan = await authoring.plan({
      taskId,
      workflowId,
      goal,
      blueprint: {
        taskType: 'data_processing',
        summary: goal,
        workflows: [
          { role: 'main', name: '主流程', responsibility: '解析并写入结果表' },
        ],
        tables: [
          {
            role: 'result',
            name: '结果表',
            primaryKey: ['id'],
            fields: [
              { name: 'id', valueType: 'string' },
              { name: 'title', valueType: 'string' },
            ],
          },
        ],
        stages: [],
        assumptions: [],
        openQuestions: [],
      },
    })
    expect(plan.blueprint?.tables[0]?.existingTableId).toBe(existing.id)
    const current = (await service.listTaskTables(taskId)).find(
      (table) => table.id === existing.id,
    )
    expect(current?.fields.map((field) => field.name)).toEqual([
      'id',
      'title',
    ])
    expect(plan.previewDiff.nodesAdded).toHaveLength(scriptPlan.steps.length)
  })

  it('provisions blueprint tables, creates standard collection workflows, and applies all workflows', async () => {
    const tables = new MemoryTableProvider()
    const listPlan: WorkflowPlan = {
      goal: '采集列表',
      summary: '打开列表页、写入并清空过渡表。',
      steps: [
        {
          id: 'list-open',
          title: '打开列表页',
          typeKey: 'browser.playwright.open',
          reason: '打开列表页面。',
          input: { url: 'https://example.com/notices' },
        },
        {
          id: 'list-write-transition',
          title: '写入过渡表',
          typeKey: 'data.table_write',
          reason: '写入当前批次。',
          input: { table: '过渡表', rows: [{ 公告ID: 'A-1' }] },
        },
        {
          id: 'list-clear-transition',
          title: '清空过渡表',
          typeKey: 'data.table_clear',
          reason: '本批完成后清空。',
          input: { table: '过渡表' },
        },
      ],
    }
    const detailPlan: WorkflowPlan = {
      goal: '采集详情',
      summary: '遍历过渡表、采集详情并提交知识库。',
      steps: [
        {
          id: 'detail-open',
          title: '打开详情页',
          typeKey: 'browser.playwright.open',
          reason: '打开详情页面。',
          input: { url: 'https://example.com/notices/1' },
        },
        {
          id: 'detail-reset',
          title: '重置游标',
          typeKey: 'data.table_cursor_reset',
          reason: '遍历前重置游标。',
          input: { table: '过渡表' },
        },
        {
          id: 'detail-read',
          title: '读取一条过渡记录',
          typeKey: 'data.table_read',
          reason: '逐条处理。',
          input: { table: '过渡表', moveCursor: true },
        },
        {
          id: 'detail-query-collected',
          title: '查询已采集表',
          typeKey: 'data.table_query',
          reason: '判断是否已采集。',
          input: { table: '已采集表', conditions: [] },
        },
        {
          id: 'detail-write-result',
          title: '写入结果表',
          typeKey: 'data.table_write',
          reason: '写入完整目标记录。',
          input: {
            table: '招标公告结果',
            rows: [{ 公告ID: 'A-1', 公告标题: '公告一' }],
            keyFields: ['公告ID'],
            autoAddFields: false,
          },
        },
        {
          id: 'detail-mark-collected',
          title: '登记已采集',
          typeKey: 'data.table_write',
          reason: '写入已采集表。',
          input: {
            table: '已采集表',
            rows: [{ 公告ID: 'A-1' }],
            keyFields: ['公告ID'],
            autoAddFields: false,
          },
        },
        {
          id: 'detail-submit',
          title: '提交知识库',
          typeKey: 'api.method',
          reason: '用户明确要求使用业务知识库 API。',
          input: { method: 'method-kb-notice' },
          dependsOn: ['detail-open'],
        },
      ],
    }
    const mainPlan: WorkflowPlan = {
      goal: '编排采集',
      summary: '主流程清空结果表并初始化。',
      steps: [
        {
          id: 'main-clear-result',
          title: '清空结果表',
          typeKey: 'data.table_clear',
          reason: '新一轮采集清空结果表。',
          input: { table: '招标公告结果' },
        },
        {
          id: 'main-init',
          title: '初始化',
          typeKey: 'script.run',
          reason: '初始化运行状态。',
          input: { script: 'console.log(JSON.stringify({ ok: true }))' },
        },
      ],
    }
    const { service, authoring, taskId, workflowId } = await setup(
      [
        { text: 'list', structured: listPlan },
        { text: 'detail', structured: detailPlan },
        { text: 'main', structured: mainPlan },
      ],
      { tables },
    )
    const blueprint: WorkflowBlueprint = {
      taskType: 'collection',
      summary: '采集招标公告并提交业务知识库',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '开启新采集并调用过渡页采集' },
        { role: 'transition_collect', name: '过渡页采集', responsibility: '逐批采集过渡页并写入过渡表' },
        { role: 'landing_collect', name: '落地页采集', responsibility: '遍历过渡表并采集落地页写入结果表' },
      ],
      tables: [],
      stages: [],
      assumptions: [],
      openQuestions: [],
    }
    const goal =
      '采集 https://example.com/notices 并用业务知识库API提交招标公告'
    const plan = await authoring.plan({
      taskId,
      workflowId,
      goal,
      blueprint,
      resultSchema: {
        tableName: '招标公告结果',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告标题', valueType: 'string' },
          { name: '发布时间', valueType: 'datetime' },
        ],
      },
      entryProbeReport: normalizeEntryProbeReport({
        entryUrl: 'https://example.com/notices',
        title: '公告列表',
        pageRole: 'transition',
        confidence: 0.9,
        reasons: ['存在重复公告列表项与详情链接模板'],
        transitionFields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告标题', valueType: 'string' },
          { name: '发布时间', valueType: 'datetime' },
        ],
      }),
      planningBrief: {
        goal,
        planningMode: 'full',
        target: { url: 'https://example.com/notices' },
        userConstraints: [
          {
            kind: 'mustUseWebApi',
            value: 'method-kb-notice',
            reason: '用户明确要求使用业务知识库 API',
            sourceText: '业务知识库API',
            providerName: '业务知识库',
            methodName: '招标公告提交',
          },
          {
            kind: 'mustUsePlaywright',
            value: 'https://example.com/notices',
            reason: '网站采集默认使用 Playwright',
            sourceText: goal,
          },
        ],
      },
    })

    expect(plan.blueprint?.workflows.map((item) => item.role)).toEqual(
      expect.arrayContaining(['main', 'transition_collect', 'landing_collect']),
    )
    expect(plan.blueprint?.tables.map((item) => item.role)).toEqual(
      expect.arrayContaining([
        'transition',
        'result',
        'collected_marker',
      ]),
    )
    expect(
      plan.blueprint?.tables.every((item) => item.existingTableId !== undefined),
    ).toBe(true)
    const createdTables = await service.listTaskTables(taskId)
    expect(createdTables.map((item) => item.name)).toEqual(
      expect.arrayContaining(['过渡表', '招标公告结果', '已采集表']),
    )
    const collectedTable = plan.blueprint?.tables.find(
      (item) => item.role === 'collected_marker',
    )
    expect(collectedTable?.fields.map((item) => item.name)).toEqual(['公告ID'])
    const transitionTable = plan.blueprint?.tables.find(
      (item) => item.role === 'transition',
    )
    expect(transitionTable?.primaryKey).toEqual(['公告ID'])
    expect(transitionTable?.fields.map((item) => item.name)).toEqual(
      expect.arrayContaining(['公告ID', '落地页地址']),
    )
    const resultTable = plan.blueprint?.tables.find(
      (item) => item.role === 'result',
    )
    expect(resultTable?.name).toBe('招标公告结果')
    expect(resultTable?.primaryKey).toEqual(['公告ID'])
    expect(resultTable?.fields.map((item) => item.name)).toEqual([
      '公告ID',
      '公告标题',
      '发布时间',
    ])
    const task = await service.getTask(taskId)
    expect(task.workflows).toHaveLength(3)
    expect(plan.subplans).toHaveLength(3)

    const applied = await authoring.apply(plan.planId)
    expect(applied.workflows).toHaveLength(3)
    const taskAfter = await service.getTask(taskId)
    const detailWorkflow = taskAfter.workflows.find(
      (item) => item.name === '落地页采集',
    )
    expect(detailWorkflow).toBeDefined()
    const detail = await service.getWorkflow(taskId, detailWorkflow!.id)
    expect(
      detail.nodes.some(
        (node) =>
          node.typeKey === 'api.method' &&
          Array.isArray((node.input as { children?: unknown }).children) &&
          ((node.input as {
            children: Array<{ name?: unknown; value?: unknown }>
          }).children).some(
            (child) =>
              child.name === 'method' && child.value === 'method-kb-notice',
          ),
      ),
    ).toBe(true)
    expect(taskAfter.activeWorkflowId).toBe(workflowId)
  })

  it('requires a confirmed result schema before planning a new collection flow', async () => {
    const { authoring, taskId, workflowId } = await setup([])
    const blueprint: WorkflowBlueprint = {
      taskType: 'collection',
      summary: '采集招标公告',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '编排采集' },
      ],
      tables: [],
      stages: [],
      assumptions: [],
      openQuestions: [],
    }
    await expect(
      authoring.plan({
        taskId,
        workflowId,
        goal: '采集 https://example.com/notices',
        blueprint,
      }),
    ).rejects.toBeInstanceOf(PlanValidationError)
  })

  it('requires an entry probe report after the result schema is confirmed', async () => {
    const { authoring, taskId, workflowId } = await setup([])
    const blueprint: WorkflowBlueprint = {
      taskType: 'collection',
      summary: '采集招标公告',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '编排采集' },
      ],
      tables: [],
      stages: [],
      assumptions: [],
      openQuestions: [],
    }
    await expect(
      authoring.plan({
        taskId,
        workflowId,
        goal: '采集 https://example.com/notices',
        blueprint,
        resultSchema: {
          tableName: '公告结果',
          uniqueKey: ['公告ID'],
          fields: [{ name: '公告ID', valueType: 'string' }],
        },
      }),
    ).rejects.toBeInstanceOf(PlanValidationError)
  })

  it('adds only confirmed missing result fields to an existing table', async () => {
    const tables = new MemoryTableProvider()
    const { service, authoring, taskId, workflowId } = await setup(
      [{ text: 'plan', structured: validPlan }],
      { tables },
    )
    const existing = await service.createTaskTable(taskId, '公告结果', [
      { name: '公告ID', valueType: 'string', isPrimaryKey: true },
      { name: '旧字段', valueType: 'string' },
    ])
    const blueprint: WorkflowBlueprint = {
      taskType: 'other',
      summary: '使用已有结果表',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '执行目标。' },
      ],
      tables: [
        {
          role: 'result',
          name: '公告结果',
          primaryKey: ['公告ID'],
          fields: [{ name: '公告ID', valueType: 'string' }],
        },
      ],
      stages: [],
      assumptions: [],
      openQuestions: [],
    }
    const plan = await authoring.plan({
      taskId,
      workflowId,
      goal: validPlan.goal,
      blueprint,
      resultSchema: {
        tableId: existing.id,
        tableName: '公告结果',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告标题', valueType: 'string' },
          { name: '发布时间', valueType: 'datetime' },
        ],
      },
    })
    expect(
      plan.blueprint?.tables.find((table) => table.role === 'result')
        ?.existingTableId,
    ).toBe(existing.id)
    const updated = (await service.listTaskTables(taskId)).find(
      (table) => table.id === existing.id,
    )
    expect(updated?.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '旧字段',
      '公告标题',
      '发布时间',
    ])
  })
})
