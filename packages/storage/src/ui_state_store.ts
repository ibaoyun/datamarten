/** Atomic JSON store for lightweight editor UI state (for example the active partition). */

import { FileStore } from './file_store.ts'

export interface StoredUiState {
  activePartitionId?: string
}

/** One JSON file holding UI state shared by editor clients of the same runtime. */
export class FileUiStateStore {
  private readonly files = new FileStore()

  constructor(private readonly path: string) {}

  async read(): Promise<StoredUiState> {
    const text = await this.files.read(this.path)
    if (text === undefined || text.trim() === '') return {}
    try {
      const value = JSON.parse(text) as Partial<StoredUiState>
      const activePartitionId =
        typeof value.activePartitionId === 'string'
          ? value.activePartitionId.trim()
          : ''
      return activePartitionId.length > 0 ? { activePartitionId } : {}
    } catch {
      return {}
    }
  }

  write(state: StoredUiState): Promise<void> {
    return this.files.write(
      this.path,
      `${JSON.stringify(state, null, 2)}\n`,
    )
  }
}
