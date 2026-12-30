import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type NodeType,
  type TaskDocumentStore,
} from '@datamarten/core'
import { WorkflowService } from '../src/index.ts'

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

const ffmpegType: NodeType = {
  typeKey: 'ffmpeg.transcode',
  title: 'FFmpeg 转码',
  description: 'Transcode media.',
  version: 1,
  input: {
    fields: [
      { name: 'inputFile', valueType: 'string', required: true },
      { name: 'outputFile', valueType: 'string' },
      { name: 'timeoutMs', valueType: 'integer', defaultValue: 300000 },
    ],
  },
  output: { fields: [{ name: 'outputFile', valueType: 'string' }] },
  properties: { fields: [] },
}

describe('FFmpeg outputFile migration', () => {
  it('splits legacy full paths into path and filename', async () => {
    const registry = new CapabilityRegistry()
    registry.register(ffmpegType)
    const store = new MemoryStore()
    const service = new WorkflowService({
      store,
      capabilities: registry,
    })
    const task = await service.createTask({ id: 'task-1', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('ffmpeg.transcode')
    node.input.children.find((child) => child.name === 'inputFile')!.value =
      'in.mov'
    node.input.children.find((child) => child.name === 'outputFile')!.value =
      'D:\\output\\clip.mp4'
    await service.applyWorkflow('task-1', workflowId, 0, [
      { op: 'add_node', node },
    ])
    const stored = JSON.parse(store.documents.get('task-1')!) as {
      payload: { schemaVersion: number }
    }
    stored.payload.schemaVersion = 2
    store.documents.set('task-1', JSON.stringify(stored))

    const workflow = await service.getWorkflow('task-1', workflowId)
    const migrated = workflow.nodes.find((item) => item.id === node.id)!
    expect(migrated.input.children.find((child) => child.name === 'outputFile')).toBeUndefined()
    expect(migrated.input.children.find((child) => child.name === 'path')?.value).toBe('D:\\output\\')
    expect(migrated.input.children.find((child) => child.name === 'filename')?.value).toBe('clip.mp4')
    expect(migrated.input.children.find((child) => child.name === 'path')?.title).toBe('保存目录')
    expect(migrated.input.children.find((child) => child.name === 'filename')?.title).toBe('文件名')
  })

  it('moves bare legacy file names into filename only', async () => {
    const registry = new CapabilityRegistry()
    registry.register(ffmpegType)
    const store = new MemoryStore()
    const service = new WorkflowService({
      store,
      capabilities: registry,
    })
    const task = await service.createTask({ id: 'task-2', name: 'task' })
    const workflowId = task.activeWorkflowId!
    const node = service.createNode('ffmpeg.transcode')
    node.input.children.find((child) => child.name === 'inputFile')!.value =
      'in.mov'
    node.input.children.find((child) => child.name === 'outputFile')!.value =
      'clip.mp4'
    await service.applyWorkflow('task-2', workflowId, 0, [
      { op: 'add_node', node },
    ])
    const stored = JSON.parse(store.documents.get('task-2')!) as {
      payload: { schemaVersion: number }
    }
    stored.payload.schemaVersion = 2
    store.documents.set('task-2', JSON.stringify(stored))

    const workflow = await service.getWorkflow('task-2', workflowId)
    const migrated = workflow.nodes.find((item) => item.id === node.id)!
    expect(migrated.input.children.find((child) => child.name === 'path')?.value ?? '').toBe('')
    expect(migrated.input.children.find((child) => child.name === 'filename')?.value).toBe('clip.mp4')
  })
})
