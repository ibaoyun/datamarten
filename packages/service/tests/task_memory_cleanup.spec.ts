import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type TaskDocumentStore,
} from '@datamarten/core'
import { FileTaskMemoryStore } from '@datamarten/storage'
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
  for (const dir of dirs.splice(0).reverse()) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('task memory lifecycle', () => {
  it('clears task memory when the task is deleted', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'datamarten-memory-delete-'))
    dirs.push(dir)
    const memories = new FileTaskMemoryStore(dir)
    const service = new WorkflowService({
      store: new MemoryStore(),
      capabilities: new CapabilityRegistry(),
      taskMemories: memories,
    })
    const task = await service.createTask({ name: 'memory delete' })
    await memories.remember(task.id, {
      kind: 'convention',
      topic: 'tables',
      content: '结果表统一命名',
    })
    expect(await memories.list(task.id)).toHaveLength(1)

    expect(await service.deleteTask(task.id)).toBe(true)
    expect(await memories.list(task.id)).toEqual([])
  })
})
