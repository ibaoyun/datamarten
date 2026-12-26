import { describe, expect, it } from 'vitest'
import {
  buildWorkflowReadModel,
  nodeInstanceSchema,
  renderWorkflowReadModel,
  workflowSchema,
  type ParamNode,
  type ParamValueType,
  type Workflow,
} from '../src/index.ts'

const root = (name: string, children: ParamNode[]): ParamNode => ({
  id: `${name}-root`,
  name,
  valueType: 'object',
  children,
})

const leaf = (
  name: string,
  valueType: ParamValueType = 'string',
  extra: Partial<ParamNode> = {},
): ParamNode => ({
  id: `param-${name}`,
  name,
  valueType,
  children: [],
  ...extra,
})

const workflow: Workflow = workflowSchema.parse({
  id: 'wf-main',
  name: '主流程',
  description: '抓取公告',
  schemaVersion: 1,
  nodes: {
    open: nodeInstanceSchema.parse({
      id: 'open',
      typeKey: 'browser.open',
      name: '打开页面',
      version: 1,
      input: root('input', [
        leaf('url', 'string', { value: 'https://example.com' }),
        leaf('token', 'string', { value: 'secret', sensitive: true }),
        leaf('selector', 'string', { ref: '#open/page' }),
        {
          id: 'options',
          name: 'options',
          valueType: 'object',
          children: [leaf('timeout', 'integer', { value: 30 })],
        },
      ]),
      output: root('output', [leaf('page', 'object')]),
      properties: root('properties', []),
      errorAction: 'pause',
      resumeAction: 'rerunCurrent',
    }),
    extract: nodeInstanceSchema.parse({
      id: 'extract',
      typeKey: 'browser.get_content',
      name: '提取内容',
      version: 1,
      input: root('input', [
        leaf('source', 'object', { ref: '#open/page' }),
      ]),
      output: root('output', [leaf('text', 'string')]),
      properties: root('properties', []),
      errorAction: 'pause',
      resumeAction: 'rerunCurrent',
    }),
  },
  connections: {
    'c-open-extract': {
      id: 'c-open-extract',
      sourceId: 'open',
      sourceSlotId: 'out',
      targetId: 'extract',
      targetSlotId: 'in',
    },
  },
})

describe('workflow read model', () => {
  it('projects nodes, params and connections with a revision', () => {
    const model = buildWorkflowReadModel(workflow, { revision: 3 })

    expect(model).toMatchObject({
      workflowId: 'wf-main',
      name: '主流程',
      revision: 3,
      schemaVersion: 1,
    })
    expect(model.nodes.map((node) => node.id)).toEqual(['extract', 'open'])
    expect(model.nodes[1]).toMatchObject({
      typeKey: 'browser.open',
      title: '打开页面',
    })
    expect(model.connections[0]).toEqual({
      id: 'c-open-extract',
      from: { nodeId: 'open', slotId: 'out' },
      to: { nodeId: 'extract', slotId: 'in' },
    })
  })

  it('keeps literals, references and nested values', () => {
    const model = buildWorkflowReadModel(workflow, { revision: 1 })
    const open = model.nodes.find((node) => node.id === 'open')!
    const byName = (name: string) =>
      open.input.children.find((child) => child.name === name)!

    expect(byName('url').value).toBe('https://example.com')
    expect(byName('selector').ref).toBe('#open/page')
    expect(byName('options').children[0]!.value).toBe(30)
  })

  it('masks sensitive values by default and can include them explicitly', () => {
    const masked = buildWorkflowReadModel(workflow, { revision: 1 })
    const secret = masked.nodes
      .find((node) => node.id === 'open')!
      .input.children.find((child) => child.name === 'token')!
    expect(secret.masked).toBe(true)
    expect(secret.value).toBeUndefined()

    const included = buildWorkflowReadModel(workflow, {
      revision: 1,
      includeSensitiveValues: true,
    })
    const visible = included.nodes
      .find((node) => node.id === 'open')!
      .input.children.find((child) => child.name === 'token')!
    expect(visible.value).toBe('secret')
    expect(visible.masked).toBeUndefined()
  })

  it('rejects invalid revisions', () => {
    expect(() => buildWorkflowReadModel(workflow, { revision: -1 })).toThrow(
      RangeError,
    )
    expect(() => buildWorkflowReadModel(workflow, { revision: 1.5 })).toThrow(
      RangeError,
    )
  })

  it('renders a prompt-friendly text view', () => {
    const text = renderWorkflowReadModel(
      buildWorkflowReadModel(workflow, { revision: 3 }),
    )
    expect(text).toContain('Workflow "主流程" (wf-main, revision 3)')
    expect(text).toContain('- open [browser.open] 打开页面')
    expect(text).toContain('input.url = "https://example.com"')
    expect(text).toContain('input.token = <masked>')
    expect(text).toContain('input.options.timeout = 30')
    expect(text).toContain('- open.out -> extract.in')
  })
})
