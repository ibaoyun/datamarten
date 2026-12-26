import {
  webApiDocumentSchema,
  type WebApiDocument,
} from '@datamarten/core'
import { FileStore } from './file_store.ts'

/** One JSON document holding global WebAPI providers and methods. */
export class FileWebApiStore {
  private readonly files = new FileStore()

  constructor(private readonly path: string) {}

  async read(): Promise<WebApiDocument> {
    const text = await this.files.read(this.path)
    if (text === undefined) return { providers: [], methods: [] }
    try {
      return webApiDocumentSchema.parse(JSON.parse(text))
    } catch {
      return { providers: [], methods: [] }
    }
  }

  write(document: WebApiDocument): Promise<void> {
    return this.files.write(
      this.path,
      `${JSON.stringify(document, null, 2)}\n`,
    )
  }
}
