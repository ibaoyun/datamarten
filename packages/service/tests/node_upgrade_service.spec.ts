import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  NodeUpgradeRegistry,
  createNodeInstance,
  type NodeType,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService, WorkflowServiceError } from '../src/index.ts'

class MemoryStore implements TaskDocumentStore {
  readonly documents = new Map<string, string>()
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

const demoType: NodeType = {
  typeKey: 'demo.node',
  title: 'Demo',
  description: 'Demo node.',
  version: 2,
  input: {
    fields: [
      {
        name: 'newName',
        valueType: 'string',
        defaultValue: 'default',
        title: 'New name',
        description: 'New name field.',
        editor: 'json',
      },
    ],
  },
  output: { fields: [{ name: 'newOut', valueType: 'string' }] },
  properties: { fields: [] },
}

function setup(upgrades?: NodeUpgradeRegistry) {
  const registry = new CapabilityRegistry()
  registry.register(demoType)
  const store = new MemoryStore()
  let sequence = 0
  const service = new WorkflowService({
    store,
    capabilities: registry,
    idFactory: () => `id-${++sequence}`,
    ...(upgrades !== undefined ? { nodeUpgrades: upgrades } : {}),
    executors: () => ({
      async execute() {
        return { ok: true }
      },
    }),
  })
  return { registry, store, service }
}

describe('WorkflowService node upgrades', () => {
  it('upgrades old nodes on load and persists the result', async () => {
    const upgrades = new NodeUpgradeRegistry()
    upgrades.register({
      typeKey: 'demo.node',
      latestVersion: 2,
      steps: [
        {
          from: 1,
          to: 2,
          migrate: (node) => {
            node.input.children = [
              {
                id: 'newName',
                name: 'newName',
                valueType: 'string',
                value: 'kept',
                children: [],
              },
            ]
          },
        },
      ],
    })
    const { service, store } = setup(upgrades)
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = createNodeInstance(demoType, { id: 'node-1', version: 1 })
    node.input.children = [
      {
        id: 'oldName',
        name: 'oldName',
        valueType: 'string',
        value: 'old',
        children: [],
      },
    ]
    node.version = 1
    // Bypass validation of the fixture's old schema by attaching it directly.
    const parsed = JSON.parse(store.documents.get('task-1')!) as {
      payload: { workflows: Array<{ nodes: Record<string, unknown> }> }
    }
    parsed.payload.workflows[0]!.nodes[node.id] = node
    parsed.payload.workflows[0] = {
      ...parsed.payload.workflows[0],
      id: workflowId,
    }
    store.documents.set(
      'task-1',
      `${JSON.stringify(parsed, null, 2)}\n`,
    )

    const loaded = await service.getWorkflow('task-1', workflowId)
    const migrated = loaded.nodes.find((item) => item.id === node.id)!
    expect(migrated.version).toBe(2)
    expect(migrated.input.children.find((child) => child.name === 'newName')?.value).toBe('kept')
    const saved = JSON.parse(store.documents.get('task-1')!) as {
      payload: { workflows: Array<{ nodes: Record<string, { version: number }> }> }
    }
    expect(
      saved.payload.workflows[0]!.nodes[node.id]!.version,
    ).toBe(2)
  })


  it('restores parameter metadata from the capability after raw command apply', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-meta', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = createNodeInstance(demoType, { id: 'node-meta' })
    node.version = 2
    const field = node.input.children.find((child) => child.name === 'newName')!
    delete field.title
    delete field.description
    delete field.editor
    field.value = 'typed'
    const applied = await service.applyWorkflow('task-meta', workflowId, 0, [
      { op: 'add_node', node },
    ])
    const readField = applied.workflow.nodes[0]!.input.children.find(
      (child) => child.name === 'newName',
    )!
    expect(readField.title).toBe('New name')
    expect(readField.description).toBe('New name field.')
    expect(readField.editor).toBe('json')
    expect(readField.value).toBe('typed')
  })

  it('keeps tasks readable, exposes warnings, and blocks runs when migration is missing', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-2', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = createNodeInstance(demoType, { id: 'node-2', version: 1 })
    await service.applyWorkflow('task-2', workflowId, 0, [
      { op: 'add_node', node },
    ])

    const view = await service.getTask('task-2')
    expect(view.migrationWarnings?.[0]).toMatchObject({
      code: 'migration-missing',
      nodeId: 'node-2',
    })
    await expect(
      service.startRun('task-2', workflowId),
    ).rejects.toBeInstanceOf(WorkflowServiceError)
    await expect(
      service.startRun('task-2', workflowId),
    ).rejects.toMatchObject({ code: 'node-upgrade-required' })
  })
})
