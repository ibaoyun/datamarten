import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  createNodeInstance,
  type TaskDocumentStore,
} from '@datamarten/core'
import { registerBuiltinNodes } from '@datamarten/builtin'
import { WorkflowService } from '../src/index.ts'

class MemoryStore implements TaskDocumentStore {
  readonly documents = new Map<string, string>()

  async read(taskId: string) {
    return this.documents.get(taskId)
  }

  async write(taskId: string, content: string) {
    this.documents.set(taskId, content)
  }

  async delete(taskId: string) {
    return this.documents.delete(taskId)
  }

  async list() {
    return [...this.documents.keys()].sort()
  }
}

describe('object_merge reference wrapper migration', () => {
  it('converts stored {ref} array items into reference params on load', async () => {
    const store = new MemoryStore()
    const capabilities = new CapabilityRegistry()
    registerBuiltinNodes(capabilities)
    const service = new WorkflowService({ store, capabilities })
    const task = await service.createTask({ id: 'task-merge', name: 'merge' })
    const workflowId = task.activeWorkflowId!
    const merge = createNodeInstance(
      capabilities.require('data.object_merge'),
      { id: 'node-merge' },
    )
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: merge },
    ])

    const saved = JSON.parse(store.documents.get(task.id)!) as {
      payload: {
        workflows: Array<{
          id: string
          nodes: Record<
            string,
            {
              input: {
                children: Array<{
                  name: string
                  value?: unknown
                  children: Array<{ name: string; ref?: string }>
                }>
              }
            }
          >
        }>
      }
    }
    const node = saved.payload.workflows[0]!.nodes['node-merge']!
    const objects = node.input.children.find(
      (child) => child.name === 'objects',
    )!
    objects.children = []
    objects.value = [
      { ref: '$node-base-result-row/object' },
      { ref: '$node-llm-parse/structured' },
    ]
    store.documents.set(task.id, JSON.stringify(saved))

    await service.getWorkflow(task.id, workflowId)

    const migrated = JSON.parse(store.documents.get(task.id)!) as typeof saved
    const migratedObjects = migrated.payload.workflows[0]!.nodes[
      'node-merge'
    ]!.input.children.find((child) => child.name === 'objects')!
    expect(migratedObjects.value).toBeUndefined()
    expect(migratedObjects.children).toEqual([
      expect.objectContaining({
        name: '[0]',
        ref: '$node-base-result-row/object',
        editor: 'value-input',
      }),
      expect.objectContaining({
        name: '[1]',
        ref: '$node-llm-parse/structured',
        editor: 'value-input',
      }),
    ])
  })

  it('restores editor metadata on array reference leaves saved without it', async () => {
    const store = new MemoryStore()
    const capabilities = new CapabilityRegistry()
    registerBuiltinNodes(capabilities)
    const service = new WorkflowService({ store, capabilities })
    const task = await service.createTask({ id: 'task-editor', name: 'merge' })
    const workflowId = task.activeWorkflowId!
    const merge = createNodeInstance(
      capabilities.require('data.object_merge'),
      { id: 'node-merge' },
    )
    await service.applyWorkflow(task.id, workflowId, 0, [
      { op: 'add_node', node: merge },
    ])
    const saved = JSON.parse(store.documents.get(task.id)!) as {
      payload: {
        workflows: Array<{
          id: string
          nodes: Record<
            string,
            {
              input: {
                children: Array<{
                  name: string
                  value?: unknown
                  children: Array<{
                    id?: string
                    name: string
                    valueType: string
                    ref?: string
                    editor?: string
                    children: unknown[]
                  }>
                }>
              }
            }
          >
        }>
      }
    }
    const node = saved.payload.workflows[0]!.nodes['node-merge']!
    const objects = node.input.children.find(
      (child) => child.name === 'objects',
    )!
    delete objects.value
    objects.children = [
      {
        id: 'item-0',
        name: '[0]',
        valueType: 'string',
        ref: '$node-base-result-row/object',
        children: [],
      },
      {
        id: 'item-1',
        name: '[1]',
        valueType: 'string',
        ref: '$node-llm-parse/structured',
        children: [],
      },
    ]
    store.documents.set(task.id, JSON.stringify(saved))

    await service.getWorkflow(task.id, workflowId)

    const migrated = JSON.parse(store.documents.get(task.id)!) as typeof saved
    const migratedObjects = migrated.payload.workflows[0]!.nodes[
      'node-merge'
    ]!.input.children.find((child) => child.name === 'objects')!
    expect(migratedObjects.children.map((child) => child.editor)).toEqual([
      'value-input',
      'value-input',
    ])
  })
})
