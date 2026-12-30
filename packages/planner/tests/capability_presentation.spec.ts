import { describe, expect, it } from 'vitest'
import {
  BlueprintDirectoryPresenter,
  BlueprintDirectoryRenderer,
  CapabilityAuditor,
  CapabilityCatalog,
  CapabilitySnapshot,
  DEFAULT_PLANNER_BUDGET,
  PlannerCapabilityCardPresenter,
  PlannerPromptRenderer,
} from '@datamarten/catalog'
import { CapabilityRegistry, type NodeType } from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  BlueprintCandidateSelector,
  PlanningSession,
  buildPlannerPrompt,
  buildPlanningBrief,
  capabilityDirectoryText,
  normalizeEntryProbeReport,
  normalizePlanDependencies,
  normalizeWorkflowBlueprint,
  selectPlannerCandidates,
  validatePlanRequirements,
  type WorkflowPlan,
} from '../src/index.ts'

function builtinCatalog(): CapabilityCatalog {
  const registry = new CapabilityRegistry()
  registerBuiltinNodes(registry)
  return new CapabilityCatalog(registry)
}

describe('capability snapshots and presenters', () => {
  it('renders structured cards for every built-in capability', () => {
    const catalog = builtinCatalog()
    const snapshot = catalog.snapshot()
    const presenter = new PlannerCapabilityCardPresenter()
    const renderer = new PlannerPromptRenderer(DEFAULT_PLANNER_BUDGET)
    for (const summary of catalog.list()) {
      const definition = snapshot.definition(summary.typeKey)
      expect(definition, summary.typeKey).toBeDefined()
      const card = presenter.present(definition!)
      expect(card.inputs.length, summary.typeKey).toBe(
        definition!.inputSchema.fields.length,
      )
      const rendered = renderer.render(card).text
      expect(rendered, summary.typeKey).toContain(
        `${summary.typeKey} — ${summary.title}`,
      )
      expect(rendered, summary.typeKey).toContain('Input:')
      expect(rendered, summary.typeKey).toContain('Output:')
    }
  })

  it('injects field documentation through the default planner prompt path', () => {
    const { prompt } = buildPlannerPrompt({
      goal: '采集 https://example.com/notices 的公告页面',
      catalog: builtinCatalog(),
    })
    expect(prompt).toContain('要打开的页面地址。')
    expect(prompt).toContain('When not to use:')
  })

  it('attaches node-local constraints and renders them in planner cards', () => {
    const snapshot = builtinCatalog().snapshot()
    const request = snapshot.definition('browser.playwright.request')!
    expect(
      request.constraints.some(
        (constraint) => constraint.kind === 'requires_preceding_capability',
      ),
    ).toBe(true)
    const click = snapshot.definition('browser.playwright.click')!
    expect(
      click.constraints.some(
        (constraint) => constraint.kind === 'parameter_shape',
      ),
    ).toBe(true)
    const card = new PlannerCapabilityCardPresenter().present(request)
    expect(card.constraints.join('\n')).toContain('browser.playwright.open')
    const rendered = new PlannerPromptRenderer(DEFAULT_PLANNER_BUDGET).render(
      card,
    )
    expect(rendered.text).toContain('browser.playwright.open')
    expect(rendered.text).toContain('Constraints:')
  })

  it('validates node-local constraints through the shared validator', () => {
    const snapshot = builtinCatalog().snapshot()
    const brief = buildPlanningBrief({ goal: '采集页面' })
    const requestPlan = {
      goal: '采集页面',
      summary: '请求页面',
      steps: [
        {
          id: 'request',
          title: '请求页面',
          typeKey: 'browser.playwright.request',
          reason: '复用浏览器会话',
        },
      ],
    }
    const issues = validatePlanRequirements(requestPlan, {
      brief,
      snapshot,
    })
    expect(issues.join('\n')).toContain('browser.playwright.open')
    expect(issues.join('\n')).toContain('必须先在同一流程中')

    const validPlan = {
      goal: '采集页面',
      summary: '先打开再请求',
      steps: [
        {
          id: 'open',
          title: '打开页面',
          typeKey: 'browser.playwright.open',
          reason: '建立会话',
        },
        {
          id: 'request',
          title: '请求页面',
          typeKey: 'browser.playwright.request',
          reason: '复用浏览器会话',
          dependsOn: ['open'],
        },
      ],
    }
    expect(
      validatePlanRequirements(validPlan, { brief, snapshot }),
    ).toEqual([])
  })

  it('audits every built-in capability without issues', () => {
    const report = new CapabilityAuditor().audit(builtinCatalog().snapshot())
    expect(report.capabilityCount).toBe(111)
    expect(report.issues).toEqual([])
  })

  it('renders field documentation and secondary guidance under the default budget', () => {
    const snapshot = builtinCatalog().snapshot()
    const definition = snapshot.definition('api.method')!
    const card = new PlannerCapabilityCardPresenter().present(definition)
    const rendered = new PlannerPromptRenderer(DEFAULT_PLANNER_BUDGET).render(
      card,
    )
    expect(rendered.text).toContain('When not to use:')
    expect(rendered.text).toContain('选择 WebAPI 管理中已定义的接口方法。')
    expect(rendered.text).toContain('timeoutSeconds:integer')
    expect(rendered.truncation.fieldsTruncated).toEqual([])
    expect(rendered.truncation.omittedSections).not.toContain('whenNotToUse')
  })

  it('renders the blueprint capability directory in the expected format', () => {
    const catalog = builtinCatalog()
    const snapshot = catalog.snapshot()
    const view = new BlueprintDirectoryPresenter().present(snapshot)
    const rendered = new BlueprintDirectoryRenderer().render(view)
    const expected = catalog
      .groups()
      .map(
        (group) =>
          `- ${group.category}: ${group.subcategories
            .map(
              (sub) => `${group.category}/${sub.subcategory}(${sub.count})`,
            )
            .join(', ')}`,
      )
      .join('\n')
    expect(rendered).toBe(expected)
    expect(capabilityDirectoryText(catalog)).toBe(expected)
  })

  it('freezes capability snapshots across registry and component updates', () => {
    const registry = new CapabilityRegistry()
    registerBuiltinNodes(registry)
    const catalog = new CapabilityCatalog(registry)
    const snapshot = catalog.snapshot()
    const before = snapshot.list().length
    const traceBefore = snapshot.definition('flow.comment')?.toNodeType()
    expect(snapshot).toBeInstanceOf(CapabilitySnapshot)
    expect(traceBefore?.title).toBe('注释')
    const revisionBefore = snapshot.revision

    const replacement: NodeType = {
      ...registry.require('flow.comment'),
      title: '注释（新）',
      description: '更新后的注释节点。',
    }
    registry.replace(replacement)
    expect(snapshot.list()).toHaveLength(before)
    expect(snapshot.definition('flow.comment')?.title).toBe('注释')
    expect(snapshot.revision).toBe(revisionBefore)
    const updated = catalog.snapshot()
    expect(updated.definition('flow.comment')?.title).toBe('注释（新）')
    expect(updated.revision).not.toBe(revisionBefore)

    const componentType: NodeType = {
      ...replacement,
      typeKey: 'component.demo_card',
      title: '演示组件',
      description: '组件目录中的示例能力。',
      category: 'component',
      tags: ['component'],
    }
    registry.replace(componentType)
    const withComponent = catalog.snapshot()
    expect(withComponent.definition('component.demo_card')?.title).toBe(
      '演示组件',
    )
    expect(snapshot.definition('component.demo_card')).toBeUndefined()
    registry.replace({ ...componentType, title: '演示组件 v2' })
    expect(
      catalog.snapshot().definition('component.demo_card')?.title,
    ).toBe('演示组件 v2')
    expect(withComponent.definition('component.demo_card')?.title).toBe(
      '演示组件',
    )
  })

  it('selects candidates with explicit reasons and pins a planning session', () => {
    const catalog = builtinCatalog()
    const snapshot = catalog.snapshot()
    const selection = new BlueprintCandidateSelector().select({
      snapshot,
      brief: {
        goal: '采集 https://example.com/notices 的公告并写入结果表',
        planningMode: 'full',
        userConstraints: [],
      },
    })
    const script = selection.items.find(
      (item) => item.definition.typeKey === 'script.run',
    )
    expect(script?.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'core_fallback' }),
      ]),
    )
    const session = new PlanningSession({
      snapshot,
      brief: {
        goal: '采集 https://example.com/notices 的公告并写入结果表',
        planningMode: 'full',
        userConstraints: [],
      },
    })
    expect(session.trace.snapshotRevision).toBe(snapshot.revision)
    expect(session.trace.candidates.length).toBe(session.selection.items.length)
    expect(session.buildCapabilitySection().length).toBe(
      session.trace.capabilitySectionChars,
    )
    expect(
      session.trace.candidates.every(
        (candidate) => candidate.renderedChars > 0,
      ),
    ).toBe(true)
  })

  it('extracts single-page scope and drops a conflicting probe schema candidate', () => {
    const report = normalizeEntryProbeReport({
      entryUrl: 'https://example.com/notices',
      title: '公告列表',
      pageRole: 'transition',
      confidence: 0.9,
      reasons: ['列表页'],
      resultSchemaCandidate: {
        tableName: '结果表',
        uniqueKey: ['公告ID'],
        fields: [
          { name: '公告ID', valueType: 'string' },
          { name: '额外字段', valueType: 'string' },
        ],
      },
    })
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 的招标公告，只需要采集第一页即可。',
      resultSchema: {
        tableName: '结果表',
        uniqueKey: ['公告ID'],
        fields: [{ name: '公告ID', valueType: 'string' }],
      },
      entryProbeReport: report,
    })
    expect(brief.collectionScope).toEqual({
      paginationAllowed: false,
      singlePageOnly: true,
      maxPages: 1,
    })
    expect(brief.entryProbeReport?.resultSchemaCandidate).toBeUndefined()
  })

  it('normalizes single-page collection blueprints and dedupes collected checks', () => {
    const catalog = builtinCatalog()
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 的公告，只采第一页，不翻页',
      resultSchema: {
        tableName: '公告',
        uniqueKey: ['公告ID'],
        fields: [{ name: '公告ID', valueType: 'string' }],
      },
      entryProbeReport: normalizeEntryProbeReport({
        entryUrl: 'https://example.com/notices',
        title: '列表页',
        pageRole: 'transition',
        confidence: 0.9,
        reasons: ['列表页'],
      }),
    })
    const blueprint = normalizeWorkflowBlueprint(
      {
        taskType: 'collection',
        summary: '采集公告',
        workflows: [
          { role: 'main', name: '主流程', responsibility: '编排采集' },
        ],
        tables: [],
        stages: [
          {
            id: 'transition-next-batch',
            workflowRole: 'transition_collect',
            kind: 'loop',
            title: '继续下一批过渡页',
            inputs: [],
            outputs: [],
            capabilityGroups: ['flow/control'],
          },
          {
            id: 'l-read-collected',
            workflowRole: 'landing_collect',
            kind: 'table_read',
            title: '查询已采集表',
            inputs: [],
            outputs: [],
            capabilityGroups: ['data/table'],
          },
          {
            id: 'l-branch-collected',
            workflowRole: 'landing_collect',
            kind: 'condition',
            title: '已采集则跳过',
            inputs: [],
            outputs: [],
            capabilityGroups: ['flow/control'],
          },
        ],
        assumptions: [],
        openQuestions: [],
      },
      { brief, catalog },
    )
    expect(
      blueprint.stages.some(
        (stage) => stage.workflowRole === 'transition_collect' && stage.kind === 'loop',
      ),
    ).toBe(false)
    const collectedConditions = blueprint.stages.filter(
      (stage) =>
        stage.workflowRole === 'landing_collect' &&
        stage.kind === 'condition' &&
        /已采集|collected/iu.test(`${stage.id} ${stage.title}`),
    )
    expect(collectedConditions).toHaveLength(1)
    expect(collectedConditions[0]?.bindings?.tableName).toBe('已采集表')
  })

  it('selects stage-focused candidates without unrelated capabilities', () => {
    const catalog = builtinCatalog()
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 的招标公告，只采第一页，不翻页',
      resultSchema: {
        tableName: '结果表',
        uniqueKey: ['公告ID'],
        fields: [{ name: '公告ID', valueType: 'string' }],
      },
      entryProbeReport: normalizeEntryProbeReport({
        entryUrl: 'https://example.com/notices',
        title: '列表页',
        pageRole: 'transition',
        confidence: 0.9,
        reasons: ['列表页'],
      }),
    })
    const blueprint = normalizeWorkflowBlueprint(
      {
        taskType: 'collection',
        summary: '采集公告',
        workflows: [
          { role: 'main', name: '主流程', responsibility: '编排采集' },
        ],
        tables: [],
        stages: [
          {
            id: 'm-close',
            workflowRole: 'main',
            kind: 'other',
            title: '任务结束时关闭 Playwright 浏览器会话',
            inputs: [],
            outputs: [],
            capabilityGroups: ['browser/session'],
          },
        ],
        assumptions: [],
        openQuestions: [],
      },
      { brief, catalog },
    )
    const typesFor = (role: 'main' | 'transition_collect' | 'landing_collect') =>
      selectPlannerCandidates({
        catalog,
        brief,
        blueprint,
        workflowRole: role,
      }).map((item) => item.typeKey)
    const main = typesFor('main')
    expect(main).toEqual(
      expect.arrayContaining([
        'data.table_clear',
        'workflow.run',
        'browser.playwright.close',
      ]),
    )
    for (const role of ['main', 'transition_collect', 'landing_collect'] as const) {
      const types = typesFor(role)
      expect(types.some((key) => key.startsWith('ffmpeg.'))).toBe(false)
      expect(types).not.toContain('markitdown.convert')
      expect(types.some((key) => key.startsWith('component.'))).toBe(false)
    }
    expect(typesFor('transition_collect')).toEqual(
      expect.arrayContaining([
        'browser.playwright.open',
        'browser.playwright.get_element_html',
        'llm.complete',
        'data.table_write',
        'workflow.run',
      ]),
    )
    expect(typesFor('landing_collect')).toEqual(
      expect.arrayContaining([
        'data.table_cursor_reset',
        'data.table_read',
        'data.table_query',
        'browser.playwright.get_element_html',
        'llm.complete',
        'data.table_write',
      ]),
    )
  })

  it('keeps probe region selectors and single-page pagination mode', () => {
    const report = normalizeEntryProbeReport({
      entryUrl: 'https://example.com/notices',
      title: '公告列表',
      pageRole: 'transition',
      confidence: 0.9,
      reasons: ['列表页'],
      transitionListSelectors: ['.notice-list', '#list'],
      landingContentSelectors: ['.article-content'],
      pagination: { mode: 'none' },
    })
    expect(report.transitionListSelectors).toEqual(['.notice-list', '#list'])
    expect(report.landingContentSelectors).toEqual(['.article-content'])
    expect(report.pagination?.mode).toBe('none')

    const { prompt } = buildPlannerPrompt({
      goal: '采集 https://example.com/notices 的公告列表',
      catalog: builtinCatalog(),
      entryProbeReport: report,
    })
    expect(prompt).toContain('transitionListSelectors=[".notice-list","#list"]')
    expect(prompt).toContain('landingContentSelectors=[".article-content"]')
    expect(prompt).toContain('html.clean')
  })

  it('adds HTML clean stages by default and dedupes malformed table bindings', () => {
    const catalog = builtinCatalog()
    const brief = buildPlanningBrief({
      goal: '采集 https://example.com/notices 的招标公告，只采第一页，不翻页',
      resultSchema: {
        tableName: '招标公告',
        uniqueKey: ['公告ID'],
        fields: [{ name: '公告ID', valueType: 'string' }],
      },
      entryProbeReport: normalizeEntryProbeReport({
        entryUrl: 'https://example.com/notices',
        title: '列表页',
        pageRole: 'transition',
        confidence: 0.9,
        reasons: ['列表页'],
        transitionListSelectors: ['.notice-list'],
      }),
    })
    const blueprint = normalizeWorkflowBlueprint(
      {
        taskType: 'collection',
        summary: '采集招标公告',
        workflows: [
          { role: 'main', name: '主流程', responsibility: '编排采集' },
          {
            role: 'transition_collect',
            name: '过渡页采集',
            responsibility: '采集列表页',
          },
          {
            role: 'landing_collect',
            name: '详情页采集',
            responsibility: '采集详情页',
          },
        ],
        tables: [
          {
            role: 'transition',
            name: '过渡表',
            primaryKey: ['公告ID'],
            fields: [{ name: '公告ID', valueType: 'string' }],
          },
        ],
        stages: [
          {
            id: 'landing-read-one',
            workflowRole: 'landing_collect',
            kind: 'table_read',
            title: '按公告ID读取一条待采集记录',
            inputs: [],
            outputs: [],
            capabilityGroups: ['data/table'],
            bindings: { tableName: '过渡_过渡_招标公告列表' },
          },
          {
            id: 'landing-read-existing',
            workflowRole: 'landing_collect',
            kind: 'table_read',
            title: '查询已采集表',
            inputs: [],
            outputs: [],
            capabilityGroups: ['data/table'],
            bindings: { tableName: '过渡表' },
          },
        ],
        assumptions: [],
        openQuestions: [],
      },
      { brief, catalog },
    )
    expect(
      blueprint.stages.some(
        (stage) =>
          stage.workflowRole === 'transition_collect' &&
          stage.kind === 'data_transform' &&
          /html\.clean|清洗/iu.test(`${stage.id} ${stage.title}`),
      ),
    ).toBe(true)
    expect(
      blueprint.stages.some(
        (stage) =>
          stage.workflowRole === 'landing_collect' &&
          stage.kind === 'data_transform' &&
          /html\.clean|清洗/iu.test(`${stage.id} ${stage.title}`),
      ),
    ).toBe(true)
    const readStages = blueprint.stages.filter(
      (stage) =>
        stage.workflowRole === 'landing_collect' && stage.kind === 'table_read',
    )
    expect(
      readStages.map((stage) => `${stage.id}:${stage.bindings?.tableName ?? ''}`),
    ).toEqual(['landing-read-existing:过渡表'])
    const typesFor = (role: 'transition_collect' | 'landing_collect') =>
      selectPlannerCandidates({
        catalog,
        brief,
        blueprint,
        workflowRole: role,
      }).map((item) => item.typeKey)
    expect(typesFor('transition_collect')).toContain('html.clean')
    expect(typesFor('landing_collect')).toContain('html.clean')
  })

  it('ignores flow.start ids in dependsOn during normalization', () => {
    const plan: WorkflowPlan = {
      goal: 'x',
      summary: 'x',
      steps: [
        {
          id: 'first',
          title: 'first',
          typeKey: 'data.table_clear',
          reason: 'x',
          dependsOn: ['start-node'],
        },
      ],
    }
    const normalized = normalizePlanDependencies(plan, {
      nodes: [{ id: 'start-node', typeKey: 'flow.start' }],
    })
    expect(normalized.steps[0]?.dependsOn).toBeUndefined()
  })

  it('keeps planning trace metadata compact for collection blueprints', () => {
    const catalog = builtinCatalog()
    const snapshot = catalog.snapshot()
    const report = normalizeEntryProbeReport({
      entryUrl: 'https://example.com/notices',
      title: '公告列表',
      pageRole: 'transition',
      confidence: 0.9,
      reasons: ['列表页'],
    })
    const session = new PlanningSession({
      snapshot,
      brief: {
        goal: '采集 https://example.com/notices 的公告',
        planningMode: 'full',
        userConstraints: [],
        resultSchema: {
          tableName: '公告',
          uniqueKey: ['id'],
          fields: [{ name: 'id', valueType: 'string' }],
        },
        entryProbeReport: report,
      },
    })
    expect(session.trace.snapshotRevision).toBe(snapshot.revision)
    const dataWrite = session.trace.candidates.find(
      (candidate) => candidate.typeKey === 'data.table_write',
    )
    expect(dataWrite).toBeDefined()
    expect(dataWrite?.truncation.omittedSections.length).toBeGreaterThan(0)
  })
})
