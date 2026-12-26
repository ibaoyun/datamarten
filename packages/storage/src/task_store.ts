import { join, resolve } from 'node:path'
import { assertTaskId, type TaskDocumentStore } from '@datamarten/core'
import { FileStore } from './file_store.ts'
import {
  findTaskDocumentPath,
  listTaskDocumentIds,
  resolvePartitionDirectory,
  partitionIdFromTaskDocument,
} from './partition_storage.ts'

/** Stores one `<taskId>.json` document per task in its partition directory. */
export class FileTaskDocumentStore implements TaskDocumentStore {
  private readonly files = new FileStore()

  constructor(private readonly rootDir: string) {}

  async read(taskId: string): Promise<string | undefined> {
    assertTaskId(taskId)
    const path = await findTaskDocumentPath(this.rootDir, taskId)
    if (path === undefined) return undefined
    return this.files.read(path)
  }

  async write(taskId: string, content: string): Promise<void> {
    assertTaskId(taskId)
    const partitionId = partitionIdFromTaskDocument(content)
    const targetDir = await resolvePartitionDirectory(
      this.rootDir,
      partitionId,
    )
    const target = join(targetDir, `${taskId}.json`)
    const existing = await findTaskDocumentPath(this.rootDir, taskId)
    await this.files.write(target, content)
    if (existing !== undefined && resolve(existing) !== resolve(target)) {
      await this.files.delete(existing)
    }
  }

  async delete(taskId: string): Promise<boolean> {
    assertTaskId(taskId)
    const path = await findTaskDocumentPath(this.rootDir, taskId)
    if (path === undefined) return false
    return this.files.delete(path)
  }

  async list(): Promise<string[]> {
    return listTaskDocumentIds(this.rootDir)
  }
}
