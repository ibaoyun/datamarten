import { describe, expect, it } from 'vitest'
import {
  BlueprintDirectoryPresenter,
  BlueprintDirectoryRenderer,
  CapabilityAuditor,
  CapabilityCatalog,
  CapabilitySnapshot,
  DEFAULT_PLANNER_BUDGET,
  LEGACY_COMPATIBLE_BUDGET,
  PlannerCapabilityCardPresenter,
  PlannerPromptRenderer,
} from '@datamarten/catalog'
import { NodeTypeRegistry, type NodeType } from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  BlueprintCandidateSelector,
  PlanningSession,
  buildPlannerPrompt,
  buildPlanningBrief,
  capabilityDirectoryText,
  normalizeEntryProbeReport,
  validatePlanRequirements,
} from '../src/index.ts'

function builtinCatalog(): CapabilityCatalog {
  const registry = new NodeTypeRegistry()
  registerBuiltinNodes(registry)
  return new CapabilityCatalog(registry)
}

/** Reference copy of the historical planner compaction for equivalence checks. */
function legacyCompact(raw: string): string {
  const lines = raw.split('\n')
  const out: string[] = []
  for (const line of lines) {
    if (out.length === 0) {
      out.push(line)
      continue
    }
    if (
      line.startsWith('Group:') ||
      line.startsWith('When not to use:') ||
      line.startsWith('Properties:') ||
      line.startsWith('Side effects:') ||
      line.startsWith('Tags:') ||
      line.startsWith('Example:')
    ) {
      continue
    }
    if (line.startsWith('When to use:')) {
      out.push(line.slice(0, 160))
      continue
    }
    if (line.startsWith('Input:') || line.startsWith('Output:')) {
      const stripped = line
        .replace(/\s*\[[^\]]*\]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim()
      const limit = line.startsWith('Input:') ? 620 : 260
      out.push(
        stripped.length > limit ? `${stripped.slice(0, limit)}…` : stripped,
      )
      continue
    }
    if (out.length === 1) {
      out.push(line.slice(0, 180))
    }
  }
  return out.join('\n')
}

describe('capability snapshots and presenters', () => {
  it('keeps every built-in planner card byte-identical to legacy rendering', () => {
    const catalog = builtinCatalog()
    const snapshot = catalog.snapshot()
    const presenter = new PlannerCapabilityCardPresenter()
    const renderer = new PlannerPromptRenderer(LEGACY_COMPATIBLE_BUDGET)
    for (const summary of catalog.list()) {
      const definition = snapshot.definition(summary.typeKey)
      expect(definition, summary.typeKey).toBeDefined()
      const card = presenter.present(definition!)
      expect(card.inputs.length, summary.typeKey).toBe(
        definition!.inputSchema.fields.length,
      )
      expect(renderer.render(card).text, summary.typeKey).toBe(
        legacyCompact(catalog.describe(summary.typeKey)),
      )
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

  it('renders the blueprint capability directory identically to legacy text', () => {
    const catalog = builtinCatalog()
    const snapshot = catalog.snapshot()
    const view = new BlueprintDirectoryPresenter().present(snapshot)
    const rendered = new BlueprintDirectoryRenderer().render(view)
    const legacy = catalog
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
    expect(rendered).toBe(legacy)
    expect(capabilityDirectoryText(catalog)).toBe(legacy)
  })

  it('freezes capability snapshots across registry and component updates', () => {
    const registry = new NodeTypeRegistry()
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
