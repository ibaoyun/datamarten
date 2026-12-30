import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type TaskDocumentStore,
} from '@datamarten/core'
import { ComponentManager } from '@datamarten/executors'
import { WorkflowService } from '../src/index.ts'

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

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(
      () => undefined,
    )
  }
})

async function createProfile(): Promise<{
  capabilities: CapabilityRegistry
  componentManager: ComponentManager
  service: WorkflowService
}> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-component-bundle-'))
  dirs.push(dir)
  const capabilities = new CapabilityRegistry()
  const componentManager = new ComponentManager({
    directory: dir,
    capabilities,
  })
  await componentManager.refresh()
  const service = new WorkflowService({
    store: new MemoryStore(),
    capabilities,
    components: componentManager,
  })
  return { capabilities, componentManager, service }
}

async function addComponentTask(
  service: WorkflowService,
  componentId: string,
): Promise<string> {
  const task = await service.createTask({ id: 'task-component', name: '组件任务' })
  const node = service.createNode(`component.${componentId}`)
  await service.applyWorkflow(task.id, task.activeWorkflowId!, 0, [
    { op: 'add_node', node },
  ])
  return task.id
}

async function createComponent(
  manager: ComponentManager,
  id: string,
  script: string,
): Promise<void> {
  await manager.create({
    id,
    title: '日期处理',
    description: '处理日期范围',
    script,
  })
}

describe('component resources in task export/import', () => {
  it('exports referenced components and imports missing ones', async () => {
    const source = await createProfile()
    await createComponent(
      source.componentManager,
      'date_range',
      "console.log(JSON.stringify({ ok: true }))",
    )
    const taskId = await addComponentTask(source.service, 'date_range')
    const exported = await source.service.exportTask(taskId)
    expect(exported.resources?.components?.map((item) => item.id)).toEqual([
      'date_range',
    ])
    expect(exported.resources?.components?.[0]?.script).toContain('console.log')
    expect(
      Object.prototype.hasOwnProperty.call(
        exported.resources?.components?.[0],
        'filePath',
      ),
    ).toBe(false)

    const target = await createProfile()
    const imported = await target.service.importTask({
      document: exported,
      id: 'task-imported',
      resourceMode: 'merge',
    })
    expect((await target.componentManager.get('date_range'))?.script).toContain(
      'console.log',
    )
    const workflow = await target.service.getWorkflow(
      imported.id,
      imported.activeWorkflowId!,
    )
    expect(workflow.nodes.some((node) => node.typeKey === 'component.date_range')).toBe(
      true,
    )
  })

  it('keeps the local component and imports a renamed copy in merge mode', async () => {
    const source = await createProfile()
    await createComponent(
      source.componentManager,
      'date_range',
      "console.log(JSON.stringify({ version: 'new' }))",
    )
    const sourceTaskId = await addComponentTask(source.service, 'date_range')
    const exported = await source.service.exportTask(sourceTaskId)

    const target = await createProfile()
    await createComponent(
      target.componentManager,
      'date_range',
      "console.log(JSON.stringify({ version: 'local' }))",
    )
    const imported = await target.service.importTask({
      document: exported,
      id: 'task-imported-merge',
      resourceMode: 'merge',
    })
    expect((await target.componentManager.get('date_range'))?.script).toContain(
      "'local'",
    )
    expect(
      (await target.componentManager.get('date_range_imported'))?.script,
    ).toContain("'new'")
    const workflow = await target.service.getWorkflow(
      imported.id,
      imported.activeWorkflowId!,
    )
    expect(workflow.nodes.some((node) => node.typeKey === 'component.date_range_imported')).toBe(
      true,
    )
    expect(workflow.nodes.some((node) => node.typeKey === 'component.date_range')).toBe(
      false,
    )
  })

  it('overwrites the local component in sync mode', async () => {
    const source = await createProfile()
    await createComponent(
      source.componentManager,
      'date_range',
      "console.log(JSON.stringify({ version: 'new' }))",
    )
    const sourceTaskId = await addComponentTask(source.service, 'date_range')
    const exported = await source.service.exportTask(sourceTaskId)

    const target = await createProfile()
    await createComponent(
      target.componentManager,
      'date_range',
      "console.log(JSON.stringify({ version: 'local' }))",
    )
    const imported = await target.service.importTask({
      document: exported,
      id: 'task-imported-sync',
      resourceMode: 'sync',
    })
    expect((await target.componentManager.get('date_range'))?.script).toContain(
      "'new'",
    )
    expect(await target.componentManager.get('date_range_imported')).toBeUndefined()
    const workflow = await target.service.getWorkflow(
      imported.id,
      imported.activeWorkflowId!,
    )
    expect(workflow.nodes.some((node) => node.typeKey === 'component.date_range')).toBe(
      true,
    )
  })
})
