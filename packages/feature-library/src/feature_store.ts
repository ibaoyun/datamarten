/**
 * SQLite feature-library store.
 *
 * The database intentionally has one table only:
 *   features(feature_key TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TEXT NOT NULL)
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  mergeFeatureContent,
  parseFeatureContent,
  sanitizeFeatureContent,
  serializeFeatureContent,
  type FeatureContent,
  type FeatureRecord,
} from './content.ts'
import {
  FeatureLibraryError,
  featureLookupCandidates,
} from './natural_key.ts'

interface FeatureRow {
  feature_key?: unknown
  content?: unknown
  updated_at?: unknown
}

const FEATURE_TABLE_SQL =
  'CREATE TABLE IF NOT EXISTS features (' +
  'feature_key TEXT PRIMARY KEY, ' +
  'content TEXT NOT NULL, ' +
  'updated_at TEXT NOT NULL' +
  ')'

function asRecord(row: unknown): FeatureRecord | undefined {
  if (row === null || typeof row !== 'object') return undefined
  const raw = row as FeatureRow
  if (
    typeof raw.feature_key !== 'string' ||
    typeof raw.content !== 'string' ||
    typeof raw.updated_at !== 'string'
  ) {
    return undefined
  }
  return {
    featureKey: raw.feature_key,
    content: raw.content,
    updatedAt: raw.updated_at,
  }
}

export class FeatureLibraryStore {
  private readonly db: DatabaseSync
  private closed = false

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(FEATURE_TABLE_SQL)
  }

  list(query?: string, limit = 200, offset = 0): FeatureRecord[] {
    const search = query?.trim()
    const safeLimit = Math.max(1, Math.min(1000, Math.trunc(limit)))
    const safeOffset = Math.max(0, Math.trunc(offset))
    const rows =
      search !== undefined && search.length > 0
        ? this.db
            .prepare(
              'SELECT feature_key, content, updated_at FROM features ' +
                'WHERE feature_key LIKE ? ESCAPE ? OR content LIKE ? ESCAPE ? ' +
                'ORDER BY updated_at DESC, feature_key ASC LIMIT ? OFFSET ?',
            )
            .all(
              `%${escapeLike(search)}%`,
              '\\',
              `%${escapeLike(search)}%`,
              '\\',
              safeLimit,
              safeOffset,
            )
        : this.db
            .prepare(
              'SELECT feature_key, content, updated_at FROM features ' +
                'ORDER BY updated_at DESC, feature_key ASC LIMIT ? OFFSET ?',
            )
            .all(safeLimit, safeOffset)
    return rows
      .map((row) => asRecord(row))
      .filter((row): row is FeatureRecord => row !== undefined)
  }

  count(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS total FROM features')
      .get() as { total?: number } | undefined
    return typeof row?.total === 'number' ? row.total : 0
  }

  get(featureKey: string): FeatureRecord | undefined {
    const key = normalizeKey(featureKey)
    const row = this.db
      .prepare(
        'SELECT feature_key, content, updated_at FROM features WHERE feature_key = ?',
      )
      .get(key)
    return asRecord(row)
  }

  /**
   * Insert or merge one feature. Existing keys are merged into the content
   * object unless `replace` is explicitly true (page redesign).
   */
  upsert(
    featureKey: string,
    content: unknown,
    options: { replace?: boolean } = {},
  ): { created: boolean; record: FeatureRecord } {
    const key = normalizeKey(featureKey)
    const incoming = parseFeatureContent(content)
    const existing = this.get(key)
    const now = new Date().toISOString()
    if (existing === undefined) {
      const record: FeatureRecord = {
        featureKey: key,
        content: serializeFeatureContent(incoming),
        updatedAt: now,
      }
      this.db
        .prepare(
          'INSERT INTO features(feature_key, content, updated_at) VALUES (?, ?, ?)',
        )
        .run(record.featureKey, record.content, record.updatedAt)
      return { created: true, record }
    }
    const existingContent = parseFeatureContent(existing.content)
    const merged =
      options.replace === true
        ? incoming
        : mergeFeatureContent(existingContent, incoming)
    const record: FeatureRecord = {
      featureKey: key,
      content: serializeFeatureContent(merged),
      updatedAt: now,
    }
    this.db
      .prepare(
        'UPDATE features SET content = ?, updated_at = ? WHERE feature_key = ?',
      )
      .run(record.content, record.updatedAt, key)
    return { created: false, record }
  }

  delete(featureKey: string): boolean {
    const key = normalizeKey(featureKey)
    const result = this.db
      .prepare('DELETE FROM features WHERE feature_key = ?')
      .run(key)
    return Number(result.changes) > 0
  }

  /** Match exact page/site keys plus role-specific site page profiles. */
  lookupByUrl(rawUrl: string, pageRole?: string): FeatureRecord[] {
    const { exact, prefixes } = featureLookupCandidates(rawUrl, pageRole)
    const clauses: string[] = []
    const params: string[] = []
    for (const key of exact) {
      clauses.push('feature_key = ?')
      params.push(key)
    }
    for (const prefix of prefixes) {
      clauses.push("feature_key LIKE ? ESCAPE '\\'")
      params.push(`${escapeLike(prefix)}%`)
    }
    if (clauses.length === 0) return []
    const rows = this.db
      .prepare(
        'SELECT feature_key, content, updated_at FROM features WHERE ' +
          `${clauses.join(' OR ')} ORDER BY updated_at DESC`,
      )
      .all(...params)
    const records = rows
      .map((row) => asRecord(row))
      .filter((row): row is FeatureRecord => row !== undefined)
    // Most specific entries first: role page profile, page, path site, host.
    const rank = (key: string): number => {
      if (key.startsWith('page:')) return 0
      if (key.split('|').length >= 3) return 1
      if (key.split('|').length === 2) return 2
      return 3
    }
    records.sort((left, right) => {
      const byRank = rank(left.featureKey) - rank(right.featureKey)
      if (byRank !== 0) return byRank
      return right.updatedAt.localeCompare(left.updatedAt)
    })
    return records
  }

  /**
   * Write a single-file SQLite snapshot containing only the features table,
   * with obvious sensitive values redacted. WAL is not used for snapshots.
   */
  exportDatabase(targetPath: string): number {
    rmSync(targetPath, { force: true })
    const target = new DatabaseSync(targetPath)
    try {
      target.exec(
        'CREATE TABLE features (' +
          'feature_key TEXT PRIMARY KEY, ' +
          'content TEXT NOT NULL, ' +
          'updated_at TEXT NOT NULL' +
          ')',
      )
      const rows = this.db
        .prepare(
          'SELECT feature_key, content, updated_at FROM features ORDER BY feature_key',
        )
        .all()
      const insert = target.prepare(
        'INSERT INTO features(feature_key, content, updated_at) VALUES (?, ?, ?)',
      )
      target.exec('BEGIN')
      let exported = 0
      try {
        for (const row of rows) {
          const record = asRecord(row)
          if (record === undefined) continue
          let content: string
          try {
            const sanitized = sanitizeFeatureContent(
              parseFeatureContent(record.content),
            )
            content = serializeFeatureContent(sanitized)
          } catch {
            continue
          }
          insert.run(record.featureKey, content, record.updatedAt)
          exported += 1
        }
        target.exec('COMMIT')
      } catch (error) {
        target.exec('ROLLBACK')
        throw error
      }
      return exported
    } finally {
      target.close()
    }
  }

  /** Import another feature-library database with key-based content merge. */
  importDatabase(sourcePath: string): {
    added: number
    updated: number
    invalid: number
    total: number
  } {
    let source: DatabaseSync
    try {
      source = new DatabaseSync(sourcePath, { readOnly: true })
    } catch (error) {
      throw new FeatureLibraryError(
        `cannot open feature database: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
    try {
      const hasTable = source
        .prepare(
          "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'features'",
        )
        .get() as { present?: unknown } | undefined
      if (hasTable?.present == null) {
        throw new FeatureLibraryError(
          'feature database is missing the features table',
        )
      }
      const columns = source
        .prepare('PRAGMA table_info(features)')
        .all() as Array<{ name?: unknown }>
      const columnNames = new Set(
        columns
          .map((column) =>
            typeof column.name === 'string' ? column.name : '',
          )
          .filter((name) => name.length > 0),
      )
      if (
        !columnNames.has('feature_key') ||
        !columnNames.has('content')
      ) {
        throw new FeatureLibraryError(
          'feature database features table must include feature_key and content',
        )
      }
      const hasUpdatedAt = columnNames.has('updated_at')
      const rows = source
        .prepare(
          `SELECT feature_key, content${
            hasUpdatedAt ? ', updated_at' : ''
          } FROM features ORDER BY feature_key`,
        )
        .all()
      let added = 0
      let updated = 0
      let invalid = 0
      this.db.exec('BEGIN')
      try {
        for (const row of rows) {
          const raw = row as Record<string, unknown>
          const key = raw['feature_key']
          const content = raw['content']
          if (
            typeof key !== 'string' ||
            key.trim().length === 0 ||
            typeof content !== 'string'
          ) {
            invalid += 1
            continue
          }
          try {
            const result = this.upsert(key, content)
            if (result.created) added += 1
            else updated += 1
          } catch {
            invalid += 1
          }
        }
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
      return {
        added,
        updated,
        invalid,
        total: rows.length,
      }
    } finally {
      source.close()
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }
}

function normalizeKey(raw: string): string {
  const key = raw.trim()
  if (key.length === 0) {
    throw new FeatureLibraryError('feature_key must not be empty')
  }
  if (key.length > 2048) {
    throw new FeatureLibraryError('feature_key is too long')
  }
  return key
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/gu, '\\$&')
}

export function tempFeatureDatabasePath(): string {
  return `${process.env['TMPDIR'] ?? process.env['TEMP'] ?? '/tmp'}/datamarten-feature-${randomUUID()}.sqlite`
}

export function parseStoredFeatureContent(
  content: unknown,
): FeatureContent {
  return parseFeatureContent(content)
}
