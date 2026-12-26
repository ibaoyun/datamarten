import { mcpDocumentSchema, type McpDocument } from '@datamarten/core'
import { FileStore } from './file_store.ts'

/** One JSON document holding MCP servers and cached tools. */
export class FileMcpStore {
  private readonly files = new FileStore()

  constructor(private readonly path: string) {}

  async read(): Promise<McpDocument> {
    const text = await this.files.read(this.path)
    if (text === undefined) return { servers: [], tools: [] }
    try {
      return mcpDocumentSchema.parse(JSON.parse(text))
    } catch {
      return { servers: [], tools: [] }
    }
  }

  write(document: McpDocument): Promise<void> {
    return this.files.write(
      this.path,
      `${JSON.stringify(document, null, 2)}\n`,
    )
  }
}
