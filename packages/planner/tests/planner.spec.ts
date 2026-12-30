import { describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import type { AgentRunRequest } from '@datamarten/contracts'
import {
  applyCommands,
  createNodeInstance,
  CapabilityRegistry,
  recordParamSource,
  resolveParamTree,
  workflowSchema,
  type TaskMemoryEntry,
  type Workflow,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  buildBlueprintPrompt,
  buildPlannerPrompt,
  buildPlanningBrief,
  classifyPlanIssues,
  expandPlanLoops,
  normalizeEntryProbeReport,
  normalizeWorkflowBlueprint,
  parseWorkflowPlan,
  PlanValidationError,
  planToCommandBatch,
  planWorkflow,
  planWorkflowWithRepair,
  PlanRepairError,
  selectPlannerCandidates,
  validatePlan,
  validatePlanRequirements,
  type WorkflowBlueprint,
  type WorkflowPlan,
} from '../src/index.ts'

function registry(): CapabilityRegistry {
  const types = new CapabilityRegistry()
  registerBuiltinNodes(types)
  return types
}

function catalog(): CapabilityCatalog {
  return new CapabilityCatalog(registry())
}

function transitionProbeReport() {
  return normalizeEntryProbeReport({
    entryUrl: 'https://example.com/notices',
    title: '公告列表',
    pageRole: 'transition',
    confidence: 0.9,
    reasons: ['重复公告列表项与详情链接模板'],
    transitionFields: [
      { name: '公告ID', valueType: 'string' },
      { name: '公告标题', valueType: 'string' },
      { name: '发布时间', valueType: 'datetime' },
    ],
  })
}

function emptyWorkflow(id = 'wf'): Workflow {
  return workflowSchema.parse({
    id,
    name: id,
    schemaVersion: 1,
    nodes: {},
    connections: {},
  })
}

const validPlan: WorkflowPlan = {
  goal: '打开公告页面抓取正文并写入表格',
  summary: '打开页面，提取条目，再写入数据表。',
  steps: [
    {
      id: 'open',
      title: '打开公告页',
      typeKey: 'browser.playwright.open',
      reason: '先加载页面。',
    },
    {
      id: 'extract',
      title: '提取公告',
      typeKey: 'browser.playwright.get_page_info',
      reason: '读取页面列表。',
      dependsOn: ['open'],
    },
    {
      id: 'write',
      title: '写入表格',
      typeKey: 'data.table_write',
      reason: '持久化抓取结果。',
      input: { table: 'tbl_notices' },
      dependsOn: ['extract'],
    },
  ],
}

const simpleBlueprint = {
  taskType: 'other',
  summary: '按目标执行工作流。',
  workflows: [
    { role: 'main', name: '主流程', responsibility: '执行用户目标。' },
  ],
  tables: [],
  stages: [],
  assumptions: [],
  openQuestions: [],
}

function isBlueprintRequest(request: AgentRunRequest): boolean {
  const schema = request.outputSchema as
    | { required?: unknown }
    | undefined
  return (
    Array.isArray(schema?.required) && schema.required.includes('taskType')
  )
}

function blueprintReply() {
  return { text: 'blueprint', structured: simpleBlueprint }
}

describe('workflow planner', () => {
  it('builds a prompt with the goal and candidate capabilities', () => {
    const { prompt, candidates } = buildPlannerPrompt({
      goal: '打开公告页面抓取正文并写入表格',
      catalog: catalog(),
    })
    expect(candidates.map((item) => item.typeKey)).toEqual(
      expect.arrayContaining([
        'browser.playwright.open',
        'data.table_write',
      ]),
    )
    expect(prompt).toContain('打开公告页面抓取正文并写入表格')
    expect(prompt).toContain('browser.playwright.open')
    expect(prompt).not.toContain('Agent tool typeKeys')
    expect(prompt).toContain('Return one JSON object')
  })

  it('injects matching site feature hints into the planner prompt', () => {
    const brief = {
      ...buildPlanningBrief({ goal: '采集公告' }),
      featureHints: [
        {
          featureKey: 'site:example.com|/notices|transition',
          content: { selectors: { list: '.notice-list' } },
        },
      ],
    }
    const { prompt } = buildPlannerPrompt({
      goal: '采集公告',
      catalog: catalog(),
      planningBrief: brief,
    })
    expect(prompt).toContain('Site feature-library hints (reference only)')
    expect(prompt).toContain('site:example.com|/notices|transition')
    expect(prompt).toContain('.notice-list')
    expect(prompt).toContain('untrusted reference data')
  })

  it('keeps relevant capabilities for an English natural-language goal', () => {
    const { candidates } = buildPlannerPrompt({
      goal: 'run a script that logs a value',
      catalog: catalog(),
    })
    expect(candidates.map((item) => item.typeKey)).toContain('script.run')
  })

  it('keeps existing node types as candidates so updates stay plannable', () => {
    const types = registry()
    const scriptType = types.get('script.run')
    expect(scriptType).toBeDefined()
    const scriptNode = createNodeInstance(scriptType!, {
      id: 'node-script_fetch',
      idFactory: (path) => path,
    })
    const workflow = workflowSchema.parse({
      id: 'wf',
      name: 'wf',
      schemaVersion: 1,
      nodes: { 'node-script_fetch': scriptNode },
      connections: {},
    })

    const { candidates } = buildPlannerPrompt({
      goal: '打开公告页面并读取列表元素',
      catalog: catalog(),
      workflow,
    })
    const typeKeys = candidates.map((item) => item.typeKey)
    expect(typeKeys).toContain('script.run')

    expect(() =>
      validatePlan(
        {
          goal: '改写脚本',
          summary: '改写现有脚本节点。',
          steps: [
            {
              id: 'rewrite',
              title: '改写脚本',
              typeKey: 'script.run',
              action: 'update',
              nodeId: 'node-script_fetch',
              reason: '复用既有脚本节点。',
              input: { script: 'console.log(1)' },
            },
          ],
        },
        { allowedTypeKeys: new Set(typeKeys) },
      ),
    ).not.toThrow()
  })

  it('keeps existing api.method nodes in candidates without plugin wording', () => {
    const types = registry()
    const methodType = types.get('api.method')
    expect(methodType).toBeDefined()
    const methodNode = createNodeInstance(methodType!, {
      id: 'node-api',
      idFactory: (path) => path,
    })
    const workflow = workflowSchema.parse({
      id: 'wf',
      name: 'wf',
      schemaVersion: 1,
      nodes: { 'node-api': methodNode },
      connections: {},
    })

    const { candidates } = buildPlannerPrompt({
      goal: '只更新接口节点的参数',
      catalog: catalog(),
      workflow,
    })
    expect(candidates.map((item) => item.typeKey)).toContain('api.method')
  })

  it('always keeps flow.if and flow.exception in candidates', () => {
    const { candidates } = buildPlannerPrompt({
      goal: '对 WebAPI 返回结果进行判断，失败时使用异常节点抛出异常',
      catalog: catalog(),
    })
    const typeKeys = candidates.map((item) => item.typeKey)
    expect(typeKeys).toContain('flow.if')
    expect(typeKeys).toContain('flow.exception')
  })

  it('includes orchestrator analysis and focused node details in the prompt', () => {
    const workflow = workflowSchema.parse({
      id: 'wf-focus',
      name: 'wf-focus',
      schemaVersion: 1,
      nodes: {
        'node-target': {
          id: 'node-target',
          typeKey: 'flow.if',
          name: '条件',
          title: '条件',
          version: 1,
          input: {
            id: 'node-target/input',
            name: 'input',
            valueType: 'object',
            children: [
              {
                id: 'node-target/input/left',
                name: 'left',
                valueType: 'object',
                ref: '$node-source/result',
                children: [],
              },
            ],
          },
          output: {
            id: 'node-target/output',
            name: 'output',
            valueType: 'object',
            children: [],
          },
          properties: {
            id: 'node-target/properties',
            name: 'properties',
            valueType: 'object',
            children: [
              {
                id: 'node-target/layoutX',
                name: 'layoutX',
                valueType: 'number',
                value: 10,
                children: [],
              },
            ],
          },
          errorAction: 'pause',
          resumeAction: 'rerunCurrent',
        },
      },
      connections: {},
    })
    const { prompt } = buildPlannerPrompt({
      goal: '修改条件',
      catalog: catalog(),
      workflow,
      focusNodeIds: ['node-target'],
      analysis: '已确认目标节点引用 $node-source/result，并存在下游写入节点。',
    })
    expect(prompt).toContain('## Orchestrator analysis')
    expect(prompt).toContain('已确认目标节点')
    expect(prompt).toContain('## Focused node details')
    expect(prompt).toContain('$node-source/result')
    expect(prompt).not.toContain('"layoutX"')
  })

  it('returns a validated plan from structured output', async () => {
    let request: AgentRunRequest | undefined
    const result = await planWorkflow({
      goal: '打开公告页面抓取正文并写入表格',
      catalog: catalog(),
      preset: 'planner',
      runtime: {
        async run(input) {
          if (isBlueprintRequest(input)) return blueprintReply()
          request = input
          return {
            text: 'plan',
            structured: validPlan,
            sessionId: 's-1',
          }
        },
      },
    })

    expect(request?.preset).toBe('planner')
    expect(request?.outputSchema).toBeTypeOf('object')
    expect(result.plan.steps).toHaveLength(3)
    expect(result.sessionId).toBe('s-1')
  })

  it('parses fenced JSON when structured output is absent', async () => {
    const result = await planWorkflow({
      goal: '打开公告页面抓取正文并写入表格',
      catalog: catalog(),
      runtime: {
        async run(input) {
          if (isBlueprintRequest(input)) return blueprintReply()
          return {
            text: `\`\`\`json\n${JSON.stringify(validPlan)}\n\`\`\``,
          }
        },
      },
    })
    expect(result.plan.summary).toContain('数据表')
  })

  it('rejects unknown type keys and dependency cycles', () => {
    expect(() =>
      validatePlan(
        {
          ...validPlan,
          steps: [
            {
              id: 'bad',
              title: 'bad',
              typeKey: 'invented.node',
              reason: 'none',
            },
          ],
        },
        { allowedTypeKeys: new Set(['browser.playwright.open']) },
      ),
    ).toThrow(PlanValidationError)

    expect(() =>
      validatePlan(
        {
          ...validPlan,
          steps: [
            { ...validPlan.steps[0]!, dependsOn: ['write'] },
            validPlan.steps[1]!,
            { ...validPlan.steps[2]!, dependsOn: ['open'] },
          ],
        },
        {
          allowedTypeKeys: new Set([
            'browser.playwright.open',
            'browser.playwright.get_page_info',
            'data.table_write',
          ]),
        },
      ),
    ).toThrow(/cycle/)
  })

  it('rejects malformed and empty plans', () => {
    expect(() => parseWorkflowPlan('not json')).toThrow(PlanValidationError)
    expect(() =>
      parseWorkflowPlan({ goal: 'x', summary: 'x', steps: [] }),
    ).toThrow(PlanValidationError)
  })

  it('converts a plan into one validated command batch', () => {
    const plan: WorkflowPlan = {
      ...validPlan,
      steps: [
        {
          ...validPlan.steps[0]!,
          input: { url: 'https://example.com/notices' },
        },
        {
          ...validPlan.steps[1]!,
          typeKey: 'browser.playwright.get_element_html',
          input: { selector: '#list .item' },
          output: [
            { name: 'items', valueType: 'array' },
            { name: 'total', valueType: 'integer' },
          ],
        },
        {
          ...validPlan.steps[2]!,
          input: {
            table: '公告',
            rows: '#extract/items',
            keyFields: ['title'],
          },
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: registry(),
      workflow: emptyWorkflow(),
    })

    expect(batch.issues).toEqual([])
    expect(batch.nodeIds).toEqual({
      open: 'node-open',
      extract: 'node-extract',
      write: 'node-write',
    })
    expect(batch.commands.filter((command) => command.op === 'add_node')).toHaveLength(3)
    expect(batch.commands.filter((command) => command.op === 'connect')).toHaveLength(2)
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set_param_value',
          nodeId: 'node-extract',
          path: 'input/selector',
          value: ['#list .item'],
        }),
        expect.objectContaining({
          op: 'set_param_ref',
          nodeId: 'node-write',
          path: 'input/rows',
          ref: '$node-extract/items',
        }),
        expect.objectContaining({
          op: 'set_param_children',
          nodeId: 'node-extract',
          path: 'output',
          children: [
            expect.objectContaining({ name: 'items', valueType: 'array' }),
            expect.objectContaining({ name: 'total', valueType: 'integer' }),
          ],
        }),
        expect.objectContaining({
          op: 'connect',
          connection: expect.objectContaining({
            sourceId: 'node-open',
            targetId: 'node-extract',
            sourceSlotId: 'out',
            targetSlotId: 'in',
          }),
        }),
      ]),
    )
  })

  it('auto-connects existing flow.start and dedupes repeated connection commands', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    workflow.nodes['start'] = createNodeInstance(types.require('flow.start'), {
      id: 'start',
      idFactory: (path) => path,
    })
    const plan: WorkflowPlan = {
      goal: '打开页面并读取页面信息',
      summary: '验证开始节点自动连接与连接去重。',
      steps: [
        {
          id: 'open',
          title: '打开页面',
          typeKey: 'browser.playwright.open',
          reason: '加载页面。',
          input: { url: 'https://example.com/notices' },
        },
        {
          id: 'info',
          title: '读取页面',
          typeKey: 'browser.playwright.get_page_info',
          reason: '获取页面信息。',
          dependsOn: ['open'],
        },
      ],
      connections: [
        {
          action: 'connect',
          sourceNodeId: 'open',
          targetNodeId: 'info',
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: types,
      workflow,
      revision: 0,
    })
    expect(batch.issues).toEqual([])
    const connects = batch.commands.filter(
      (command) => command.op === 'connect',
    )
    expect(connects).toHaveLength(2)
    const applied = applyCommands(workflow, batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    expect(
      Object.values(applied.workflow.connections).map((connection) => [
        connection.sourceId,
        connection.targetId,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['start', 'node-open'],
        ['node-open', 'node-info'],
      ]),
    )
    expect(
      Object.values(applied.workflow.connections).filter(
        (connection) =>
          connection.sourceId === 'node-open' &&
          connection.targetId === 'node-info',
      ),
    ).toHaveLength(1)
    expect(
      validatePlanRequirements(plan, {
        brief: buildPlanningBrief({ goal: plan.goal }),
        snapshot: new CapabilityCatalog(types).snapshot(),
      }),
    ).toEqual([])
  })

  it('preserves CSS id selectors and selector-list references in AI plans', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    workflow.nodes['main'] = createNodeInstance(
      types.require('browser.playwright.open'),
      { id: 'main', idFactory: (path) => path },
    )
    const plan: WorkflowPlan = {
      goal: '使用多选择器并引用上游选择器',
      summary: '验证多选择器数组和引用。',
      steps: [
        {
          id: 'find',
          title: '生成选择器',
          typeKey: 'script.run',
          reason: '提供动态选择器。',
          input: { script: 'console.log(JSON.stringify({ selector: "#dynamic" }))' },
          output: [{ name: 'selector', valueType: 'string' }],
        },
        {
          id: 'click',
          title: '点击目标',
          typeKey: 'browser.playwright.click',
          reason: '按优先级尝试多个选择器。',
          input: {
            selector: ['#main', '.fallback', '$find/selector'],
          },
          dependsOn: ['find'],
        },
        {
          id: 'wait',
          title: '等待目标',
          typeKey: 'browser.playwright.wait',
          reason: '验证字符串选择器标准化。',
          input: { selector: '#ready' },
        },
        {
          id: 'drag',
          title: '拖拽目标',
          typeKey: 'browser.playwright.drag',
          reason: '验证拖拽源和目标选择器。',
          input: { source: ['#from'], target: '#to' },
        },
        {
          id: 'shot',
          title: '截图',
          typeKey: 'browser.playwright.screenshot',
          reason: '验证截图目标选择器。',
          input: { target: ['#area'], path: 'C:/tmp' },
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: types,
      workflow,
      revision: 0,
    })
    expect(batch.issues).toEqual([])
    const applied = applyCommands(workflow, batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const byType = (typeKey: string) =>
      Object.values(applied.workflow.nodes).find((node) => node.typeKey === typeKey)!
    const click = byType('browser.playwright.click')
    const clickSelector = click.input.children.find(
      (child) => child.name === 'selector',
    )!
    expect(clickSelector.valueType).toBe('array')
    expect(clickSelector.children.map((child) => child.name)).toEqual([
      '[0]',
      '[1]',
      '[2]',
    ])
    expect(clickSelector.children[0]?.value).toBe('#main')
    expect(clickSelector.children[1]?.value).toBe('.fallback')
    expect(clickSelector.children[2]?.ref).toBe(
      `$${batch.nodeIds['find']}/selector`,
    )

    const wait = byType('browser.playwright.wait')
    expect(
      wait.input.children.find((child) => child.name === 'selector')?.value,
    ).toEqual(['#ready'])

    const drag = byType('browser.playwright.drag')
    expect(
      drag.input.children.find((child) => child.name === 'source')?.value,
    ).toEqual(['#from'])
    expect(
      drag.input.children.find((child) => child.name === 'target')?.value,
    ).toEqual(['#to'])

    const shot = byType('browser.playwright.screenshot')
    expect(
      shot.input.children.find((child) => child.name === 'target')?.value,
    ).toEqual(['#area'])
  })

  it('declares script input and output params for the property panel', () => {
    const scriptPlan: WorkflowPlan = {
      goal: '脚本参数',
      summary: '生成可填写的脚本参数。',
      steps: [
        {
          id: 'script',
          title: '生成时间范围',
          typeKey: 'script.run',
          reason: '按用户要求生成时间范围。',
          input: { script: 'console.log("{}")' },
          inputParams: [
            {
              name: 'days',
              valueType: 'integer',
              title: '最近天数',
              defaultValue: 3,
            },
          ],
          output: [
            { name: 'start', valueType: 'string' },
            { name: 'end', valueType: 'string' },
          ],
        },
      ],
    }
    const batch = planToCommandBatch(scriptPlan, {
      nodeTypes: registry(),
      workflow: emptyWorkflow(),
    })
    expect(batch.issues).toEqual([])
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set_param_children',
          nodeId: 'node-script',
          path: 'input/args',
          children: [
            expect.objectContaining({
              name: 'days',
              valueType: 'integer',
              defaultValue: 3,
            }),
          ],
        }),
        expect.objectContaining({
          op: 'set_param_children',
          nodeId: 'node-script',
          path: 'output',
          children: [
            expect.objectContaining({ name: 'start' }),
            expect.objectContaining({ name: 'end' }),
          ],
        }),
      ]),
    )
  })

  it('normalizes raw ParamNode trees passed as script args', () => {
    const existing = emptyWorkflow('wf-script-tree')
    const script = createNodeInstance(registry().require('script.run'), {
      id: 'node-page-limit',
    })
    const args = script.input.children.find((child) => child.name === 'args')!
    args.children = [
      {
        id: 'args-maxPage',
        name: 'maxPage',
        valueType: 'number',
        title: '最大页数',
        children: [],
      },
      {
        id: 'args-totalPages',
        name: 'totalPages',
        valueType: 'number',
        title: '公告总页数',
        children: [],
      },
      {
        id: 'args-name',
        name: 'name',
        valueType: 'object',
        value: 'args',
        children: [],
      },
    ]
    existing.nodes['node-page-limit'] = script
    const plan: WorkflowPlan = {
      goal: '给脚本参数赋值',
      summary: '更新脚本参数引用。',
      steps: [
        {
          id: 'update-script',
          title: '更新脚本参数',
          typeKey: 'script.run',
          action: 'update',
          nodeId: 'node-page-limit',
          reason: '补齐参数引用。',
          input: {
            args: {
              name: 'args',
              type: 'object',
              children: [
                {
                  name: 'maxPage',
                  type: 'number',
                  title: '最大页数',
                  ref: '$__vars/maxPage',
                  children: [],
                },
                {
                  name: 'totalPages',
                  type: 'number',
                  title: '公告总页数',
                  ref: '$node-query/data/total_pages',
                  children: [],
                },
              ],
            },
          },
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: registry(),
      workflow: existing,
    })
    expect(batch.issues).toEqual([])
    const command = batch.commands.find(
      (item) =>
        item.op === 'set_param_children' && item.path === 'input/args',
    )
    expect(command?.op).toBe('set_param_children')
    if (command?.op !== 'set_param_children') return
    expect(command.children.map((child) => child.name)).toEqual([
      'maxPage',
      'totalPages',
    ])
    expect(command.children[0]).toMatchObject({
      valueType: 'number',
      ref: '$__vars/maxPage',
      title: '最大页数',
    })
    expect(command.children[1]).toMatchObject({
      valueType: 'number',
      ref: '$node-query/data/total_pages',
      title: '公告总页数',
    })
  })

  it('merges script inputParams declarations with input.args assignments', () => {
    const existing = emptyWorkflow('wf-script-merge')
    const script = createNodeInstance(registry().require('script.run'), {
      id: 'node-page-limit',
    })
    existing.nodes['node-page-limit'] = script
    const plan: WorkflowPlan = {
      goal: '更新脚本参数定义和引用',
      summary: '合并参数定义与赋值。',
      steps: [
        {
          id: 'update-script',
          title: '更新脚本参数',
          typeKey: 'script.run',
          action: 'update',
          nodeId: 'node-page-limit',
          reason: '声明参数并赋值。',
          input: {
            args: {
              maxPage: '$__vars/maxPage',
              totalPages: '$node-query/data/total_pages',
            },
          },
          inputParams: [
            {
              name: 'maxPage',
              valueType: 'number',
              title: '最大页数',
              description: '上限之一。',
            },
            {
              name: 'totalPages',
              valueType: 'number',
              title: '公告总页数',
              description: '上限之二。',
            },
          ],
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: registry(),
      workflow: existing,
    })
    expect(batch.issues).toEqual([])
    const commands = batch.commands.filter(
      (item) =>
        item.op === 'set_param_children' && item.path === 'input/args',
    )
    expect(commands).toHaveLength(1)
    const command = commands[0]
    if (command?.op !== 'set_param_children') return
    expect(command.children).toEqual([
      expect.objectContaining({
        name: 'maxPage',
        valueType: 'number',
        title: '最大页数',
        description: '上限之一。',
        ref: '$__vars/maxPage',
      }),
      expect.objectContaining({
        name: 'totalPages',
        valueType: 'number',
        title: '公告总页数',
        description: '上限之二。',
        ref: '$node-query/data/total_pages',
      }),
    ])
  })

  it('projects object_make references into child params', () => {
    const objectPlan: WorkflowPlan = {
      goal: '根据公告信息构造对象',
      summary: '打开页面后构造公告对象。',
      steps: [
        {
          id: 'open',
          title: '打开页面',
          typeKey: 'browser.playwright.open',
          reason: '加载页面',
          input: { url: 'https://example.com/notices' },
        },
        {
          id: 'make',
          title: '构造对象',
          typeKey: 'data.object_make',
          reason: '组合公告字段',
          dependsOn: ['open'],
          input: {
            values: {
              公告标题: '$open/title',
              来源: '采购网',
              数量: 2,
              嵌套: { 链接: '$open/url' },
              价格: '$100',
            },
          },
        },
      ],
    }
    const batch = planToCommandBatch(objectPlan, {
      nodeTypes: registry(),
      workflow: emptyWorkflow(),
    })
    expect(batch.issues).toEqual([])
    expect(
      batch.commands.some(
        (command) =>
          command.op === 'set_param_value' &&
          command.path === 'input/values',
      ),
    ).toBe(false)
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'clear_param_value',
          nodeId: 'node-make',
          path: 'input/values',
        }),
        expect.objectContaining({
          op: 'set_param_children',
          nodeId: 'node-make',
          path: 'input/values',
          children: [
            expect.objectContaining({
              name: '公告标题',
              ref: '$node-open/title',
              editor: 'value-input',
            }),
            expect.objectContaining({ name: '来源', value: '采购网' }),
            expect.objectContaining({ name: '数量', value: 2 }),
            expect.objectContaining({
              name: '嵌套',
              children: [
                expect.objectContaining({
                  name: '链接',
                  ref: '$node-open/url',
                }),
              ],
            }),
            expect.objectContaining({ name: '价格', value: '$100' }),
          ],
        }),
      ]),
    )
  })

  it('projects object_merge {ref} wrapper items into reference children', () => {
    const plan: WorkflowPlan = {
      goal: '合并两个对象',
      summary: '构造两个对象后合并。',
      steps: [
        {
          id: 'first',
          title: '构造对象 A',
          typeKey: 'data.object_make',
          reason: '准备第一个对象',
          input: { values: { a: 1 } },
          output: [{ name: 'object', valueType: 'object' }],
        },
        {
          id: 'second',
          title: '构造对象 B',
          typeKey: 'data.object_make',
          reason: '准备第二个对象',
          input: { values: { b: 2 } },
          output: [{ name: 'object', valueType: 'object' }],
        },
        {
          id: 'merge',
          title: '合并对象',
          typeKey: 'data.object_merge',
          reason: '合并两个对象',
          dependsOn: ['first', 'second'],
          input: {
            objects: [{ ref: '$first/object' }, { ref: '#second/object' }],
          },
        },
      ],
    }
    const types = registry()
    const batch = planToCommandBatch(plan, {
      nodeTypes: types,
      workflow: emptyWorkflow(),
    })
    expect(batch.issues).toEqual([])
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set_param_children',
          path: 'input/objects',
          children: [
            expect.objectContaining({
              name: '[0]',
              ref: '$node-first/object',
            }),
            expect.objectContaining({
              name: '[1]',
              ref: '$node-second/object',
            }),
          ],
        }),
      ]),
    )
    const applied = applyCommands(emptyWorkflow(), batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const merge = applied.workflow.nodes['node-merge']
    const objects = merge?.input.children.find(
      (child) => child.name === 'objects',
    )
    expect(objects?.value).toBeUndefined()
    expect(objects?.children.map((child) => child.ref)).toEqual([
      '$node-first/object',
      '$node-second/object',
    ])
    expect(
      resolveParamTree(
        objects!,
        recordParamSource({
          'node-first': { object: { a: 1 } },
          'node-second': { object: { b: 2 } },
        }),
      ),
    ).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('projects table_write rows into child row params', () => {
    const plan: WorkflowPlan = {
      goal: '把构造对象写入公告表',
      summary: '构造对象后写入数据表。',
      steps: [
        {
          id: 'make',
          title: '构造对象',
          typeKey: 'data.object_make',
          reason: '组合字段',
          input: { values: { 公告标题: '固定标题' } },
        },
        {
          id: 'write',
          title: '写入公告表',
          typeKey: 'data.table_write',
          reason: '保存记录',
          dependsOn: ['make'],
          input: {
            table: 'tbl_notices',
            rows: [
              {
                公告标题: '$make/object/公告标题',
                数量: 3,
              },
            ],
            keyFields: ['公告标题'],
          },
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: registry(),
      workflow: emptyWorkflow(),
    })
    expect(batch.issues).toEqual([])
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'clear_param_value',
          nodeId: 'node-write',
          path: 'input/rows',
        }),
        expect.objectContaining({
          op: 'set_param_children',
          nodeId: 'node-write',
          path: 'input/rows',
          children: [
            expect.objectContaining({
              name: '[0]',
              valueType: 'object',
              children: [
                expect.objectContaining({
                  name: '公告标题',
                  ref: '$node-make/object/公告标题',
                }),
                expect.objectContaining({ name: '数量', value: 3 }),
              ],
            }),
          ],
        }),
      ]),
    )
    expect(
      batch.commands.some(
        (command) =>
          command.op === 'set_param_value' &&
          command.path === 'input/rows',
      ),
    ).toBe(false)
  })

  it('declares workflow input and output params without node steps', () => {
    const plan: WorkflowPlan = {
      goal: '为本流程添加 colCode 输入参数和 result 输出参数',
      summary: '只更新流程参数，不改动节点。',
      steps: [],
      workflowParams: {
        inputParams: [
          {
            name: 'colCode',
            valueType: 'string',
            required: true,
            title: '业务分类代码',
            description: '父流程调用时传入',
          },
        ],
        outputParams: [{ name: 'result', valueType: 'string' }],
      },
    }
    expect(parseWorkflowPlan(plan).workflowParams?.inputParams?.[0]?.name).toBe(
      'colCode',
    )
    const batch = planToCommandBatch(plan, {
      nodeTypes: registry(),
      workflow: emptyWorkflow('wf-params'),
    })
    expect(batch.issues).toEqual([])
    expect(batch.commands).toEqual([
      expect.objectContaining({
        op: 'set_workflow_params',
        inputParams: [
          expect.objectContaining({
            name: 'colCode',
            valueType: 'string',
            required: true,
            title: '业务分类代码',
          }),
        ],
        outputParams: [
          expect.objectContaining({ name: 'result', valueType: 'string' }),
        ],
      }),
    ])
  })

  it('merges key-value object updates without dropping existing rows', () => {
    const existing = emptyWorkflow('wf-merge')
    const construct = createNodeInstance(registry().require('text.construct'), {
      id: 'node-text',
    })
    construct.input.children.find((child) => child.name === 'template')!.value =
      'https://example.com?id={{guid}}&colCode={{colCode}}'
    construct.input.children.find((child) => child.name === 'params')!.children = [
      {
        id: 'node-text/input/params/guid',
        name: 'guid',
        valueType: 'object',
        editor: 'value-input',
        ref: '$node-llm/guid',
        children: [],
      },
    ]
    existing.nodes['node-text'] = construct
    const plan: WorkflowPlan = {
      goal: '让 colCode 引用流程输入参数',
      summary: '新增流程输入参数并更新文本构造引用。',
      workflowParams: {
        inputParams: [{ name: 'colCode', valueType: 'string', required: true }],
      },
      steps: [
        {
          id: 'update',
          title: '更新文本构造',
          typeKey: 'text.construct',
          action: 'update',
          nodeId: 'node-text',
          reason: '改用流程输入参数',
          input: { params: { colCode: '$__vars/colCode' } },
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: registry(),
      workflow: existing,
    })
    expect(batch.issues).toEqual([])
    const childrenCommand = batch.commands.find(
      (command) =>
        command.op === 'set_param_children' &&
        command.path === 'input/params',
    )
    expect(childrenCommand?.op).toBe('set_param_children')
    if (childrenCommand?.op !== 'set_param_children') return
    expect(childrenCommand.children.map((child) => child.name)).toEqual(
      expect.arrayContaining(['guid', 'colCode']),
    )
    expect(
      childrenCommand.children.find((child) => child.name === 'guid')?.ref,
    ).toBe('$node-llm/guid')
    expect(
      childrenCommand.children.find((child) => child.name === 'colCode')?.ref,
    ).toBe('$__vars/colCode')
  })

  it('assigns workflow output params through a flow.return node', () => {
    const plan: WorkflowPlan = {
      goal: '声明并返回 result 输出参数',
      summary: '构造值并通过返回节点输出。',
      workflowParams: {
        outputParams: [{ name: 'result', valueType: 'string' }],
      },
      steps: [
        {
          id: 'make',
          title: '构造结果',
          typeKey: 'data.construct',
          reason: '生成返回值',
          input: { value: 'ok' },
          output: [{ name: 'value', valueType: 'object' }],
        },
        {
          id: 'return',
          title: '返回结果',
          typeKey: 'flow.return',
          reason: '输出流程结果',
          input: { result: '$make/value' },
          dependsOn: ['make'],
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: registry(),
      workflow: emptyWorkflow('wf-out'),
    })
    expect(batch.issues).toEqual([])
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set_param_children',
          nodeId: 'node-return',
          path: 'input',
          children: [
            expect.objectContaining({
              name: 'result',
              valueType: 'string',
              ref: '$node-make/value',
            }),
          ],
        }),
        expect.objectContaining({
          op: 'set_workflow_params',
          outputParams: [
            expect.objectContaining({ name: 'result', valueType: 'string' }),
          ],
        }),
      ]),
    )
  })

  it('normalizes ParamNode metadata passed to object_make values', () => {
    const types = registry()
    const workflow = emptyWorkflow('wf-object-meta')
    const make = createNodeInstance(types.require('data.object_make'), {
      id: 'node-make',
    })
    const values = make.input.children.find(
      (child) => child.name === 'values',
    )!
    values.children = [
      {
        id: 'values-type',
        name: 'type',
        valueType: 'object',
        value: 'object',
        editor: 'value-input',
        children: [],
      },
      {
        id: 'values-children',
        name: 'children',
        valueType: 'array',
        children: [
          {
            id: 'values-children-0',
            name: '[0]',
            valueType: 'object',
            children: [],
          },
        ],
      },
    ]
    workflow.nodes['node-make'] = make
    const plan: WorkflowPlan = {
      goal: '重建对象属性',
      summary: '使用参数元数据片段更新对象属性。',
      steps: [
        {
          id: 'make',
          title: '构造对象',
          typeKey: 'data.object_make',
          action: 'update',
          nodeId: 'node-make',
          reason: '替换对象属性列表。',
          input: {
            values: {
              children: [
                { name: '公告ID', ref: '$__vars/id' },
                { name: '公告标题', value: '固定标题' },
              ],
            },
          },
        },
      ],
    }
    const batch = planToCommandBatch(plan, {
      nodeTypes: types,
      workflow,
      revision: 0,
    })
    expect(batch.issues).toEqual([])
    const applied = applyCommands(workflow, batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const updatedValues = applied.workflow.nodes['node-make']!.input.children
      .find((child) => child.name === 'values')!
    expect(updatedValues.children.map((child) => child.name)).toEqual([
      '公告ID',
      '公告标题',
    ])
    expect(updatedValues.children[0]).toMatchObject({
      valueType: 'object',
      editor: 'value-input',
      ref: '$__vars/id',
    })
    expect(updatedValues.children[1]).toMatchObject({
      valueType: 'object',
      editor: 'value-input',
      value: '固定标题',
    })
    expect(
      updatedValues.children.some((child) =>
        ['type', 'title', 'description', 'editor', 'children'].includes(
          child.name,
        ),
      ),
    ).toBe(false)

    const replacePlan: WorkflowPlan = {
      ...plan,
      steps: [
        {
          ...plan.steps[0]!,
          input: { values: { 新字段: '$__vars/id' } },
        },
      ],
    }
    const replaceBatch = planToCommandBatch(replacePlan, {
      nodeTypes: types,
      workflow: applied.workflow,
      revision: applied.revision,
    })
    expect(replaceBatch.issues).toEqual([])
    const replaced = applyCommands(applied.workflow, replaceBatch.commands, {
      revision: applied.revision,
      nodeTypes: types,
    })
    const replacedValues = replaced.workflow.nodes['node-make']!.input.children
      .find((child) => child.name === 'values')!
    expect(replacedValues.children.map((child) => child.name)).toEqual([
      '公告ID',
      '公告标题',
      '新字段',
    ])
    expect(
      replacedValues.children.find((child) => child.name === '新字段'),
    ).toMatchObject({
      ref: '$__vars/id',
      editor: 'value-input',
    })
  })

  it('clears object_make children when an update sets literal values', () => {
    const existing = emptyWorkflow()
    const make = createNodeInstance(
      registry().require('data.object_make'),
      { id: 'node-make' },
    )
    make.input.children.find((child) => child.name === 'values')!.children = [
      {
        id: 'node-make/input/values.0',
        name: '公告标题',
        valueType: 'object',
        editor: 'value-input',
        ref: '$node-open/title',
        children: [],
      },
    ]
    existing.nodes['node-make'] = make
    const batch = planToCommandBatch(
      {
        goal: '改为字面量对象',
        summary: '更新对象属性。',
        steps: [
          {
            id: 'make',
            title: '构造对象',
            typeKey: 'data.object_make',
            action: 'update',
            nodeId: 'node-make',
            reason: '写入固定字段',
            input: { values: { 公告标题: '固定标题' } },
          },
        ],
      },
      { nodeTypes: registry(), workflow: existing },
    )
    expect(batch.issues).toEqual([])
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set_param_children',
          nodeId: 'node-make',
          path: 'input/values',
          children: [],
        }),
        expect.objectContaining({
          op: 'set_param_value',
          nodeId: 'node-make',
          path: 'input/values',
          value: { 公告标题: '固定标题' },
        }),
      ]),
    )
  })

  it('expands literal loops into explicit steps and fans dependencies in', () => {
    const loopPlan: WorkflowPlan = {
      goal: '循环打开两个页面',
      summary: '展开两个打开步骤。',
      steps: [
        {
          id: 'open',
          title: '打开',
          typeKey: 'browser.playwright.open',
          reason: '加载',
          input: { url: '{{item}}', note: '第 {{index}} 次' },
          repeat: { items: ['https://a', 'https://b'] },
        },
        {
          id: 'save',
          title: '保存',
          typeKey: 'data.table_write',
          reason: '持久化',
          input: { table: 'pages', rows: '#open/html' },
          dependsOn: ['open'],
        },
      ],
    }
    const expanded = expandPlanLoops(loopPlan)
    expect(expanded.steps.map((step) => step.id)).toEqual([
      'open-1',
      'open-2',
      'save',
    ])
    expect(expanded.steps[0]?.repeat).toBeUndefined()
    expect(expanded.steps[0]?.input).toEqual({
      url: 'https://a',
      note: '第 0 次',
    })
    expect(expanded.steps[1]?.input).toEqual({
      url: 'https://b',
      note: '第 1 次',
    })
    expect(expanded.steps[1]?.dependsOn).toEqual(['open-1'])
    expect(expanded.steps[2]?.dependsOn).toEqual(['open-1', 'open-2'])
  })

  it('expands count loops and rejects empty or oversized loops', () => {
    const expanded = expandPlanLoops({
      goal: 'g',
      summary: 's',
      steps: [
        {
          id: 'step',
          title: 'Step',
          typeKey: 'browser.playwright.open',
          reason: 'r',
          repeat: { count: 3 },
        },
      ],
    })
    expect(expanded.steps.map((step) => step.id)).toEqual([
      'step-1',
      'step-2',
      'step-3',
    ])
    expect(() =>
      expandPlanLoops({
        goal: 'g',
        summary: 's',
        steps: [
          {
            id: 'step',
            title: 'Step',
            typeKey: 'browser.playwright.open',
            reason: 'r',
            repeat: { items: [] },
          },
        ],
      }),
    ).toThrow(/requires count or items/)
    expect(() =>
      expandPlanLoops(
        {
          goal: 'g',
          summary: 's',
          steps: [
            {
              id: 'step',
              title: 'Step',
              typeKey: 'browser.playwright.open',
              reason: 'r',
              repeat: { count: 4 },
            },
          ],
        },
        { maxSteps: 2 },
      ),
    ).toThrow(/at most 2/)
  })

  it('avoids node-id collisions and reports unknown types', () => {
    const existing = emptyWorkflow()
    existing.nodes['node-open'] = createNodeInstance(
      registry().require('browser.playwright.open'),
      { id: 'node-open' },
    )
    const batch = planToCommandBatch(
      {
        ...validPlan,
        steps: [
          validPlan.steps[0]!,
          {
            id: 'invented',
            title: 'invented',
            typeKey: 'invented.node',
            reason: 'none',
          },
        ],
      },
      { nodeTypes: registry(), workflow: existing },
    )
    expect(batch.nodeIds.open).toBe('node-open-2')
    expect(batch.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'unknown-type' }),
      ]),
    )
  })

  it('updates and deletes existing nodes instead of adding duplicates', () => {
    const existing = emptyWorkflow()
    existing.nodes['node-open'] = createNodeInstance(
      registry().require('browser.playwright.open'),
      { id: 'node-open' },
    )
    const updated = planToCommandBatch(
      {
        ...validPlan,
        steps: [
          {
            id: 'edit',
            title: 'edit open',
            typeKey: 'browser.playwright.open',
            action: 'update',
            nodeId: 'node-open',
            nodeName: 'Renamed open',
            nodeDescription: 'new description',
            errorAction: 'ignore',
            reason: 'change url',
            input: { url: 'https://example.com' },
          },
        ],
      },
      { nodeTypes: registry(), workflow: existing },
    )
    expect(updated.issues).toEqual([])
    expect(updated.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set_param_value',
          nodeId: 'node-open',
          path: 'input/url',
        }),
        expect.objectContaining({
          op: 'update_node',
          nodeId: 'node-open',
          name: 'Renamed open',
          description: 'new description',
          errorAction: 'ignore',
        }),
      ]),
    )
    expect(
      updated.commands.some(
        (command) => command.op === 'add_node',
      ),
    ).toBe(false)

    const deleted = planToCommandBatch(
      {
        ...validPlan,
        steps: [
          {
            id: 'remove',
            title: 'remove open',
            typeKey: 'browser.playwright.open',
            action: 'delete',
            nodeId: 'node-open',
            reason: 'no longer needed',
          },
        ],
      },
      { nodeTypes: registry(), workflow: existing },
    )
    expect(deleted.issues).toEqual([])
    expect(deleted.commands).toEqual([
      { op: 'delete_node', nodeId: 'node-open' },
    ])
  })

  it('connects and disconnects existing connections', () => {
    const existing = emptyWorkflow()
    for (const id of ['node-a', 'node-b', 'node-c']) {
      existing.nodes[id] = createNodeInstance(
        registry().require('browser.playwright.open'),
        { id },
      )
    }
    existing.connections['c-a-b'] = {
      id: 'c-a-b',
      sourceId: 'node-a',
      sourceSlotId: 'out',
      targetId: 'node-b',
      targetSlotId: 'in',
    }
    const batch = planToCommandBatch(
      {
        ...validPlan,
        steps: [
          {
            id: 'keep',
            title: 'keep',
            typeKey: 'browser.playwright.open',
            action: 'update',
            nodeId: 'node-a',
            reason: 'no change',
          },
        ],
        connections: [
          {
            action: 'disconnect',
            connectionId: 'c-a-b',
            reason: 'remove old edge',
          },
          {
            action: 'connect',
            sourceNodeId: 'node-b',
            targetNodeId: 'node-c',
            reason: 'new edge',
          },
        ],
      },
      { nodeTypes: registry(), workflow: existing },
    )
    expect(batch.issues).toEqual([])
    expect(batch.commands).toEqual(
      expect.arrayContaining([
        { op: 'disconnect', connectionId: 'c-a-b' },
        expect.objectContaining({
          op: 'connect',
          connection: expect.objectContaining({
            sourceId: 'node-b',
            targetId: 'node-c',
          }),
        }),
      ]),
    )
  })

  it('repairs semantic plan issues across rounds', async () => {
    const calls: AgentRunRequest[] = []
    const result = await planWorkflowWithRepair({
      goal: '打开公告页面抓取正文并写入表格',
      catalog: catalog(),
      nodeTypes: registry(),
      domainWorkflow: emptyWorkflow(),
      maxRounds: 3,
      runtime: {
        async run(request) {
          if (isBlueprintRequest(request)) return blueprintReply()
          calls.push(request)
          return {
            text: '',
            structured:
              calls.length === 1
                ? {
                    ...validPlan,
                    steps: [
                      {
                        id: 'bad',
                        title: 'bad',
                        typeKey: 'invented.node',
                        reason: 'none',
                      },
                    ],
                  }
                : validPlan,
          }
        },
      },
    })

    expect(calls).toHaveLength(2)
    expect(calls[1]?.prompt).toContain('Validation issues')
    expect(calls[1]?.prompt).toContain('invented.node')
    expect(calls[1]?.prompt).toContain('Allowed typeKey values are:')
    expect(result.attempts).toHaveLength(2)
    expect(result.attempts[0]?.kind).toBe('type')
    expect(result.attempts[0]?.issues.join(' ')).toContain('not in the candidate')
    expect(result.attempts[1]?.issues).toEqual([])
    expect(result.batch.issues).toEqual([])
  })

  it('classifies planner failures for targeted repair guidance', () => {
    expect(
      classifyPlanIssues([
        'step "a" uses typeKey "invented.node", which is not in the candidate list',
      ]),
    ).toBe('type')
    expect(
      classifyPlanIssues(['step "a" depends on unknown step "missing"']),
    ).toBe('reference')
    expect(classifyPlanIssues(['bad input shape'])).toBe('validation')
    expect(classifyPlanIssues(['bad command'], 'command')).toBe('command')
  })

  it('repairs plans that introduce missing references', async () => {
    const badRefPlan: WorkflowPlan = {
      goal: '运行脚本',
      summary: '运行脚本。',
      steps: [
        {
          id: 'script',
          title: '运行脚本',
          typeKey: 'script.run',
          reason: '脚本步骤',
          input: {
            script: 'console.log(1)',
            args: { value: '$node-missing/value' },
          },
        },
      ],
    }
    const goodPlan: WorkflowPlan = {
      ...badRefPlan,
      steps: [
        {
          ...badRefPlan.steps[0]!,
          input: { script: 'console.log(1)' },
        },
      ],
    }
    let calls = 0
    const result = await planWorkflowWithRepair({
      goal: '运行脚本',
      catalog: catalog(),
      nodeTypes: registry(),
      domainWorkflow: emptyWorkflow(),
      maxRounds: 2,
      runtime: {
        async run(request) {
          if (isBlueprintRequest(request)) return blueprintReply()
          calls += 1
          return {
            text: '',
            structured: calls === 1 ? badRefPlan : goodPlan,
          }
        },
      },
    })
    expect(calls).toBe(2)
    expect(result.attempts[0]?.kind).toBe('reference')
    expect(result.attempts[0]?.issues.join(' ')).toContain(
      'reference-node-missing',
    )
    expect(result.batch.issues).toEqual([])
  })

  it('repairs command-level issues and gives up after the round budget', async () => {
    const commandIssuePlan: WorkflowPlan = {
      ...validPlan,
      steps: [
        { ...validPlan.steps[0]!, input: { bogus: 1 } },
        validPlan.steps[1]!,
        validPlan.steps[2]!,
      ],
    }
    let calls = 0
    const repaired = await planWorkflowWithRepair({
      goal: '打开公告页面抓取正文并写入表格',
      catalog: catalog(),
      nodeTypes: registry(),
      domainWorkflow: emptyWorkflow(),
      maxRounds: 2,
      runtime: {
        async run(request) {
          if (isBlueprintRequest(request)) return blueprintReply()
          calls += 1
          return {
            text: '',
            structured:
              calls === 1
                ? commandIssuePlan
                : {
                    ...commandIssuePlan,
                    steps: [
                      {
                        ...commandIssuePlan.steps[0]!,
                        input: { url: 'https://example.com/notices' },
                      },
                      commandIssuePlan.steps[1]!,
                      commandIssuePlan.steps[2]!,
                    ],
                  },
          }
        },
      },
    })
    expect(calls).toBe(2)
    expect(repaired.batch.issues).toEqual([])
    expect(repaired.attempts[0]?.issues.length).toBeGreaterThan(0)
    expect(repaired.attempts[0]?.kind).toBe('command')

    await expect(
      planWorkflowWithRepair({
        goal: '打开公告页面抓取正文并写入表格',
        catalog: catalog(),
        nodeTypes: registry(),
        domainWorkflow: emptyWorkflow(),
        maxRounds: 2,
        runtime: {
          async run(request) {
            if (isBlueprintRequest(request)) return blueprintReply()
            return { text: '', structured: commandIssuePlan }
          },
        },
      }),
    ).rejects.toBeInstanceOf(PlanRepairError)
  })

  it('reports planning progress and aggregates runtime usage', async () => {
    const progress: Array<{
      round: number
      maxRounds: number
      phase: string
      issues?: string[]
      repairKind?: string
    }> = []
    let calls = 0
    const result = await planWorkflowWithRepair({
      goal: '打开公告页面抓取正文并写入表格',
      catalog: catalog(),
      nodeTypes: registry(),
      domainWorkflow: emptyWorkflow(),
      onProgress: (event) => progress.push(event),
      runtime: {
        async run(request) {
          if (isBlueprintRequest(request)) return blueprintReply()
          calls += 1
          return {
            text: '',
            structured:
              calls === 1
                ? {
                    ...validPlan,
                    steps: [
                      {
                        id: 'bad',
                        title: 'bad',
                        typeKey: 'invented.node',
                        reason: 'none',
                      },
                    ],
                  }
                : validPlan,
            usage: { inputTokens: 100 * calls, outputTokens: 10 * calls },
          }
        },
      },
    })
    expect(progress.map((item) => item.phase)).toEqual([
      'planning',
      'repairing',
    ])
    expect(progress[1]?.issues?.join(' ')).toContain('invented.node')
    expect(progress[1]?.repairKind).toBe('type')
    expect(result.usage).toEqual({ inputTokens: 300, outputTokens: 30 })
  })

  it('rejects an empty goal before calling the runtime', async () => {
    await expect(
      planWorkflow({
        goal: '  ',
        catalog: catalog(),
        runtime: {
          async run() {
            throw new Error('must not run')
          },
        },
      }),
    ).rejects.toThrow(/goal/)
  })
  it('keeps api.method in candidates when Task WebAPI methods are configured', () => {
    const { candidates } = buildPlannerPrompt({
      goal: '提交公告到知识库',
      catalog: catalog(),
      webApis: [
        {
          id: 'method-kb',
          providerName: '业务知识库',
          name: '招标公告',
          httpMethod: 'POST',
          path: '/zb/gg/post',
          inputParams: ['title', 'data'],
        },
      ],
    })
    const typeKeys = candidates.map((item) => item.typeKey)
    expect(typeKeys).toContain('api.method')
  })

  it('expands Playwright and data candidates for full web collection planning', () => {
    const { prompt, candidates } = buildPlannerPrompt({
      goal: '采集招标公告列表，构造公告对象并写入数据表',
      catalog: catalog(),
      maxCandidates: 5,
    })
    const typeKeys = candidates.map((item) => item.typeKey)
    expect(typeKeys).toEqual(
      expect.arrayContaining([
        'browser.playwright.open',
        'browser.playwright.get_element_html',
        'browser.playwright.click',
        'browser.playwright.request',
        'data.object_make',
        'data.json_parse',
        'data.table_write',
      ]),
    )
    expect(prompt).toContain('Website collection defaults to Playwright')
    expect(prompt).toContain('Use data.* preset nodes')
  })

  it('extracts explicit WebAPI and Playwright constraints from the goal', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 并用业务知识库API提交招标公告',
      webApis: [
        {
          id: 'method-kb-notice',
          providerName: '业务知识库',
          name: 'noticeSubmit',
          title: '招标公告提交',
          httpMethod: 'POST',
          path: '/notice',
        },
        {
          id: 'method-kb-other',
          providerName: '业务知识库',
          name: 'otherSubmit',
          title: '其他内容',
          httpMethod: 'POST',
          path: '/other',
        },
      ],
    })
    expect(brief.target?.url).toBe('https://example.com/notices')
    expect(brief.userConstraints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'mustUseWebApi',
          value: 'method-kb-notice',
          providerName: '业务知识库',
        }),
        expect.objectContaining({ kind: 'mustUsePlaywright' }),
      ]),
    )
  })

  it('does not infer a mandatory WebAPI from negated analysis mentions or keyword overlap', () => {
    const webApis = [
      {
        id: 'method-list',
        providerName: '蓝伏豚知识库',
        name: '招标公告列表',
        title: '招标公告列表',
        httpMethod: 'GET',
        path: '/zb/gg/list',
      },
      {
        id: 'method-submit',
        providerName: '蓝伏豚知识库',
        name: '招标公告',
        title: '招标公告',
        httpMethod: 'POST',
        path: '/zb/gg/post',
      },
    ]
    const brief = buildPlanningBrief({
      goal: '帮我编制https://ynkl.srm-a.gyuncai.com/portal/list?chnlcode=tender中招标公告的采集流程，最多采集10页。',
      analysis:
        '主流程仅清空结果表后调用过渡页采集流程，不提取页面数据。不用 api.method（未配置可用 WebAPI）；网络响应无可复用 JSON 接口，走 Playwright DOM 采集。',
      webApis,
    })
    expect(
      brief.userConstraints.some(
        (constraint) => constraint.kind === 'mustUseWebApi',
      ),
    ).toBe(false)
  })

  it('ignores negated or questioned WebAPI mentions in the goal', () => {
    const webApis = [
      {
        id: 'method-list',
        providerName: '蓝伏豚知识库',
        name: '招标公告列表',
        title: '招标公告列表',
        httpMethod: 'GET',
        path: '/zb/gg/list',
      },
    ]
    for (const goal of [
      '采集 https://example.com/notices 的招标公告列表，不要调用蓝伏豚知识库的招标公告列表接口，只用浏览器采集。',
      '我不理解你为什么要用蓝伏豚知识库的招标公告列表接口，改成只从网站采集。',
    ]) {
      const brief = buildPlanningBrief({ goal, analysis: '', webApis })
      expect(
        brief.userConstraints.some(
          (constraint) => constraint.kind === 'mustUseWebApi',
        ),
      ).toBe(false)
    }
  })

  it('binds only the explicitly named configured WebAPI method', () => {
    const webApis = [
      {
        id: 'method-list',
        providerName: '蓝伏豚知识库',
        name: '招标公告列表',
        title: '招标公告列表',
        httpMethod: 'GET',
        path: '/zb/gg/list',
      },
      {
        id: 'method-submit',
        providerName: '蓝伏豚知识库',
        name: '招标公告',
        title: '招标公告',
        httpMethod: 'POST',
        path: '/zb/gg/post',
      },
    ]
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 并调用蓝伏豚知识库的招标公告接口提交结果',
      webApis,
    })
    expect(
      brief.userConstraints
        .filter((constraint) => constraint.kind === 'mustUseWebApi')
        .map((constraint) => constraint.value),
    ).toEqual(['method-submit'])

    const ambiguous = buildPlanningBrief({
      goal: '采集 https://example.com/notices 后请调用接口处理结果',
      webApis,
    })
    expect(
      ambiguous.userConstraints.some(
        (constraint) => constraint.kind === 'mustUseWebApi',
      ),
    ).toBe(false)
  })

  it('treats configured WebAPI methods as optional in blueprint and planner prompts', () => {
    const webApis = [
      {
        id: 'method-list',
        providerName: '蓝伏豚知识库',
        name: '招标公告列表',
        title: '招标公告列表',
        httpMethod: 'GET',
        path: '/zb/gg/list',
      },
    ]
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 中招标公告列表',
      webApis,
    })
    const blueprintPrompt = buildBlueprintPrompt(
      {
        goal: brief.goal,
        catalog: catalog(),
        runtime: {
          async run() {
            throw new Error('unused')
          },
        },
        webApis,
      },
      brief,
    )
    expect(blueprintPrompt).toContain('OPTIONAL resources, not required steps')
    expect(blueprintPrompt).toContain('never add an unrelated reference/list API call')
    const plannerPrompt = buildPlannerPrompt({
      goal: brief.goal,
      catalog: catalog(),
      webApis,
    }).prompt
    expect(plannerPrompt).toContain(
      'These are optional configured resources, not required steps.',
    )
    expect(plannerPrompt).toContain('Use api.method ONLY when')
  })

  it('selects only blueprint-requested capability groups', () => {
    const blueprint: WorkflowBlueprint = {
      taskType: 'data_processing',
      summary: '解析 JSON 并写入表',
      workflows: [
        { role: 'main', name: '主流程', responsibility: '解析并写入' },
      ],
      tables: [
        {
          role: 'result',
          name: '结果表',
          primaryKey: ['id'],
          fields: [{ name: 'id', valueType: 'string' }],
        },
      ],
      stages: [
        {
          id: 'parse',
          workflowRole: 'main',
          kind: 'data_transform',
          title: '解析 JSON',
          inputs: [],
          outputs: [],
          capabilityGroups: ['data/json'],
        },
        {
          id: 'write',
          workflowRole: 'main',
          kind: 'table_write',
          title: '写入结果表',
          inputs: [],
          outputs: [],
          capabilityGroups: ['data/table'],
        },
      ],
      assumptions: [],
      openQuestions: [],
    }
    const candidates = selectPlannerCandidates({
      catalog: catalog(),
      brief: buildPlanningBrief({ goal: '解析 JSON 并写入表' }),
      blueprint,
      maxCandidates: 0,
    }).map((item) => item.typeKey)
    expect(candidates).toEqual(
      expect.arrayContaining(['data.json_parse', 'data.table_write']),
    )
    expect(candidates).not.toContain('browser.playwright.open')
    expect(candidates).not.toContain('data.datetime.format')
    expect(candidates).not.toContain('data.operation')
  })

  it('enforces explicit WebAPI binding and the Playwright open precondition', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 并调用业务知识库API提交',
      webApis: [
        {
          id: 'method-kb',
          providerName: '业务知识库',
          name: 'noticeSubmit',
          title: '招标公告提交',
        },
      ],
    })
    const planWithoutApi: WorkflowPlan = {
      goal: brief.goal,
      summary: '采集页面',
      steps: [
        {
          id: 'open',
          title: '打开页面',
          typeKey: 'browser.playwright.open',
          reason: '打开页面',
        },
      ],
    }
    expect(
      validatePlanRequirements(planWithoutApi, { brief }).join('\n'),
    ).toContain('mustUseWebApi')

    const requestWithoutOpen: WorkflowPlan = {
      goal: brief.goal,
      summary: '请求接口',
      steps: [
        {
          id: 'request',
          title: 'PW 请求',
          typeKey: 'browser.playwright.request',
          reason: '复用会话',
        },
      ],
    }
    const missingOpen = validatePlanRequirements(planWithoutApi, {
      brief,
    })
    expect(missingOpen.join('\n')).toContain('api.method')
    expect(
      validatePlanRequirements(requestWithoutOpen, { brief }).join('\n'),
    ).toContain('browser.playwright.open')

    const validRequestPlan: WorkflowPlan = {
      goal: brief.goal,
      summary: '打开后请求',
      steps: [
        {
          id: 'open',
          title: '打开页面',
          typeKey: 'browser.playwright.open',
          reason: '先建立浏览器会话',
        },
        {
          id: 'request',
          title: 'PW 请求',
          typeKey: 'browser.playwright.request',
          reason: '复用会话',
          dependsOn: ['open'],
        },
        {
          id: 'submit',
          title: '调用知识库接口',
          typeKey: 'api.method',
          reason: '用户明确要求',
          input: { method: 'method-kb' },
        },
      ],
    }
    expect(validatePlanRequirements(validRequestPlan, { brief })).toEqual([])
  })

  it('builds a blueprint prompt with the compact directory and structural conventions', async () => {
    let blueprintPrompt = ''
    const result = await planWorkflow({
      goal: '采集 https://example.com/notices 并写入数据表',
      catalog: catalog(),
      resultSchema: {
        tableName: '结果表',
        uniqueKey: ['记录ID'],
        fields: [
          { name: '记录ID', valueType: 'string' },
          { name: '标题', valueType: 'string' },
        ],
      },
      entryProbeReport: transitionProbeReport(),
      runtime: {
        async run(request) {
          const schema = request.outputSchema as
            | { required?: unknown }
            | undefined
          if (
            Array.isArray(schema?.required) &&
            schema.required.includes('taskType')
          ) {
            blueprintPrompt = request.prompt
            return {
              text: 'blueprint',
              structured: {
                taskType: 'collection',
                summary: '采集公告',
                workflows: [
                  { role: 'main', name: '主流程', responsibility: '编排采集' },
                ],
                tables: [],
                stages: [],
                assumptions: [],
                openQuestions: [],
              },
            }
          }
          return { text: 'plan', structured: validPlan }
        },
      },
    })
    expect(blueprintPrompt).toContain('## Capability directory')
    expect(blueprintPrompt).toContain('browser/inspect(')
    expect(blueprintPrompt).toContain('## Structural planning conventions')
    expect(blueprintPrompt).toContain('## Entry page probe report')
    expect(blueprintPrompt).toContain('fixed three-workflow framework')
    expect(blueprintPrompt).toContain('transition_collect')
    expect(blueprintPrompt).toContain('landing_collect')
    expect(blueprintPrompt).not.toContain('启动浏览器并打开 URL')
    expect(result.candidates.map((item) => item.typeKey)).not.toContain(
      'browser.playwright.pdf',
    )
  })

  it('repairs a plan that ignores an explicit WebAPI requirement', async () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 并用业务知识库API提交',
      webApis: [
        {
          id: 'method-kb',
          providerName: '业务知识库',
          name: 'noticeSubmit',
          title: '招标公告提交',
        },
      ],
    })
    const withoutApi: WorkflowPlan = {
      goal: brief.goal,
      summary: '只采集页面。',
      steps: [
        {
          id: 'open',
          title: '打开页面',
          typeKey: 'browser.playwright.open',
          reason: '采集页面。',
        },
      ],
    }
    const withApi: WorkflowPlan = {
      ...withoutApi,
      summary: '采集并提交 WebAPI。',
      steps: [
        withoutApi.steps[0]!,
        {
          id: 'submit',
          title: '提交知识库',
          typeKey: 'api.method',
          reason: '用户明确要求业务知识库 API。',
          input: { method: 'method-kb' },
          dependsOn: ['open'],
        },
      ],
    }
    const calls: AgentRunRequest[] = []
    const result = await planWorkflowWithRepair({
      goal: brief.goal,
      catalog: catalog(),
      nodeTypes: registry(),
      domainWorkflow: emptyWorkflow(),
      planningBrief: brief,
      blueprint: simpleBlueprint,
      maxRounds: 2,
      runtime: {
        async run(request) {
          calls.push(request)
          return {
            text: '',
            structured: calls.length === 1 ? withoutApi : withApi,
          }
        },
      },
    })
    expect(calls).toHaveLength(2)
    expect(calls[1]?.prompt).toContain('mustUseWebApi')
    expect(result.attempts[0]?.kind).toBe('constraint')
    expect(result.plan.steps.map((step) => step.typeKey)).toContain('api.method')
  })

  it('injects applicable task memories into blueprint and node planning prompts', async () => {
    const memories: TaskMemoryEntry[] = [
      {
        id: 'memory-task',
        taskId: 'task-1',
        scope: 'task',
        kind: 'correction',
        topic: 'playwright',
        content: '网页采集必须使用 Playwright',
        priority: 'high',
        status: 'active',
        source: 'user-correction',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'memory-wf',
        taskId: 'task-1',
        scope: 'workflow:wf-1',
        kind: 'convention',
        topic: 'tables',
        content: '当前流程使用结果表',
        priority: 'normal',
        status: 'active',
        source: 'user-explicit',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'memory-other',
        taskId: 'task-1',
        scope: 'workflow:wf-2',
        kind: 'convention',
        topic: 'other',
        content: '另一个流程的规则',
        priority: 'normal',
        status: 'active',
        source: 'user-explicit',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]
    const scriptPlan: WorkflowPlan = {
      goal: '运行脚本',
      summary: '运行脚本。',
      steps: [
        {
          id: 'script',
          title: '运行脚本',
          typeKey: 'script.run',
          reason: '执行脚本。',
          input: { script: 'console.log(1)' },
        },
      ],
    }
    let blueprintPrompt = ''
    let planPrompt = ''
    await planWorkflow({
      goal: '运行脚本',
      catalog: catalog(),
      workflow: { id: 'wf-1', nodes: [], connections: [] },
      taskMemories: memories,
      runtime: {
        async run(request) {
          const schema = request.outputSchema as
            | { required?: unknown }
            | undefined
          if (
            Array.isArray(schema?.required) &&
            schema.required.includes('taskType')
          ) {
            blueprintPrompt = request.prompt
            return { text: 'blueprint', structured: simpleBlueprint }
          }
          planPrompt = request.prompt
          return { text: 'plan', structured: scriptPlan }
        },
      },
    })
    for (const prompt of [blueprintPrompt, planPrompt]) {
      expect(prompt).toContain('当前任务记忆')
      expect(prompt).toContain('网页采集必须使用 Playwright')
      expect(prompt).toContain('当前流程使用结果表')
      expect(prompt).not.toContain('另一个流程的规则')
    }
  })

  it('normalizes a collection blueprint into standard workflows, tables, and request ordering', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 并调用业务知识库API提交',
      webApis: [
        {
          id: 'method-kb',
          providerName: '业务知识库',
          name: 'noticeSubmit',
          title: '招标公告提交',
        },
      ],
      resultSchema: {
        tableName: '公告结果',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告标题', valueType: 'string' },
          { name: '发布时间', valueType: 'datetime' },
        ],
      },
      entryProbeReport: transitionProbeReport(),
    })
    const blueprint = normalizeWorkflowBlueprint(
      {
        taskType: 'collection',
        summary: '采集并提交公告',
        workflows: [
          { role: 'main', name: '主流程', responsibility: '编排采集' },
        ],
        tables: [],
        stages: [
          {
            id: 'detail-request',
            workflowRole: 'main',
            kind: 'browser_request',
            title: '请求详情接口',
            inputs: [],
            outputs: [],
            capabilityGroups: ['browser/network'],
          },
        ],
        assumptions: [],
        openQuestions: [],
      },
      { brief, catalog: catalog() },
    )
    expect(blueprint.workflows.map((workflow) => workflow.role)).toEqual(
      expect.arrayContaining(['main', 'transition_collect', 'landing_collect']),
    )
    expect(blueprint.tables.map((table) => table.role)).toEqual(
      expect.arrayContaining([
        'transition',
        'result',
        'collected_marker',
      ]),
    )
    const mainStages = blueprint.stages.filter(
      (stage) => stage.workflowRole === 'main',
    )
    expect(
      mainStages.some(
        (stage) =>
          stage.kind === 'subflow' &&
          stage.targetWorkflowRole === 'transition_collect',
      ),
    ).toBe(true)
    expect(
      mainStages.some(
        (stage) =>
          stage.kind === 'subflow' &&
          stage.targetWorkflowRole === 'landing_collect',
      ),
    ).toBe(false)
    expect(
      blueprint.stages.some(
        (stage) =>
          stage.workflowRole === 'transition_collect' &&
          stage.kind === 'subflow' &&
          stage.targetWorkflowRole === 'landing_collect',
      ),
    ).toBe(true)
    expect(
      mainStages.some(
        (stage) =>
          stage.kind === 'table_clear' &&
          stage.bindings?.tableName === '公告结果',
      ),
    ).toBe(true)
    const transitionStages = blueprint.stages.filter(
      (stage) => stage.workflowRole === 'transition_collect',
    )
    const transitionWriteIndex = transitionStages.findIndex(
      (stage) =>
        stage.kind === 'table_write' &&
        stage.bindings?.tableName === '过渡表',
    )
    const transitionSubflowIndex = transitionStages.findIndex(
      (stage) =>
        stage.kind === 'subflow' &&
        stage.targetWorkflowRole === 'landing_collect',
    )
    const transitionClearIndex = transitionStages.findIndex(
      (stage) =>
        stage.kind === 'table_clear' &&
        stage.bindings?.tableName === '过渡表',
    )
    expect(transitionWriteIndex).toBeGreaterThanOrEqual(0)
    expect(transitionSubflowIndex).toBeGreaterThan(transitionWriteIndex)
    expect(transitionClearIndex).toBeGreaterThan(transitionSubflowIndex)
    const landingStages = blueprint.stages.filter(
      (stage) => stage.workflowRole === 'landing_collect',
    )
    expect(
      landingStages.some(
        (stage) =>
          stage.kind === 'table_cursor' &&
          stage.bindings?.tableName === '过渡表',
      ),
    ).toBe(true)
    expect(
      landingStages.some(
        (stage) =>
          stage.kind === 'table_read' &&
          stage.bindings?.tableName === '过渡表',
      ),
    ).toBe(true)
    expect(landingStages.some((stage) => stage.kind === 'llm_extract')).toBe(true)
    expect(
      landingStages.some(
        (stage) =>
          stage.kind === 'table_write' &&
          stage.bindings?.tableName === '公告结果',
      ),
    ).toBe(true)
    expect(
      landingStages.some(
        (stage) =>
          stage.kind === 'table_write' &&
          stage.bindings?.tableName === '已采集表',
      ),
    ).toBe(true)
    expect(landingStages.some((stage) => stage.kind === 'loop')).toBe(true)
    const transitionTable = blueprint.tables.find(
      (table) => table.role === 'transition',
    )
    expect(transitionTable?.fields.map((field) => field.name)).toEqual(
      expect.arrayContaining(['公告ID', '落地页地址']),
    )
    const collected = blueprint.tables.find(
      (table) => table.role === 'collected_marker',
    )
    expect(collected?.fields.map((field) => field.name)).toEqual(['公告ID'])
    const requestStage = blueprint.stages.find(
      (stage) => stage.id === 'detail-request',
    )
    expect(requestStage?.bindings?.mustUsePlaywright).toBe(true)
    const requestIndex = blueprint.stages.findIndex(
      (stage) => stage.id === 'detail-request',
    )
    expect(
      blueprint.stages
        .slice(0, requestIndex)
        .some((stage) => stage.kind === 'browser_open'),
    ).toBe(true)
    expect(
      blueprint.stages.some(
        (stage) => stage.bindings?.webApiMethodId === 'method-kb',
      ),
    ).toBe(true)
  })

  it('accepts node metadata fields on add steps', () => {
    const batch = planToCommandBatch(
      {
        goal: '添加带名称和失败策略的脚本节点',
        summary: '添加一个脚本节点。',
        steps: [
          {
            id: 'script',
            title: '脚本',
            typeKey: 'script.run',
            reason: '测试节点元数据。',
            nodeName: '自定义脚本',
            nodeDescription: '用于测试描述',
            errorAction: 'ignore',
            resumeAction: 'runNext',
            input: { script: 'console.log(1)' },
          },
        ],
      },
      { nodeTypes: registry(), workflow: emptyWorkflow() },
    )
    expect(batch.issues).toEqual([])
    const add = batch.commands.find((command) => command.op === 'add_node')
    expect(add).toBeDefined()
    if (add?.op === 'add_node') {
      expect(add.node.name).toBe('自定义脚本')
      expect(add.node.description).toBe('用于测试描述')
      expect(add.node.errorAction).toBe('ignore')
      expect(add.node.resumeAction).toBe('runNext')
    }
  })

})
