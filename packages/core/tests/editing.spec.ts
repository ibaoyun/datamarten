import { describe, expect, it } from 'vitest'
import {
  EditConflictError,
  EditError,
  CapabilityRegistry,
  applyCommands,
  buildParamTree,
  nodeInstanceSchema,
  validateCommands,
  workflowSchema,
  type Connection,
  type EditCommand,
  type NodeInstance,
  type NodeType,
  type Workflow,
} from '../src/index.ts'

const openType: NodeType = {
  typeKey: 'browser.open',
  title: 'Open',
  description: 'Open a URL.',
  version: 1,
  input: {
    fields: [{ name: 'url', valueType: 'string', required: true }],
  },
  output: { fields: [{ name: 'content', valueType: 'string' }] },
  properties: { fields: [] },
}

const extractType: NodeType = {
  typeKey: 'browser.get_content',
  title: 'Extract',
  description: 'Extract page content.',
  version: 1,
  input: {
    fields: [{ name: 'selector', valueType: 'string', required: true }],
  },
  output: { fields: [{ name: 'text', valueType: 'string' }] },
  properties: { fields: [] },
}

const conditionType: NodeType = {
  typeKey: 'flow.if',
  title: 'Condition',
  description: 'Branch on a boolean.',
  version: 1,
  input: {
    fields: [{ name: 'value', valueType: 'boolean', required: true }],
  },
  output: { fields: [] },
  properties: { fields: [] },
  inputSlots: [],
  outputSlots: [
    { id: 'true', title: 'True' },
    { id: 'false', title: 'False' },
  ],
}

const registry = new CapabilityRegistry()
registry.register(openType)
registry.register(extractType)
registry.register(conditionType)

function makeNode(type: NodeType, id: string, name = id): NodeInstance {
  return nodeInstanceSchema.parse({
    id,
    typeKey: type.typeKey,
    name,
    version: 1,
    input: buildParamTree(type.input, { rootId: `${id}-input` }),
    output: buildParamTree(type.output, { rootId: `${id}-output` }),
    properties: buildParamTree(
      type.properties ?? { fields: [] },
      { rootId: `${id}-properties` },
    ),
    errorAction: 'pause',
    resumeAction: 'rerunCurrent',
  })
}

const openNode = makeNode(openType, 'open', 'Open page')
openNode.input.children[0]!.value = 'https://example.com'
const extractNode = makeNode(extractType, 'extract', 'Extract')
extractNode.input.children[0]!.value = '#list'

