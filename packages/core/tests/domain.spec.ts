import { describe, expect, it } from 'vitest'
import {
  paramNodeSchema,
  paramRefSchema,
  runContextSchema,
  taskSchema,
  type ParamNode,
  type ParamValueType,
} from '../src/index.ts'

const param = (
  id: string,
  name: string,
  valueType: ParamValueType = 'string',
  extra: Partial<ParamNode> = {},
): ParamNode => ({ id, name, valueType, children: [], ...extra })

const root = (name: string, children: ParamNode[]): ParamNode => ({
  id: `${name}-root`,
  name,
  valueType: 'object',
  children,
})

const node = (id: string, typeKey: string, overrides: Record<string, unknown> = {}) => ({
  id,
  typeKey,
  name: id,
  version: 1,
  input: root('input', [param(`${id}-url`, 'url', 'string', { value: 'https://example.com' })]),
  output: root('output', [param(`${id}-content`, 'content', 'string')]),
  properties: root('properties', []),
  errorAction: 'pause',
  resumeAction: 'rerunCurrent',
  ...overrides,
})

const workflow = () => ({
  id: 'wf-main',
  name: '主流程',
  schemaVersion: 1,
  nodes: {
    open: node('open', 'browser.open'),
    extract: node('extract', 'browser.get_content', {
      input: root('input', [
        param('extract-selector', 'selector', 'string', { value: '#list' }),
        param('extract-source', 'source', 'string', { ref: '#open/content' }),
      ]),
    }),
  },
  connections: {
    'conn-open-extract': {
      id: 'conn-open-extract',
      sourceId: 'open',
      sourceSlotId: 'out',
      targetId: 'extract',
      targetSlotId: 'in',
    },
  },
})

describe('DataMarten domain model', () => {
  it('parses a task with workflow nodes, params and references', () => {
    const task = taskSchema.parse({
      id: 'task-1',
      name: '抓取任务',
      schemaVersion: 1,
      workflows: [workflow()],
      activeWorkflowId: 'wf-main',
    })

    expect(task.workflows[0]!.nodes.extract!.input.children[1]!.ref).toBe(
      '#open/content',
    )
    expect(task.workflows[0]!.connections['conn-open-extract']!.sourceId).toBe(
      'open',
    )
  })

  it('round-trips through JSON', () => {
    const input = {
      id: 'task-1',
      name: '抓取任务',
      schemaVersion: 1,
      workflows: [workflow()],
      activeWorkflowId: 'wf-main',
    }
    const parsed = taskSchema.parse(JSON.parse(JSON.stringify(input)))
    expect(parsed).toEqual(taskSchema.parse(input))
  })

  it('supports recursive object and array parameter trees', () => {
    const tree = paramNodeSchema.parse({
      id: 'root',
      name: 'root',
      valueType: 'object',
      children: [
        {
          id: 'rows',
          name: 'rows',
          valueType: 'array',
          children: [
            {
              id: 'row-0',
              name: '[0]',
              valueType: 'object',
              children: [param('row-0-title', 'title')],
            },
          ],
        },
      ],
    })
    expect(tree.children[0]!.children[0]!.children[0]!.name).toBe('title')
  })

  it('rejects malformed references', () => {
    expect(paramRefSchema.safeParse('#open/content').success).toBe(true)
    expect(paramRefSchema.safeParse('#open').success).toBe(true)
    expect(paramRefSchema.safeParse('open/content').success).toBe(false)
    expect(paramRefSchema.safeParse('#open/content/').success).toBe(false)
  })

  it('rejects jump actions without a target node', () => {
    const result = taskSchema.safeParse({
      id: 'task-1',
      name: '任务',
      schemaVersion: 1,
      workflows: [
        {
          ...workflow(),
          nodes: {
            open: node('open', 'browser.open', { errorAction: 'jump' }),
          },
          connections: {},
        },
      ],
    })
    expect(result.success).toBe(false)
  })

  it('rejects a connection to a missing node', () => {
    const result = taskSchema.safeParse({
      id: 'task-1',
      name: '任务',
      schemaVersion: 1,
      workflows: [
        {
          ...workflow(),
          connections: {
            bad: {
              id: 'bad',
              sourceId: 'open',
              sourceSlotId: 'out',
              targetId: 'missing',
              targetSlotId: 'in',
            },
          },
        },
      ],
    })
    expect(result.success).toBe(false)
  })

  it('rejects a missing active workflow and duplicate workflow ids', () => {
    expect(
      taskSchema.safeParse({
        id: 'task-1',
        name: '任务',
        schemaVersion: 1,
        workflows: [workflow()],
        activeWorkflowId: 'missing',
      }).success,
    ).toBe(false)

    expect(
      taskSchema.safeParse({
        id: 'task-1',
        name: '任务',
        schemaVersion: 1,
        workflows: [workflow(), workflow()],
      }).success,
    ).toBe(false)
  })

  it('parses a run context with node outputs', () => {
    const context = runContextSchema.parse({
      runId: 'run-1',
      taskId: 'task-1',
      workflowId: 'wf-main',
      status: 'running',
      startedAt: new Date().toISOString(),
      nodeStates: {
        open: {
          nodeId: 'open',
          status: 'completed',
          output: { content: 'hello' },
        },
        extract: { nodeId: 'extract', status: 'running' },
      },
      variables: { retries: 0 },
    })
    expect(context.nodeStates.open!.output).toEqual({ content: 'hello' })
  })
})
