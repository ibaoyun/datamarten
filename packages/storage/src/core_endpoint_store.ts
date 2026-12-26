import { join } from 'node:path'
import { FileStore } from './file_store.ts'

/** Discovery document for the single DataMarten service core. */
export interface CoreEndpointInfo {
  url: string
  token: string
  pid: number
  startedAt: string
  /** Whether the core exposes authoring/planner operations. */
  authoring?: boolean
  /** Streamable HTTP MCP endpoint, when exposed. */
  mcpUrl?: string
}

/** Reads and writes `.runtime/core-endpoint.json` under a data directory. */
export class CoreEndpointStore {
  private readonly files = new FileStore()

  constructor(private readonly dataDir: string) {}

  path(): string {
    return join(this.dataDir, '.runtime', 'core-endpoint.json')
  }

  async read(): Promise<CoreEndpointInfo | undefined> {
    const text = await this.files.read(this.path())
    if (text === undefined) return undefined
    try {
      const parsed = JSON.parse(text) as Partial<CoreEndpointInfo>
      if (
        typeof parsed.url !== 'string' ||
        typeof parsed.token !== 'string' ||
        typeof parsed.pid !== 'number' ||
        typeof parsed.startedAt !== 'string'
      ) {
        return undefined
      }
      return {
        url: parsed.url,
        token: parsed.token,
        pid: parsed.pid,
        startedAt: parsed.startedAt,
        ...(parsed.authoring !== undefined
          ? { authoring: parsed.authoring }
          : {}),
        ...(typeof parsed.mcpUrl === 'string'
          ? { mcpUrl: parsed.mcpUrl }
          : {}),
      }
    } catch {
      return undefined
    }
  }

  write(info: CoreEndpointInfo): Promise<void> {
    return this.files.write(
      this.path(),
      `${JSON.stringify(info, null, 2)}\n`,
    )
  }

  delete(): Promise<boolean> {
    return this.files.delete(this.path())
  }

  /** Remove the endpoint only when it still belongs to this core instance. */
  async deleteIf(predicate: (info: CoreEndpointInfo) => boolean): Promise<boolean> {
    const current = await this.read()
    if (current === undefined || !predicate(current)) return false
    return this.delete()
  }
}
