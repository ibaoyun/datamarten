import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  NodeUpgradeRegistry,
  WORKFLOW_SCHEMA_VERSION,
  renameParamChild,
  upgradeWorkflowNodes,
  type NodeInstance,
  type NodeType,
  type Workflow,
} from '../src/index.ts'

const v2Type: NodeType = {
  typeKey: 'demo.node',
  title: 'Demo',
  description: 'Demo node.',
  version: 2,
  input: {
    allowAdditional: true,
    fields: [
      { name: 'newName', valueType: 'string', title: 'Name' },
      { name: 'added', valueType: 'string', defaultValue: 'default' },
    ],
  },
  output: {
    fields: [{ name: 'newOut', valueType: 'string' }],
  },
  properties: { fields: [] },
}

function node(
  id: string,
  typeKey: string,
  inputChildren: NodeInstance['input']['children'],
  outputChildren: NodeInstance['output']['children'] = [],
  version = 1,
): NodeInstance {
  return {
    id,
    typeKey,
    name: id,
    version,
    input: {
      id: `${id}/input`,
      name: 'input',
      valueType: 'object',
      children: inputChildren,
    },
    output: {
      id: `${id}/output`,
      name: 'output',
      valueType: 'object',
      children: outputChildren,
    },
    properties: {
      id: `${id}/properties`,
      name: 'properties',
      valueType: 'object',
      children: [],
    },
    errorAction: 'pause',
    resumeAction: 'rerunCurrent',
  }
}

function workflow(nodes: NodeInstance[]): Workflow {
  return {
    id: 'wf',
    name: 'Workflow',
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    nodes: Object.fromEntries(nodes.map((item) => [item.id, item])),
    connections: {
      'conn-a-b': {
        id: 'conn-a-b',
        sourceId: 'a',
        sourceSlotId: 'out',
        targetId: 'b',
        targetSlotId: 'in',
      },
    },
  }
}

function capabilities(...types: NodeType[]): CapabilityRegistry {
  const registry = new CapabilityRegistry()
  for (const type of types) registry.register(type)
  return registry
}

describe('node upgrade engine', () => {
  it('runs sequential migrations, reconciles fields, and rewrites refs', () => {
    const caps = capabilities(v2Type)
    const upgrades = new NodeUpgradeRegistry()
    upgrades.register({
      typeKey: 'demo.node',
      latestVersion: 2,
      steps: [
        {
          from: 1,
          to: 2,
          migrate: (target) => {
            renameParamChild(target.input, 'oldName', 'newName')
            renameParamChild(target.output, 'oldOut', 'newOut')
            return { refRenames: [{ from: 'oldOut', to: 'newOut' }] }
          },
        },
      ],
    })
    expect(upgrades.validate(caps)).toEqual([])

    const wf = workflow([
      node(
        'a',
        'demo.node',
        [
          {
            id: 'a/input/oldName',
            name: 'oldName',
            valueType: 'string',
            value: 'keep',
            children: [],
          },
        ],
        [
          {
            id: 'a/output/oldOut',
            name: 'oldOut',
            valueType: 'string',
            children: [],
          },
        ],
      ),
      node('b', 'demo.node', [
        {
          id: 'b/input/ref',
          name: 'ref',
          valueType: 'string',
          ref: '#a/oldOut' as never,
          children: [],
        },
      ]),
    ])

    const result = upgradeWorkflowNodes(wf, caps, upgrades)
    expect(result.issues).toEqual([])
    expect(result.changed).toBe(true)
    const a = wf.nodes.a!
    expect(a.version).toBe(2)
    expect(a.input.children.find((child) => child.name === 'oldName')).toBeUndefined()
    expect(a.input.children.find((child) => child.name === 'newName')?.value).toBe(
      'keep',
    )
    expect(a.input.children.find((child) => child.name === 'added')?.value).toBe(
      'default',
    )
    expect(a.output.children.find((child) => child.name === 'oldOut')).toBeUndefined()
    expect(wf.nodes.b!.input.children[0]?.ref).toBe('$a/newOut')

    const second = upgradeWorkflowNodes(wf, caps, upgrades)
    expect(second.changed).toBe(false)
    expect(second.issues).toEqual([])
  })

  it('reports missing migrations and blocks version-too-new nodes', () => {
    const caps = capabilities(v2Type)
    const wf = workflow([
      node('a', 'demo.node', []),
    ])
    const result = upgradeWorkflowNodes(wf, caps, new NodeUpgradeRegistry())
    expect(result.changed).toBe(false)
    expect(result.issues[0]).toMatchObject({
      code: 'migration-missing',
      nodeId: 'a',
    })
    expect(wf.nodes.a?.version).toBe(1)

    const future = node('a', 'demo.node', [], [], 3)
    const futureResult = upgradeWorkflowNodes(
      workflow([future]),
      caps,
      new NodeUpgradeRegistry(),
    )
    expect(futureResult.issues[0]).toMatchObject({
      code: 'version-too-new',
      nodeId: 'a',
    })
    expect(futureResult.changed).toBe(false)
  })

  it('removes retired nodes, their connections, and dangling refs', () => {
    const liveType: NodeType = {
      typeKey: 'live.node',
      title: 'Live',
      description: 'Live.',
      version: 1,
      input: { fields: [] },
      output: { fields: [] },
      properties: { fields: [] },
    }
    const caps = capabilities(liveType)
    const upgrades = new NodeUpgradeRegistry()
    upgrades.register({
      typeKey: 'old.node',
      latestVersion: 1,
      steps: [],
      retired: true,
    })
    const wf = workflow([
      node('a', 'old.node', []),
      node('b', 'live.node', [
        {
          id: 'b/input/ref',
          name: 'ref',
          valueType: 'string',
          ref: '#a/out' as never,
          children: [],
        },
      ]),
    ])
    const result = upgradeWorkflowNodes(wf, caps, upgrades)
    expect(wf.nodes.a).toBeUndefined()
    expect(wf.connections).toEqual({})
    expect(wf.nodes.b!.input.children[0]?.ref).toBeUndefined()
    expect(result.issues[0]).toMatchObject({ code: 'dangling-reference' })
    expect(result.changed).toBe(true)
  })

  it('fails a migration step without partially modifying the node', () => {
    const caps = capabilities(v2Type)
    const upgrades = new NodeUpgradeRegistry()
    upgrades.register({
      typeKey: 'demo.node',
      latestVersion: 2,
      steps: [
        {
          from: 1,
          to: 2,
          migrate: (target) => {
            renameParamChild(target.input, 'oldName', 'tempName')
            throw new Error('boom')
          },
        },
      ],
    })
    const original = node('a', 'demo.node', [
      {
        id: 'a/input/oldName',
        name: 'oldName',
        valueType: 'string',
        value: 'keep',
        children: [],
      },
    ])
    const wf = workflow([original])
    const result = upgradeWorkflowNodes(wf, caps, upgrades)
    expect(result.issues[0]).toMatchObject({
      code: 'migration-failed',
      nodeId: 'a',
    })
    expect(result.changed).toBe(false)
    expect(wf.nodes.a).toBe(original)
    expect(wf.nodes.a?.version).toBe(1)
  })
})
