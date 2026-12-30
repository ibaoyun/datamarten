import { describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type TaskDocumentStore,
} from '@datamarten/core'
import {
  WorkflowService,
  type UiState,
  type UiStateStore,
} from '../src/index.ts'

class MemoryTaskStore implements TaskDocumentStore {
  private readonly documents = new Map<string, string>()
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

class MemoryUiState implements UiStateStore {
  value: UiState | undefined
  async read() {
    return this.value
  }
  async write(state: UiState) {
    this.value = state
  }
}

function makeService(uiState: UiStateStore) {
  return new WorkflowService({
    store: new MemoryTaskStore(),
    capabilities: new CapabilityRegistry(),
    uiState,
  })
}

describe('WorkflowService active partition memory', () => {
  it('defaults to default partition and remembers a valid selection', async () => {
    const uiState = new MemoryUiState()
    const service = makeService(uiState)
    expect(await service.getActivePartitionId()).toBe('default')
    const partition = await service.createPartition({ name: '工作' })
    expect(await service.setActivePartitionId(partition.id)).toBe(partition.id)
    expect(await service.getActivePartitionId()).toBe(partition.id)
    expect(uiState.value).toEqual({ activePartitionId: partition.id })

    const restarted = makeService(uiState)
    expect(await restarted.getActivePartitionId()).toBe('default')
    await restarted.createPartition({ id: partition.id, name: '工作' })
    expect(await restarted.getActivePartitionId()).toBe(partition.id)
  })

  it('rejects unknown or empty partitions and falls back after deletion', async () => {
    const uiState = new MemoryUiState()
    const service = makeService(uiState)
    await expect(service.setActivePartitionId('')).rejects.toMatchObject({
      code: 'invalid-partition',
    })
    await expect(
      service.setActivePartitionId('missing'),
    ).rejects.toMatchObject({ code: 'partition-not-found' })
    const partition = await service.createPartition({ name: '临时' })
    await service.setActivePartitionId(partition.id)
    expect(await service.deletePartition(partition.id)).toBe(true)
    expect(await service.getActivePartitionId()).toBe('default')
    expect(uiState.value).toEqual({ activePartitionId: 'default' })
  })
})