const base: Workflow = workflowSchema.parse({
  id: 'wf-main',
  name: '主流程',
  schemaVersion: 1,
  nodes: { open: openNode, extract: extractNode },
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

const c2: Connection = {
  id: 'c-open2-extract',
  sourceId: 'open2',
  sourceSlotId: 'out',
  targetId: 'extract',
  targetSlotId: 'in',
}

describe('workflow edit commands', () => {
  it('adds a node and returns an inverse delete', () => {
    const result = applyCommands(
      base,
      [{ op: 'add_node', node: makeNode(openType, 'open2', 'Open 2') }],
      { revision: 4, nodeTypes: registry },
    )
    expect(result.workflow.nodes.open2?.name).toBe('Open 2')
    expect(result.revision).toBe(5)
    expect(result.inverse).toEqual([
      { op: 'delete_node', nodeId: 'open2' },
    ])
  })

  it('replaces parameter children and restores them on undo', () => {
    const children = [
      {
        id: 'open-output-json',
        name: 'json',
        valueType: 'object' as const,
        children: [],
      },
    ]
    const result = applyCommands(
      base,
      [
        {
          op: 'set_param_children',
          nodeId: 'open',
          path: 'output',
          children,
        },
      ],
      { revision: 0, nodeTypes: registry },
    )
    expect(result.workflow.nodes.open?.output.children).toEqual(children)
    expect(result.inverse).toEqual([
      {
        op: 'set_param_children',
        nodeId: 'open',
        path: 'output',
        children: base.nodes.open!.output.children,
      },
    ])

    const restored = applyCommands(result.workflow, result.inverse, {
      revision: result.revision,
      nodeTypes: registry,
    })
    expect(restored.workflow.nodes.open?.output.children).toEqual(
      base.nodes.open!.output.children,
    )
  })

  it('clears a decomposed object reference and restores it on undo', () => {
    const workflow = structuredClone(base)
    const param = workflow.nodes.extract!.input.children[0]!
    param.valueType = 'object'
    param.ref = '#open/content'

    const result = applyCommands(
      workflow,
      [
        {
          op: 'set_param_children',
          nodeId: 'extract',
          path: 'input/selector',
          children: [
            {
              id: 'selector-part',
              name: 'part',
              valueType: 'string' as const,
              children: [],
            },
          ],
        },
      ],
      { revision: 0 },
    )
    expect(result.workflow.nodes.extract?.input.children[0]?.ref).toBeUndefined()
    expect(result.inverse.map(command => command.op)).toEqual([
      'set_param_children',
      'set_param_ref',
    ])

    const restored = applyCommands(result.workflow, result.inverse, {
      revision: result.revision,
    })
    expect(restored.workflow.nodes.extract?.input.children[0]?.ref).toBe(
      '#open/content',
    )
  })

  it('rejects a root reference when an object already has children', () => {
    const workflow = structuredClone(base)
    const param = workflow.nodes.extract!.input.children[0]!
    param.valueType = 'object'
    param.children = [
      {
        id: 'selector-part',
        name: 'part',
        valueType: 'string',
        children: [],
      },
    ]

    expect(() =>
      applyCommands(
        workflow,
        [
          {
            op: 'set_param_ref',
            nodeId: 'extract',
            path: 'input/selector',
            ref: '#open/content',
          },
        ],
        { revision: 0 },
      ),
    ).toThrow(/child parameters/)
  })

  it('deletes a node with its connections and restores both', () => {
    const result = applyCommands(
      base,
      [{ op: 'delete_node', nodeId: 'open' }],
      { revision: 0, nodeTypes: registry },
    )
    expect(result.workflow.nodes.open).toBeUndefined()
    expect(result.workflow.connections['c-open-extract']).toBeUndefined()
    expect(result.inverse.map((command) => command.op)).toEqual([
      'add_node',
      'connect',
    ])

    const restored = applyCommands(result.workflow, result.inverse, {
      revision: result.revision,
      nodeTypes: registry,
    })
    expect(restored.workflow).toEqual(base)
  })

  it('connects and disconnects', () => {
    const added = applyCommands(
      base,
      [{ op: 'add_node', node: makeNode(openType, 'open2') }],
      { revision: 0, nodeTypes: registry },
    )
    const connected = applyCommands(
      added.workflow,
      [{ op: 'connect', connection: c2 }],
      { revision: added.revision, nodeTypes: registry },
    )
    expect(connected.workflow.connections[c2.id]).toEqual(c2)
    expect(connected.inverse).toEqual([
      { op: 'disconnect', connectionId: c2.id },
    ])

    const disconnected = applyCommands(
      connected.workflow,
      [{ op: 'disconnect', connectionId: c2.id }],
      { revision: connected.revision, nodeTypes: registry },
    )
    expect(disconnected.workflow.connections[c2.id]).toBeUndefined()
    const restored = applyCommands(
      disconnected.workflow,
      disconnected.inverse,
      { revision: disconnected.revision, nodeTypes: registry },
    )
    expect(restored.workflow).toEqual(connected.workflow)
  })

  it('updates node metadata and actions', () => {
    const result = applyCommands(
      base,
      [
        {
          op: 'update_node',
          nodeId: 'open',
          name: 'Open page 2',
          description: 'Updated',
          errorAction: 'ignore',
          resumeAction: 'runNext',
        },
      ],
      { revision: 0, nodeTypes: registry },
    )
    expect(result.workflow.nodes.open).toMatchObject({
      name: 'Open page 2',
      description: 'Updated',
      errorAction: 'ignore',
      resumeAction: 'runNext',
    })

    const restored = applyCommands(result.workflow, result.inverse, {
      revision: result.revision,
      nodeTypes: registry,
    })
    expect(restored.workflow).toEqual(base)
  })

  it('updates parameters and restores them through inverse commands', () => {
    const result = applyCommands(
      base,
      [
        {
          op: 'set_param_value',
          nodeId: 'open',
          path: 'input.url',
          value: 'https://changed.example',
        },
        {
          op: 'set_param_ref',
          nodeId: 'extract',
          path: 'input.selector',
          ref: '#open/content',
        },
        {
          op: 'set_param_flags',
          nodeId: 'open',
          path: 'input.url',
          required: true,
          sensitive: true,
          description: 'Target URL',
        },
      ],
      { revision: 0, nodeTypes: registry },
    )

    const open = result.workflow.nodes.open!
    const edit = result.workflow.nodes.extract!
    expect(open.input.children[0]).toMatchObject({
      value: 'https://changed.example',
      required: true,
      sensitive: true,
      description: 'Target URL',
    })
    expect(edit.input.children[0]!.ref).toBe('#open/content')

    const restored = applyCommands(result.workflow, result.inverse, {
      revision: result.revision,
      nodeTypes: registry,
    })
    expect(restored.workflow).toEqual(base)
  })

  it('applies a mixed batch and undoes it in reverse order', () => {
    const batch: EditCommand[] = [
      { op: 'add_node', node: makeNode(openType, 'open2') },
      { op: 'connect', connection: c2 },
      {
        op: 'set_param_value',
        nodeId: 'open',
        path: 'input.url',
        value: 'https://new.example',
      },
      { op: 'update_node', nodeId: 'extract', name: 'Extract 2' },
    ]
    const result = applyCommands(base, batch, {
      revision: 0,
      nodeTypes: registry,
    })
    const restored = applyCommands(result.workflow, result.inverse, {
      revision: result.revision,
      nodeTypes: registry,
    })
    expect(restored.workflow).toEqual(base)
  })

  it('rejects stale revisions', () => {
    expect(() =>
      applyCommands(base, [], { revision: 2, expectedRevision: 1 }),
    ).toThrow(EditConflictError)
    expect(() => applyCommands(base, [], { revision: -1 })).toThrow(RangeError)
  })

  it('is atomic and rejects invalid commands', () => {
    const before = structuredClone(base)
    expect(() =>
      applyCommands(
        base,
        [{ op: 'add_node', node: makeNode(openType, 'open', 'Duplicate') }],
        { revision: 0, nodeTypes: registry },
      ),
    ).toThrow(EditError)
    expect(base).toEqual(before)

    expect(() =>
      applyCommands(base, [{ op: 'nope' }], { revision: 0 }),
    ).toThrow(EditError)
  })

  it('validates against registered node types', () => {
    const unknown = makeNode(openType, 'unknown')
    unknown.typeKey = 'missing.type'
    expect(() =>
      applyCommands(base, [{ op: 'add_node', node: unknown }], {
        revision: 0,
        nodeTypes: registry,
      }),
    ).toThrow(/not registered/)

    const invalid = makeNode(openType, 'invalid')
    invalid.input = {
      ...invalid.input,
      children: [
        { ...invalid.input.children[0]!, valueType: 'integer' },
      ],
    }
    expect(() =>
      applyCommands(base, [{ op: 'add_node', node: invalid }], {
        revision: 0,
        nodeTypes: registry,
      }),
    ).toThrow(/expects string/)
  })

  it('validates connection slots against capability declarations', () => {
    const added = applyCommands(
      base,
      [{ op: 'add_node', node: makeNode(conditionType, 'cond') }],
      { revision: 0, nodeTypes: registry },
    )
    const valid: Connection = {
      id: 'c-cond',
      sourceId: 'cond',
      sourceSlotId: 'true',
      targetId: 'extract',
      targetSlotId: 'in',
    }
    const connected = applyCommands(
      added.workflow,
      [{ op: 'connect', connection: valid }],
      { revision: added.revision, nodeTypes: registry },
    )
    expect(connected.workflow.connections['c-cond']).toEqual(valid)

    const invalid: Connection = {
      ...valid,
      id: 'c-invalid',
      sourceSlotId: 'maybe',
    }
    expect(() =>
      applyCommands(
        added.workflow,
        [{ op: 'connect', connection: invalid }],
        { revision: added.revision, nodeTypes: registry },
      ),
    ).toThrow(/no output slot "maybe"/)
  })

  it('rejects jump targets that do not exist', () => {
    const node = makeNode(openType, 'open2')
    node.errorAction = 'jump'
    node.errorJumpNodeId = 'missing'
    expect(() =>
      applyCommands(base, [{ op: 'add_node', node }], {
        revision: 0,
        nodeTypes: registry,
      }),
    ).toThrow(/missing node/)
  })

  it('dry-runs commands without mutating the workflow', () => {
    const before = structuredClone(base)
    const issues = validateCommands(
      base,
      [{ op: 'delete_node', nodeId: 'missing' }],
      { revision: 0, nodeTypes: registry },
    )
    expect(issues[0]?.code).toBe('node-not-found')
    expect(base).toEqual(before)

    expect(
      validateCommands(
        base,
        [{ op: 'delete_node', nodeId: 'extract' }],
        { revision: 0, nodeTypes: registry },
      ),
    ).toEqual([])
  })
})
