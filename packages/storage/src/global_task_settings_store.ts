import { FileStore } from './file_store.ts'

export interface StoredGlobalTaskSettings {
  browserOverrideEnabled: boolean
  showBrowserWindow: boolean
  isolatedBrowser: boolean
}

/** One JSON file holding settings shared by every task. */
export class FileGlobalTaskSettingsStore {
  private readonly files = new FileStore()

  constructor(private readonly path: string) {}

  async read(): Promise<StoredGlobalTaskSettings | undefined> {
    const text = await this.files.read(this.path)
    if (text === undefined) return undefined
    try {
      const value = JSON.parse(text) as Partial<StoredGlobalTaskSettings>
      return {
        browserOverrideEnabled: value.browserOverrideEnabled === true,
        showBrowserWindow: value.showBrowserWindow === true,
        isolatedBrowser: value.isolatedBrowser !== false,
      }
    } catch {
      return undefined
    }
  }

  write(settings: StoredGlobalTaskSettings): Promise<void> {
    return this.files.write(
      this.path,
      `${JSON.stringify(settings, null, 2)}\n`,
    )
  }
}
