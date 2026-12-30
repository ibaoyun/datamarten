import { describe, expect, it } from 'vitest'
import {
  buildWorkflowReadModel,
  CapabilityRegistry,
  workflowSchema,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import {
  compactWorkflowNode,
  compactWorkflowSummary,
  findRelatedNodes,
  parseScoutReport,
  parseVerifierReport,
  resolvePlanFocusNodeIds,
} from '../src/authoring_chat.ts'
import {
  findNodesByParamRef,
  getNodeDetail,
  getNodeReferences,
  searchNodes,
  workflowOutline,
} from '../src/workflow_index.ts'

describe('workflow read summary', () => {
  it('keeps every node id and connection while dropping bulky outlines', () => {
    const registry = new CapabilityRegistry()
    registerBuiltinNodes(registry)
    const workflow = workflowSchema.parse({
      id: 'wf',
      name: 'wf',
      schemaVersion: 1,
      nodes: {
        'node-api': registry.require('api.method')
          ? {
              id: 'node-api',
              typeKey: 'api.method',
              name: 'WebAPI 方法调用',
              title: 'WebAPI 方法调用',
              version: 1,
              input: {
                id: 'node-api/input',
                name: 'input',
                valueType: 'object',
                children: [],
              },
              output: {
                id: 'node-api/output',
                name: 'output',
                valueType: 'object',
                children: [],
              },
              properties: {
                id: 'node-api/properties',
                name: 'properties',
                valueType: 'object',
                children: [
                  {
                    id: 'node-api/layoutX',
                    name: 'layoutX',
                    valueType: 'number',
                    value: 10,
                    children: [],
                  },
                ],
              },
              errorAction: 'pause',
              resumeAction: 'rerunCurrent',
            }
          : undefined,
        'node-throw': {
          id: 'node-throw',
          typeKey: 'flow.exception',
          name: '抛出异常',
          title: '抛出异常',
          version: 1,
          input: {
            id: 'node-throw/input',
            name: 'input',
            valueType: 'object',
            children: [],
          },
          output: {
            id: 'node-throw/output',
            name: 'output',
            valueType: 'object',
            children: [],
          },
          properties: {
            id: 'node-throw/properties',
            name: 'properties',
            valueType: 'object',
            children: [],
          },
          errorAction: 'pause',
          resumeAction: 'rerunCurrent',
        },
      },
      connections: {
        c1: {
          id: 'c1',
          sourceId: 'node-api',
          sourceSlotId: 'out',
          targetId: 'node-throw',
          targetSlotId: 'in',
        },
      },
    })
    const model = buildWorkflowReadModel(workflow, { revision: 1 })
    const summary = compactWorkflowSummary(model) as {
      nodes: Array<{ id: string; typeKey: string }>
      connections: Array<{ id: string; from: string; to: string }>
    }
    expect(summary.nodes.map((node) => node.typeKey)).toEqual(
      expect.arrayContaining(['api.method', 'flow.exception']),
    )
    expect(summary.connections).toEqual([
      { id: 'c1', from: 'node-api.out', to: 'node-throw.in' },
    ])
    const detail = compactWorkflowNode(
      model.nodes.find((node) => node.id === 'node-api')!,
    ) as { properties: { children: Array<{ name: string }> } }
    expect(detail.properties.children.map((child) => child.name)).not.toContain(
      'layoutX',
    )
  })

  it('traverses connections and references incrementally', () => {
    const registry = new CapabilityRegistry()
    registerBuiltinNodes(registry)
    const workflow = workflowSchema.parse({
      id: 'wf-graph',
      name: 'wf-graph',
      schemaVersion: 1,
      nodes: {
        'node-api': {
          id: 'node-api',
          typeKey: 'api.method',
          name: 'API',
          title: 'API',
          version: 1,
          input: {
            id: 'node-api/input',
            name: 'input',
            valueType: 'object',
            children: [
              {
                id: 'node-api/input/source',
                name: 'source',
                valueType: 'string',
                ref: '$node-source/value',
                children: [],
              },
            ],
          },
          output: {
            id: 'node-api/output',
            name: 'output',
            valueType: 'object',
            children: [],
          },
          properties: {
            id: 'node-api/properties',
            name: 'properties',
            valueType: 'object',
            children: [],
          },
          errorAction: 'pause',
          resumeAction: 'rerunCurrent',
        },
        'node-source': {
          id: 'node-source',
          typeKey: 'flow.exception',
          name: 'source',
          title: 'source',
          version: 1,
          input: {
            id: 'node-source/input',
            name: 'input',
            valueType: 'object',
            children: [],
          },
          output: {
            id: 'node-source/output',
            name: 'output',
            valueType: 'object',
            children: [],
          },
          properties: {
            id: 'node-source/properties',
            name: 'properties',
            valueType: 'object',
            children: [],
          },
          errorAction: 'pause',
          resumeAction: 'rerunCurrent',
        },
        'node-next': {
          id: 'node-next',
          typeKey: 'flow.exception',
          name: 'next',
          title: 'next',
          version: 1,
          input: {
            id: 'node-next/input',
            name: 'input',
            valueType: 'object',
            children: [],
          },
          output: {
            id: 'node-next/output',
            name: 'output',
            valueType: 'object',
            children: [],
          },
          properties: {
            id: 'node-next/properties',
            name: 'properties',
            valueType: 'object',
            children: [
              {
                id: 'node-next/layoutY',
                name: 'layoutY',
                valueType: 'number',
                value: 20,
                children: [],
              },
            ],
          },
          errorAction: 'pause',
          resumeAction: 'rerunCurrent',
        },
      },
      connections: {
        c1: {
          id: 'c1',
          sourceId: 'node-api',
          sourceSlotId: 'out',
          targetId: 'node-next',
          targetSlotId: 'in',
        },
      },
    })
    const model = buildWorkflowReadModel(workflow, { revision: 1 })
    const related = findRelatedNodes(model, ['node-api'], { depth: 1 }) as {
      nodes: Array<{ id: string }>
      edges: Array<{ kind: string; from: string; to: string }>
    }
    expect(related.nodes.map((node) => node.id)).toEqual(
      expect.arrayContaining(['node-api', 'node-next', 'node-source']),
    )
    expect(related.edges.map((edge) => edge.kind)).toEqual(
      expect.arrayContaining(['connection', 'reference']),
    )
    const focus = resolvePlanFocusNodeIds(
      undefined,
      '修改 $node-from-goal 的参数',
      'selected-node',
    )
    expect(focus).toContain('node-from-goal')
    expect(resolvePlanFocusNodeIds(undefined, '普通请求', 'selected-node')).toEqual([
      'selected-node',
    ])

    const outline = workflowOutline(model) as {
      nodeCount: number
      nodes: Array<{ id: string; inputFields: string[] }>
    }
    expect(outline.nodeCount).toBe(3)
    expect(outline.nodes.find((node) => node.id === 'node-api')?.inputFields)
      .toContain('source')

    const searched = searchNodes(model, 'source') as {
      matches: Array<{ node: { id: string } }>
    }
    expect(searched.matches.map((match) => match.node.id)).toContain(
      'node-source',
    )

    const detail = getNodeDetail(model, 'node-api') as {
      ok: boolean
      incomingConnections: unknown[]
      outgoingConnections: unknown[]
    }
    expect(detail.ok).toBe(true)
    expect(detail.outgoingConnections).toHaveLength(1)

    const references = getNodeReferences(model, 'node-source') as {
      incoming: { references: Array<{ nodeId: string }> }
      outgoing: { references: unknown[] }
    }
    expect(references.incoming.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: 'node-api' }),
      ]),
    )
    expect(references.outgoing.references).toEqual([])

    const byRef = findNodesByParamRef(model, {
      targetNodeId: 'node-source',
    }) as { total: number; matches: Array<{ nodeId: string }> }
    expect(byRef.total).toBe(1)
    expect(byRef.matches[0]?.nodeId).toBe('node-api')
  })

  it('parses structured scout reports and falls back to plain text', () => {
    const parsed = parseScoutReport(
      '```json\n' +
        JSON.stringify({
          summary: '找到上下游关系',
          keyNodes: [{ id: 'node-a', typeKey: 'http.request', title: '请求' }],
          edges: [{ from: 'node-a', to: 'node-b', kind: 'connection' }],
          focusNodeIds: ['node-a', 'node-b'],
          missingInfo: ['缺少错误分支'],
          risks: ['上游参数可能为空'],
        }) +
        '\n```',
      ['fallback'],
    )
    expect(parsed.summary).toBe('找到上下游关系')
    expect(parsed.focusNodeIds).toEqual(['node-a', 'node-b'])
    expect(parsed.keyNodes[0]).toMatchObject({ id: 'node-a', title: '请求' })
    expect(parsed.edges).toHaveLength(1)
    expect(parsed.missingInfo).toEqual(['缺少错误分支'])
    expect(parsed.risks).toEqual(['上游参数可能为空'])

    const fallback = parseScoutReport('纯文本分析', ['node-x'])
    expect(fallback.summary).toBe('纯文本分析')
    expect(fallback.focusNodeIds).toEqual(['node-x'])
    expect(fallback.keyNodes).toEqual([{ id: 'node-x' }])

    const verifier = parseVerifierReport(
      JSON.stringify({
        ok: false,
        summary: '发现引用问题',
        issues: [
          {
            severity: 'error',
            code: 'reference-node-missing',
            message: 'missing node',
            nodeId: 'node-a',
            paramPath: 'input/url',
          },
        ],
        suggestions: ['补上来源节点'],
      }),
      [],
    )
    expect(verifier.ok).toBe(false)
    expect(verifier.issues[0]).toMatchObject({
      code: 'reference-node-missing',
      nodeId: 'node-a',
      paramPath: 'input/url',
    })
    expect(verifier.suggestions).toEqual(['补上来源节点'])

    const verifierFallback = parseVerifierReport('非 JSON 结果', [
      { severity: 'error', code: 'bad', message: 'bad issue' },
    ])
    expect(verifierFallback.ok).toBe(false)
    expect(verifierFallback.summary).toBe('非 JSON 结果')
    expect(verifierFallback.issues).toHaveLength(1)
  })
})
