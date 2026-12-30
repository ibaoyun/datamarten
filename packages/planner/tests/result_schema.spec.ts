import { describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import { CapabilityRegistry } from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  buildPlannerPrompt,
  buildPlanningBrief,
  normalizeEntryProbeReport,
  normalizeWorkflowBlueprint,
  PlanValidationError,
  probeExpectsLandingOnly,
  resultSchemaCandidateFromProbe,
  resultTableSchemaFromTable,
  normalizeResultTableSchema,
  validatePlanRequirements,
  type EntryProbeReport,
  type ResultTableSchema,
} from '../src/index.ts'

function catalog(): CapabilityCatalog {
  const types = new CapabilityRegistry()
  registerBuiltinNodes(types)
  return new CapabilityCatalog(types)
}

function transitionProbeReport(): EntryProbeReport {
  return normalizeEntryProbeReport({
    entryUrl: 'https://example.com/notices',
    title: '公告列表',
    pageRole: 'transition',
    confidence: 0.9,
    reasons: ['存在重复公告列表项和详情链接模板'],
    transitionFields: [
      { name: '公告ID', valueType: 'string' },
      { name: '标题', valueType: 'string' },
    ],
  })
}

function landingProbeReport(): EntryProbeReport {
  return normalizeEntryProbeReport({
    entryUrl: 'https://example.com/notice/1',
    title: '公告详情',
    pageRole: 'landing',
    confidence: 0.95,
    reasons: ['单个公告详情页，无重复详情链接模板'],
  })
}

function navigationProbeReport(
  hints?: Record<string, unknown>,
): EntryProbeReport {
  return normalizeEntryProbeReport({
    entryUrl: 'https://example.com/',
    title: '门户首页',
    pageRole: 'navigation',
    confidence: 0.9,
    reasons: ['入口以栏目/分类导航链接为主'],
    navigationCandidates: [
      { title: '采购公告', url: 'https://example.com/notices' },
      { title: '候选人公示', url: 'https://example.com/results' },
    ],
    nextPageVerification: {
      url: 'https://example.com/notice/1',
      pageRole: 'landing',
      landingFields: ['公告标题', '正文'],
    },
    ...(hints !== undefined ? { plannerHints: hints } : {}),
  })
}

function collectionBlueprint() {
  return {
    taskType: 'collection' as const,
    summary: '采集招标公告',
    workflows: [
      { role: 'main' as const, name: '主流程', responsibility: '编排采集' },
    ],
    tables: [],
    stages: [],
    assumptions: [],
    openQuestions: [],
  }
}

