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

/**
 * Feature library facade.
 *
 * Each operation opens and closes the SQLite connection so Windows temp/workspace
 * cleanup and multiple standalone processes never keep a table file locked.
 */
export class FeatureLibraryService {
  private readonly path: string

  constructor(options: FeatureLibraryServiceOptions) {
    this.path = options.dbPath
  }

  get dbPath(): string {
    return this.path
  }

  private withStore<T>(run: (store: FeatureLibraryStore) => T): T {
    const store = new FeatureLibraryStore(this.path)
    try {
      return run(store)
    } finally {
      store.close()
    }
  }

  list(query?: string, limit = 200, offset = 0): FeatureListResult {
    return this.withStore((store) => ({
      features: store.list(query, limit, offset),
      total: store.count(),
    }))
  }

  get(featureKey: string): FeatureRecord | undefined {
    return this.withStore((store) => store.get(featureKey))
  }

  upsert(
    featureKey: string,
    content: unknown,
    options: { replace?: boolean } = {},
  ): { created: boolean; record: FeatureRecord } {
    return this.withStore((store) =>
      store.upsert(featureKey, content, options),
    )
  }

  delete(featureKey: string): boolean {
    return this.withStore((store) => store.delete(featureKey))
  }

  lookup(url: string, pageRole?: string): FeatureLookupResult[] {
    return this.withStore((store) =>
      store
        .lookupByUrl(url, pageRole)
        .flatMap((record) => {
          try {
            const parsed = JSON.parse(record.content) as Record<
              string,
              unknown
            >
            if (
              parsed === null ||
              typeof parsed !== 'object' ||
              Array.isArray(parsed)
            ) {
              return []
            }
            return [{ ...record, parsed }]
          } catch {
            return []
          }
        }),
    )
  }

  /** Export a clean single-file SQLite database and return its bytes. */
  exportDatabaseBytes(): { bytes: Buffer; exported: number } {
    const dir = mkdtempSync(join(tmpdir(), 'datamarten-features-'))
    const file = join(dir, 'features.sqlite')
    try {
      const exported = this.withStore((store) => store.exportDatabase(file))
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
      return this.withStore((store) => store.importDatabase(file))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  importDatabaseFile(path: string): ImportFeaturesSummary {
    return this.withStore((store) => store.importDatabase(path))
  }

  exportDatabaseFile(path: string): number {
    return this.withStore((store) => store.exportDatabase(path))
  }

  close(): void {
    // Connections are opened per operation; retained for lifecycle callers.
  }
}
