import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  createNodeInstance,
  nodeOutputSlots,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService } from '@datamarten/service'
import {
  BUILTIN_NODE_TYPES,
  createBuiltinNodeUpgrades,
  registerBuiltinNodes,
  seedExampleWorkflow,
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

function setup() {
  const registry = new CapabilityRegistry()
  registerBuiltinNodes(registry)
  const store = new MemoryStore()
  let sequence = 0
  const service = new WorkflowService({
    store,
    capabilities: registry,
    nodeUpgrades: createBuiltinNodeUpgrades(),
    idFactory: () => `id-${++sequence}`,
  })
  return { registry, service, store }
}

describe('built-in capabilities', () => {
  it('keeps node upgrade definitions in sync with capability versions', () => {
    const { registry } = setup()
    expect(createBuiltinNodeUpgrades().validate(registry)).toEqual([])
  })

  it('keeps counter example inputs within the declared input schema', () => {
    const { registry } = setup()
    for (const typeKey of ['flow.counter', 'flow.counter_reset']) {
      const type = registry.require(typeKey)
      const fieldNames = new Set(type.input.fields.map((field) => field.name))
      for (const example of type.examples ?? []) {
        for (const key of Object.keys(example.input ?? {})) {
          expect(fieldNames.has(key), `${typeKey}.${key}`).toBe(true)
        }
      }
    }
  })

  it('marks typed key-value object fields with the row editor metadata', () => {
    const { registry } = setup()
    expect(
      registry
        .require('data.object_make')
        .input.fields.find((field) => field.name === 'values')?.editor,
    ).toBe('key-value-typed')
    expect(
      registry
        .require('text.construct')
        .input.fields.find((field) => field.name === 'params')?.editor,
    ).toBe('key-value-typed')
    expect(
      registry
        .require('script.run')
        .input.fields.find((field) => field.name === 'args')?.editor,
    ).toBe('key-value-typed')
  })

  it('upgrades legacy FFmpeg outputFile nodes through the registered migration', async () => {
    const { registry, service, store } = setup()
    const task = await service.createTask({ id: 'ffmpeg-task', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const legacy = createNodeInstance(registry.require('ffmpeg.transcode'), {
      id: 'legacy-ffmpeg',
    })
    await service.applyWorkflow('ffmpeg-task', workflowId, 0, [
      { op: 'add_node', node: legacy },
    ])
    const raw = JSON.parse(store.documents.get('ffmpeg-task')!) as {
      payload: {
        workflows: Array<{
          nodes: Record<
            string,
            {
              version: number
              input: { children: unknown[] }
            }
          >
        }>
      }
    }
    const storedNode = raw.payload.workflows[0]!.nodes['legacy-ffmpeg']!
    storedNode.version = 1
    storedNode.input.children = [
      {
        id: 'legacy-in',
        name: 'inputFile',
        valueType: 'string',
        value: 'in.mov',
        children: [],
      },
      {
        id: 'legacy-out',
        name: 'outputFile',
        valueType: 'string',
        value: 'D:\\output\\clip.mp4',
        children: [],
      },
    ]
    store.documents.set('ffmpeg-task', `${JSON.stringify(raw, null, 2)}\n`)

    const workflow = await service.getWorkflow('ffmpeg-task', workflowId)
    const migrated = workflow.nodes.find((node) => node.id === 'legacy-ffmpeg')!
    expect(migrated.version).toBe(2)
    expect(
      migrated.input.children.find((child) => child.name === 'outputFile'),
    ).toBeUndefined()
    expect(
      migrated.input.children.find((child) => child.name === 'path')?.value,
    ).toBe('D:\\output\\')
    expect(
      migrated.input.children.find((child) => child.name === 'filename')?.value,
    ).toBe('clip.mp4')
    const saved = JSON.parse(store.documents.get('ffmpeg-task')!) as {
      payload: {
        schemaVersion: number
        workflows: Array<{ nodes: Record<string, { version: number }> }>
      }
    }
    expect(saved.payload.schemaVersion).toBe(4)
    expect(saved.payload.workflows[0]!.nodes['legacy-ffmpeg']!.version).toBe(2)
  })


  it('normalizes legacy flow.if reference strings into parameter refs', async () => {
    const { service, store } = setup()
    const task = await service.createTask({ id: 'if-task', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('flow.if')
    await service.applyWorkflow('if-task', workflowId, 0, [
      { op: 'add_node', node },
    ])
    const raw = JSON.parse(store.documents.get('if-task')!) as {
      payload: {
        workflows: Array<{
          nodes: Record<
            string,
            { input: { children: Array<Record<string, unknown>> } }
          >
        }>
      }
    }
    const children = raw.payload.workflows[0]!.nodes[node.id]!.input.children
    const left = children.find((child) => child.name === 'left')!
    const right = children.find((child) => child.name === 'right')!
    left.value = '#query-valid-bids/data/total_pages'
    right.value = '#query-valid-bids/data/total_pages'
    delete left.ref
    delete right.ref
    store.documents.set('if-task', `${JSON.stringify(raw, null, 2)}\n`)

    const workflow = await service.getWorkflow('if-task', workflowId)
    const input = workflow.nodes[0]!.input
    const leftChild = input.children.find((child) => child.name === 'left')!
    expect(leftChild.ref).toBe('$query-valid-bids/data/total_pages')
    expect(leftChild.value).toBeUndefined()
    const rightChild = input.children.find((child) => child.name === 'right')!
    expect(rightChild.ref).toBe('$query-valid-bids/data/total_pages')
    expect(rightChild.value).toBeUndefined()
  })

  it('registers the expected capabilities and slots', () => {
    const { registry } = setup()
    expect(registry.list().map((type) => type.typeKey).sort()).toEqual([
      'api.method',
      'browser.playwright.attach',
      'browser.playwright.check',
      'browser.playwright.click',
      'browser.playwright.close',
      'browser.playwright.close_tab',
      'browser.playwright.config_print',
      'browser.playwright.cookie',
      'browser.playwright.dblclick',
      'browser.playwright.dialog',
      'browser.playwright.drag',
      'browser.playwright.eval',
      'browser.playwright.fill',
      'browser.playwright.focus',
      'browser.playwright.get_attribute',
      'browser.playwright.get_element_html',
      'browser.playwright.get_page_info',
      'browser.playwright.go_back',
      'browser.playwright.go_forward',
      'browser.playwright.goto',
      'browser.playwright.hover',
      'browser.playwright.keyboard',
      'browser.playwright.mouse',
      'browser.playwright.network',
      'browser.playwright.open',
      'browser.playwright.pdf',
      'browser.playwright.reload',
      'browser.playwright.request',
      'browser.playwright.resize',
      'browser.playwright.route',
      'browser.playwright.screenshot',
      'browser.playwright.select',
      'browser.playwright.session',
      'browser.playwright.snapshot',
      'browser.playwright.storage',
      'browser.playwright.storage_data',
      'browser.playwright.tabs',
      'browser.playwright.testing',
      'browser.playwright.tracing',
      'browser.playwright.type',
      'browser.playwright.uncheck',
      'browser.playwright.upload',
      'browser.playwright.wait',
      'context.run_id',
      'context.task_id',
      'context.workflow_id',
      'curl.run',
      'data.array_info',
      'data.construct',
      'data.first_not_null',
      'data.json_parse',
      'data.json_stringify',
      'data.object_destruct',
      'data.object_make',
      'data.object_merge',
      'data.operation',
      'data.table_clear',
      'data.table_cursor_reset',
      'data.table_define',
      'data.table_delete',
      'data.table_info',
      'data.table_query',
      'data.table_read',
      'data.table_write',
      'data.type_convert',
      'data.var',
      'datetime.boundary',
      'datetime.format',
      'datetime.operation',
      'encode.base64',
      'encode.gbk',
      'ffmpeg.download',
      'ffmpeg.extract_audio',
      'ffmpeg.gif',
      'ffmpeg.run_raw',
      'ffmpeg.transcode',
      'ffmpeg.trim',
      'flow.comment',
      'flow.counter',
      'flow.counter_reset',
      'flow.exception',
      'flow.if',
      'flow.output',
      'flow.return',
      'flow.start',
      'flow.wait',
      'html.clean',
      'http.request',
      'id.uuid',
      'io.file_delete',
      'io.file_path',
      'io.file_read_write',
      'io.files',
      'io.folder_create',
      'io.path_exists',
      'llm.complete',
      'markitdown.convert',
      'mcp.call',
      'office.excel_read',
      'office.excel_write',
      'office.table_pdf_export',
      'script.run',
      'security.jwt',
      'security.signature',
      'string.replace',
      'text.construct',
      'text.regex',
      'time.now',
      'time.timestamp',
      'url.encode',
      'url.parse',
      'workflow.run',
    ])
    expect(
      nodeOutputSlots(registry.require('flow.if')).map((slot) => slot.id),
    ).toEqual(['true', 'false'])
    expect(BUILTIN_NODE_TYPES.every((type) => type.examples != null)).toBe(
      true,
    )
  })

  it('seeds one editable example workflow', async () => {
    const { service } = setup()
    const seeded = await seedExampleWorkflow(service)
    expect(seeded).toBeDefined()
    expect(seeded!.name).toBe('示例任务')
    expect(seeded!.workflows[0]!.revision).toBe(1)

    const workflowId = seeded!.workflows[0]!.id
    const workflow = await service.getWorkflow(seeded!.id, workflowId)
    expect(workflow.revision).toBe(1)
    expect(workflow.nodes).toHaveLength(3)
    expect(workflow.connections).toHaveLength(2)

    const open = workflow.nodes.find(
      (node) => node.typeKey === 'browser.playwright.open',
    )!
    const extract = workflow.nodes.find(
      (node) => node.typeKey === 'browser.playwright.get_element_html',
    )!
    const write = workflow.nodes.find(
      (node) => node.typeKey === 'data.table_write',
    )!

    expect(open.input.children.find((child) => child.name === 'url')?.value).toBe(
      'https://example.com/notices',
    )
    expect(
      extract.input.children.find((child) => child.name === 'selector')?.value,
    ).toEqual(['#list .item'])
    expect(
      write.input.children.find((child) => child.name === 'rows')?.value,
    ).toEqual([])
  })

  it('does not seed again when a task exists', async () => {
    const { service } = setup()
    await seedExampleWorkflow(service)
    expect(await seedExampleWorkflow(service)).toBeUndefined()
    expect(await service.listTasks()).toHaveLength(1)
  })

  it('comment nodes have no IO fields and store text in properties', () => {
    const { registry } = setup()
    const comment = registry.get('flow.comment')!
    expect(comment.input.fields).toEqual([])
    expect(comment.output.fields).toEqual([])
    expect(comment.inputSlots).toEqual([])
    expect(comment.outputSlots).toEqual([])
    expect(comment.properties?.fields.map((field) => field.name)).toEqual([
      'text',
      'width',
      'height',
    ])
  })

  it('counter nodes use signed steps without an operation field', () => {
    const { registry } = setup()
    const counter = registry.get('flow.counter')!
    expect(counter.input.fields.map((field) => field.name)).toEqual([
      'initialValue',
      'step',
    ])
    expect(counter.input.fields.find((field) => field.name === 'step')?.description).toBe(
      '正数增加，负数减少。',
    )
    const reset = registry.get('flow.counter_reset')!
    expect(reset.input.fields.map((field) => field.name)).toEqual([
      'targetCounter',
    ])
  })
  it('assigns fine-grained subcategories to every built-in node', () => {
    const missing = BUILTIN_NODE_TYPES.filter(
      (type) => type.subcategory === undefined || type.subcategory.length === 0,
    ).map((type) => type.typeKey)
    expect(missing).toEqual([])

    const playwright = BUILTIN_NODE_TYPES.filter((type) =>
      type.typeKey.startsWith('browser.playwright.'),
    )
    const bySubcategory = new Map<string, number>()
    for (const type of playwright) {
      const key = type.subcategory ?? ''
      bySubcategory.set(key, (bySubcategory.get(key) ?? 0) + 1)
    }
    expect(Object.fromEntries(bySubcategory)).toEqual({
      session: 6,
      navigation: 4,
      input: 8,
      pointer: 5,
      page: 4,
      inspect: 5,
      capture: 3,
      storage: 3,
      network: 3,
      script: 1,
    })
    expect(
      BUILTIN_NODE_TYPES.find(
        (type) => type.typeKey === 'browser.playwright.click',
      )?.subcategory,
    ).toBe('pointer')
  })

  it('exposes the table_write autoAddFields option', () => {
    const write = BUILTIN_NODE_TYPES.find(
      (type) => type.typeKey === 'data.table_write',
    )
    expect(
      write?.input.fields.find((field) => field.name === 'autoAddFields'),
    ).toMatchObject({
      valueType: 'boolean',
      defaultValue: true,
    })
  })

})
