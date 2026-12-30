import { describe, expect, it } from 'vitest'
import {
  EditConflictError,
  CapabilityRegistry,
  type NodeType,
  type TaskDocumentStore,
} from '@datamarten/core'
import {
  WorkflowService,
  WorkflowServiceError,
} from '../src/index.ts'
import {
  MemoryWebApiStore,
  WebApiService,
} from '../src/webapi_service.ts'
import {
  MemoryMcpStore,
  McpService,
  type McpRuntime,
} from '../src/mcp_service.ts'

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
  tags: ['browser'],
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
  tags: ['browser'],
}

const getElementHtmlType: NodeType = {
  typeKey: 'browser.playwright.get_element_html',
  title: 'Playwright 获取 HTML',
  description: 'Read element HTML.',
  version: 1,
  input: {
    fields: [{ name: 'selector', valueType: 'array', title: '选择器' }],
  },
  output: { fields: [{ name: 'html', valueType: 'string' }] },
  properties: { fields: [] },
  tags: ['playwright'],
}

const scriptType: NodeType = {
  typeKey: 'script.run',
  title: 'Script',
  description: 'Run a script.',
  version: 1,
  input: {
    fields: [{ name: 'script', valueType: 'string', required: true }],
  },
  output: { fields: [{ name: 'stdout', valueType: 'string' }] },
  properties: { fields: [] },
  tags: ['script'],
}

const apiMethodType: NodeType = {
  typeKey: 'api.method',
  title: 'WebAPI method',
  description: 'Call a managed WebAPI method.',
  version: 1,
  input: {
    allowAdditional: true,
    fields: [{ name: 'method', valueType: 'string', required: true }],
  },
  output: { fields: [] },
  properties: { fields: [] },
  tags: ['api'],
}

const mcpCallType: NodeType = {
  typeKey: 'mcp.call',
  title: 'MCP tool',
  description: 'Call a managed MCP tool.',
  version: 1,
  input: {
    allowAdditional: true,
    fields: [
      { name: 'server', valueType: 'string', required: true },
      { name: 'tool', valueType: 'string', required: true },
    ],
  },
  output: { fields: [] },
  properties: { fields: [] },
  tags: ['mcp'],
}

const registry = new CapabilityRegistry()
registry.register(openType)
registry.register(extractType)
registry.register(scriptType)

function setup() {
  const store = new MemoryStore()
  let sequence = 0
  const idFactory = () => `id-${++sequence}`
  const service = new WorkflowService({
    store,
    capabilities: registry,
    idFactory,
  })
  return { store, service, idFactory }
}

