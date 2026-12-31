import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CapabilityCatalog } from '@datamarten/catalog'
import {
  applyCommands,
  createNodeInstance,
  CapabilityRegistry,
  workflowSchema,
  type TaskDocumentStore,
  type Workflow,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { WorkflowService } from '@datamarten/service'
import {
  AuthoringService,
  validateWorkflowCompile,
  workflowPatchToCommandBatch,
} from '../src/index.ts'

class MemoryStore implements TaskDocumentStore {
  private readonly documents = new Map<string, string>()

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

function registry(): CapabilityRegistry {
  const types = new CapabilityRegistry()
  registerBuiltinNodes(types)
  return types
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

const baseOperations = [
  {
    op: 'add_node',
    typeKey: 'script.run',
    nodeId: 'node-maker',
    name: '生成参数',
    input: { script: 'console.log(JSON.stringify({ limit: 10 }))' },
    output: [{ name: 'limit', valueType: 'integer' }],
  },
  {
    op: 'set_param',
    nodeId: 'node-maker',
    path: 'input/args/limit',
    value: 10,
  },
  {
    op: 'add_node',
    typeKey: 'script.run',
    nodeId: 'node-user',
    name: '使用参数',
    input: {
      script: 'console.log(1)',
      args: { limit: '$node-maker/limit' },
    },
  },
  {
    op: 'connect',
    sourceNodeId: 'node-maker',
    targetNodeId: 'node-user',
  },
]

describe('workflow patch commands', () => {
  it('builds precise node/param/connection edits with no issues', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const batch = workflowPatchToCommandBatch(
      { goal: 'build two script nodes', operations: baseOperations },
      { nodeTypes: types, workflow, revision: 0 },
    )
    expect(batch.issues).toEqual([])
    expect(batch.nodeIds).toMatchObject({
      'patch-0': 'node-maker',
      'patch-2': 'node-user',
    })
    const applied = applyCommands(workflow, batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    expect(Object.keys(applied.workflow.nodes).sort()).toEqual([
      'node-maker',
      'node-user',
    ])
    expect(applied.workflow.nodes['node-maker']?.name).toBe('生成参数')
    expect(Object.keys(applied.workflow.connections)).toHaveLength(1)
    expect(
      validateWorkflowCompile(applied.workflow, types).filter(
        (issue) => issue.severity === 'error',
      ),
    ).toEqual([])
  })

  it('preserves CSS id selectors in patched Playwright selector arrays', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const first = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'add_node',
            typeKey: 'browser.playwright.click',
            nodeId: 'node-click',
            input: { selector: ['#main', '.fallback'] },
          },
          {
            op: 'add_node',
            typeKey: 'browser.playwright.drag',
            nodeId: 'node-drag',
            input: { source: ['#from'], target: '#to' },
          },
        ],
      },
      { nodeTypes: types, workflow, revision: 0 },
    )
    expect(first.issues).toEqual([])
    const applied = applyCommands(workflow, first.commands, {
      revision: 0,
      nodeTypes: types,
    })
    expect(
      applied.workflow.nodes['node-click']?.input.children.find(
        (child) => child.name === 'selector',
      )?.value,
    ).toEqual(['#main', '.fallback'])
    expect(
      applied.workflow.nodes['node-drag']?.input.children.find(
        (child) => child.name === 'source',
      )?.value,
    ).toEqual(['#from'])
    expect(
      applied.workflow.nodes['node-drag']?.input.children.find(
        (child) => child.name === 'target',
      )?.value,
    ).toEqual(['#to'])

    const second = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'set_param',
            nodeId: 'node-click',
            path: 'input/selector',
            value: '#updated',
          },
        ],
      },
      { nodeTypes: types, workflow: applied.workflow, revision: 1 },
    )
    expect(second.issues).toEqual([])
    const updated = applyCommands(applied.workflow, second.commands, {
      revision: 1,
      nodeTypes: types,
    })
    expect(
      updated.workflow.nodes['node-click']?.input.children.find(
        (child) => child.name === 'selector',
      )?.value,
    ).toEqual(['#updated'])
  })

  it('supports direct param commands on nodes added in the same patch', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const batch = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'add_node',
            typeKey: 'script.run',
            nodeId: 'node-fresh',
            input: { script: 'console.log(1)' },
            output: [{ name: 'limit', valueType: 'integer' }],
          },
          {
            op: 'set_param',
            nodeId: 'node-fresh',
            path: 'output/limit',
            value: 42,
          },
          {
            op: 'set_param',
            nodeId: 'node-fresh',
            path: 'input/script',
            clear: true,
          },
        ],
      },
      { nodeTypes: types, workflow, revision: 0 },
    )
    expect(batch.issues).toEqual([])
    const applied = applyCommands(workflow, batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const outputChild = applied.workflow.nodes['node-fresh']?.output.children
      .find((child) => child.name === 'limit')
    expect(outputChild?.value).toBe(42)
    const inputChild = applied.workflow.nodes['node-fresh']?.input.children
      .find((child) => child.name === 'script')
    expect(inputChild?.value).toBeUndefined()
  })

  it('normalizes {ref} wrappers in update_node arrays and set_param values', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const first = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'add_node',
            typeKey: 'data.object_make',
            nodeId: 'node-a',
            input: { values: { a: 1 } },
            output: [{ name: 'object', valueType: 'object' }],
          },
          {
            op: 'add_node',
            typeKey: 'data.object_merge',
            nodeId: 'node-merge',
            input: { objects: [{ ref: '$node-a/object' }] },
          },
        ],
      },
      { nodeTypes: types, workflow, revision: 0 },
    )
    expect(first.issues).toEqual([])
    const applied = applyCommands(workflow, first.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const objects = applied.workflow.nodes['node-merge']?.input.children.find(
      (child) => child.name === 'objects',
    )
    expect(objects?.value).toBeUndefined()
    expect(objects?.children.map((child) => child.ref)).toEqual([
      '$node-a/object',
    ])

    const second = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'update_node',
            nodeId: 'node-merge',
            input: {
              objects: [{ ref: '$node-a/object' }, { ref: '#node-a/object' }],
            },
          },
        ],
      },
      { nodeTypes: types, workflow: applied.workflow, revision: 1 },
    )
    expect(second.issues).toEqual([])
    const updated = applyCommands(applied.workflow, second.commands, {
      revision: 1,
      nodeTypes: types,
    })
    const updatedObjects =
      updated.workflow.nodes['node-merge']?.input.children.find(
        (child) => child.name === 'objects',
      )
    expect(updatedObjects?.value).toBeUndefined()
    expect(updatedObjects?.children.map((child) => child.ref)).toEqual([
      '$node-a/object',
      '$node-a/object',
    ])

    const third = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'set_param',
            nodeId: 'node-a',
            path: 'input/values',
            value: { ref: '$node-a/object' },
          },
        ],
      },
      { nodeTypes: types, workflow: updated.workflow, revision: 2 },
    )
    expect(third.issues).toEqual([])
    expect(
      third.commands.some(
        (command) =>
          command.op === 'set_param_ref' &&
          command.nodeId === 'node-a' &&
          command.path === 'input/values' &&
          command.ref === '$node-a/object',
      ),
    ).toBe(true)
  })

  it('accepts operation/nodeType aliases in patch operations', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const batch = workflowPatchToCommandBatch(
      {
        operations: [
          {
            operation: 'add_node',
            nodeType: 'script.run',
            nodeId: 'node-alias',
            input: { script: 'console.log(1)' },
          },
        ],
      },
      { nodeTypes: types, workflow, revision: 0 },
    )
    expect(batch.issues).toEqual([])
    expect(
      batch.commands.some(
        (command) =>
          command.op === 'add_node' && command.node.id === 'node-alias',
      ),
    ).toBe(true)
  })

  it('reports disconnected start, duplicate connections, and uncleaned full-page HTML', () => {
    const types = registry()
    const disconnected = workflowSchema.parse({
      id: 'wf',
      name: 'wf',
      schemaVersion: 1,
      nodes: {
        start: createNodeInstance(types.require('flow.start'), {
          id: 'start',
          idFactory: (path) => path,
        }),
        worker: createNodeInstance(types.require('script.run'), {
          id: 'worker',
          idFactory: (path) => path,
        }),
      },
      connections: {},
    })
    expect(
      validateWorkflowCompile(disconnected, types).some(
        (issue) =>
          issue.severity === 'error' && issue.code === 'flow-start-disconnected',
      ),
    ).toBe(true)

    const batch = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'add_node',
            typeKey: 'browser.playwright.get_element_html',
            nodeId: 'node-html',
            input: { selector: 'html' },
          },
          {
            op: 'add_node',
            typeKey: 'llm.complete',
            nodeId: 'node-llm',
            input: { prompt: '$node-html/html' },
          },
          {
            op: 'connect',
            sourceNodeId: 'node-html',
            targetNodeId: 'node-llm',
          },
        ],
      },
      { nodeTypes: types, workflow: emptyWorkflow(), revision: 0 },
    )
    expect(batch.issues).toEqual([])
    const applied = applyCommands(emptyWorkflow(), batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const issues = validateWorkflowCompile(applied.workflow, types)
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          code: 'html-clean-missing',
          nodeId: 'node-html',
        }),
        expect.objectContaining({
          severity: 'warning',
          code: 'html-full-page-selector',
          nodeId: 'node-html',
        }),
      ]),
    )
    const existing = Object.values(applied.workflow.connections)[0]!
    const duplicated = workflowSchema.parse({
      ...applied.workflow,
      connections: {
        ...applied.workflow.connections,
        'duplicate-edge': { ...existing, id: 'duplicate-edge' },
      },
    })
    expect(
      validateWorkflowCompile(duplicated, types).some(
        (issue) =>
          issue.severity === 'error' && issue.code === 'duplicate-connection',
      ),
    ).toBe(true)
  })

  it('reports compile issues with node and parameter locations', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const batch = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'add_node',
            typeKey: 'script.run',
            nodeId: 'node-bad',
            input: {
              script: 'console.log(1)',
              args: { limit: '$node-missing/limit' },
            },
          },
        ],
      },
      { nodeTypes: types, workflow, revision: 0 },
    )
    expect(batch.issues).toEqual([])
    const applied = applyCommands(workflow, batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const issues = validateWorkflowCompile(applied.workflow, types)
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'reference-node-missing',
          nodeId: 'node-bad',
          paramPath: expect.stringContaining('input/args/limit'),
        }),
      ]),
    )
  })

  it('warns when flow.output exists without task output parameters', () => {
    const types = registry()
    const workflow = workflowSchema.parse({
      id: 'wf',
      name: 'wf',
      schemaVersion: 1,
      nodes: {
        out: createNodeInstance(types.require('flow.output'), {
          id: 'out',
          idFactory: (path) => path,
        }),
      },
      connections: {},
    })
    const issues = validateWorkflowCompile(workflow, types, {
      taskOutputParamNames: [],
    })
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          code: 'task-output-params-missing',
          nodeId: 'out',
        }),
      ]),
    )
  })

  it('returns enriched command issues for invalid connections', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const first = workflowPatchToCommandBatch(
      { operations: baseOperations },
      { nodeTypes: types, workflow, revision: 0 },
    )
    const applied = applyCommands(workflow, first.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const invalid = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'connect',
            sourceNodeId: 'node-maker',
            targetNodeId: 'node-user',
            sourceSlotId: 'missing-slot',
          },
        ],
      },
      { nodeTypes: types, workflow: applied.workflow, revision: 1 },
    )
    expect(
      invalid.issues.some(
        (issue) => issue.code === 'invalid-slot' && issue.connectionId !== undefined,
      ),
    ).toBe(true)

    const missingConnection = workflowPatchToCommandBatch(
      {
        operations: [
          {
            op: 'disconnect',
            connectionId: 'missing-connection',
          },
        ],
      },
      { nodeTypes: types, workflow: applied.workflow, revision: 1 },
    )
    expect(missingConnection.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'connection-not-found',
          connectionId: 'missing-connection',
          operationIndex: 0,
        }),
      ]),
    )
  })
})

