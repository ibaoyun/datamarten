import { randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ImportFeaturesSummary, FeatureRecord } from './content.ts'
import { FeatureLibraryStore } from './feature_store.ts'

export interface FeatureLibraryServiceOptions {
  /** SQLite database path; defaults to `<rootDir>/features/features.sqlite`. */
  dbPath: string
}

export interface FeatureListResult {
  features: FeatureRecord[]
  total: number
}

export interface FeatureLookupResult extends FeatureRecord {
  parsed: Record<string, unknown>
}

export class FeatureLibraryService {
  private readonly store: FeatureLibraryStore

  constructor(options: FeatureLibraryServiceOptions) {
    this.store = new FeatureLibraryStore(options.dbPath)
  }

  get dbPath(): string {
    return this.store.path
  }

  list(query?: string, limit = 200, offset = 0): FeatureListResult {
    return {
      features: this.store.list(query, limit, offset),
      total: this.store.count(),
    }
  }

  get(featureKey: string): FeatureRecord | undefined {
    return this.store.get(featureKey)
  }

  upsert(
    featureKey: string,
    content: unknown,
    options: { replace?: boolean } = {},
  ): { created: boolean; record: FeatureRecord } {
    return this.store.upsert(featureKey, content, options)
  }

  delete(featureKey: string): boolean {
    return this.store.delete(featureKey)
  }

  lookup(url: string, pageRole?: string): FeatureLookupResult[] {
    return this.store.lookupByUrl(url, pageRole).flatMap((record) => {
      try {
        const parsed = JSON.parse(record.content) as Record<string, unknown>
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return []
        }
        return [{ ...record, parsed }]
      } catch {
        return []
      }
    })
  }

  /** Export a clean single-file SQLite database and return its bytes. */
  exportDatabaseBytes(): { bytes: Buffer; exported: number } {
    const dir = mkdtempSync(join(tmpdir(), 'datamarten-features-'))
    const file = join(dir, 'features.sqlite')
    try {
      const exported = this.store.exportDatabase(file)
      return { bytes: readFileSync(file), exported }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  /** Merge a shared SQLite feature database into the local library. */
  importDatabaseBytes(bytes: Uint8Array): ImportFeaturesSummary {
    const dir = mkdtempSync(join(tmpdir(), 'datamarten-features-import-'))
    const file = join(dir, `features-${randomUUID()}.sqlite`)
    try {
      writeFileSync(file, bytes)
      return this.store.importDatabase(file)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  importDatabaseFile(path: string): ImportFeaturesSummary {
    return this.store.importDatabase(path)
  }

  exportDatabaseFile(path: string): number {
    return this.store.exportDatabase(path)
  }

  close(): void {
    this.store.close()
  }
}