describe('result table schema contract', () => {
  it('normalizes a confirmed schema and marks unique keys required', () => {
    const schema: ResultTableSchema = normalizeResultTableSchema({
      tableName: ' 招标公告结果 ',
      uniqueKey: ['公告ID'],
      fields: [
        { name: '公告ID', valueType: 'string', title: '公告编号' },
        { name: '发布时间', valueType: 'datetime' },
        { name: '附件列表', valueType: 'array' },
      ],
    })
    expect(schema.tableName).toBe('招标公告结果')
    expect(schema.uniqueKey).toEqual(['公告ID'])
    expect(schema.fields).toEqual([
      { name: '公告ID', valueType: 'string', title: '公告编号', required: true },
      { name: '发布时间', valueType: 'datetime' },
      { name: '附件列表', valueType: 'array' },
    ])
  })

  it('rejects invalid schemas instead of inventing result fields', () => {
    expect(() =>
      normalizeResultTableSchema({
        tableName: '结果表',
        uniqueKey: ['缺失ID'],
        fields: [{ name: '公告ID', valueType: 'string' }],
      }),
    ).toThrow(PlanValidationError)
    expect(() =>
      normalizeResultTableSchema({
        tableName: '结果表',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '公告ID', valueType: 'string' },
        ],
      }),
    ).toThrow(/duplicate field/)
    expect(() =>
      normalizeResultTableSchema({
        tableName: '结果表',
        uniqueKey: ['公告ID'],
        fields: [{ name: '公告ID', valueType: 'unknown' }],
      }),
    ).toThrow(PlanValidationError)
  })

  it('builds a schema from an existing task table', () => {
    const schema = resultTableSchemaFromTable({
      id: 'tbl-result',
      name: '公告结果',
      fields: [
        { name: '公告ID', valueType: 'string', isPrimaryKey: true },
        { name: '标题', valueType: 'string' },
        { name: '附件', valueType: 'array' },
      ],
    })
    expect(schema).toMatchObject({
      tableId: 'tbl-result',
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
    })
    expect(schema.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '标题',
      '附件',
    ])
    expect(() =>
      resultTableSchemaFromTable({
        id: 'tbl-no-key',
        name: '无主键表',
        fields: [{ name: '标题', valueType: 'string' }],
      }),
    ).toThrow(/uniqueKey/)
  })

  it('forces the blueprint result table to match the confirmed schema', () => {
    const resultSchema: ResultTableSchema = {
      tableId: 'tbl-existing',
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
      fields: [
        { name: '公告ID', valueType: 'string', required: true },
        { name: '标题', valueType: 'string' },
        { name: '正文', valueType: 'string' },
      ],
    }
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices',
      resultSchema,
      entryProbeReport: transitionProbeReport(),
    })
    const blueprint = normalizeWorkflowBlueprint(
      {
        ...collectionBlueprint(),
        tables: [
          {
            role: 'result',
            name: '模型自造结果表',
            primaryKey: ['id'],
            fields: [{ name: 'id', valueType: 'string' }],
          },
        ],
      },
      { brief, catalog: catalog() },
    )
    const result = blueprint.tables.find((table) => table.role === 'result')
    expect(result).toMatchObject({
      name: '公告结果',
      existingTableId: 'tbl-existing',
      primaryKey: ['公告ID'],
    })
    expect(result?.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '标题',
      '正文',
    ])
  })

  it('requires a confirmed result schema for a new full collection flow', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices',
    })
    expect(() =>
      normalizeWorkflowBlueprint(collectionBlueprint(), {
        brief,
        catalog: catalog(),
      }),
    ).toThrow(/resultSchema is required/)
  })

  it('requires an entry probe report after the result schema is confirmed', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices',
      resultSchema: {
        tableName: '公告结果',
        uniqueKey: ['公告ID'],
        fields: [{ name: '公告ID', valueType: 'string' }],
      },
    })
    expect(() =>
      normalizeWorkflowBlueprint(collectionBlueprint(), {
        brief,
        catalog: catalog(),
      }),
    ).toThrow(/entryProbeReport is required/)
  })

  it('derives planner defaults and a result schema candidate from a probe report', () => {
    const landing = normalizeEntryProbeReport({
      entryUrl: 'https://example.com/notice/1',
      finalUrl: 'https://example.com/notice/1',
      title: '公告详情',
      pageRole: 'landing',
      confidence: 0.9,
      reasons: ['单条详情页'],
      transitionFields: [
        { name: '公告ID', valueType: 'string' },
        { name: '标题', valueType: 'string' },
      ],
      landingLocator: { type: 'id', field: '公告ID' },
      nextPageVerification: {
        url: 'https://example.com/notice/1',
        pageRole: 'landing',
        landingFields: ['正文', '发布时间'],
      },
    })
    expect(landing.plannerHints).toEqual({
      mainFlow: 'main → landing_collect',
      needTransitionTable: false,
      needResultTable: true,
      needCollectedTable: true,
    })
    expect(probeExpectsLandingOnly(landing)).toBe(true)
    const candidate = resultSchemaCandidateFromProbe(landing)
    expect(candidate).toMatchObject({
      tableName: '结果表',
      uniqueKey: ['公告ID'],
    })
    expect(candidate?.fields.map((field) => field.name)).toEqual([
      '公告ID',
      '标题',
      '正文',
      '发布时间',
    ])
  })

  it('uses direct landing workflows and tables when the entry page is a landing page', () => {
    const resultSchema: ResultTableSchema = {
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
      fields: [
        { name: '公告ID', valueType: 'string', required: true },
        { name: '标题', valueType: 'string' },
        { name: '正文', valueType: 'string' },
      ],
    }
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notice/1',
      resultSchema,
      entryProbeReport: landingProbeReport(),
    })
    const blueprint = normalizeWorkflowBlueprint(
      collectionBlueprint(),
      { brief, catalog: catalog() },
    )
    expect(blueprint.workflows.map((workflow) => workflow.role)).toEqual([
      'main',
      'landing_collect',
    ])
    expect(blueprint.tables.map((table) => table.role)).toEqual([
      'result',
      'collected_marker',
    ])
    const mainStages = blueprint.stages.filter(
      (stage) => stage.workflowRole === 'main',
    )
    expect(
      mainStages.some(
        (stage) =>
          stage.kind === 'table_clear' &&
          stage.bindings?.tableName === '公告结果',
      ),
    ).toBe(true)
    expect(
      mainStages.some(
        (stage) =>
          stage.kind === 'subflow' &&
          stage.targetWorkflowRole === 'landing_collect',
      ),
    ).toBe(true)
    expect(
      mainStages.some(
        (stage) =>
          stage.kind === 'subflow' &&
          stage.targetWorkflowRole === 'transition_collect',
      ),
    ).toBe(false)
    const landingStages = blueprint.stages.filter(
      (stage) => stage.workflowRole === 'landing_collect',
    )
    expect(
      landingStages.some(
        (stage) =>
          stage.kind === 'condition' &&
          stage.bindings?.tableName === '已采集表',
      ),
    ).toBe(true)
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
    expect(
      landingStages.some(
        (stage) =>
          stage.kind === 'table_cursor' || stage.kind === 'table_read',
      ),
    ).toBe(false)
  })

  it('switches planner prompt rules to direct landing collection from the probe report', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notice/1',
      resultSchema: {
        tableName: '公告结果',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string', required: true },
          { name: '标题', valueType: 'string' },
          { name: '正文', valueType: 'string' },
        ],
      },
      entryProbeReport: landingProbeReport(),
    })
    const blueprint = normalizeWorkflowBlueprint(collectionBlueprint(), {
      brief,
      catalog: catalog(),
    })
    const { prompt } = buildPlannerPrompt({
      goal: '采集 https://example.com/notice/1',
      catalog: catalog(),
      planningBrief: brief,
      blueprint,
      blueprintWorkflowRole: 'landing_collect',
    })
    expect(prompt).toContain('## Entry page probe report')
    expect(prompt).toContain('expects direct landing collection')
    expect(prompt).not.toContain('Table traversal loop standard')
    expect(prompt).toContain('Concrete direct landing collected check')
  })

  it('injects transition probe report guidance into the planner prompt', () => {
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices',
      resultSchema: {
        tableName: '公告结果',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string', required: true },
          { name: '标题', valueType: 'string' },
        ],
      },
      entryProbeReport: transitionProbeReport(),
    })
    const blueprint = normalizeWorkflowBlueprint(collectionBlueprint(), {
      brief,
      catalog: catalog(),
    })
    const { prompt } = buildPlannerPrompt({
      goal: '采集 https://example.com/notices',
      catalog: catalog(),
      planningBrief: brief,
      blueprint,
      blueprintWorkflowRole: 'transition_collect',
    })
    expect(prompt).toContain('## Entry page probe report')
    expect(prompt).toContain('Table traversal loop standard')
    expect(prompt).toContain('Use the probe report transitionFields')
  })

  it('keeps navigation steps when the entry is a navigation page leading to a landing page', () => {
    const resultSchema: ResultTableSchema = {
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
      fields: [
        { name: '公告ID', valueType: 'string', required: true },
        { name: '公告标题', valueType: 'string' },
        { name: '正文', valueType: 'string' },
      ],
    }
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/',
      resultSchema,
      entryProbeReport: navigationProbeReport(),
    })
    const blueprint = normalizeWorkflowBlueprint(collectionBlueprint(), {
      brief,
      catalog: catalog(),
    })
    expect(blueprint.workflows.map((workflow) => workflow.role)).toEqual([
      'main',
      'landing_collect',
    ])
    const landingStages = blueprint.stages.filter(
      (stage) => stage.workflowRole === 'landing_collect',
    )
    expect(
      landingStages.some((stage) => stage.kind === 'navigation'),
    ).toBe(true)
    const { prompt } = buildPlannerPrompt({
      goal: '采集 https://example.com/',
      catalog: catalog(),
      planningBrief: brief,
      blueprint,
      blueprintWorkflowRole: 'landing_collect',
    })
    expect(prompt).toContain('pageRole=navigation')
    expect(prompt).toContain('navigationCandidates')
    expect(prompt).toContain('landing page')
  })

  it('uses the transition workflow with navigation stage when hints require a transition table', () => {
    const resultSchema: ResultTableSchema = {
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
      fields: [
        { name: '公告ID', valueType: 'string', required: true },
        { name: '公告标题', valueType: 'string' },
      ],
    }
    const report = navigationProbeReport({
      mainFlow: 'main → transition_collect → landing_collect',
      needTransitionTable: true,
      needResultTable: true,
      needCollectedTable: true,
    })
    expect(probeExpectsLandingOnly(report)).toBe(false)
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/',
      resultSchema,
      entryProbeReport: report,
    })
    const blueprint = normalizeWorkflowBlueprint(collectionBlueprint(), {
      brief,
      catalog: catalog(),
    })
    expect(blueprint.workflows.map((workflow) => workflow.role)).toEqual(
      expect.arrayContaining(['main', 'transition_collect', 'landing_collect']),
    )
    expect(
      blueprint.stages.some(
        (stage) =>
          stage.workflowRole === 'transition_collect' &&
          stage.kind === 'navigation',
      ),
    ).toBe(true)
  })

  it('requires collection table lifecycle steps in generated plans', () => {
    const resultSchema: ResultTableSchema = {
      tableName: '公告结果',
      uniqueKey: ['公告ID'],
      fields: [{ name: '公告ID', valueType: 'string', required: true }],
    }
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices',
      resultSchema,
      entryProbeReport: transitionProbeReport(),
    })
    const blueprint = normalizeWorkflowBlueprint(collectionBlueprint(), {
      brief,
      catalog: catalog(),
    })
    const scriptPlan = {
      goal: 'g',
      summary: 's',
      steps: [
        {
          id: 'script',
          title: '脚本',
          typeKey: 'script.run',
          reason: 'r',
          input: { script: 'console.log(1)' },
        },
      ],
    }
    const mainIssues = validatePlanRequirements(scriptPlan, {
      brief,
      blueprint,
      workflowRole: 'main',
    })
    expect(mainIssues.join('\n')).toContain('main workflow must clear the result table')
    const transitionIssues = validatePlanRequirements(scriptPlan, {
      brief,
      blueprint,
      workflowRole: 'transition_collect',
    })
    expect(transitionIssues.join('\n')).toContain('transition_collect must write')
    const landingIssues = validatePlanRequirements(scriptPlan, {
      brief,
      blueprint,
      workflowRole: 'landing_collect',
    })
    const landingText = landingIssues.join('\n')
    expect(landingText).toContain('data.table_cursor_reset')
    expect(landingText).toContain('data.table_query')
    expect(landingText).toContain('data.table_write')
  })
})