describe('WorkflowService', () => {
  it('creates a task with one empty workflow', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })

    expect(task).toMatchObject({
      id: 'task-1',
      name: '任务',
      activeWorkflowId: 'id-1',
    })
    expect(task.workflows).toEqual([
      { id: 'id-1', name: '主流程', revision: 0 },
    ])
    expect((await service.getTask('task-1')).id).toBe('task-1')
  })

  it('migrates legacy single selector to the get_element_html selector list', async () => {
    const store = new MemoryStore()
    const testRegistry = new CapabilityRegistry()
    testRegistry.register(openType)
    testRegistry.register(extractType)
    testRegistry.register(scriptType)
    testRegistry.register(getElementHtmlType)
    let sequence = 0
    const service = new WorkflowService({
      store,
      capabilities: testRegistry,
      idFactory: () => `id-${++sequence}`,
    })
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('browser.playwright.get_element_html')
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
      {
        op: 'set_param_value',
        nodeId: node.id,
        path: 'input.selector',
        value: '#legacy',
      },
    ])

    const exported = await service.exportTask(task.id)
    const selector = exported.task.workflows[0]!.nodes[node.id]!.input.children.find(
      (child) => child.name === 'selector',
    )!
    expect(selector.valueType).toBe('array')
    expect(selector.value).toEqual([])
    expect(selector.children).toHaveLength(1)
    expect(selector.children[0]?.value).toBe('#legacy')
  })

  it('creates nodes and applies revisions', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    const workflowId = task.activeWorkflowId!

    const node = service.createNode('browser.open')
    expect(node.typeKey).toBe('browser.open')
    expect(node.input.children[0]?.name).toBe('url')

    const result = await service.applyWorkflow(
      'task-1',
      workflowId,
      0,
      [{ op: 'add_node', node }],
    )
    expect(result.revision).toBe(1)
    expect(result.workflow.nodes).toHaveLength(1)
    expect(result.inverse[0]?.op).toBe('delete_node')

    expect((await service.getWorkflow('task-1', workflowId)).revision).toBe(1)
    expect((await service.getTask('task-1')).workflows[0]?.revision).toBe(1)
  })

  it('rejects stale revisions', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    await expect(
      service.applyWorkflow('task-1', task.activeWorkflowId!, 3, []),
    ).rejects.toBeInstanceOf(EditConflictError)
  })

  it('validates a command batch without applying it', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    const issues = await service.validateWorkflow(
      'task-1',
      task.activeWorkflowId!,
      [{ op: 'delete_node', nodeId: 'missing' }],
    )
    expect(issues[0]?.code).toBe('node-not-found')
    expect((await service.getWorkflow('task-1', task.activeWorkflowId!)).nodes).toEqual([])
  })

  it('lists and describes capabilities', () => {
    const { service } = setup()
    expect(
      service.listCapabilities({ text: 'browser' }).map((item) => item.typeKey),
    ).toEqual(['browser.get_content', 'browser.open'])
    expect(service.getCapability('browser.open').title).toBe('Open')
    expect(() => service.getCapability('missing.type')).toThrow(
      WorkflowServiceError,
    )
  })

  it('selects a newly created workflow as the active one', async () => {
    const { service } = setup()
    await service.createTask({ id: 'task-1', name: '任务' })
    const workflow = await service.createWorkflow('task-1', { name: '第二个流程' })

    expect(workflow.revision).toBe(0)
    const updated = await service.getTask('task-1')
    expect(updated.workflows).toHaveLength(2)
    expect(updated.activeWorkflowId).toBe(workflow.workflowId)
  })

  it('reorders, duplicates and deletes workflows', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    const sourceId = task.activeWorkflowId!
    const node = service.createNode('browser.open')
    await service.applyWorkflow('task-1', sourceId, 0, [
      { op: 'add_node', node },
    ])

    const duplicate = await service.duplicateWorkflow('task-1', sourceId, {
      name: '副本',
    })
    expect(duplicate.workflowId).not.toBe(sourceId)
    expect(duplicate.name).toBe('副本')
    expect(duplicate.nodes).toHaveLength(1)
    expect(duplicate.nodes[0]!.id).not.toBe(node.id)

    const reordered = await service.reorderWorkflows('task-1', [
      duplicate.workflowId,
      sourceId,
    ])
    expect(reordered.map((workflow) => workflow.id)).toEqual([
      duplicate.workflowId,
      sourceId,
    ])

    await service.deleteWorkflow('task-1', duplicate.workflowId)
    expect((await service.getTask('task-1')).workflows).toHaveLength(1)
    await expect(
      service.deleteWorkflow('task-1', sourceId),
    ).rejects.toMatchObject({ code: 'last-workflow' })
  })

  it('reports missing tasks and workflows', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })

    await expect(service.getTask('missing')).rejects.toMatchObject({
      code: 'task-not-found',
    })
    await expect(
      service.getWorkflow('task-1', 'missing'),
    ).rejects.toMatchObject({ code: 'workflow-not-found' })
    await expect(
      service.getWorkflow('task-1', task.activeWorkflowId!),
    ).resolves.toBeDefined()
  })

  it('rejects unsafe task ids', async () => {
    const { service } = setup()
    await expect(service.getTask('../escape')).rejects.toMatchObject({
      code: 'invalid-task-id',
    })
  })

  it('persists revisions across service instances', async () => {
    const { store, service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('browser.open')
    await service.applyWorkflow('task-1', workflowId, 0, [
      { op: 'add_node', node },
    ])

    const reopened = new WorkflowService({
      store,
      capabilities: registry,
    })
    const workflow = await reopened.getWorkflow('task-1', workflowId)
    expect(workflow.revision).toBe(1)
    expect(workflow.nodes).toHaveLength(1)
  })

  it('lists and deletes tasks', async () => {
    const { service } = setup()
    await service.createTask({ id: 'task-1', name: '一' })
    await service.createTask({ id: 'task-2', name: '二' })
    expect((await service.listTasks()).map((task) => task.id)).toEqual([
      'task-1',
      'task-2',
    ])
    expect(await service.deleteTask('task-1')).toBe(true)
    expect((await service.listTasks()).map((task) => task.id)).toEqual([
      'task-2',
    ])
  })

  it('persists manual task order', async () => {
    const { service } = setup()
    await service.createTask({ id: 'task-a', name: 'A' })
    await service.createTask({ id: 'task-b', name: 'B' })
    await service.createTask({ id: 'task-c', name: 'C' })

    const reordered = await service.reorderTasks([
      'task-c',
      'task-a',
      'task-b',
    ])
    expect(reordered.map((task) => task.id)).toEqual([
      'task-c',
      'task-a',
      'task-b',
    ])
    expect((await service.getTask('task-a')).order).toBe(1)
    expect((await service.listTasks()).map((task) => task.id)).toEqual([
      'task-c',
      'task-a',
      'task-b',
    ])

    await expect(
      service.reorderTasks(['task-a', 'task-a']),
    ).rejects.toMatchObject({ code: 'invalid-task-order' })
  })

  it('exports a task document', async () => {
    const { service } = setup()
    await service.createTask({ id: 'task-1', name: '导出任务' })
    const exported = await service.exportTask('task-1')
    expect(exported.format).toBe('datamarten-task')
    expect(exported.version).toBe(1)
    expect(exported.task.id).toBe('task-1')
    expect(exported.task.workflows).toHaveLength(1)
    expect(exported.workflowRevisions).toEqual({
      [exported.task.workflows[0]!.id]: 0,
    })
  })

  it('imports an exported task under a new id', async () => {
    const { service } = setup()
    await service.createTask({ id: 'task-1', name: '导出任务' })
    const exported = await service.exportTask('task-1')
    const imported = await service.importTask({ document: exported })
    expect(imported.id).not.toBe('task-1')
    expect(imported.name).toBe('导出任务 导入')
    expect(imported.workflows).toHaveLength(1)
    expect(imported.workflows[0]!.revision).toBe(0)

    const partition = await service.createPartition({ name: '导入分区' })
    const placed = await service.importTask({
      document: exported,
      name: '分区导入',
      partitionId: partition.id,
    })
    expect(placed.partitionId).toBe(partition.id)

    await expect(
      service.importTask({
        document: exported,
        partitionId: 'missing',
      }),
    ).rejects.toMatchObject({ code: 'partition-not-found' })

    await expect(
      service.importTask({ document: { format: 'other' } }),
    ).rejects.toMatchObject({ code: 'invalid-task-import' })
  })

  it('exports and imports referenced WebAPI resources', async () => {
    const webApis = new WebApiService(new MemoryWebApiStore())
    const provider = await webApis.createProvider({
      id: 'provider-1',
      name: 'Example API',
      baseUrl: 'https://api.example.com',
    })
    const method = await webApis.createMethod({
      id: 'method-1',
      providerId: provider.id,
      name: 'notices',
      title: '公告',
      httpMethod: 'GET',
      path: '/notices',
    })

    const resourceRegistry = new CapabilityRegistry()
    resourceRegistry.register(apiMethodType)
    const source = new WorkflowService({
      store: new MemoryStore(),
      capabilities: resourceRegistry,
      idFactory: (() => {
        let sequence = 0
        return () => `source-${++sequence}`
      })(),
      webApis,
    })
    const task = await source.createTask({ id: 'task-1', name: '导入任务' })
    const workflowId = task.activeWorkflowId!
    const node = source.createNode('api.method')
    node.input.children.find((child) => child.name === 'method')!.value =
      method.id
    await source.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node },
    ])
    const exported = await source.exportTask(task.id)
    expect(exported.resources?.webApis?.providers.map((item) => item.id)).toEqual([
      'provider-1',
    ])
    expect(exported.resources?.webApis?.methods.map((item) => item.id)).toEqual([
      'method-1',
    ])

    const importedApis = new WebApiService(new MemoryWebApiStore())
    const importedService = new WorkflowService({
      store: new MemoryStore(),
      capabilities: resourceRegistry,
      idFactory: (() => {
        let sequence = 0
        return () => `import-${++sequence}`
      })(),
      webApis: importedApis,
    })
    const imported = await importedService.importTask({
      document: exported,
      id: 'task-2',
    })
    expect((await importedApis.list()).methods.map((item) => item.id)).toEqual([
      'method-1',
    ])
    const importedWorkflow = await importedService.getWorkflow(
      imported.id,
      imported.activeWorkflowId!,
    )
    expect(
      importedWorkflow.nodes
        .find((item) => item.typeKey === 'api.method')
        ?.input.children.find((child) => child.name === 'method')?.value,
    ).toBe('method-1')

    const conflictingApis = new WebApiService(new MemoryWebApiStore())
    await conflictingApis.createProvider({
      id: 'provider-1',
      name: 'Example API',
      baseUrl: 'https://api.example.com',
    })
    await conflictingApis.createMethod({
      id: 'method-1',
      providerId: 'provider-1',
      name: 'notices',
      title: '公告',
      httpMethod: 'GET',
      path: '/different',
    })
    const conflictingService = new WorkflowService({
      store: new MemoryStore(),
      capabilities: resourceRegistry,
      idFactory: (() => {
        let sequence = 0
        return () => `conflict-${++sequence}`
      })(),
      webApis: conflictingApis,
    })
    const remapped = await conflictingService.importTask({
      document: exported,
      id: 'task-3',
    })
    const remappedWorkflow = await conflictingService.getWorkflow(
      remapped.id,
      remapped.activeWorkflowId!,
    )
    const remappedMethodId = remappedWorkflow.nodes
      .find((item) => item.typeKey === 'api.method')
      ?.input.children.find((child) => child.name === 'method')?.value
    expect(typeof remappedMethodId).toBe('string')
    expect(remappedMethodId).not.toBe('method-1')
    const remappedMethod = (await conflictingApis.list()).methods.find(
      (item) => item.id === remappedMethodId,
    )
    expect(remappedMethod?.path).toBe('/notices')

    const syncApis = new WebApiService(new MemoryWebApiStore())
    await syncApis.createProvider({
      id: 'provider-1',
      name: 'Example API',
      baseUrl: 'https://api.example.com',
    })
    await syncApis.createMethod({
      id: 'method-1',
      providerId: 'provider-1',
      name: 'notices',
      title: '公告',
      httpMethod: 'GET',
      path: '/different',
    })
    const syncService = new WorkflowService({
      store: new MemoryStore(),
      capabilities: resourceRegistry,
      idFactory: (() => {
        let sequence = 0
        return () => `sync-${++sequence}`
      })(),
      webApis: syncApis,
    })
    const synced = await syncService.importTask({
      document: exported,
      id: 'task-4',
      resourceMode: 'sync',
    })
    const syncedDocument = await syncApis.list()
    expect(syncedDocument.methods).toHaveLength(1)
    expect(syncedDocument.methods[0]?.id).toBe('method-1')
    expect(syncedDocument.methods[0]?.path).toBe('/notices')
    const syncedWorkflow = await syncService.getWorkflow(
      synced.id,
      synced.activeWorkflowId!,
    )
    expect(
      syncedWorkflow.nodes
        .find((item) => item.typeKey === 'api.method')
        ?.input.children.find((child) => child.name === 'method')?.value,
    ).toBe('method-1')
  })

  it('exports and imports referenced MCP servers and tools', async () => {
    const runtime: McpRuntime = {
      listTools: async () => [],
      callTool: async () => ({ isError: false, content: [], text: '' }),
      close: async () => undefined,
    }
    const mcp = new McpService(new MemoryMcpStore(), runtime)
    const server = await mcp.createServer({
      id: 'server-1',
      name: 'Local MCP',
      transport: 'stdio',
      command: 'node',
      args: ['server.mjs'],
      env: { TOKEN: 'secret' },
    })
    await mcp.importTools(server.id, [
      {
        serverId: server.id,
        name: 'lookup',
        title: 'Lookup',
        inputSchema: { type: 'object' },
      },
    ])

    const resourceRegistry = new CapabilityRegistry()
    resourceRegistry.register(mcpCallType)
    const source = new WorkflowService({
      store: new MemoryStore(),
      capabilities: resourceRegistry,
      idFactory: (() => {
        let sequence = 0
        return () => `source-mcp-${++sequence}`
      })(),
      mcp,
    })
    const task = await source.createTask({ id: 'task-1', name: 'MCP 任务' })
    const node = source.createNode('mcp.call')
    node.input.children.find((child) => child.name === 'server')!.value =
      server.id
    node.input.children.find((child) => child.name === 'tool')!.value = 'lookup'
    await source.applyWorkflow(task.id, task.activeWorkflowId!, 0, [
      { op: 'add_node', node },
    ])
    const exported = await source.exportTask(task.id)
    expect(exported.resources?.mcp?.servers.map((item) => item.id)).toEqual([
      'server-1',
    ])
    expect(exported.resources?.mcp?.tools.map((item) => item.name)).toEqual([
      'lookup',
    ])

    const importedMcp = new McpService(
      new MemoryMcpStore(),
      runtime,
    )
    const importedService = new WorkflowService({
      store: new MemoryStore(),
      capabilities: resourceRegistry,
      idFactory: (() => {
        let sequence = 0
        return () => `import-mcp-${++sequence}`
      })(),
      mcp: importedMcp,
    })
    const imported = await importedService.importTask({
      document: exported,
      id: 'task-2',
    })
    const importedDocument = await importedMcp.list()
    expect(importedDocument.servers.map((item) => item.id)).toEqual(['server-1'])
    expect(importedDocument.tools.map((item) => item.name)).toEqual(['lookup'])
    const importedWorkflow = await importedService.getWorkflow(
      imported.id,
      imported.activeWorkflowId!,
    )
    expect(
      importedWorkflow.nodes
        .find((item) => item.typeKey === 'mcp.call')
        ?.input.children.find((child) => child.name === 'server')?.value,
    ).toBe('server-1')
  })

  it('imports a dataC task with supported nodes', async () => {
    const { service } = setup()
    const legacy = {
      id: 'legacy-1',
      name: '旧任务',
      description: '旧描述',
      variables: {
        variables: [
          {
            name: 'baseUrl',
            valueType: 'string',
            dataValue: 'https://example.com',
          },
        ],
      },
      tables: [
        {
          id: 'legacy-table',
          name: '旧表',
          fields: [
            { name: 'title', dataType: 'string', isPrimaryKey: true },
          ],
        },
      ],
      workflows: [
        {
          id: 'wf-1',
          name: '主流程',
          nodes: {
            n1: {
              id: 'n1',
              typeKey: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
              name: '打开页面',
              version: 1,
              inputParam: {
                id: 'p1',
                name: 'input',
                valueType: 'object',
                subNodes: [
                  {
                    id: 'p2',
                    name: 'open',
                    valueType: 'string',
                    dataValue: 'https://example.com',
                  },
                ],
              },
              outputParam: {
                id: 'p3',
                name: 'output',
                valueType: 'object',
                subNodes: [],
              },
            },
            n2: {
              id: 'n2',
              typeKey: 'b2c3d4e5-f6a7-8901-bcde-f23456789012',
              name: '提取内容',
              version: 1,
              inputParam: {
                id: 'p4',
                name: 'input',
                valueType: 'object',
                subNodes: [
                  {
                    id: 'p5',
                    name: 'get',
                    valueType: 'string',
                    dataValue: '#list .item',
                  },
                ],
              },
            },
            n3: {
              id: 'n3',
              typeKey: 'd0a6005d-e109-4143-bfc8-1e4e4f1a59bf',
              name: '正则',
              version: 1,
            },
          },
          connections: {
            c1: {
              id: 'c1',
              sourceId: 'n1',
              sourceSlotId: 'out',
              targetId: 'n2',
              targetSlotId: 'in',
            },
            c2: {
              id: 'c2',
              sourceId: 'n2',
              sourceSlotId: 'out',
              targetId: 'n3',
              targetSlotId: 'in',
            },
          },
        },
      ],
    }

    const preview = await service.previewImport(legacy)
    expect(preview.kind).toBe('legacy')
    expect(preview.nodeCount).toBe(2)
    expect(preview.workflowCount).toBe(1)
    expect(preview.skippedNodes).toHaveLength(1)
    expect(preview.skippedNodes[0]!.nodeName).toBe('正则')
    expect(preview.warnings.length).toBeGreaterThan(0)

    const imported = await service.importTask({
      document: legacy,
      name: '旧任务导入',
    })
    expect(imported.name).toBe('旧任务导入')
    expect(imported.description).toBe('旧描述')
    expect(imported.variables).toEqual([
      {
        name: 'baseUrl',
        valueType: 'string',
        value: 'https://example.com',
      },
    ])
    expect(imported.workflows).toHaveLength(1)
    expect(imported.importReport).toMatchObject({
      sourceName: '旧任务',
      workflowCount: 1,
      nodeCount: 2,
    })
    expect(imported.importReport?.skippedNodes).toHaveLength(1)
    expect(imported.importReport?.tableDefinitions).toEqual([
      {
        id: 'legacy-table',
        name: '旧表',
        fields: [
          { name: 'title', dataType: 'string', isPrimaryKey: true },
        ],
      },
    ])
    expect(imported.importIssues).toEqual([
      {
        workflowId: 'wf-1',
        workflowName: '主流程',
        nodeName: '正则',
        typeKey: 'd0a6005d-e109-4143-bfc8-1e4e4f1a59bf',
      },
    ])
    const workflow = await service.getWorkflow(
      imported.id,
      imported.workflows[0]!.id,
    )
    expect(workflow.nodes).toHaveLength(2)
    const open = workflow.nodes.find((node) => node.id === 'n1')
    const extract = workflow.nodes.find((node) => node.id === 'n2')
    expect(open?.typeKey).toBe('browser.open')
    expect(extract?.typeKey).toBe('browser.get_content')
    const exported = await service.exportTask(imported.id)
    const rawWorkflow = exported.task.workflows[0]!
    expect(
      rawWorkflow.nodes['n1']!.input.children.find(
        (param) => param.name === 'url',
      ),
    ).toBeDefined()
    expect(
      rawWorkflow.nodes['n2']!.input.children.find(
        (param) => param.name === 'selector',
      ),
    ).toBeDefined()
    expect(workflow.connections).toHaveLength(1)
    expect(workflow.connections[0]!.id).toBe('c1')

    const resolved = await service.resolveImportIssue(imported.id, 0, {
      action: 'placeholder',
      typeKey: 'browser.open',
    })
    expect(resolved.task.importIssues).toBeUndefined()
    expect(resolved.nodeId).toBeDefined()
    const afterRepair = await service.getWorkflow(
      imported.id,
      imported.workflows[0]!.id,
    )
    expect(afterRepair.nodes).toHaveLength(3)
    expect(
      afterRepair.nodes.some((node) => node.title === '待修复: 正则'),
    ).toBe(true)

    const second = await service.importTask({ document: legacy })
    const dismissed = await service.resolveImportIssue(second.id, 0, {
      action: 'dismiss',
    })
    expect(dismissed.task.importIssues).toBeUndefined()
    expect(dismissed.nodeId).toBeUndefined()

    const third = await service.importTask({ document: legacy })
    const cleared = await service.clearImportIssues(third.id)
    expect(cleared.importIssues).toBeUndefined()

    const fourth = await service.importTask({ document: legacy })
    const bulk = await service.createPlaceholdersForIssues(fourth.id, {
      typeKey: 'browser.open',
    })
    expect(bulk.importIssues).toBeUndefined()
    const bulkWorkflow = await service.getWorkflow(
      fourth.id,
      fourth.workflows[0]!.id,
    )
    expect(bulkWorkflow.nodes).toHaveLength(3)

    const fifth = await service.importTask({ document: legacy })
    const selected = await service.createPlaceholdersForIssues(fifth.id, {
      typeKey: 'browser.open',
      indexes: [0],
    })
    expect(selected.importIssues).toBeUndefined()
    const selectedWorkflow = await service.getWorkflow(
      fifth.id,
      fifth.workflows[0]!.id,
    )
    expect(selectedWorkflow.nodes).toHaveLength(3)
    expect(selected.importIssueBackupCount).toBe(1)
    expect(selected.importIssueBackupHistory).toHaveLength(1)
    expect(selected.importIssueBackupHistory?.[0]?.reason).toBe(
      '筛选创建占位（1）',
    )

    const issueUndone = await service.undoImportIssue(fifth.id, 0)
    expect(issueUndone.importIssues).toHaveLength(1)
    expect(issueUndone.canUndoImportIssue).toBeUndefined()
    const issueUndoneWorkflow = await service.getWorkflow(
      fifth.id,
      fifth.workflows[0]!.id,
    )
    expect(issueUndoneWorkflow.nodes).toHaveLength(2)

    const sixth = await service.importTask({ document: legacy })
    const filteredDismissed = await service.clearImportIssues(sixth.id, [0])
    expect(filteredDismissed.importIssues).toBeUndefined()

    const seventh = await service.importTask({ document: legacy })
    await service.createPlaceholdersForIssues(seventh.id, {
      typeKey: 'browser.open',
      indexes: [0],
    })
    const batchUndone = await service.undoImportIssue(
      seventh.id,
      undefined,
      5,
    )
    expect(batchUndone.importIssues).toHaveLength(1)
    expect(batchUndone.canUndoImportIssue).toBeUndefined()
    const batchWorkflow = await service.getWorkflow(
      seventh.id,
      seventh.workflows[0]!.id,
    )
    expect(batchWorkflow.nodes).toHaveLength(2)
  })

  it('replaces imported content while keeping task identity', async () => {
    const { service } = setup()
    const makeLegacy = (name: string, workflowId: string, nodeId: string) => ({
      name,
      workflows: [
        {
          id: workflowId,
          name: `${name}流程`,
          nodes: {
            [nodeId]: {
              id: nodeId,
              typeKey: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
              name: '打开',
              version: 1,
              inputParam: {
                id: `${nodeId}-input`,
                name: 'input',
                valueType: 'object',
                subNodes: [
                  {
                    id: `${nodeId}-url`,
                    name: 'open',
                    valueType: 'string',
                    dataValue: 'https://example.com',
                  },
                ],
              },
            },
          },
          connections: {},
        },
      ],
    })
    const first = await service.importTask({
      document: makeLegacy('旧版', 'wf-old', 'node-old'),
    })
    const partition = await service.createPartition({ name: '保留分区' })
    await service.moveTask(first.id, partition.id)

    const preview = await service.previewReplaceImportedTask(
      first.id,
      makeLegacy('新版', 'wf-new', 'node-new'),
    )
    expect(preview.currentWorkflowCount).toBe(1)
    expect(preview.incomingWorkflowCount).toBe(1)
    expect(preview.workflows).toHaveLength(2)
    expect(
      preview.workflows.some(
        (workflow) =>
          workflow.id === 'wf-new' &&
          workflow.status === 'added' &&
          workflow.addedNodes.length === 1,
      ),
    ).toBe(true)
    expect(
      preview.workflows.some(
        (workflow) =>
          workflow.id === 'wf-old' &&
          workflow.status === 'removed' &&
          workflow.removedNodes.length === 1,
      ),
    ).toBe(true)

    const selective = await service.replaceImportedTask(first.id, {
      document: makeLegacy('新版', 'wf-new', 'node-new'),
      workflowIds: ['wf-new'],
    })
    expect(selective.workflows.map((workflow) => workflow.id).sort()).toEqual(
      ['wf-new', 'wf-old'],
    )

    const replaced = await service.replaceImportedTask(first.id, {
      document: makeLegacy('新版', 'wf-new', 'node-new'),
    })
    expect(replaced.id).toBe(first.id)
    expect(replaced.name).toBe('新版')
    expect(replaced.partitionId).toBe(partition.id)
    expect(replaced.workflows).toHaveLength(1)
    expect(replaced.workflows[0]!.id).toBe('wf-new')
    expect(replaced.workflows[0]!.revision).toBe(0)
    expect(replaced.canUndoImport).toBe(true)

    await service.updateTask(first.id, { name: '编辑后' })
    const impact = await service.inspectImportedTaskUndo(first.id, 1)
    expect(impact.taskMetadataChanged).toBe(true)
    expect(impact.changedWorkflows).toEqual([])

    const undone = await service.undoImportedTaskUpdate(first.id, 1)
    expect(undone.id).toBe(first.id)
    expect(undone.workflows.map((workflow) => workflow.id).sort()).toEqual(
      ['wf-new', 'wf-old'],
    )
    expect(undone.canUndoImport).toBe(true)
    expect(undone.importBackupCount).toBe(1)

    const undoneAgain = await service.undoImportedTaskUpdate(first.id, 0)
    expect(undoneAgain.workflows.map((workflow) => workflow.id)).toEqual([
      'wf-old',
    ])
    expect(undoneAgain.canUndoImport).toBeUndefined()
  })

  it('applies node-level import selections', async () => {
    const { service } = setup()
    const node = (id: string, url: string) => ({
      id,
      typeKey: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      name: id,
      version: 1,
      inputParam: {
        id: `${id}-input`,
        name: 'input',
        valueType: 'object',
        subNodes: [
          {
            id: `${id}-url`,
            name: 'open',
            valueType: 'string',
            dataValue: url,
          },
        ],
      },
    })
    const document = (
      nodes: Record<string, unknown>,
      connections: Record<string, unknown>,
    ) => ({
      name: '节点任务',
      workflows: [
        {
          id: 'wf-shared',
          name: '共享流程',
          nodes,
          connections,
        },
      ],
    })
    const first = await service.importTask({
      document: document(
        {
          keep: node('keep', 'https://old.example'),
          old: node('old', 'https://remove.example'),
        },
        {
          c1: {
            id: 'c1',
            sourceId: 'keep',
            sourceSlotId: 'out',
            targetId: 'old',
            targetSlotId: 'in',
          },
        },
      ),
    })
    await service.replaceImportedTask(first.id, {
      document: document(
        {
          keep: node('keep', 'https://new.example'),
          new: node('new', 'https://add.example'),
        },
        {
          c2: {
            id: 'c2',
            sourceId: 'keep',
            sourceSlotId: 'out',
            targetId: 'new',
            targetSlotId: 'in',
          },
        },
      ),
      nodeSelections: [
        { workflowId: 'wf-shared', nodeIds: ['old', 'new'] },
      ],
      connectionSelections: [
        { workflowId: 'wf-shared', connectionIds: ['c1', 'c2'] },
      ],
    })
    const exported = await service.exportTask(first.id)
    const workflow = exported.task.workflows[0]!
    expect(Object.keys(workflow.nodes).sort()).toEqual(['keep', 'new'])
    const keepUrl = workflow.nodes['keep']!.input.children.find(
      (param) => param.name === 'url',
    )
    expect(keepUrl?.value).toBe('https://old.example')
    expect(Object.keys(workflow.connections)).toEqual(['c2'])
  })

  it('runs a nested workflow node', async () => {
    const store = new MemoryStore()
    let sequence = 0
    const service = new WorkflowService({
      store,
      capabilities: registry,
      idFactory: () => `id-${++sequence}`,
      executors: () => ({ execute: async () => ({}) }),
    })
    const emptyTree = (id: string, name: string) => ({
      id,
      name,
      valueType: 'object',
      children: [],
    })
    const document = {
      format: 'datamarten-task',
      version: 1,
      task: {
        id: 'outer-id',
        name: '嵌套任务',
        schemaVersion: 1,
        activeWorkflowId: 'outer',
        workflows: [
          {
            id: 'inner',
            name: '子流程',
            schemaVersion: 1,
            nodes: {},
            connections: {},
          },
          {
            id: 'outer',
            name: '主流程',
            schemaVersion: 1,
            nodes: {
              run: {
                id: 'run',
                typeKey: 'workflow.run',
                name: '运行子流程',
                version: 1,
                input: {
                  id: 'run-input',
                  name: 'input',
                  valueType: 'object',
                  children: [
                    {
                      id: 'run-workflow',
                      name: 'workflow',
                      valueType: 'string',
                      value: 'inner',
                      children: [],
                    },
                    emptyTree('run-vars', 'variables'),
                  ],
                },
                output: emptyTree('run-output', 'output'),
                properties: emptyTree('run-props', 'properties'),
                errorAction: 'pause',
                resumeAction: 'rerunCurrent',
              },
            },
            connections: {},
          },
        ],
      },
      workflowRevisions: { inner: 0, outer: 0 },
    }
    const imported = await service.importTask({ document })
    const started = await service.startRun(imported.id, 'outer')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const run = await service.getRun(started.runId)
    expect(run.status).toBe('completed')
    expect(run.nodeStates['run']?.output).toMatchObject({
      workflowId: 'inner',
      workflowName: '子流程',
    })
  })

  it('resumes a paused nested workflow without rerunning it', async () => {
    const store = new MemoryStore()
    let sequence = 0
    let firstRuns = 0
    let failureRuns = 0
    const service = new WorkflowService({
      store,
      capabilities: registry,
      idFactory: () => `id-${++sequence}`,
      executors: (node) => ({
        execute: async () => {
          if (node.id === 'fail') {
            failureRuns += 1
            throw new Error('boom')
          }
          firstRuns += 1
          return { ok: true }
        },
      }),
    })
    const tree = (id: string, name: string) => ({
      id,
      name,
      valueType: 'object',
      children: [],
    })
    const scriptNode = (id: string) => ({
      id,
      typeKey: 'script.run',
      name: id,
      version: 1,
      input: {
        id: `${id}-input`,
        name: 'input',
        valueType: 'object',
        children: [
          {
            id: `${id}-script`,
            name: 'script',
            valueType: 'string',
            value: 'console.log(1)',
            children: [],
          },
        ],
      },
      output: tree(`${id}-output`, 'output'),
      properties: tree(`${id}-props`, 'properties'),
      errorAction: 'pause',
      resumeAction: 'rerunCurrent',
    })
    const document = {
      format: 'datamarten-task',
      version: 1,
      task: {
        id: 'nested-task',
        name: '嵌套暂停',
        schemaVersion: 1,
        activeWorkflowId: 'outer',
        workflows: [
          {
            id: 'inner',
            name: '子流程',
            schemaVersion: 1,
            nodes: {
              first: scriptNode('first'),
              fail: scriptNode('fail'),
            },
            connections: {
              c1: {
                id: 'c1',
                sourceId: 'first',
                sourceSlotId: 'out',
                targetId: 'fail',
                targetSlotId: 'in',
              },
            },
          },
          {
            id: 'outer',
            name: '主流程',
            schemaVersion: 1,
            nodes: {
              run: {
                id: 'run',
                typeKey: 'workflow.run',
                name: '运行子流程',
                version: 1,
                input: {
                  id: 'run-input',
                  name: 'input',
                  valueType: 'object',
                  children: [
                    {
                      id: 'run-workflow',
                      name: 'workflow',
                      valueType: 'string',
                      value: 'inner',
                      children: [],
                    },
                  ],
                },
                output: tree('run-output', 'output'),
                properties: tree('run-props', 'properties'),
                errorAction: 'pause',
                resumeAction: 'rerunCurrent',
              },
            },
            connections: {},
          },
        ],
      },
      workflowRevisions: { inner: 0, outer: 0 },
    }
    const imported = await service.importTask({ document })
    const started = await service.startRun(imported.id, 'outer')
    await new Promise((resolve) => setTimeout(resolve, 100))
    const paused = await service.getRun(started.runId)
    expect(paused.status).toBe('paused')
    expect(firstRuns).toBe(1)
    expect(failureRuns).toBe(1)

    await service.resumeRun(started.runId, 'rerunCurrent')
    await new Promise((resolve) => setTimeout(resolve, 100))
    const stillPaused = await service.getRun(started.runId)
    expect(stillPaused.status).toBe('paused')
    expect(firstRuns).toBe(1)
    expect(failureRuns).toBe(2)
  })

  it('keeps scripts details and writes a migration stub', async () => {
    const { service } = setup()
    const legacy = {
      name: '脚本任务',
      workflows: [
        {
          id: 'wf-script',
          name: '主流程',
          nodes: {
            script1: {
              id: 'script1',
              typeKey: 's1c2r3i4-p5t6e-7x8e-9c0u-t1e0r2u3n4e5',
              name: '旧脚本',
              version: 1,
              inputParam: {
                id: 'p1',
                name: 'input',
                valueType: 'object',
                subNodes: [
                  {
                    id: 'p2',
                    name: 'scriptType',
                    valueType: 'string',
                    dataValue: 'python',
                  },
                  {
                    id: 'p3',
                    name: 'scriptFilePath',
                    valueType: 'string',
                    dataValue: 'D:/scripts/demo.py',
                  },
                  {
                    id: 'p4',
                    name: 'scriptContent',
                    valueType: 'string',
                    dataValue: 'print("hello")',
                  },
                ],
              },
            },
          },
          connections: {},
        },
      ],
    }
    const imported = await service.importTask({ document: legacy })
    expect(imported.importIssues).toHaveLength(1)
    expect(imported.importIssues![0]!.details).toContain('D:/scripts/demo.py')
    expect(imported.importIssues![0]!.details).toContain('print("hello")')

    const resolved = await service.resolveImportIssue(imported.id, 0, {
      action: 'placeholder',
      typeKey: 'script.run',
    })
    expect(resolved.nodeId).toBeDefined()
    const exported = await service.exportTask(imported.id)
    const node = exported.task.workflows[0]!.nodes[resolved.nodeId!]!
    const script = node.input.children.find((child) => child.name === 'script')
    expect(String(script?.value)).toContain('D:/scripts/demo.py')
    expect(String(script?.value)).toContain('TODO')

    const second = await service.importTask({ document: legacy })
    const custom = await service.resolveImportIssue(second.id, 0, {
      action: 'placeholder',
      typeKey: 'script.run',
      script: 'console.log("custom migration")',
    })
    const customExported = await service.exportTask(second.id)
    const customNode =
      customExported.task.workflows[0]!.nodes[custom.nodeId!]!
    const customScript = customNode.input.children.find(
      (child) => child.name === 'script',
    )
    expect(customScript?.value).toBe('console.log("custom migration")')
  })

  it('updates task name and description', async () => {
    const { service } = setup()
    await service.createTask({
      id: 'task-1',
      name: '旧名称',
      description: '旧描述',
    })
    const updated = await service.updateTask('task-1', {
      name: '新名称',
      description: '新描述',
    })
    expect(updated.name).toBe('新名称')
    expect(updated.description).toBe('新描述')

    const cleared = await service.updateTask('task-1', { description: null })
    expect(cleared.description).toBeUndefined()

    await expect(
      service.updateTask('task-1', { name: '   ' }),
    ).rejects.toMatchObject({ code: 'invalid-task-name' })
  })

  it('stores task input parameters and exposes legacy variable views', async () => {
    const { service, store } = setup()
    await service.createTask({ id: 'task-1', name: '任务' })
    const updated = await service.setTaskInputParams('task-1', [
      {
        id: 'task/task-1/inputParams/region',
        name: 'region',
        valueType: 'string',
        value: 'cn',
        children: [],
      },
      {
        id: 'task/task-1/inputParams/limit',
        name: 'limit',
        valueType: 'integer',
        value: 10,
        children: [],
      },
    ])
    expect(updated.inputParams?.map((param) => param.name)).toEqual([
      'region',
      'limit',
    ])
    expect(updated.variables).toEqual([
      expect.objectContaining({
        name: 'region',
        valueType: 'string',
        value: 'cn',
      }),
      expect.objectContaining({
        name: 'limit',
        valueType: 'integer',
        value: 10,
      }),
    ])
    const saved = JSON.parse(store.documents.get('task-1')!) as {
      payload: { schemaVersion: number; variables?: unknown; inputParams?: unknown }
    }
    expect(saved.payload.schemaVersion).toBe(4)
    expect(saved.payload.variables).toBeUndefined()
    expect(saved.payload.inputParams).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'region', value: 'cn' }),
      ]),
    )

    const legacy = await service.setTaskVariables('task-1', [
      { name: 'area', valueType: 'string', value: 'cn' },
      { name: 'limit', valueType: 'integer', value: 10 },
    ])
    expect(legacy.variables?.map((item) => item.name)).toEqual([
      'area',
      'limit',
    ])
    expect(legacy.inputParams?.map((item) => item.name)).toEqual([
      'area',
      'limit',
    ])

    await expect(
      service.setTaskInputParams('task-1', [
        { id: 'a', name: 'dup', valueType: 'string', children: [] },
        { id: 'b', name: 'dup', valueType: 'string', children: [] },
      ]),
    ).rejects.toMatchObject({ code: 'invalid-input-param' })
    await expect(
      service.setTaskVariables('task-1', [
        { name: 'dup', valueType: 'string' },
        { name: 'dup', valueType: 'string' },
      ]),
    ).rejects.toMatchObject({ code: 'invalid-variable' })
  })

  it('migrates legacy task variables to input parameters on load', async () => {
    const { service, store } = setup()
    const raw = {
      kind: 'datamarten.task',
      formatVersion: 1,
      payload: {
        id: 'legacy-vars',
        name: 'legacy',
        schemaVersion: 3,
        variables: [
          {
            name: 'region',
            valueType: 'string',
            value: 'cn',
            defaultValue: 'us',
            description: 'region code',
          },
        ],
        workflows: [
          {
            id: 'wf-main',
            name: '主流程',
            schemaVersion: 1,
            nodes: {},
            connections: {},
          },
        ],
        activeWorkflowId: 'wf-main',
      },
      workflowRevisions: { 'wf-main': 0 },
    }
    store.documents.set('legacy-vars', JSON.stringify(raw))
    const task = await service.getTask('legacy-vars')
    expect(task.variables).toEqual([
      {
        name: 'region',
        valueType: 'string',
        value: 'cn',
        defaultValue: 'us',
        description: 'region code',
      },
    ])
    expect(task.inputParams).toEqual([
      expect.objectContaining({
        name: 'region',
        valueType: 'string',
        value: 'cn',
        defaultValue: 'us',
        description: 'region code',
      }),
    ])
    const saved = JSON.parse(store.documents.get('legacy-vars')!) as {
      payload: { schemaVersion: number; variables?: unknown; inputParams?: unknown }
    }
    expect(saved.payload.schemaVersion).toBe(4)
    expect(saved.payload.variables).toBeUndefined()
    expect(saved.payload.inputParams).toHaveLength(1)
  })

  it('creates partitions and moves tasks between them', async () => {
    const { service } = setup()
    await service.createTask({ id: 'task-1', name: '任务' })
    expect((await service.listPartitions()).map((item) => item.name)).toEqual([
      '默认分区',
    ])

    const partition = await service.createPartition({
      id: 'partition-1',
      name: '工作',
      description: '工作相关任务',
    })
    expect((await service.listPartitions()).map((item) => item.id)).toEqual([
      'default',
      'partition-1',
    ])

    const renamed = await service.updatePartition(partition.id, {
      name: '工作 2',
      description: '更新后的说明',
    })
    expect(renamed.name).toBe('工作 2')
    expect((await service.listPartitions()).map((item) => item.name)).toEqual([
      '默认分区',
      '工作 2',
    ])
    await expect(
      service.updatePartition(partition.id, { name: '默认分区' }),
    ).rejects.toMatchObject({ code: 'partition-exists' })
    expect(
      (await service.updatePartition('default', { name: '主分区' })).name,
    ).toBe('主分区')
    expect((await service.listPartitions())[0]?.name).toBe('主分区')

    const moved = await service.moveTask('task-1', partition.id)
    expect(moved.partitionId).toBe('partition-1')
    expect((await service.getTask('task-1')).partitionId).toBe('partition-1')

    expect(await service.deletePartition(partition.id)).toBe(true)
    expect((await service.getTask('task-1')).partitionId).toBeUndefined()
    expect((await service.listPartitions()).map((item) => item.id)).toEqual([
      'default',
    ])
  })
  it('updates workflow name and description together', async () => {
    const { service } = setup()
    const task = await service.createTask({ id: 'task-1', name: '任务' })
    const workflowId = task.activeWorkflowId!
    const updated = await service.renameWorkflow(
      'task-1',
      workflowId,
      '主流程',
      '抓取并整理公告',
    )
    expect(updated.name).toBe('主流程')
    expect(updated.description).toBe('抓取并整理公告')
    expect(updated.revision).toBe(1)
    const taskView = await service.getTask('task-1')
    expect(taskView.workflows[0]).toMatchObject({
      id: workflowId,
      name: '主流程',
      description: '抓取并整理公告',
    })

    const cleared = await service.renameWorkflow(
      'task-1',
      workflowId,
      '主流程',
      '',
    )
    expect(cleared.description).toBeUndefined()
    expect((await service.getTask('task-1')).workflows[0]?.description).toBeUndefined()
  })

})