async function setup(options: { plansPath?: string } = {}) {
  const types = registry()
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities: types,
  })
  const task = await service.createTask({ name: 'authoring-patch' })
  const authoring = new AuthoringService({
    service,
    catalog: new CapabilityCatalog(types),
    nodeTypes: types,
    runtime: {
      async run() {
        throw new Error('runtime is not used by patch tests')
      },
    },
    ...(options.plansPath !== undefined
      ? { plansPath: options.plansPath }
      : {}),
  })
  return {
    types,
    service,
    authoring,
    taskId: task.id,
    workflowId: task.activeWorkflowId!,
  }
}

describe('AuthoringService patch', () => {
  it('dry-runs, applies, checks, and undoes node-level patches', async () => {
    const { service, authoring, taskId, workflowId } = await setup()
    const preview = await authoring.patch({
      taskId,
      workflowId,
      goal: 'build two script nodes',
      operations: baseOperations,
      dryRun: true,
    })
    expect(preview.ok).toBe(true)
    expect(preview.applied).toBe(false)
    expect(preview.previewDiffText).toContain('+ node')
    expect((await service.getWorkflow(taskId, workflowId)).nodes).toEqual([])

    const applied = await authoring.patch({
      taskId,
      workflowId,
      goal: 'build two script nodes',
      operations: baseOperations,
    })
    expect(applied.ok).toBe(true)
    expect(applied.applied).toBe(true)
    expect(applied.revision).toBe(1)
    expect(applied.issues).toEqual([])

    const checked = await authoring.checkWorkflow(taskId, workflowId)
    expect(checked.ok).toBe(true)
    expect(checked.issues).toEqual([])

    const edit = await authoring.patch({
      taskId,
      workflowId,
      operations: [
        {
          op: 'set_param',
          nodeId: 'node-maker',
          path: 'input/script',
          value: 'console.log(JSON.stringify({ limit: 20 }))',
        },
      ],
    })
    expect(edit.ok).toBe(true)
    expect(edit.revision).toBe(2)
    const afterEdit = await service.getWorkflow(taskId, workflowId)
    expect(
      afterEdit.nodes.find((node) => node.id === 'node-maker')?.input.children
        .find((child) => child.name === 'script')?.value,
    ).toContain('20')

    const history = await authoring.listHistory(taskId, workflowId)
    expect(history).toHaveLength(2)
    expect(history[0]?.summary).toBe('build two script nodes')
    expect(history[1]?.summary).toBe('workflow patch')

    const undone = await authoring.undoLast(taskId, workflowId)
    expect(undone.revision).toBe(3)
    const restored = await service.getWorkflow(taskId, workflowId)
    expect(
      restored.nodes.find((node) => node.id === 'node-maker')?.input.children
        .find((child) => child.name === 'script')?.value,
    ).toContain('10')

    const undoneAgain = await authoring.undoLast(taskId, workflowId)
    expect(undoneAgain.revision).toBe(4)
    expect((await service.getWorkflow(taskId, workflowId)).nodes).toEqual([])
  })

  it('blocks patches that introduce missing references with located issues', async () => {
    const { service, authoring, taskId, workflowId } = await setup()
    const bad = await authoring.patch({
      taskId,
      workflowId,
      operations: [
        {
          op: 'add_node',
          typeKey: 'script.run',
          nodeId: 'node-bad',
          input: {
            script: 'console.log(1)',
            args: { limit: '$node-missing/limit' },
          },
        },
      ],
    })
    expect(bad.ok).toBe(false)
    expect(bad.applied).toBe(false)
    expect(bad.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'reference-node-missing',
          nodeId: 'node-bad',
          paramPath: expect.stringContaining('input/args/limit'),
        }),
      ]),
    )
    expect((await service.getWorkflow(taskId, workflowId)).nodes).toEqual([])
  })

  it('persists patch undo history across service restarts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'datamarten-patch-history-'))
    try {
      const plansPath = join(dir, 'authoring-plans.json')
      const first = await setup({ plansPath })
      const applied = await first.authoring.patch({
        taskId: first.taskId,
        workflowId: first.workflowId,
        operations: baseOperations,
      })
      expect(applied.ok).toBe(true)

      const restored = new AuthoringService({
        service: first.service,
        catalog: new CapabilityCatalog(first.types),
        nodeTypes: first.types,
        runtime: {
          async run() {
            throw new Error('runtime is not used')
          },
        },
        plansPath,
      })
      const undone = await restored.undoLast(first.taskId, first.workflowId)
      expect(undone.revision).toBeGreaterThan(applied.revision ?? 0)
      expect(
        (await first.service.getWorkflow(first.taskId, first.workflowId)).nodes,
      ).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('builds table_query condition children with node references', () => {
    const types = registry()
    const workflow = emptyWorkflow()
    const batch = workflowPatchToCommandBatch(
      {
        goal: 'query by referenced id',
        operations: [
          {
            op: 'add_node',
            typeKey: 'data.table_read',
            nodeId: 'node-read',
            name: '读取记录',
            input: { table: 'tbl_source', moveCursor: true },
          },
          {
            op: 'add_node',
            typeKey: 'data.table_query',
            nodeId: 'node-query',
            name: '查询已采集',
            input: {
              table: 'tbl_collected',
              conditions: [
                {
                  field: '公告ID',
                  operator: 'equals',
                  value: '$node-read/row/公告ID',
                },
              ],
              logic: 'and',
              limit: 1,
              offset: 0,
            },
          },
        ],
      },
      { nodeTypes: types, workflow, revision: 0 },
    )
    expect(batch.issues).toEqual([])
    const applied = applyCommands(workflow, batch.commands, {
      revision: 0,
      nodeTypes: types,
    })
    const query = applied.workflow.nodes['node-query']!
    const conditions = query.input.children.find(
      (child) => child.name === 'conditions',
    )!
    expect(conditions.value).toBeUndefined()
    expect(conditions.children).toHaveLength(1)
    expect(conditions.children[0]).toMatchObject({ name: '[0]', valueType: 'object' })
    const conditionValue = conditions.children[0]!.children.find(
      (child) => child.name === 'value',
    )!
    expect(conditionValue).toMatchObject({
      ref: '$node-read/row/公告ID',
    })
  })

})
